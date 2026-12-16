import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../ffmpeg/binary", () => ({
	getFfmpegBinaryPath: () => ffmpegStatic,
	getFfprobeBinaryPath: () => ffprobeStatic.path,
}));
vi.mock("../constants", () => ({ COMPANION_AUDIO_LAYOUTS: [] }));
vi.mock("../state", () => ({
	lastNativeCaptureDiagnostics: null,
	setLastNativeCaptureDiagnostics: vi.fn(),
}));
vi.mock("../utils", () => ({ parseJsonWithByteOrderMark: JSON.parse }));
import { validateRecordedVideo } from "./diagnostics";
import { finishWebmRecording } from "./webmDuration";

const exec = promisify(execFile);
let dir: string;
beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "webcam-validation-"));
});
afterEach(async () => {
	vi.restoreAllMocks();
	await fs.rm(dir, { recursive: true, force: true });
});

it("publishes a decodable live webcam with no duration header without remuxing", async () => {
	const file = path.join(dir, "recording-1-webcam.webm");
	await exec(ffmpegStatic!, [
		"-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		"testsrc=duration=2:size=160x120:rate=15",
		"-c:v",
		"libx264",
		"-pix_fmt",
		"yuv420p",
		"-f",
		"matroska",
		"-live",
		"1",
		file,
	]);
	const before = await fs.readFile(file);
	const disk = await fs.statfs(dir);
	vi.spyOn(fs, "statfs").mockResolvedValue({ ...disk, bavail: 0 });
	await expect(finishWebmRecording(ffmpegStatic!, file)).resolves.toBe(file);
	const result = await validateRecordedVideo(file);
	expect(result.durationSeconds).toBeCloseTo(2, 1);
	expect(result.fileSizeBytes).toBe(before.length);
	expect(await fs.readFile(file)).toEqual(before);
	expect(await fs.readdir(dir)).toEqual([path.basename(file)]);
});

it("still rejects an audio-only file bearing a webcam filename", async () => {
	const file = path.join(dir, "recording-2-webcam.webm");
	await exec(ffmpegStatic!, [
		"-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		"sine=frequency=500:duration=1",
		"-c:a",
		"pcm_s16le",
		"-f",
		"matroska",
		"-live",
		"1",
		file,
	]);
	await expect(validateRecordedVideo(file)).rejects.toThrow();
});

it("still rejects corrupt webcam data", async () => {
	const file = path.join(dir, "recording-3-webcam.webm");
	await fs.writeFile(file, Buffer.alloc(4096));
	await expect(validateRecordedVideo(file)).rejects.toThrow();
});

it.runIf(Boolean(process.env.RECORDLY_WEBCAM_REPRO))(
	"validates the reported source read-only",
	async () => {
		const file = process.env.RECORDLY_WEBCAM_REPRO!;
		const before = await fs.stat(file);
		const result = await validateRecordedVideo(file);
		expect(result.durationSeconds).toBeGreaterThan(3767);
		expect(result.durationSeconds).toBeLessThan(3768);
		expect(await fs.stat(file)).toMatchObject({ size: before.size, mtimeMs: before.mtimeMs });
		console.log("Actual webcam validation", result);
	},
);
