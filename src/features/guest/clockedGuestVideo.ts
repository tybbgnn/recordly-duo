/**
 * Render incoming WebRTC frames to a local capture track. The remote video
 * timestamps can jump during WebRTC playout adjustment, leaving the saved
 * webcam ahead of the independently recorded audio. Canvas frames are stamped
 * at the receiver when the decoded frame is presented.
 */
export function createClockedGuestVideo(
	source: MediaStreamTrack,
	onError: (error: unknown) => void,
) {
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.setAttribute("aria-hidden", "true");
	video.style.cssText =
		"position:fixed;width:1px;height:1px;top:0;left:0;opacity:0;pointer-events:none";

	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d", { alpha: false });
	if (!context) throw new Error("无法初始化嘉宾视频录制。");
	const [track] = canvas.captureStream(0).getVideoTracks() as CanvasCaptureMediaStreamTrack[];
	let frame: number | undefined;
	let sizeSet = false;
	let stopped = false;

	const stop = () => {
		if (stopped) return;
		stopped = true;
		if (frame !== undefined) video.cancelVideoFrameCallback(frame);
		video.pause();
		video.srcObject = null;
		video.remove();
		track.stop();
	};
	const draw = () => {
		if (stopped) return;
		if (video.videoWidth > 0 && video.videoHeight > 0) {
			if (!sizeSet) {
				canvas.width = video.videoWidth;
				canvas.height = video.videoHeight;
				sizeSet = true;
			}
			context.drawImage(video, 0, 0, canvas.width, canvas.height);
			track.requestFrame();
		}
		frame = video.requestVideoFrameCallback(draw);
	};
	try {
		video.srcObject = new MediaStream([source]);
		document.body.append(video);
		frame = video.requestVideoFrameCallback(draw);
		void video.play().catch((error) => {
			if (stopped) return;
			stop();
			onError(error);
		});
	} catch (error) {
		stop();
		throw error;
	}
	return { track, stop };
}
