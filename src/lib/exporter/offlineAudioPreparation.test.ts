import { describe, expect, it, vi } from "vitest";
import type { AudioRegion, ClipRegion } from "@/components/video-editor/types";
import { OfflineAudioProcessor } from "./offlineAudioProcessor";

const buffer = { duration: 120, numberOfChannels: 2 } as AudioBuffer;
class PreparationHarness extends OfflineAudioProcessor {
	prepare = this.prepareOfflineRender.bind(this);
	schedule = this.scheduleRegionForChunk.bind(this);
	protected decodeAudioFromUrl = vi.fn(async (_url: string) => buffer);
	protected getMediaDurationSec = vi.fn(async () => 120);
	get decodedUrls() {
		return this.decodeAudioFromUrl.mock.calls.map(([url]) => url);
	}
}

function region(
	id: string,
	startMs: number,
	endMs: number,
	extra: Partial<AudioRegion> = {},
): AudioRegion {
	return { id, startMs, endMs, audioPath: "/tmp/guest.webm", volume: 1, ...extra };
}
function prepare(
	processor: PreparationHarness,
	regions: AudioRegion[],
	clips?: ClipRegion[],
	paths: string[] = [],
) {
	return processor.prepare(
		"/tmp/screen.mp4",
		[],
		[],
		regions,
		paths,
		undefined,
		undefined,
		clips,
	);
}

function schedulingContext() {
	const starts: unknown[][] = [];
	const gains: Array<{ value: number }> = [];
	const context = {
		destination: {},
		createGain() {
			const gain = { value: 1 };
			gains.push(gain);
			return { gain, connect: vi.fn() };
		},
		createBufferSource() {
			return {
				playbackRate: { value: 1 },
				connect: vi.fn(),
				start: (...args: unknown[]) => starts.push(args),
			};
		},
	} as unknown as OfflineAudioContext;
	return { context, starts, gains };
}

describe("offline audio source reuse", () => {
	it("decodes a reused recording once while retaining each overlay's gain and source offset", async () => {
		const processor = new PreparationHarness();
		const regions = [
			region("quiet", 0, 1000, { volume: 0.25, sourceOffsetMs: 4000 }),
			region("loud", 1000, 2000, { volume: 0.8, sourceOffsetMs: 9000 }),
		];
		const clips = [{ id: "clip", startMs: 0, endMs: 2000, speed: 1 }];
		const prepared = await prepare(processor, regions, clips);
		expect(processor.decodedUrls).toEqual(["/tmp/screen.mp4", "/tmp/guest.webm"]);
		expect(prepared.regionEntries.map((entry) => entry.region)).toEqual(regions);
		expect(prepared.regionEntries[0].buffer).toBe(prepared.regionEntries[1].buffer);
		const { context, starts, gains } = schedulingContext();
		for (const entry of prepared.regionEntries) {
			processor.schedule(context, entry.buffer, entry.region, prepared.slices, 0, 2, true);
		}
		expect(starts).toEqual([
			[0, 4, 1],
			[1, 9, 1],
		]);
		expect(gains.map((gain) => gain.value)).toEqual([0.25, 0.8]);
	});

	it("does not retain decoded media between preparations", async () => {
		const processor = new PreparationHarness();
		const regions = [region("a", 0, 1000), region("b", 1000, 2000)];
		await prepare(processor, regions);
		await prepare(processor, regions);
		expect(processor.decodedUrls).toEqual([
			"/tmp/screen.mp4",
			"/tmp/guest.webm",
			"/tmp/screen.mp4",
			"/tmp/guest.webm",
		]);
	});

	it("shares a sidecar buffer with an overlay without merging their timeline entries", async () => {
		const processor = new PreparationHarness();
		const path = "/tmp/screen.mic.wav";
		const prepared = await prepare(
			processor,
			[region("overlay", 1000, 2000, { audioPath: path, volume: 0.3 })],
			undefined,
			[path],
		);
		expect(processor.decodedUrls).toEqual(["/tmp/screen.mp4", path]);
		expect(prepared.companionEntries).toHaveLength(1);
		expect(prepared.regionEntries).toHaveLength(1);
		expect(prepared.regionEntries[0].buffer).toBe(prepared.companionEntries[0].buffer);
		expect(prepared.regionEntries[0].region.volume).toBe(0.3);
		expect(prepared.outputDurationMs).toBe(120000);
	});

	it("decodes only guest sources intersecting selected clips, including partial overlap", async () => {
		const processor = new PreparationHarness();
		const regions = [
			region("before", 0, 1000, {
				audioPath: "/tmp/before.webm",
				guestSourceRange: { startMs: 0, endMs: 1000 },
			}),
			region("overlap", 1500, 2500, { guestSourceRange: { startMs: 1500, endMs: 2500 } }),
			region("after", 3000, 4000, {
				audioPath: "/tmp/after.webm",
				guestSourceRange: { startMs: 3000, endMs: 4000 },
			}),
		];
		const prepared = await prepare(processor, regions, [
			{ id: "cut", startMs: 0, endMs: 1000, sourceStartMs: 2000, speed: 1 },
		]);
		expect(processor.decodedUrls).toEqual(["/tmp/screen.mp4", "/tmp/guest.webm"]);
		expect(prepared.regionEntries[0].region).toMatchObject({
			startMs: 0,
			endMs: 500,
			sourceOffsetMs: 500,
		});
		expect(prepared.outputDurationMs).toBe(1000);
	});

	it("preserves non-guest overlays that extend beyond the video timeline", async () => {
		const processor = new PreparationHarness();
		const prepared = await prepare(
			processor,
			[region("tail", 2000, 5000)],
			[{ id: "clip", startMs: 0, endMs: 2000, speed: 1 }],
		);
		expect(processor.decodedUrls).toContain("/tmp/guest.webm");
		expect(prepared.regionEntries).toHaveLength(1);
		expect(prepared.outputDurationMs).toBe(5000);
	});
});
