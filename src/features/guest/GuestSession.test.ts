import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestSession } from "./GuestSession";

const calls = vi.hoisted(() => ({
	connect: vi.fn(),
	publish: vi.fn(),
	replaceTrack: vi.fn(),
	view: vi.fn(),
	disconnect: vi.fn(),
	connections: new Map<string, Record<string, unknown>>(),
	events: new EventTarget(),
}));

vi.mock("@vdoninja/sdk/browser", () => ({
	default: class {
		state = { connected: true };
		connections = calls.connections;
		connect = calls.connect;
		publish = calls.publish;
		replaceTrack = calls.replaceTrack;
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
	clone() {
		return new Track(this.kind);
	}
}

class Stream {
	constructor(private tracks: Track[]) {}
	getTracks() {
		return this.tracks;
	}
	getVideoTracks() {
		return this.tracks.filter((track) => track.kind === "video");
	}
	getAudioTracks() {
		return this.tracks.filter((track) => track.kind === "audio");
	}
	replace(oldTrack: Track, newTrack: Track) {
		this.tracks = this.tracks.map((track) => (track === oldTrack ? newTrack : track));
		oldTrack.stop();
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	calls.events = new EventTarget();
	calls.connections.clear();
	calls.replaceTrack.mockImplementation(async (oldTrack: Track, newTrack: Track) => {
		const published: Stream = calls.publish.mock.lastCall?.[0];
		published.replace(oldTrack, newTrack);
	});
	vi.stubGlobal("MediaStream", Stream);
	vi.stubGlobal("navigator", {
		mediaDevices: {
			getUserMedia: vi
				.fn()
				.mockResolvedValue(new Stream([new Track("video"), new Track("audio")])),
		},
	});
});

it("keeps the recording camera live and restores it after sharing across a guest reconnect", async () => {
	const session = new GuestSession();
	await session.open();
	const invite = session.getSnapshot().invitationUrl!;
	const guestId = new URL(invite).searchParams.get("push");
	const local = session.getSnapshot().localStream!;
	const camera = local.getVideoTracks()[0];
	const published: Stream = calls.publish.mock.lastCall?.[0];
	const screen = new Track("video");
	const emitGuest = (uuid: string) => {
		for (const kind of ["audio", "video"]) {
			calls.events.dispatchEvent(
				new CustomEvent("track", {
					detail: { uuid, streamID: guestId, track: new Track(kind) },
				}),
			);
		}
	};
	emitGuest("guest");
	await session.startScreenShare(
		async () => new MediaStream([screen as unknown as MediaStreamTrack]),
	);
	expect(published.getVideoTracks()[0]).toBe(screen);
	expect(published.getAudioTracks()[0]).toBe(local.getAudioTracks()[0]);
	expect(camera.readyState).toBe("live");

	calls.events.dispatchEvent(new CustomEvent("peerDisconnected", { detail: { uuid: "guest" } }));
	await vi.advanceTimersByTimeAsync(3000);
	emitGuest("returning-guest");
	expect(session.getSnapshot()).toMatchObject({
		status: "ready",
		screenShare: "on",
		invitationUrl: invite,
	});
	expect(published.getVideoTracks()[0]).toBe(screen);

	screen.stop();
	screen.dispatchEvent(new Event("ended"));
	await vi.waitFor(() => expect(session.getSnapshot().screenShare).toBe("off"));
	expect(published.getVideoTracks()[0].readyState).toBe("live");
	expect(published.getVideoTracks()[0]).not.toBe(camera);
	expect(local.getVideoTracks()[0]).toBe(camera);
	expect(camera.readyState).toBe("live");
	await session.close();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("releases a pending screen capture when the call closes", async () => {
	const session = new GuestSession();
	await session.open();
	const screen = new Track("video");
	const capture = Promise.withResolvers<MediaStream>();
	const starting = session.startScreenShare(() => capture.promise);
	await session.close();
	capture.resolve(new MediaStream([screen as unknown as MediaStreamTrack]));
	await starting;
	expect(screen.readyState).toBe("ended");
	expect(calls.replaceTrack).not.toHaveBeenCalled();
	expect(session.getSnapshot()).toMatchObject({ status: "idle", screenShare: "off" });
});

it("restores the camera when the SDK updates its local stream but leaves a viewer on the screen", async () => {
	const session = new GuestSession();
	await session.open();
	const screen = new Track("video");
	await session.startScreenShare(
		async () => new MediaStream([screen as unknown as MediaStreamTrack]),
	);
	const sender = {
		track: screen,
		replaceTrack: vi.fn(async (track: Track) => {
			sender.track = track;
		}),
	};
	calls.connections.set("viewer", { publisher: { pc: { getSenders: () => [sender] } } });
	// Model the SDK catching a sender replacement error and resolving anyway.
	await session.stopScreenShare();
	const published: Stream = calls.publish.mock.lastCall?.[0];
	expect(sender.track).toBe(published.getVideoTracks()[0]);
	expect(screen.readyState).toBe("ended");
	expect(session.getSnapshot().screenShare).toBe("off");
	await session.close();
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

it("uses the same backup signaling server in the host connection and the guest link", async () => {
	calls.connect.mockRejectedValueOnce(new Event("error"));
	const session = new GuestSession();
	try {
		await session.open();
		const { status, invitationUrl } = session.getSnapshot();
		expect(status).toBe("waiting");
		expect(new URL(invitationUrl ?? "").searchParams.get("wss2")).toBe("wss.socialstream.ninja");
		expect(calls.connect).toHaveBeenCalledTimes(2);
		expect(calls.disconnect).toHaveBeenCalledTimes(1);
		expect(calls.publish).toHaveBeenCalledTimes(1);
	} finally {
		await session.close();
	}
});
