import { RecordingFileWriter } from "@/hooks/recordingFileWriter";
import type { GuestSegment } from "@/types/guestRecording";
import { createClockedGuestVideo } from "./clockedGuestVideo";
import type { GuestSession } from "./GuestSession";

interface Capture {
	video: MediaRecorder;
	audio: MediaRecorder;
	finish: Promise<GuestSegment>;
	stop(): void;
}

/** Captures replacement streams in separate files; timeline time excludes host pauses. */
export class GuestRecorder {
	private capture: Capture | null = null;
	private unsubscribe: (() => void) | null = null;
	private pending: Promise<GuestSegment>[] = [];
	private paused = false;
	private active = false;
	private signature = "";
	private sequence = 0;
	constructor(
		private session: GuestSession,
		private clock: () => number,
		private api: ConstructorParameters<typeof RecordingFileWriter>[0],
		private reportError: (message: string) => void,
		private prefix = `recording-${Date.now()}-guest`,
	) {}
	start() {
		if (this.active) throw new Error("Guest recording is already active.");
		if (this.session.getSnapshot().status !== "ready")
			throw new Error("嘉宾尚未连接，请等待音视频就绪。");
		this.active = true;
		this.unsubscribe = this.session.subscribe(() => this.refresh());
		this.refresh(true);
	}
	private endSegment() {
		const capture = this.capture;
		this.capture = null;
		this.signature = "";
		capture?.stop();
	}
	private refresh(throwOnFailure = false) {
		if (!this.active) return;
		const state = this.session.getSnapshot();
		const tracks = state.remoteStream?.getTracks().filter((t) => t.readyState === "live") ?? [];
		const signature = tracks
			.map((t) => t.id)
			.sort()
			.join(":");
		if (this.paused || state.status !== "ready") {
			this.endSegment();
			return;
		}
		if (signature === this.signature && this.capture) return;
		this.endSegment();
		const videoTrack = tracks.find((t) => t.kind === "video");
		const audioTrack = tracks.find((t) => t.kind === "audio");
		if (!videoTrack || !audioTrack) return;
		try {
			this.capture = this.beginSegment(videoTrack, audioTrack);
			this.signature = signature;
			this.pending.push(this.capture.finish);
			// Report a failed segment while preserving the successful segments.
			void this.capture.finish.catch((error) => this.reportError(String(error)));
		} catch (error) {
			this.active = false;
			this.unsubscribe?.();
			this.unsubscribe = null;
			if (throwOnFailure) throw error;
			this.reportError(String(error));
		}
	}
	private beginSegment(videoTrack: MediaStreamTrack, audioTrack: MediaStreamTrack): Capture {
		const choose = (types: string[]) => {
			const type = types.find((t) => MediaRecorder.isTypeSupported(t));
			if (!type) throw new Error("当前环境无法录制嘉宾媒体。");
			return type;
		};
		const videoMime = choose(["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]);
		const audioMime = choose(["audio/webm;codecs=opus", "audio/webm"]);
		const startMs = this.clock();
		let endMs = startMs;
		const index = this.sequence++;
		const audio = new MediaRecorder(new MediaStream([audioTrack]), { mimeType: audioMime });
		const videoCapture = createClockedGuestVideo(videoTrack, (error) => {
			videoInputFailed = true;
			this.reportError(String(error));
			stop();
		});
		let video: MediaRecorder;
		try {
			video = new MediaRecorder(new MediaStream([videoCapture.track]), {
				mimeType: videoMime,
				videoBitsPerSecond: 8_000_000,
			});
		} catch (error) {
			videoCapture.stop();
			throw error;
		}
		let videoInputFailed = false;
		let stopped = false;
		const stop = () => {
			if (stopped) return;
			stopped = true;
			endMs = this.clock();
			for (const recorder of [video, audio])
				if (recorder.state !== "inactive") recorder.stop();
			videoCapture.stop();
		};
		const startupFailures: Array<(error: unknown) => void> = [];
		const record = (recorder: MediaRecorder, kind: string) =>
			new Promise<string>((resolve, reject) => {
				const writer = new RecordingFileWriter(
					this.api,
					`${this.prefix}-${index}-${kind}.webm`,
					recorder.mimeType,
					(message) => {
						this.reportError(message);
						stop();
					},
				);
				startupFailures.push((error) => {
					reject(error);
					writer.cancel();
					void writer.discard().catch((failure) => this.reportError(String(failure)));
				});
				let failed = false;
				recorder.ondataavailable = (event) => writer.write(event.data);
				recorder.onerror = () => {
					failed = true;
					stop();
				};
				recorder.onstop = async () => {
					stop();
					try {
						const result = await writer.finish(Math.max(0, endMs - startMs));
						if (failed || videoInputFailed || !result.success || !result.path)
							throw new Error(
								result.message ||
									result.error ||
									"嘉宾录制不完整，已保留可恢复素材。",
							);
						resolve(result.path);
					} catch (error) {
						reject(error);
					}
				};
			});
		const videoResult = record(video, "video");
		const audioResult = record(audio, "audio");
		const finish = Promise.all([videoResult, audioResult]).then(([videoPath, audioPath]) => ({
			startMs,
			endMs,
			videoPath,
			audioPath,
		}));
		try {
			video.start(250);
			audio.start(250);
		} catch (error) {
			void finish.catch(() => undefined);
			for (const fail of startupFailures) fail(error);
			stop();
			throw error;
		}
		return { video, audio, finish, stop };
	}
	pause() {
		this.paused = true;
		this.endSegment();
	}
	resume() {
		this.paused = false;
		this.refresh();
	}
	async stop(): Promise<GuestSegment[]> {
		this.active = false;
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.endSegment();
		const outcomes = await Promise.allSettled(this.pending);
		const results = outcomes.flatMap((outcome) =>
			outcome.status === "fulfilled" ? [outcome.value] : [],
		);
		return results
			.filter((segment) => segment.endMs > segment.startMs)
			.sort((a, b) => a.startMs - b.startMs);
	}
}
