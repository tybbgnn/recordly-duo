import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { GuestSegment } from "../../../src/types/guestRecording";
import { GUEST_MEDIA_FILE_NAME } from "../recording/storagePath";
import { RECORDING_SESSION_MANIFEST_SUFFIX } from "../constants";
import type { RecordingSessionData, RecordingSessionManifest } from "../types";
import { normalizeVideoSourcePath, parseJsonWithByteOrderMark } from "../utils";

function normalizeRecordingTimeOffsetMs(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
}

/** Session manifests store file names, and can only refer to paired guest sidecars. */
export async function resolveGuestSegments(
	videoPath: string,
	input: unknown,
	relative: boolean,
): Promise<GuestSegment[]> {
	if (!Array.isArray(input)) return [];
	const directory = await fs.realpath(path.dirname(videoPath)).catch(() => null);
	if (!directory) return [];
	const segments = await Promise.all(
		input.map(async (value) => {
			if (typeof value !== "object" || value === null) return null;
			const {
				startMs,
				endMs,
				videoEndMs,
				videoPath: guestVideo,
				audioPath,
			} = value as Partial<GuestSegment>;
			if (
				typeof startMs !== "number" ||
				typeof endMs !== "number" ||
				!Number.isFinite(startMs) ||
				!Number.isFinite(endMs) ||
				startMs < 0 ||
				endMs <= startMs ||
				typeof guestVideo !== "string" ||
				typeof audioPath !== "string"
			)
				return null;
			const videoName = path.basename(guestVideo);
			const audioName = path.basename(audioPath);
			if (
				GUEST_MEDIA_FILE_NAME.exec(videoName)?.[1] !== "video" ||
				audioName !== videoName.replace(/-video\.webm$/, "-audio.webm")
			)
				return null;
			if (relative && (guestVideo !== videoName || audioPath !== audioName)) return null;
			const paths = await Promise.all(
				[guestVideo, audioPath].map(async (file) => {
					const resolved = await fs
						.realpath(relative ? path.join(directory, file) : file)
						.catch(() => null);
					return resolved === path.join(directory, path.basename(file)) ? resolved : null;
				}),
			);
			return paths[0] && paths[1]
				? {
						startMs,
						endMs,
						videoPath: paths[0],
						audioPath: paths[1],
						...(typeof videoEndMs === "number" &&
						Number.isFinite(videoEndMs) &&
						videoEndMs > startMs &&
						videoEndMs <= endMs
							? { videoEndMs }
							: {}),
					}
				: null;
		}),
	);
	return segments.filter((segment) => segment !== null).sort((a, b) => a.startMs - b.startMs);
}

export function getRecordingSessionManifestPath(videoPath: string) {
	const extension = path.extname(videoPath);
	const baseName = path.basename(videoPath, extension);
	return path.join(path.dirname(videoPath), `${baseName}${RECORDING_SESSION_MANIFEST_SUFFIX}`);
}

export async function persistRecordingSessionManifest(
	session: RecordingSessionData,
): Promise<void> {
	const normalizedVideoPath = normalizeVideoSourcePath(session.videoPath);
	if (!normalizedVideoPath) {
		return;
	}

	const normalizedWebcamPath = normalizeVideoSourcePath(session.webcamPath ?? null);
	const manifestPath = getRecordingSessionManifestPath(normalizedVideoPath);

	const guestSegments = await resolveGuestSegments(
		normalizedVideoPath,
		session.guestSegments,
		false,
	);
	if (!normalizedWebcamPath && !guestSegments.length) {
		await fs.rm(manifestPath, { force: true });
		return;
	}

	const manifest: RecordingSessionManifest = {
		version: guestSegments.length ? 3 : 2,
		videoFileName: path.basename(normalizedVideoPath),
		webcamFileName: normalizedWebcamPath ? path.basename(normalizedWebcamPath) : null,
		...(guestSegments.length
			? {
					guestSegments: guestSegments.map((segment) => ({
						...segment,
						videoPath: path.basename(segment.videoPath),
						audioPath: path.basename(segment.audioPath),
					})),
				}
			: {}),
		timeOffsetMs: normalizeRecordingTimeOffsetMs(session.timeOffsetMs),
	};

	await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
}

export async function resolveRecordingSessionManifest(
	videoPath?: string | null,
): Promise<RecordingSessionData | null> {
	const normalizedVideoPath = normalizeVideoSourcePath(videoPath);
	if (!normalizedVideoPath) {
		return null;
	}

	const manifestPath = getRecordingSessionManifestPath(normalizedVideoPath);

	try {
		const content = await fs.readFile(manifestPath, "utf-8");
		const parsed = parseJsonWithByteOrderMark<Partial<RecordingSessionManifest>>(content);
		if (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3) {
			return null;
		}

		const guestSegments =
			parsed.version === 3
				? await resolveGuestSegments(normalizedVideoPath, parsed.guestSegments, true)
				: [];
		const guest = guestSegments.length ? { guestSegments } : {};
		const webcamFileName =
			typeof parsed.webcamFileName === "string" && parsed.webcamFileName.trim()
				? parsed.webcamFileName.trim()
				: null;
		if (!webcamFileName) {
			return {
				videoPath: normalizedVideoPath,
				...guest,
				webcamPath: null,
				timeOffsetMs: normalizeRecordingTimeOffsetMs(parsed.timeOffsetMs),
			};
		}

		const webcamPath = path.join(path.dirname(normalizedVideoPath), webcamFileName);
		const webcamExists = await fs
			.access(webcamPath, fsConstants.F_OK)
			.then(() => true)
			.catch(() => false);

		return {
			videoPath: normalizedVideoPath,
			...guest,
			webcamPath: webcamExists ? webcamPath : null,
			timeOffsetMs: normalizeRecordingTimeOffsetMs(parsed.timeOffsetMs),
		};
	} catch {
		return null;
	}
}

export async function resolveLinkedWebcamPath(videoPath?: string | null): Promise<string | null> {
	const normalizedVideoPath = normalizeVideoSourcePath(videoPath);
	if (!normalizedVideoPath) {
		return null;
	}

	const extension = path.extname(normalizedVideoPath);
	const baseName = path.basename(normalizedVideoPath, extension);
	if (!baseName || baseName.endsWith("-webcam")) {
		return null;
	}

	const candidateExtensions = Array.from(
		new Set([extension, ".webm", ".mp4", ".mov", ".mkv", ".avi"].filter(Boolean)),
	);

	for (const candidateExtension of candidateExtensions) {
		const candidatePath = path.join(
			path.dirname(normalizedVideoPath),
			`${baseName}-webcam${candidateExtension}`,
		);

		try {
			await fs.access(candidatePath, fsConstants.F_OK);
			return candidatePath;
		} catch {
			continue;
		}
	}

	return null;
}

export async function resolveRecordingSession(
	videoPath?: string | null,
): Promise<RecordingSessionData | null> {
	const manifestSession = await resolveRecordingSessionManifest(videoPath);
	if (manifestSession) {
		return manifestSession;
	}

	const normalizedVideoPath = normalizeVideoSourcePath(videoPath);
	if (!normalizedVideoPath) {
		return null;
	}

	const linkedWebcamPath = await resolveLinkedWebcamPath(normalizedVideoPath);
	return {
		videoPath: normalizedVideoPath,
		webcamPath: linkedWebcamPath,
	};
}
