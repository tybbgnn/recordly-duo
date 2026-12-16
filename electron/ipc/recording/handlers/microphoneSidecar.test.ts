import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ipcMain } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ exec: vi.fn(), diagnostics: vi.fn(), keep: false }));
vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock("node:child_process", () => ({ execFile: mocks.exec }));
vi.mock("../../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "/ffmpeg" }));
vi.mock("../audioFilters", () => ({
	getBrowserMicSidecarFilters: () => [],
	shouldKeepRecordingAudioSidecars: () => mocks.keep,
}));
vi.mock("../diagnostics", () => ({
	summarizeMicrophoneChunkTiming: () => null,
	writeRecordingDiagnosticsSnapshot: mocks.diagnostics,
}));
import { registerMicrophoneSidecar } from "./microphoneSidecar";
let dir: string;
let invoke: Parameters<typeof ipcMain.handle>[1];
const event = {} as Electron.IpcMainInvokeEvent;
const data = () => new TextEncoder().encode("original-opus-audio").buffer;
beforeEach(async () => {
	vi.clearAllMocks();
	mocks.keep = false;
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-mic-preserve-"));
	mocks.diagnostics.mockResolvedValue(undefined);
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	registerMicrophoneSidecar();
	invoke = new Map(vi.mocked(ipcMain.handle).mock.calls).get("store-microphone-sidecar")!;
});
afterEach(async () => {
	vi.restoreAllMocks();
	await fs.rm(dir, { recursive: true, force: true });
});
it("keeps playable raw audio and its offset if WAV conversion fails", async () => {
	mocks.exec.mockImplementation((_file, args, _options, callback) => {
		fs.writeFile(args.at(-1), "partial-wav").then(() =>
			callback(new Error("No space left on device")),
		);
	});
	const video = path.join(dir, "recording.mp4");
	const audio = path.join(dir, "recording.mic.webm");
	await expect(
		invoke(event, data(), video, { startDelayMs: 275, browserMicrophoneProfile: "raw" }),
	).resolves.toMatchObject({ success: true, path: audio });
	expect(await fs.readFile(audio, "utf8")).toBe("original-opus-audio");
	expect(JSON.parse(await fs.readFile(audio + ".json", "utf8"))).toMatchObject({
		startDelayMs: 275,
		browserMicrophoneProfile: "raw",
	});
	expect(await fs.readdir(dir)).not.toContain("recording.mic.wav.tmp");
	expect(mocks.diagnostics).toHaveBeenCalledWith(
		video,
		expect.objectContaining({
			microphonePath: audio,
			error: expect.stringContaining("No space left on device"),
		}),
	);
});
it("publishes WAV and removes raw fallback only after conversion succeeds", async () => {
	mocks.exec.mockImplementation((_file, args, _options, callback) => {
		fs.writeFile(args.at(-1), "converted-wav").then(() => callback(null, "", ""));
	});
	const video = path.join(dir, "recording.mp4");
	const audio = path.join(dir, "recording.mic.wav");
	await expect(invoke(event, data(), video, { startDelayMs: 10 })).resolves.toMatchObject({
		success: true,
		path: audio,
	});
	expect(await fs.readFile(audio, "utf8")).toBe("converted-wav");
	expect(await fs.readdir(dir)).not.toContain("recording.mic.webm");
	expect(JSON.parse(await fs.readFile(audio + ".json", "utf8"))).toMatchObject({
		startDelayMs: 10,
	});
});

it("preserves decodable Opus bytes when real recorded audio cannot be converted", async () => {
	const childProcess =
		await vi.importActual<typeof import("node:child_process")>("node:child_process");
	const { promisify } = await import("node:util");
	const { default: ffmpeg } = await import("ffmpeg-static");
	const run = promisify(childProcess.execFile);
	const fixture = path.join(dir, "input.webm");
	await run(ffmpeg!, [
		"-y",
		"-f",
		"lavfi",
		"-i",
		"sine=frequency=440:duration=0.25",
		"-c:a",
		"opus",
		"-strict",
		"-2",
		fixture,
	]);
	const bytes = await fs.readFile(fixture);
	mocks.exec.mockImplementation((_file, _args, _options, callback) =>
		callback(new Error("conversion interrupted")),
	);
	const result = await invoke(
		event,
		Uint8Array.from(bytes).buffer,
		path.join(dir, "recording.mp4"),
		{ startDelayMs: 42 },
	);
	expect(result.success).toBe(true);
	expect(await fs.readFile(result.path)).toEqual(bytes);
	await expect(
		run(ffmpeg!, ["-v", "error", "-i", result.path, "-map", "0:a:0", "-f", "null", "-"]),
	).resolves.toBeDefined();
});
