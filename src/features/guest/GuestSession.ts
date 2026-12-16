import VDONinja from "@vdoninja/sdk/browser";
import { createGuestInvitation, GUEST_SIGNALING_HOSTS, guestInvitationUrl } from "./invitation";

export type GuestStatus = "idle" | "connecting" | "waiting" | "ready" | "disconnected" | "error";
export interface GuestSnapshot {
	status: GuestStatus;
	invitationUrl: string | null;
	localStream: MediaStream | null;
	remoteStream: MediaStream | null;
	screenShare: "off" | "starting" | "on" | "stopping";
	error: string | null;
}
const idle = (): GuestSnapshot => ({
	status: "idle",
	invitationUrl: null,
	localStream: null,
	remoteStream: null,
	screenShare: "off",
	error: null,
});

/** One guest connection, owned by the recording window. Media recorders borrow its tracks. */
export class GuestSession {
	private snapshot: GuestSnapshot = idle();
	private listeners = new Set<() => void>();
	private sdk: VDONinja | null = null;
	private retry: ReturnType<typeof setInterval> | null = null;
	private generation = 0;
	private remoteUuid: string | null = null;
	private trackCleanup: Array<() => void> = [];
	private outboundVideo: MediaStreamTrack | null = null;
	private shareVideo: MediaStreamTrack | null = null;
	getSnapshot = () => this.snapshot;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private update(patch: Partial<GuestSnapshot>) {
		this.snapshot = { ...this.snapshot, ...patch };
		for (const listener of this.listeners) listener();
	}
	private clearRemote() {
		for (const cleanup of this.trackCleanup.splice(0)) cleanup();
		this.snapshot.remoteStream?.getTracks().forEach((track) => track.stop());
		this.remoteUuid = null;
		this.update({ remoteStream: null, status: "disconnected" });
	}
	async startScreenShare(capture: () => Promise<MediaStream>) {
		const { sdk, outboundVideo, generation } = this;
		if (!sdk || !outboundVideo || this.snapshot.screenShare !== "off") return;
		this.update({ screenShare: "starting" });
		let screen: MediaStreamTrack | undefined;
		try {
			const stream = await capture();
			screen = stream.getVideoTracks()[0];
			for (const track of stream.getTracks()) {
				if (track !== screen || generation !== this.generation) track.stop();
			}
			if (generation !== this.generation) return;
			if (!screen || screen.readyState !== "live")
				throw new Error("Screen capture is unavailable.");
			this.shareVideo = screen;
			screen.contentHint = "detail";
			screen.addEventListener("ended", this.onShareEnded, { once: true });
			await sdk.replaceTrack(outboundVideo, screen);
		} catch (error) {
			screen?.removeEventListener("ended", this.onShareEnded);
			screen?.stop();
			if (generation !== this.generation) return;
			this.shareVideo = null;
			this.update({ screenShare: "off" });
			throw error;
		}
		if (generation !== this.generation) return;
		this.outboundVideo = screen;
		this.update({ screenShare: "on" });
		if (this.shareVideo?.readyState === "ended") await this.stopScreenShare();
	}
	private onShareEnded = () => {
		void this.stopScreenShare().catch((error) => {
			this.update({ error: `Could not restore the host camera: ${String(error)}` });
		});
	};
	async stopScreenShare() {
		const { sdk, shareVideo, generation } = this;
		if (!sdk || !shareVideo || this.snapshot.screenShare !== "on") return;
		this.update({ screenShare: "stopping" });
		shareVideo.removeEventListener("ended", this.onShareEnded);
		// Stop exposing the screen immediately, but leave the track in the sender
		// until the camera takes its place.
		shareVideo.enabled = false;
		let video: MediaStreamTrack | undefined;
		try {
			const camera = this.snapshot.localStream?.getVideoTracks()[0];
			if (!camera || camera.readyState !== "live")
				throw new Error("Host camera is unavailable.");
			video = camera.clone();
			await sdk.replaceTrack(shareVideo, video);
			if (generation !== this.generation) return;
			this.outboundVideo = video;
			// SDK 1.6.2 logs individual sender failures without throwing. Repair any
			// sender still pointing at the old screen before confirming the switch.
			for (const connection of sdk.connections.values()) {
				const publisher = connection.publisher as { pc?: RTCPeerConnection } | undefined;
				const sender = publisher?.pc
					?.getSenders()
					.find((item) => item.track === shareVideo);
				if (sender) await sender.replaceTrack(video);
				if (generation !== this.generation) return;
			}
		} catch (error) {
			if (generation !== this.generation) return;
			throw error;
		} finally {
			shareVideo.stop();
			if (this.outboundVideo !== video) video?.stop();
			if (generation === this.generation) {
				this.shareVideo = null;
				this.update({ screenShare: "off" });
			}
		}
	}
	private async connect(password: string, generation: number) {
		for (const host of GUEST_SIGNALING_HOSTS) {
			if (generation !== this.generation) return null;
			const sdk = new VDONinja({
				salt: "vdo.ninja",
				password,
				host: `wss://${host}`,
				autoRecover: true,
			});
			this.sdk = sdk;
			let timeout: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([
					sdk.connect(),
					new Promise<never>((_, reject) => {
						timeout = setTimeout(() => reject(new Error("Signaling connection timed out")), 6000);
					}),
				]);
				return generation === this.generation ? { sdk, host } : null;
			} catch {
				if (generation !== this.generation) return null;
				await sdk.disconnect();
			} finally {
				clearTimeout(timeout);
			}
		}
		throw new Error("无法连接 VDO.Ninja 邀请服务，请稍后重试。");
	}

	async open(cameraId?: string, microphoneId?: string) {
		const closing = this.close();
		const generation = this.generation;
		const invite = createGuestInvitation();
		this.update({ status: "connecting" });
		try {
			await closing;
			if (generation !== this.generation) return;
			const local = await navigator.mediaDevices.getUserMedia({
				video: {
					...(cameraId ? { deviceId: { exact: cameraId } } : {}),
					width: { ideal: 1280 },
					height: { ideal: 720 },
				},
				audio: {
					...(microphoneId ? { deviceId: { exact: microphoneId } } : {}),
					echoCancellation: true,
					noiseSuppression: true,
				},
			});
			if (generation !== this.generation) {
				local.getTracks().forEach((t) => t.stop());
				return;
			}
			this.update({ localStream: local });
			const connection = await this.connect(invite.password, generation);
			if (!connection || generation !== this.generation) return;
			const { sdk, host } = connection;
			sdk.on("track", ({ detail }) => {
				if (generation !== this.generation || detail.streamID !== invite.guestStreamId)
					return;
				if (this.remoteUuid && this.remoteUuid !== detail.uuid) this.clearRemote();
				this.remoteUuid = detail.uuid;
				const tracks = this.snapshot.remoteStream?.getTracks() ?? [];
				for (const old of tracks.filter(
					(t) => t.kind === detail.track.kind && t !== detail.track,
				))
					old.stop();
				const remote = new MediaStream([
					...tracks.filter(
						(t) => t.kind !== detail.track.kind && t.readyState === "live",
					),
					detail.track,
				]);
				const updateRemote = (stream: MediaStream) => {
					const ready = ["audio", "video"].every((kind) =>
						stream
							.getTracks()
							.some(
								(track) =>
									track.kind === kind &&
									track.readyState === "live" &&
									!track.muted,
							),
					);
					this.update({
						remoteStream: stream,
						status: ready
							? "ready"
							: this.snapshot.status === "waiting"
								? "waiting"
								: "disconnected",
						...(ready ? { error: null } : {}),
					});
				};
				const changed = () => {
					const current = this.snapshot.remoteStream;
					if (
						generation === this.generation &&
						current?.getTracks().includes(detail.track)
					)
						updateRemote(current);
				};
				for (const event of ["ended", "mute", "unmute"])
					detail.track.addEventListener(event, changed);
				this.trackCleanup.push(() => {
					for (const event of ["ended", "mute", "unmute"])
						detail.track.removeEventListener(event, changed);
				});
				updateRemote(remote);
			});
			sdk.on("peerDisconnected", ({ detail }) => {
				if (generation === this.generation && detail.uuid === this.remoteUuid)
					this.clearRemote();
			});
			sdk.on("reconnectFailed", () => {
				if (generation === this.generation)
					this.update({
						status: "disconnected",
						error: "连接恢复失败，请嘉宾重新打开邀请链接。",
					});
			});
			// The SDK mutates its stream and stops the replaced track. Keep the camera
			// used for local preview and recording outside that stream.
			const camera = local.getVideoTracks()[0];
			if (!camera) throw new Error("Host camera is unavailable.");
			this.outboundVideo = camera.clone();
			const outbound = new MediaStream([this.outboundVideo, ...local.getAudioTracks()]);
			await sdk.publish(outbound, { streamID: invite.hostStreamId, room: invite.room });
			if (generation !== this.generation) return;
			let viewing = false;
			const viewGuest = async () => {
				if (
					viewing ||
					!sdk.state.connected ||
					this.remoteUuid ||
					generation !== this.generation
				)
					return;
				viewing = true;
				try {
					await sdk.view(invite.guestStreamId, {
						audio: true,
						video: true,
						downloads: false,
					});
				} catch {
					// Signaling can disappear between the state check and the view request.
				} finally {
					viewing = false;
				}
			};
			this.retry = setInterval(() => {
				void viewGuest();
			}, 3000);
			this.update({ invitationUrl: guestInvitationUrl(invite, host), status: "waiting" });
			void viewGuest();
		} catch (error) {
			if (generation !== this.generation) return;
			const cleanup = this.close();
			this.update({
				status: "error",
				error: error instanceof Error ? error.message : String(error),
			});
			await cleanup;
		}
	}
	async close() {
		++this.generation;
		if (this.retry !== null) clearInterval(this.retry);
		this.retry = null;
		const sdk = this.sdk;
		this.sdk = null;
		this.shareVideo?.removeEventListener("ended", this.onShareEnded);
		this.shareVideo?.stop();
		this.outboundVideo?.stop();
		this.shareVideo = null;
		this.outboundVideo = null;
		for (const cleanup of this.trackCleanup.splice(0)) cleanup();
		this.snapshot.localStream?.getTracks().forEach((t) => t.stop());
		this.snapshot.remoteStream?.getTracks().forEach((t) => t.stop());
		this.remoteUuid = null;
		this.snapshot = idle();
		this.update({});
		await sdk?.disconnect();
	}
}
export const guestSession = new GuestSession();
