import type { GuestSegment } from "@/types/guestRecording";
import { normalizeProjectWebcam } from "./projectWebcamNormalization";
import { DEFAULT_WEBCAM_OVERLAY, type AudioRegion, type WebcamOverlaySettings } from "./types";

export type GuestVideoSegment = Pick<GuestSegment, "startMs" | "endMs" | "videoPath">;

export interface GuestCamera {
	segments: GuestVideoSegment[];
	webcam: WebcamOverlaySettings;
}

export function normalizeGuestVideoSegments(input: unknown): GuestVideoSegment[] {
	if (!Array.isArray(input)) return [];
	return input
		.filter((segment): segment is GuestVideoSegment =>
			Boolean(
				segment &&
					typeof segment.videoPath === "string" &&
					segment.videoPath &&
					Number.isFinite(segment.startMs) &&
					Number.isFinite(segment.endMs) &&
					segment.startMs >= 0 &&
					segment.endMs > segment.startMs,
			),
		)
		.map(({ startMs, endMs, videoPath }) => ({ startMs, endMs, videoPath }))
		.sort((a, b) => a.startMs - b.startMs);
}

export function normalizeGuestCamera(input: GuestCamera | null | undefined): GuestCamera | null {
	const segments = normalizeGuestVideoSegments(input?.segments);
	if (!segments.length) return null;
	return {
		segments,
		webcam: {
			...normalizeProjectWebcam({ webcam: input?.webcam }),
			sourcePath: null,
			loop: false,
		},
	};
}

export function guestMediaFromRecording(
	segments: GuestSegment[],
	webcamPreferences?: WebcamOverlaySettings,
) {
	const guest = normalizeGuestCamera({
		segments: segments.map((segment) => ({
			...segment,
			endMs: Math.min(segment.videoEndMs ?? segment.endMs, segment.endMs),
		})),
		webcam: {
			...DEFAULT_WEBCAM_OVERLAY,
			corner: "bottom-left",
			positionPreset: "bottom-left",
			positionX: 0,
			positionY: 1,
			mirror: false,
			...webcamPreferences,
			enabled: true,
			sourcePath: null,
			visibleRanges: undefined,
			loop: false,
			timeOffsetMs: 0,
		},
	});
	const audio: AudioRegion[] = segments.map((segment, index) => ({
		id: `guest-audio-${index + 1}`,
		startMs: segment.startMs,
		endMs: segment.endMs,
		audioPath: segment.audioPath,
		guestSourceRange: { startMs: segment.startMs, endMs: segment.endMs },
		volume: 1,
		trackIndex: 0,
	}));
	return { guest, audio };
}
