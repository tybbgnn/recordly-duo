import {
	type AudioRegion,
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
} from "../types";

const MAX_GUEST_AUDIO_OFFSET_MS = 1000;

export function getGuestAudioOffsetLimitMs(range: NonNullable<AudioRegion["guestSourceRange"]>) {
	// Leave enough signal to select or reset the region even for a short take.
	return Math.min(
		MAX_GUEST_AUDIO_OFFSET_MS,
		Math.max(0, Math.floor((range.endMs - range.startMs - 100) / 10) * 10),
	);
}

export function normalizeGuestAudioOffsetMs(
	value: number | undefined,
	range: NonNullable<AudioRegion["guestSourceRange"]>,
): number {
	if (value === undefined || !Number.isFinite(value)) return 0;
	const limit = getGuestAudioOffsetLimitMs(range);
	return Math.max(-limit, Math.min(limit, Math.round(value)));
}

/** Keep the original guest media available when a clip is trimmed, extended or reordered. */
export function projectGuestAudio(
	regions: AudioRegion[],
	clips?: ClipRegion[],
): Array<AudioRegion & { sourceRegionId?: string }> {
	if (!regions.some((region) => region.guestSourceRange)) return regions;
	return regions.flatMap((region) => {
		const range = region.guestSourceRange;
		if (!range) return [region];
		const offset = normalizeGuestAudioOffsetMs(region.guestAudioOffsetMs, range);
		const fileStartMs = range.startMs + offset;
		// Keep a sync correction inside its own connected recording segment.
		const segmentStart = Math.max(range.startMs, fileStartMs);
		const segmentEnd = Math.min(range.endMs, range.endMs + offset);
		if (segmentEnd <= segmentStart) return [];
		if (!clips) {
			return offset
				? [
						{
							...region,
							startMs: segmentStart,
							endMs: segmentEnd,
							sourceOffsetMs: segmentStart - fileStartMs,
						},
					]
				: [region];
		}
		return clips.flatMap((clip) => {
			const clipSourceStart = getClipSourceStartMs(clip);
			const start = Math.max(segmentStart, clipSourceStart);
			const end = Math.min(segmentEnd, getClipSourceEndMs(clip));
			if (end <= start) return [];
			const rate = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
			return [
				{
					...region,
					id: `${region.id}@${clip.id}`,
					sourceRegionId: region.id,
					startMs: clip.startMs + (start - clipSourceStart) / rate,
					endMs: Math.min(clip.endMs, clip.startMs + (end - clipSourceStart) / rate),
					sourceOffsetMs: start - fileStartMs,
					playbackRate: rate,
				},
			];
		});
	});
}
