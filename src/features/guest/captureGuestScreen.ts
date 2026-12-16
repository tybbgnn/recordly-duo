import { CHROME_MEDIA_SOURCE } from "@/hooks/recorderCaptureOptions";

export async function captureGuestScreen(): Promise<MediaStream> {
	const source = await window.electronAPI.getSelectedSource();
	if (source?.sourceType === "area" || source?.area) {
		throw new Error(
			"To share with the guest, choose a window or an entire screen instead of an area.",
		);
	}
	if (!source || !/^(window|screen):\d+:\d+$/.test(source.id)) {
		throw new Error("Choose a screen or window to share in Recordly.");
	}

	// Use the selected desktopCapturer ID, as the browser recorder does. This
	// shares no system audio and has its own lifetime separate from recording.
	const constraints = {
		audio: false,
		video: {
			mandatory: {
				chromeMediaSource: CHROME_MEDIA_SOURCE,
				chromeMediaSourceId: source.id,
				maxWidth: 1280,
				maxHeight: 720,
				maxFrameRate: 15,
			},
		},
	};
	return navigator.mediaDevices.getUserMedia(constraints as unknown as MediaStreamConstraints);
}
