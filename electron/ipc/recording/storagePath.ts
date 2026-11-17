import path from "node:path";

export const GUEST_MEDIA_FILE_NAME = /^recording-[0-9]+-guest-[0-9]+-(video|audio)\.webm$/;

const RECORDED_VIDEO_FILE_NAME = /^recording-[0-9]+(?:-webcam)?\.(?:webm|mp4)$/;

export function resolveRecordedVideoStoragePath(recordingsDir: string, fileName: unknown): string {
	if (
		typeof fileName !== "string" ||
		(RECORDED_VIDEO_FILE_NAME.exec(fileName)?.[0] !== fileName &&
			GUEST_MEDIA_FILE_NAME.exec(fileName)?.[0] !== fileName)
	) {
		throw new Error("Invalid recording file name");
	}

	const resolvedRecordingsDir = path.resolve(recordingsDir);
	const candidatePath = path.resolve(resolvedRecordingsDir, fileName);
	const relativePath = path.relative(resolvedRecordingsDir, candidatePath);

	if (
		relativePath.length === 0 ||
		relativePath === ".." ||
		relativePath.startsWith(`..${path.sep}`) ||
		path.isAbsolute(relativePath)
	) {
		throw new Error("Invalid recording file name");
	}

	return candidatePath;
}
