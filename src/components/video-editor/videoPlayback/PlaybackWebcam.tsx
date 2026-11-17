import { GLASS_RIM_COLOR } from "../glassRim";
import type { PlaybackViewInput } from "./PlaybackView";
import { isWebcamVisibleAtSourceTime } from "./webcamSync";

export type PlaybackWebcamInput = Pick<
	PlaybackViewInput,
	| "webcamBlurCanvasRef"
	| "webcam"
	| "webcamVideoPath"
	| "webcamBubbleRef"
	| "currentTime"
	| "webcamBubbleInnerRef"
	| "webcamVideoDimensions"
	| "webcamMediaSynchronized"
	| "webcamMirror"
	| "webcamCropPreviewContentStyle"
	| "webcamVideoRef"
	| "handleWebcamMediaReady"
	| "isGap"
>;

export function PlaybackWebcam({
	webcamBlurCanvasRef,
	webcam,
	webcamVideoPath,
	webcamBubbleRef,
	currentTime,
	webcamBubbleInnerRef,
	webcamVideoDimensions,
	webcamMediaSynchronized,
	webcamMirror,
	webcamCropPreviewContentStyle,
	webcamVideoRef,
	handleWebcamMediaReady,
	isGap,
}: PlaybackWebcamInput) {
	return (
		<>
			<canvas
				ref={webcamBlurCanvasRef}
				data-webcam-motion-blur
				data-webcam-frame-style={webcam?.previewFrame ?? "soft-blur"}
				aria-hidden="true"
				className="pointer-events-none absolute"
				style={{ display: "none" }}
			/>
			{webcam && webcamVideoPath ? (
				<div
					ref={webcamBubbleRef}
					data-webcam-overlay
					data-webcam-ready={Boolean(webcamVideoDimensions && webcamMediaSynchronized)}
					className="absolute"
					style={{
						display:
							webcam.enabled &&
							!isGap &&
							isWebcamVisibleAtSourceTime(webcam, currentTime)
								? "block"
								: "none",
						pointerEvents: "none",
					}}
				>
					<div
						ref={webcamBubbleInnerRef}
						className="relative h-full w-full overflow-hidden"
					>
						<div
							className="pointer-events-none absolute inset-0 overflow-hidden"
							style={{
								opacity: webcamVideoDimensions && webcamMediaSynchronized ? 1 : 0,
								transform: webcamMirror ? "scaleX(-1)" : undefined,
							}}
						>
							<div
								className="pointer-events-none absolute"
								style={webcamCropPreviewContentStyle}
							>
								<video
									crossOrigin="anonymous"
									ref={webcamVideoRef}
									src={webcamVideoPath}
									className="pointer-events-none absolute inset-0 block h-full w-full object-fill"
									muted
									loop={webcam?.loop}
									playsInline
									preload="auto"
									aria-hidden="true"
									onLoadedMetadata={handleWebcamMediaReady}
									onLoadedData={handleWebcamMediaReady}
									onCanPlay={handleWebcamMediaReady}
									onSeeked={handleWebcamMediaReady}
								/>
							</div>
						</div>
						<svg
							data-webcam-glass-rim
							aria-hidden="true"
							focusable="false"
							className="pointer-events-none absolute inset-0 h-full w-full"
							style={{
								opacity: webcamVideoDimensions && webcamMediaSynchronized ? 1 : 0,
							}}
						>
							<path fill="none" stroke={GLASS_RIM_COLOR} />
						</svg>
					</div>
				</div>
			) : null}
		</>
	);
}
