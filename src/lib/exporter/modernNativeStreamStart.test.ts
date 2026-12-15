import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModernExportSession } from "./modernExportSession";
import { startNativeVideoExport } from "./modernNativeStreamStart";
import type { ExportEncodingMode } from "./types";

const configure = vi.fn();
const supported = vi.fn(async (_config: VideoEncoderConfig) => ({ supported: true }));
const start = vi.fn(async () => ({ success: true, sessionId: "export-test" }));

function createSession(encodingMode?: ExportEncodingMode) {
	return new ModernExportSession({
		videoUrl: "file:///recording.mp4",
		width: 2560,
		height: 1440,
		frameRate: 60,
		bitrate: 66_000_000,
		encodingMode,
		wallpaper: "#000000",
		zoomRegions: [],
		showShadow: false,
		shadowIntensity: 0,
		backgroundBlur: 0,
		cropRegion: { x: 0, y: 0, width: 1, height: 1 },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	supported.mockResolvedValue({ supported: true });
	vi.stubGlobal(
		"VideoEncoder",
		class {
			static isConfigSupported = supported;
			configure = configure;
		},
	);
	vi.stubGlobal("window", { electronAPI: { nativeVideoExportStart: start } });
});
afterEach(() => vi.unstubAllGlobals());

it.each([
	["fast", "realtime"],
	["balanced", "realtime"],
	[undefined, "realtime"],
	["quality", "quality"],
] as const)("honors %s mode when starting native H.264 export", async (mode, latencyMode) => {
	const session = createSession(mode);
	expect(await startNativeVideoExport(session, {})).toBe(true);
	expect(configure).toHaveBeenCalledWith(
		expect.objectContaining({
			latencyMode,
			hardwareAcceleration: "prefer-hardware",
			width: 2560,
			height: 1440,
			framerate: 60,
			bitrate: 66_000_000,
			avc: { format: "annexb" },
		}),
	);
	expect(start).toHaveBeenCalledWith(expect.objectContaining({ inputMode: "h264-stream" }));
});

it("tries the alternate hardware mode before falling back to software", async () => {
	supported.mockImplementation(async (config) => ({
		supported: config.latencyMode === "quality",
	}));
	await startNativeVideoExport(createSession("fast"), {});
	expect(configure).toHaveBeenCalledWith(
		expect.objectContaining({
			latencyMode: "quality",
			hardwareAcceleration: "prefer-hardware",
		}),
	);
	expect(supported.mock.calls.map(([config]) => config.hardwareAcceleration)).toEqual([
		"prefer-hardware",
		"prefer-hardware",
	]);
});

it("continues negotiation if a latency mode support check rejects", async () => {
	supported.mockRejectedValueOnce(new Error("Unsupported latency mode"));
	await startNativeVideoExport(createSession("fast"), {});
	expect(configure).toHaveBeenCalledWith(
		expect.objectContaining({
			latencyMode: "quality",
			hardwareAcceleration: "prefer-hardware",
		}),
	);
});

it("falls back to software with the requested mode when hardware is unavailable", async () => {
	supported.mockImplementation(async (config) => ({
		supported: config.hardwareAcceleration === "prefer-software",
	}));
	await startNativeVideoExport(createSession("balanced"), {});
	expect(configure).toHaveBeenCalledWith(
		expect.objectContaining({
			latencyMode: "realtime",
			hardwareAcceleration: "prefer-software",
		}),
	);
});

it("retains cloud quality encoding regardless of local speed selection", async () => {
	const session = createSession("fast");
	session.config.deliveryProfile = "cloud";
	await startNativeVideoExport(session, {});
	expect(configure).toHaveBeenCalledWith(
		expect.objectContaining({
			latencyMode: "quality",
			bitrateMode: "variable",
		}),
	);
});

it("uses rawvideo only after all H.264 configurations are unavailable", async () => {
	supported.mockResolvedValue({ supported: false });
	await startNativeVideoExport(createSession("fast"), {});
	expect(configure).not.toHaveBeenCalled();
	expect(start).toHaveBeenCalledWith(expect.objectContaining({ inputMode: "rawvideo" }));
});

it("does not start an encoder after cancellation during negotiation", async () => {
	const session = createSession("fast");
	supported.mockImplementationOnce(async () => {
		session.cancelled = true;
		return { supported: true };
	});
	expect(await startNativeVideoExport(session, {})).toBe(false);
	expect(start).not.toHaveBeenCalled();
	expect(configure).not.toHaveBeenCalled();
});
