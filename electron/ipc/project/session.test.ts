import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import {
	getRecordingSessionManifestPath,
	persistRecordingSessionManifest,
	resolveRecordingSessionManifest,
} from "./session";

vi.mock("../../appPaths", () => ({ RECORDINGS_DIR: "/unused", USER_DATA_PATH: "/unused" }));

it("restores both guest tracks and their source-time range after closing the session", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-guest-"));
	try {
		const root = await fs.realpath(dir);
		const videoPath = path.join(root, "recording-1.mp4");
		const segment = {
			videoPath: path.join(root, "recording-2-guest-0-video.webm"),
			audioPath: path.join(root, "recording-2-guest-0-audio.webm"),
			startMs: 800,
			endMs: 2500,
			videoEndMs: 2000,
		};
		await Promise.all(
			[videoPath, segment.videoPath, segment.audioPath].map((file) => fs.writeFile(file, "")),
		);
		await persistRecordingSessionManifest({ videoPath, guestSegments: [segment] });
		expect(await resolveRecordingSessionManifest(videoPath)).toMatchObject({
			guestSegments: [segment],
		});
		const manifest = getRecordingSessionManifestPath(videoPath);
		const contents = JSON.parse(await fs.readFile(manifest, "utf8"));
		expect(contents.guestSegments[0].videoPath).toBe(path.basename(segment.videoPath));
		contents.guestSegments.push({
			...contents.guestSegments[0],
			audioPath: "../recording-2-guest-0-audio.webm",
		});
		await fs.writeFile(manifest, JSON.stringify(contents));
		expect((await resolveRecordingSessionManifest(videoPath))?.guestSegments).toEqual([
			segment,
		]);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});
