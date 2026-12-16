import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestSession } from "./GuestSession";

const calls = vi.hoisted(() => ({
	publish: vi.fn(),
	view: vi.fn(),
	disconnect: vi.fn(),
	events: new EventTarget(),
}));

vi.mock("@vdoninja/sdk/browser", () => ({
	default: class {
		state = { connected: true };
		connect = vi.fn();
		publish = calls.publish;
		view = calls.view;
		disconnect = calls.disconnect;
		on(name: string, callback: EventListener) {
			calls.events.addEventListener(name, callback);
		}
	},
}));

class Track extends EventTarget {
	muted = false;
	readyState = "live";
	constructor(readonly kind: string) {
		super();
	}
	stop() {
		this.readyState = "ended";
	}
}

class Stream {
	constructor(private tracks: Track[]) {}
	getTracks() {
		return this.tracks;
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	calls.events = new EventTarget();
	vi.stubGlobal("MediaStream", Stream);
	vi.stubGlobal("navigator", {
		mediaDevices: {
			getUserMedia: vi
				.fn()
				.mockResolvedValue(new Stream([new Track("video"), new Track("audio")])),
		},
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("publishes the host and resumes reception from the invited guest after disconnect", async () => {
	const session = new GuestSession();
	await session.open();
	const url = new URL(session.getSnapshot().invitationUrl!);
	const guestId = url.searchParams.get("push");
	expect(calls.publish).toHaveBeenCalledWith(expect.any(Stream), {
		room: url.searchParams.get("room"),
		streamID: url.searchParams.get("view"),
	});
	expect(calls.view).toHaveBeenCalledWith(guestId, {
		audio: true,
		video: true,
		downloads: false,
	});
	const emitTrack = (kind: string, streamID = guestId) =>
		calls.events.dispatchEvent(
			new CustomEvent("track", {
				detail: { uuid: "guest", streamID, track: new Track(kind) },
			}),
		);
	emitTrack("video", "uninvited");
	expect(session.getSnapshot().remoteStream).toBeNull();
	emitTrack("video");
	emitTrack("audio");
	expect(session.getSnapshot().status).toBe("ready");
	calls.events.dispatchEvent(new CustomEvent("peerDisconnected", { detail: { uuid: "guest" } }));
	expect(session.getSnapshot().status).toBe("disconnected");
	expect(session.getSnapshot().remoteStream).toBeNull();
	await vi.advanceTimersByTimeAsync(3000);
	expect(calls.view).toHaveBeenCalledTimes(2);
	await session.close();
	await vi.advanceTimersByTimeAsync(6000);
	expect(calls.view).toHaveBeenCalledTimes(2);
	expect(calls.disconnect).toHaveBeenCalledOnce();
});
