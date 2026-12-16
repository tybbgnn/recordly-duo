import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { ipcMain } from "electron";
import { getFfmpegBinaryPath } from "../../ffmpeg/binary";
import { getBrowserMicSidecarFilters, shouldKeepRecordingAudioSidecars } from "../audioFilters";
import { summarizeMicrophoneChunkTiming, writeRecordingDiagnosticsSnapshot } from "../diagnostics";
import {
	isRecord,
	pickAudioInputDevices,
	pickMicrophoneChunkEvents,
	pickMicrophonePauseIntervals,
	pickPrimitiveRecord,
} from "./microphoneMetadata";

const execFileAsync = promisify(execFile);

export function registerMicrophoneSidecar() {
	ipcMain.handle(
		"store-microphone-sidecar",
		async (
			_,
			audioData: ArrayBuffer,
			videoPath: string,
			options?: {
				startDelayMs?: number;
				browserMicrophoneProfile?: string;
				requestedBrowserMicrophoneProfile?: string | null;
				requestedConstraints?: unknown;
				mediaTrackSettings?: Record<string, boolean | number | string>;
				audioInputDevices?: unknown;
				mediaRecorder?: unknown;
				chunkEvents?: unknown;
				pauseIntervals?: unknown;
			},
		) => {
			const baseName = videoPath.replace(/\.[^.]+$/, "");
			let sidecarPath = `${baseName}.mic.wav`;
			const tempSidecarPath = `${sidecarPath}.tmp`;
			const sourceWebmPath = `${baseName}.mic.source.webm`;
			const fallbackPath = `${baseName}.mic.webm`;
			const tempWebmPath = `${sourceWebmPath}.tmp`;
			let conversionError: string | undefined;

			try {
				await fs.writeFile(tempWebmPath, Buffer.from(audioData));
				await fs.rename(tempWebmPath, fallbackPath);
				try {
					await execFileAsync(
						getFfmpegBinaryPath(),
						[
							"-y",
							"-hide_banner",
							"-nostdin",
							"-nostats",
							"-i",
							fallbackPath,
							"-vn",
							"-ac",
							"1",
							"-ar",
							"48000",
							"-af",
							[
								...getBrowserMicSidecarFilters(options?.browserMicrophoneProfile),
								"aresample=async=1:first_pts=0",
							].join(","),
							"-c:a",
							"pcm_s16le",
							"-f",
							"wav",
							tempSidecarPath,
						],
						{ timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
					);
					await fs.rename(tempSidecarPath, sidecarPath);
				} catch (error) {
					conversionError = String(error);
					sidecarPath = fallbackPath;
					await fs.rm(tempSidecarPath, { force: true }).catch(() => undefined);
					console.warn("Microphone WAV conversion failed; using recorded WebM:", error);
				}
				if (!conversionError) {
					if (shouldKeepRecordingAudioSidecars()) {
						await fs.rename(fallbackPath, sourceWebmPath).catch(console.warn);
					} else {
						await fs.rm(fallbackPath, { force: true }).catch(console.warn);
					}
				}
				const startDelayMs = options?.startDelayMs;
				const mediaTrackSettings = pickPrimitiveRecord(options?.mediaTrackSettings);
				const audioInputDevices = pickAudioInputDevices(options?.audioInputDevices);
				const mediaRecorder = isRecord(options?.mediaRecorder)
					? {
							...(typeof options.mediaRecorder.mimeType === "string"
								? { mimeType: options.mediaRecorder.mimeType }
								: {}),
							...(typeof options.mediaRecorder.audioBitsPerSecond === "number"
								? {
										audioBitsPerSecond: Math.round(
											options.mediaRecorder.audioBitsPerSecond,
										),
									}
								: {}),
							...(typeof options.mediaRecorder.timesliceMs === "number"
								? { timesliceMs: Math.round(options.mediaRecorder.timesliceMs) }
								: {}),
						}
					: null;
				const chunkEvents = pickMicrophoneChunkEvents(options?.chunkEvents);
				const pauseIntervals = pickMicrophonePauseIntervals(options?.pauseIntervals);
				const chunkTiming =
					chunkEvents || pauseIntervals
						? summarizeMicrophoneChunkTiming(
								chunkEvents,
								pauseIntervals,
								mediaRecorder?.timesliceMs,
							)
						: null;
				const metadata = {
					captureBackend: "browser",
					...(Number.isFinite(startDelayMs) && (startDelayMs ?? 0) >= 0
						? { startDelayMs: Math.round(startDelayMs ?? 0) }
						: {}),
					...(typeof options?.browserMicrophoneProfile === "string"
						? { browserMicrophoneProfile: options.browserMicrophoneProfile }
						: {}),
					...(typeof options?.requestedBrowserMicrophoneProfile === "string"
						? {
								requestedBrowserMicrophoneProfile:
									options.requestedBrowserMicrophoneProfile,
							}
						: {}),
					...(isRecord(options?.requestedConstraints)
						? { requestedConstraints: options.requestedConstraints }
						: {}),
					...(mediaTrackSettings ? { mediaTrackSettings } : {}),
					...(audioInputDevices ? { audioInputDevices } : {}),
					...(mediaRecorder && Object.keys(mediaRecorder).length > 0
						? { mediaRecorder }
						: {}),
					...(chunkEvents ? { chunkEvents } : {}),
					...(pauseIntervals ? { pauseIntervals } : {}),
					...(chunkTiming ? { chunkTiming } : {}),
				};
				if (Object.keys(metadata).length > 0) {
					try {
						await fs.writeFile(`${sidecarPath}.json`, JSON.stringify(metadata));
					} catch (metadataError) {
						console.warn(
							"Failed to store microphone sidecar timing metadata:",
							metadataError,
						);
					}
				}
				await writeRecordingDiagnosticsSnapshot(videoPath, {
					backend: "browser-store",
					phase: "mic-sidecar",
					outputPath: videoPath,
					microphonePath: sidecarPath,
					error: conversionError,
					details: {
						sourceBytes: audioData.byteLength,
						sourceWebmPath: conversionError
							? fallbackPath
							: shouldKeepRecordingAudioSidecars()
								? sourceWebmPath
								: null,
						metadata,
					},
				}).catch((diagnosticsError) => {
					console.warn(
						"Failed to write microphone sidecar diagnostics:",
						diagnosticsError,
					);
				});
				return { success: true, path: sidecarPath };
			} catch (error) {
				await fs.rm(tempSidecarPath, { force: true }).catch(() => undefined);
				await writeRecordingDiagnosticsSnapshot(videoPath, {
					backend: "browser-store",
					phase: "mic-sidecar",
					outputPath: videoPath,
					error: String(error),
					details: { sourceBytes: audioData.byteLength, tempWebmPath, fallbackPath },
				}).catch(console.warn);
				console.error("Failed to store microphone sidecar:", error);
				return { success: false, error: String(error) };
			}
		},
	);
}
