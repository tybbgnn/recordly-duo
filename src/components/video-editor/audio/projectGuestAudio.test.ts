import { expect, it } from "vitest";
import { projectGuestAudio } from "./projectGuestAudio";

it("remaps guest sound to the retained screen footage through cuts, reordering and speed changes", () => {
	const guest = {
		id: "guest-audio-1",
		audioPath: "guest.webm",
		volume: 0.4,
		startMs: 1000,
		endMs: 4000,
		guestSourceRange: { startMs: 1000, endMs: 4000 },
	};
	const music = { id: "music", audioPath: "music.wav", volume: 1, startMs: 100, endMs: 200 };
	const result = projectGuestAudio(
		[guest, music],
		[
			{ id: "later", startMs: 0, endMs: 750, sourceStartMs: 2500, speed: 2 },
			{ id: "earlier", startMs: 750, endMs: 1550, sourceStartMs: 800, speed: 1 },
		],
	);
	expect(result).toMatchObject([
		{
			id: "guest-audio-1@later",
			startMs: 0,
			endMs: 750,
			sourceOffsetMs: 1500,
			playbackRate: 2,
			volume: 0.4,
		},
		{
			id: "guest-audio-1@earlier",
			startMs: 950,
			endMs: 1550,
			sourceOffsetMs: 0,
			playbackRate: 1,
		},
		music,
	]);
});

it.each([
	[-240, 0, 880, 240],
	[180, 90, 1000, 0],
])("projects a %d ms sync adjustment inside the recorded segment", (offset, startMs, endMs, sourceOffsetMs) => {
	const guest = {
		id: "guest",
		audioPath: "guest.webm",
		volume: 0.5,
		startMs: 1000,
		endMs: 3000,
		guestSourceRange: { startMs: 1000, endMs: 3000 },
		guestAudioOffsetMs: offset,
	};
	const clip = { id: "clip", startMs: 0, endMs: 1000, sourceStartMs: 1000, speed: 2 };
	expect(projectGuestAudio([guest], [clip])).toMatchObject([
		{ startMs, endMs, sourceOffsetMs, playbackRate: 2, volume: 0.5 },
	]);
	expect(projectGuestAudio([guest])).toMatchObject([
		{ startMs: 1000 + startMs * 2, endMs: 1000 + endMs * 2, sourceOffsetMs },
	]);
});
