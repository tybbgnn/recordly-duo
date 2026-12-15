import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	timestamps: [] as number[],
	mediaStart: 0,
	streamStart: 0,
	duration: 4000,
	configureError: null as Error | null,
	reads: [] as number[],
	decoded: [] as number[],
}));

vi.mock("./localMediaSource", () => ({
	resolveMediaResourceUrl: async (url: string) => url,
	createFallbackDemuxerSource: async (url: string) => url,
}));
vi.mock("./streamingDecoder", async () => {
	const actual = await import("./streamingDecoderSupport");
	return { getDecodedFrameTimelineOffsetUs: actual.getDecodedFrameTimelineOffsetUs };
});
vi.mock("web-demuxer", () => ({
	WebDemuxer: class {
		load = async () => {};
		getMediaInfo = async () => ({
			duration: state.duration,
			start_time: state.mediaStart,
			streams: [
				{
					codec_type_string: "video",
					codec_string: "avc1.42001f",
					width: 640,
					height: 480,
					start_time: state.streamStart,
					duration: state.duration,
				},
			],
		});
		getDecoderConfig = async () => ({ codec: "avc1.42001f" });
		read(_type: string, start: number) {
			state.reads.push(start);
			// A keyframe each second models the demuxer's backward-keyframe seek.
			const keyframe = Math.floor(start) * 1_000_000;
			const chunks = state.timestamps.filter((time) => time >= keyframe);
			return new ReadableStream({
				pull(controller) {
					const timestamp = chunks.shift();
					if (timestamp === undefined) controller.close();
					else controller.enqueue({ timestamp });
				},
			});
		}
		destroy() {}
	},
}));

import { ForwardFrameSource } from "./forwardFrameSource";

class TestFrame {
	timestamp: number;
	closed = false;
	constructor(source: number | TestFrame, options?: { timestamp: number }) {
		this.timestamp =
			options?.timestamp ?? (typeof source === "number" ? source : source.timestamp);
	}
	close() {
		this.closed = true;
	}
}

const sources: ForwardFrameSource[] = [];
async function createSource() {
	const source = new ForwardFrameSource();
	sources.push(source);
	await source.initialize("file:///camera.mp4");
	return source;
}

beforeEach(() => {
	state.timestamps = [0, 1_000_000, 2_000_000];
	state.mediaStart = 0;
	state.streamStart = 0;
	state.duration = 4000;
	state.configureError = null;
	state.reads = [];
	state.decoded = [];
	vi.stubGlobal("window", { location: { href: "http://localhost/" } });
	vi.stubGlobal("VideoFrame", TestFrame);
	vi.stubGlobal(
		"VideoDecoder",
		class {
			state = "unconfigured";
			decodeQueueSize = 0;
			constructor(private callbacks: { output(frame: TestFrame): void }) {}
			configure() {
				if (state.configureError) throw state.configureError;
				this.state = "configured";
			}
			decode(chunk: { timestamp: number }) {
				state.decoded.push(chunk.timestamp);
				this.callbacks.output(new TestFrame(chunk.timestamp));
			}
			async flush() {}
			close() {
				this.state = "closed";
			}
		},
	);
});
afterEach(async () => {
	await Promise.all(sources.splice(0).map((source) => source.destroy()));
	vi.unstubAllGlobals();
});

describe("ForwardFrameSource initial seek", () => {
	it("configures eagerly but reads no frames until requested", async () => {
		await createSource();
		expect(state.reads).toEqual([]);
		expect(state.decoded).toEqual([]);
	});

	it("seeks near a late trim and returns the nearest preceding frame", async () => {
		state.timestamps = [
			0, 1_000_000, 2_147_000_000, 2_147_990_000, 2_148_030_000, 2_148_060_000,
		];
		const source = await createSource();
		const frame = await source.getFrameAtTime(2148);
		expect(state.reads).toEqual([2147]);
		expect(state.decoded).not.toContain(0);
		expect(state.decoded).not.toContain(1_000_000);
		expect(frame?.timestamp).toBe(2_147_990_000);
		frame?.close();
		const next = await source.getFrameAtTime(2148.03);
		expect(next?.timestamp).toBe(2_148_030_000);
		expect(state.reads).toHaveLength(1);
		next?.close();
	});

	it("keeps PTS offset for a nonzero media origin", async () => {
		state.mediaStart = 5;
		state.streamStart = 7;
		state.timestamps = [7_000_000, 104_000_000, 104_990_000, 105_030_000];
		const source = await createSource();
		const frame = await source.getFrameAtTime(100);
		expect(state.reads).toEqual([104]);
		expect(frame?.timestamp).toBe(104_990_000);
		frame?.close();
	});

	it("keeps the original zero read start for an untrimmed nonzero media origin", async () => {
		state.mediaStart = 5;
		state.streamStart = 7;
		state.timestamps = [7_000_000, 7_040_000];
		const source = await createSource();
		const frame = await source.getFrameAtTime(0);
		expect(state.reads).toEqual([0]);
		expect(frame?.timestamp).toBe(7_000_000);
		frame?.close();
	});

	it("holds the first frame before a delayed video stream starts", async () => {
		state.streamStart = 5;
		state.timestamps = [5_000_000, 5_040_000];
		const source = await createSource();
		const frame = await source.getFrameAtTime(2);
		expect(frame?.timestamp).toBe(5_000_000);
		frame?.close();
	});

	it("retains frame zero and midpoint selection for an untrimmed export", async () => {
		state.timestamps = [0, 40_000, 80_000];
		const source = await createSource();
		for (const [time, expected] of [
			[0, 0],
			[0.02, 0],
			[0.021, 40_000],
		]) {
			const frame = await source.getFrameAtTime(time);
			expect(frame?.timestamp).toBe(expected);
			frame?.close();
		}
		expect(state.reads).toEqual([0]);
	});

	it("reports absolute duration after seeking near EOF", async () => {
		state.duration = 100;
		state.timestamps = [98_000_000, 99_000_000, 99_500_000];
		const source = await createSource();
		const frame = await source.getFrameAtTime(100);
		expect(frame?.timestamp).toBe(99_500_000);
		expect(source.getResolvedDurationSec()).toBe(100);
		frame?.close();
	});

	it("does not start reading after cancellation", async () => {
		const source = await createSource();
		source.cancel();
		expect(await source.getFrameAtTime(2000)).toBeNull();
		expect(state.reads).toEqual([]);
	});

	it("rejects simultaneous requests without corrupting the first one", async () => {
		const source = await createSource();
		const first = source.getFrameAtTime(0);
		await expect(source.getFrameAtTime(1)).rejects.toThrow("Concurrent");
		const frame = await first;
		expect(frame?.timestamp).toBe(0);
		frame?.close();
	});

	it("still rejects backward timeline access", async () => {
		const source = await createSource();
		const frame = await source.getFrameAtTime(1);
		frame?.close();
		await expect(source.getFrameAtTime(0)).rejects.toThrow("increasing timestamps");
	});

	it("still surfaces decoder configuration failure during initialize", async () => {
		state.configureError = new Error("unsupported codec");
		await expect(createSource()).rejects.toThrow("unsupported codec");
		expect(state.reads).toEqual([]);
	});
});
