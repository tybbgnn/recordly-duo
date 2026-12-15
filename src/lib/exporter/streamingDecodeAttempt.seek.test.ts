import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeVideoStreamAttempt } from "./streamingDecodeAttempt";
import type { StreamingDecodeContext } from "./streamingDecodeTypes";
import type { VideoSegment } from "./videoTimelineSegments";

async function decodeRun({
	segments,
	mediaStart = 0,
	streamDelay = 0,
	fullPrefix = false,
	frameTimes,
}: {
	segments: VideoSegment[];
	mediaStart?: number;
	streamDelay?: number;
	fullPrefix?: boolean;
	frameTimes?: number[];
}) {
	const duration = 130;
	const sourceTimes = frameTimes ?? Array.from({ length: duration * 30 }, (_, i) => i / 30);
	let decodedChunks = 0;
	const closedFrames: ReturnType<typeof vi.fn>[] = [];
	const read = vi.fn((_type: string, start: number) => {
		const keyframe = Math.floor(Math.max(0, start - mediaStart - streamDelay));
		const selected = sourceTimes.filter((time) => time >= keyframe);
		let index = 0;
		return new ReadableStream<EncodedVideoChunk>({
			pull(controller) {
				if (index === selected.length) return controller.close();
				controller.enqueue({
					timestamp: Math.round(
						(mediaStart + streamDelay + selected[index++]) * 1_000_000,
					),
				} as EncodedVideoChunk);
			},
		});
	});
	vi.stubGlobal(
		"VideoDecoder",
		class {
			state = "unconfigured";
			decodeQueueSize = 0;
			constructor(private callbacks: { output(frame: VideoFrame): void }) {}
			configure() {
				this.state = "configured";
			}
			decode(chunk: EncodedVideoChunk) {
				decodedChunks++;
				const close = vi.fn();
				closedFrames.push(close);
				this.callbacks.output({
					timestamp: chunk.timestamp,
					close,
				} as unknown as VideoFrame);
			}
			async flush() {}
			close() {
				this.state = "closed";
			}
		},
	);
	const context = {
		demuxer: { getDecoderConfig: async () => ({ codec: "avc1.640034" }), read },
		decoder: null,
		cancelled: false,
		metadata: {
			width: 1920,
			height: 1080,
			duration,
			frameRate: 30,
			codec: "avc1.640034",
			hasAudio: false,
			mediaStartTime: mediaStart,
			streamStartTime: mediaStart + streamDelay,
			streamDuration: duration,
		},
		pendingFrames: [],
		maxDecodeQueue: 12,
		maxPendingFrames: 32,
	} as unknown as StreamingDecodeContext;
	const output: Array<{ decoded: number; source: number; output: number }> = [];
	await decodeVideoStreamAttempt(
		context,
		60,
		undefined,
		undefined,
		async (frame, timestamp, source) => {
			output.push({ decoded: frame.timestamp, source, output: timestamp });
		},
		segments,
		fullPrefix ? { startSec: 0, endSec: duration } : undefined,
	);
	for (const close of closedFrames) expect(close).toHaveBeenCalledTimes(1);
	return { output, decodedChunks, read };
}

afterEach(() => vi.unstubAllGlobals());

describe("selected source run seeking", () => {
	it.each([
		{ mediaStart: 0, streamDelay: 0 },
		{ mediaStart: 5, streamDelay: 0.25 },
	])("skips a long discarded prefix without changing CFR frames or PTS ($mediaStart/$streamDelay)", async (timing) => {
		const segments = [
			{ startSec: 120.04, endSec: 120.24, speed: 2, outputStartSec: 2, outputEndSec: 2.1 },
			{ startSec: 121.02, endSec: 121.22, speed: 1, outputStartSec: 2.5, outputEndSec: 2.7 },
		];
		const old = await decodeRun({ segments, ...timing, fullPrefix: true });
		const optimized = await decodeRun({ segments, ...timing });
		expect(optimized.output).toEqual(old.output);
		expect(optimized.output).toHaveLength(18);
		expect(optimized.output[0].output).toBeCloseTo(2_000_000);
		expect(optimized.output.at(-1)!.source).toBeCloseTo(121_203.33333333333);
		expect(old.decodedChunks).toBeGreaterThan(3500);
		expect(optimized.decodedChunks).toBeLessThan(150);
		expect(optimized.read.mock.calls[0][1]).toBeCloseTo(timing.mediaStart + 119.04);
	});

	it("keeps the following frame available for a sparse cut with only pre-roll", async () => {
		const options = {
			segments: [{ startSec: 120.125, endSec: 120.25, speed: 1 }],
			frameTimes: [0, 119, 120, 125, 129],
		};
		const old = await decodeRun({ ...options, fullPrefix: true });
		const optimized = await decodeRun(options);
		expect(optimized.output).toEqual(old.output);
		expect(optimized.output).toHaveLength(8);
		expect(optimized.output.every((frame) => frame.decoded === 120_000_000)).toBe(true);
	});

	it("retains the original read origin for an untrimmed run", async () => {
		const result = await decodeRun({
			segments: [{ startSec: 0, endSec: 0.1, speed: 1 }],
			mediaStart: 5,
		});
		expect(result.read.mock.calls[0][1]).toBe(0);
		expect(result.output).toHaveLength(6);
	});

	it("does not decode an empty source run", async () => {
		const result = await decodeRun({ segments: [] });
		expect(result.decodedChunks).toBe(0);
		expect(result.output).toEqual([]);
	});
});
