import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestRecorder } from "./GuestRecorder";
import type { GuestSession, GuestSnapshot } from "./GuestSession";

const { stopVideoCapture } = vi.hoisted(() => ({ stopVideoCapture: vi.fn() }));
vi.mock("./clockedGuestVideo", () => ({
	createClockedGuestVideo: (track: MediaStreamTrack) => ({ track, stop: stopVideoCapture }),
}));

const written: { name: string; duration?: number }[] = [];
vi.mock("@/hooks/recordingFileWriter", () => ({
	RecordingFileWriter: class {
		constructor(
			_api: unknown,
			private name: string,
		) {}
		write() {}
		cancel() {}
		async discard() {}
		async finish(duration?: number) {
			written.push({ name: this.name, duration });
			return { success: true, path: this.name };
		}
	},
}));
class FakeStream {
	constructor(private tracks: MediaStreamTrack[]) {}
	getTracks() {
		return this.tracks;
	}
}
class FakeRecorder {
	static isTypeSupported = () => true;
	state = "inactive";
	mimeType: string;
	ondataavailable?: (event: { data: Blob }) => void;
	onstop?: () => void;
	constructor(_stream: unknown, options: { mimeType: string }) {
		this.mimeType = options.mimeType;
	}
	start() {
		this.state = "recording";
	}
	stop() {
		this.state = "inactive";
		this.ondataavailable?.({ data: new Blob(["media"]) });
		this.onstop?.();
	}
}
function fixture() {
	let time = 0;
	const tracks = (suffix: string) =>
		["audio", "video"].map(
			(kind) => ({ kind, id: kind + suffix, readyState: "live" }) as MediaStreamTrack,
		);
	let state = {
		status: "ready",
		remoteStream: new FakeStream(tracks("a")),
	} as unknown as GuestSnapshot;
	let changed = () => {};
	const session = {
		getSnapshot: () => state,
		subscribe: (cb: () => void) => {
			changed = cb;
			return () => {
				changed = () => {};
			};
		},
	} as unknown as GuestSession;
	const error = vi.fn();
	const recorder = new GuestRecorder(session, () => time, {} as never, error, "test");
	return {
		recorder,
		error,
		time: (value: number) => {
			time = value;
		},
		disconnect: () => {
			state = { ...state, status: "disconnected" };
			changed();
		},
		reconnect: () => {
			state = {
				...state,
				status: "ready",
				remoteStream: new FakeStream(tracks("b")) as unknown as MediaStream,
			};
			changed();
		},
	};
}
beforeEach(() => {
	written.length = 0;
	stopVideoCapture.mockClear();
	vi.stubGlobal("MediaStream", FakeStream);
	vi.stubGlobal("MediaRecorder", FakeRecorder);
});
afterEach(() => vi.unstubAllGlobals());
describe("guest recording timeline", () => {
	it("keeps a gap on disconnection and records replacement tracks separately", async () => {
		const f = fixture();
		f.time(10);
		f.recorder.start();
		f.time(100);
		f.disconnect();
		f.time(300);
		f.reconnect();
		f.time(500);
		const segments = await f.recorder.stop();
		expect(segments.map((s) => [s.startMs, s.endMs])).toEqual([
			[10, 100],
			[300, 500],
		]);
		expect(segments[0].videoPath).not.toBe(segments[1].videoPath);
		expect(written.map((s) => s.duration)).toEqual([90, 90, 200, 200]);
		expect(stopVideoCapture).toHaveBeenCalledTimes(2);
		expect(f.error).not.toHaveBeenCalled();
	});
	it("uses the host clock across pause and ignores reconnect until resumed", async () => {
		const f = fixture();
		f.recorder.start();
		f.time(100);
		f.recorder.pause();
		f.disconnect();
		f.reconnect();
		f.recorder.resume();
		f.time(200);
		expect((await f.recorder.stop()).map((s) => [s.startMs, s.endMs])).toEqual([
			[0, 100],
			[100, 200],
		]);
	});
	it("refuses to start without actual guest media readiness", () => {
		const f = fixture();
		f.disconnect();
		expect(() => f.recorder.start()).toThrow("嘉宾尚未连接");
		expect(written).toEqual([]);
	});
	it("does not start new recording segments after stop", async () => {
		const f = fixture();
		f.recorder.start();
		f.time(100);
		await f.recorder.stop();
		f.reconnect();
		expect(written).toHaveLength(2);
	});
});
