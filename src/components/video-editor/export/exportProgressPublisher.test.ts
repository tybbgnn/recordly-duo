import { describe, expect, it, vi } from "vitest";
import type { ExportProgress } from "@/lib/exporter/types";
import { createExportProgressPublisher } from "./exportProgressPublisher";

function setup() {
	let time = 0;
	const publish = vi.fn();
	const publisher = createExportProgressPublisher(publish, () => time);
	const report = (at: number, patch: Partial<ExportProgress> = {}) => {
		time = at;
		const progress: ExportProgress = {
			currentFrame: at + 1,
			totalFrames: 10000,
			percentage: at / 100,
			estimatedTimeRemaining: 60,
			phase: "extracting",
			...patch,
		};
		publisher.report(progress);
		return progress;
	};
	return { report, publish, reset: publisher.reset };
}

describe("export UI progress publishing", () => {
	it("publishes the first and newest samples at four updates per second", () => {
		const s = setup();
		const first = s.report(0);
		for (let at = 1; at < 250; at++) s.report(at);
		const newest = s.report(250);
		for (let at = 251; at < 500; at++) s.report(at);
		const next = s.report(500);
		expect(s.publish.mock.calls.map(([progress]) => progress)).toEqual([first, newest, next]);
	});

	it("publishes phase and backend transitions without waiting", () => {
		const s = setup();
		s.report(0);
		s.report(1, { phase: "finalizing" });
		s.report(2, { phase: "finalizing", encodeBackend: "ffmpeg" });
		s.report(3, { phase: "finalizing", encodeBackend: "ffmpeg", encoderName: "h264" });
		s.report(4, { phase: "saving" });
		expect(s.publish).toHaveBeenCalledTimes(5);
	});

	it("publishes newly completed video and audio but coalesces repeated completion samples", () => {
		const s = setup();
		s.report(0, { currentFrame: 99, totalFrames: 100 });
		s.report(1, { currentFrame: 100, totalFrames: 100 });
		s.report(2, { currentFrame: 100, totalFrames: 100 });
		s.report(3, { currentFrame: 100, totalFrames: 100, audioProgress: 1 });
		s.report(4, { currentFrame: 100, totalFrames: 100, audioProgress: 1 });
		s.report(5, { currentFrame: 100, totalFrames: 100, audioProgress: 1, percentage: 100 });
		expect(s.publish).toHaveBeenCalledTimes(4);
	});

	it("immediately publishes a retry even when the backend and phase stay the same", () => {
		const s = setup();
		s.report(0, { currentFrame: 100 });
		s.report(1, { currentFrame: 101 });
		s.report(2, { currentFrame: 1 });
		s.reset();
		s.report(3, { currentFrame: 1 });
		expect(s.publish).toHaveBeenCalledTimes(3);
	});

	it("does not stall if the clock moves backwards and owns no delayed work", () => {
		const s = setup();
		s.report(1000, { currentFrame: 1 });
		s.report(0, { currentFrame: 2 });
		expect(s.publish).toHaveBeenCalledTimes(2);
		s.reset();
		expect(s.publish).toHaveBeenCalledTimes(2);
	});
});
