import {
	type AudioRegion,
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
} from "../types";

/** Keep the original guest media available when a clip is trimmed, extended or reordered. */
export function projectGuestAudio(
	regions: AudioRegion[],
	clips?: ClipRegion[],
): Array<AudioRegion & { sourceRegionId?: string }> {
	if (!clips || !regions.some((region) => region.guestSourceRange)) return regions;
	return regions.flatMap((region) => {
		const range = region.guestSourceRange;
		if (!range) return [region];
		return clips.flatMap((clip) => {
			const clipSourceStart = getClipSourceStartMs(clip);
			const start = Math.max(range.startMs, clipSourceStart);
			const end = Math.min(range.endMs, getClipSourceEndMs(clip));
			if (end <= start) return [];
			const rate = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
			return [
				{
					...region,
					id: `${region.id}@${clip.id}`,
					sourceRegionId: region.id,
					startMs: clip.startMs + (start - clipSourceStart) / rate,
					endMs: Math.min(clip.endMs, clip.startMs + (end - clipSourceStart) / rate),
					sourceOffsetMs: start - range.startMs,
					playbackRate: rate,
				},
			];
		});
	});
}
