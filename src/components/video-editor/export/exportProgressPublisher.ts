import type { ExportProgress } from "@/lib/exporter/types";

export function createExportProgressPublisher(
	publish: (progress: ExportProgress) => void,
	now: () => number = () => performance.now(),
) {
	let previous: ExportProgress | null = null;
	let publishedAt = 0;
	return {
		report(progress: ExportProgress): void {
			const time = now();
			const changedStage =
				!previous ||
				progress.phase !== previous.phase ||
				progress.renderBackend !== previous.renderBackend ||
				progress.encodeBackend !== previous.encodeBackend ||
				progress.encoderName !== previous.encoderName;
			const restarted = previous && progress.currentFrame < previous.currentFrame;
			const completed =
				previous &&
				((progress.totalFrames > 0 &&
					progress.currentFrame >= progress.totalFrames &&
					previous.currentFrame < previous.totalFrames) ||
					(progress.percentage >= 100 && previous.percentage < 100) ||
					((progress.audioProgress ?? 0) >= 1 && (previous.audioProgress ?? 0) < 1));
			previous = progress;
			if (
				changedStage ||
				restarted ||
				completed ||
				time - publishedAt >= 250 ||
				time < publishedAt
			) {
				publishedAt = time;
				publish(progress);
			}
		},
		reset(): void {
			previous = null;
		},
	};
}
