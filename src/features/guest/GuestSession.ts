import VDONinja from "@vdoninja/sdk/browser";
import { createGuestInvitation, guestInvitationUrl, type GuestInvitation } from "./invitation";

export type GuestStatus = "idle" | "connecting" | "waiting" | "ready" | "disconnected" | "error";
export interface GuestSnapshot {
	status: GuestStatus;
	invitationUrl: string | null;
	localStream: MediaStream | null;
	remoteStream: MediaStream | null;
	error: string | null;
}
const idle = (): GuestSnapshot => ({
	status: "idle",
	invitationUrl: null,
	localStream: null,
	remoteStream: null,
	error: null,
});

/** One guest connection, owned by the recording window. Media recorders borrow its tracks. */
export class GuestSession {
	private snapshot: GuestSnapshot = idle();
	private listeners = new Set<() => void>();
	private sdk: VDONinja | null = null;
	private discovery: { stop(): void } | null = null;
	private generation = 0;
	private remoteUuid: string | null = null;
	private invitation: GuestInvitation | null = null;
	private trackCleanup: Array<() => void> = [];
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
	async open(cameraId?: string, microphoneId?: string) {
		await this.close();
		const generation = ++this.generation;
		this.invitation = createGuestInvitation();
		const invite = this.invitation;
		this.update({ status: "connecting" });
		try {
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
			const sdk = new VDONinja({
				salt: "vdo.ninja",
				password: invite.password,
				host: "wss://wss.vdo.ninja",
				autoRecover: true,
			});
			this.sdk = sdk;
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
				const refresh = () => {
					if (generation !== this.generation || this.snapshot.remoteStream !== remote)
						return;
					const ready = ["audio", "video"].every((kind) =>
						remote
							.getTracks()
							.some((t) => t.kind === kind && t.readyState === "live" && !t.muted),
					);
					this.update({ status: ready ? "ready" : "disconnected" });
				};
				// Refresh against the latest stream so old audio callbacks also see replaced video tracks.
				const changed = () => {
					const current = this.snapshot.remoteStream;
					if (
						generation !== this.generation ||
						!current?.getTracks().includes(detail.track)
					)
						return;
					const ready = ["audio", "video"].every((kind) =>
						current
							.getTracks()
							.some((t) => t.kind === kind && t.readyState === "live" && !t.muted),
					);
					this.update({ status: ready ? "ready" : "disconnected" });
				};
				for (const event of ["ended", "mute", "unmute"])
					detail.track.addEventListener(event, changed);
				this.trackCleanup.push(() => {
					for (const event of ["ended", "mute", "unmute"])
						detail.track.removeEventListener(event, changed);
				});
				this.update({ remoteStream: remote });
				refresh();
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
			await sdk.connect();
			if (generation !== this.generation) return;
			await sdk.publish(local, { streamID: invite.hostStreamId, room: invite.room });
			if (generation !== this.generation) return;
			this.discovery = await sdk.autoConnect({
				room: invite.room,
				streamID: invite.hostStreamId,
				mode: "full",
				filter: invite.guestStreamId,
				view: { audio: true, video: true },
			});
			if (generation !== this.generation) {
				this.discovery.stop();
				return;
			}
			this.update({
				invitationUrl: guestInvitationUrl(invite),
				...(this.snapshot.status === "ready" ? {} : { status: "waiting" as const }),
			});
		} catch (error) {
			if (generation !== this.generation) return;
			await this.close();
			this.update({
				status: "error",
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	async close() {
		++this.generation;
		this.discovery?.stop();
		this.discovery = null;
		const sdk = this.sdk;
		this.sdk = null;
		for (const cleanup of this.trackCleanup.splice(0)) cleanup();
		this.snapshot.localStream?.getTracks().forEach((t) => t.stop());
		this.snapshot.remoteStream?.getTracks().forEach((t) => t.stop());
		this.remoteUuid = null;
		this.invitation = null;
		this.snapshot = idle();
		this.update({});
		await sdk?.disconnect();
	}
}
export const guestSession = new GuestSession();
