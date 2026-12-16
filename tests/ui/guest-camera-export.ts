import { DEFAULT_WEBCAM_OVERLAY } from "@/components/video-editor/types";
import { FrameRenderer } from "@/lib/exporter/modernFrameRenderer";

function solidCanvas(color: string, width = 96, height = 64) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d")!;
	context.fillStyle = color;
	context.fillRect(0, 0, width, height);
	return canvas;
}

async function solidVideo(color: string) {
	const canvas = solidCanvas(color);
	const stream = canvas.captureStream(30);
	const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
	const chunks: Blob[] = [];
	recorder.ondataavailable = (event) => chunks.push(event.data);
	const done = new Promise<string>((resolve) => {
		recorder.onstop = () => {
			stream.getTracks().forEach((track) => track.stop());
			resolve(URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType })));
		};
	});
	recorder.start();
	setTimeout(() => recorder.stop(), 450);
	return done;
}

export async function verifyGuestFrames() {
	const [host, guestBefore, guestAfter] = await Promise.all([
		solidVideo("#ff0000"),
		solidVideo("#00ff00"),
		solidVideo("#0000ff"),
	]);
	const webcam = {
		...DEFAULT_WEBCAM_OVERLAY,
		enabled: true,
		shadow: 0,
		margin: 8,
		width: 30,
		height: 30,
		previewFrame: "standard" as const,
	};
	const screen = solidCanvas("#202020", 480, 270);
	const renderer = new FrameRenderer({
		width: 480,
		height: 270,
		videoWidth: 480,
		videoHeight: 270,
		wallpaper: "#202020",
		zoomRegions: [],
		showShadow: false,
		shadowIntensity: 0,
		backgroundBlur: 0,
		cropRegion: { x: 0, y: 0, width: 1, height: 1 },
		preferredRenderBackend: "webgl",
		showCursor: false,
		webcamUrl: host,
		webcam: { ...webcam, positionPreset: "bottom-right" },
		guestCamera: {
			webcam: { ...webcam, positionPreset: "bottom-left", positionX: 0 },
			segments: [
				{ startMs: 0, endMs: 150, videoPath: guestBefore },
				{ startMs: 250, endMs: 400, videoPath: guestAfter },
			],
		},
	});
	try {
		await renderer.initialize();
		const sample = solidCanvas("#000000", 480, 270).getContext("2d")!;
		const frames: boolean[][] = [];
		for (const timestampMs of [80, 200, 330]) {
			const frame = new VideoFrame(screen, { timestamp: timestampMs * 1000 });
			try {
				await renderer.renderFrame(frame, frame.timestamp);
				sample.drawImage(renderer.getCanvas(), 0, 0);
				const data = sample.getImageData(0, 0, 480, 270).data;
				const counts = [0, 0, 0];
				for (let i = 0; i < data.length; i += 4) {
					for (let channel = 0; channel < 3; channel++) {
						if (
							data[i + channel] > 180 &&
							data[i + ((channel + 1) % 3)] < 50 &&
							data[i + ((channel + 2) % 3)] < 50
						)
							counts[channel]++;
					}
				}
				frames.push(counts.map((count) => count > 100));
			} finally {
				frame.close();
			}
		}
		return frames;
	} finally {
		renderer.destroy();
		for (const url of [host, guestBefore, guestAfter]) URL.revokeObjectURL(url);
	}
}
Object.assign(window, { verifyGuestFrames });

function tone(frequency: number) {
	const sampleRate = 48000;
	const count = sampleRate;
	const bytes = new ArrayBuffer(44 + count * 2);
	const view = new DataView(bytes);
	const writeTag = (offset: number, tag: string) => {
		for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i));
	};
	writeTag(0, "RIFF");
	view.setUint32(4, bytes.byteLength - 8, true);
	writeTag(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	writeTag(36, "data");
	view.setUint32(40, count * 2, true);
	for (let i = 0; i < count; i++)
		view.setInt16(
			44 + i * 2,
			Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 6500,
			true,
		);
	return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

export async function verifyDuoMp4(edited = false) {
	const { ModernVideoExporter } = await import("@/lib/exporter/modernVideoExporter");
	const [host, guest] = await Promise.all([solidVideo("#ff0000"), solidVideo("#00ff00")]);
	const hostAudio = tone(440);
	const guestAudio = tone(830);
	const audioContext = new OfflineAudioContext(1, 48000, 48000);
	const webcam = { ...DEFAULT_WEBCAM_OVERLAY, enabled: true, width: 30, height: 30, shadow: 0 };
	try {
		const results = [];
		for (const guestVolume of edited ? [1] : [1, 0]) {
			const config = {
				videoUrl: new URL("./fixtures/filmstrip.mp4", location.href).href,
				width: 320,
				height: 180,
				frameRate: 10,
				bitrate: 800_000,
				backendPreference: "webcodecs" as const,
				encodingMode: "balanced" as const,
				wallpaper: "#202020",
				zoomRegions: [],
				showShadow: false,
				shadowIntensity: 0,
				backgroundBlur: 0,
				cropRegion: { x: 0, y: 0, width: 1, height: 1 },
				preferredRenderBackend: "webgl" as const,
				showCursor: false,
				webcamUrl: host,
				webcam: { ...webcam, positionPreset: "bottom-right" },
				guestCamera: {
					webcam: { ...webcam, positionPreset: "bottom-left", positionX: 0 },
					segments: [{ startMs: 0, endMs: 400, videoPath: guest }],
				},
				...(edited
					? {
							clipRegions: [
								{ id: "cut", startMs: 0, endMs: 300, sourceStartMs: 100, speed: 2 },
							],
						}
					: {}),
				audioRegions: [
					{ id: "host", startMs: 0, endMs: 1000, audioPath: hostAudio, volume: 1 },
					{
						id: "guest",
						startMs: 0,
						endMs: 400,
						audioPath: guestAudio,
						volume: guestVolume,
						guestSourceRange: { startMs: 0, endMs: 400 },
					},
				],
			};
			let blob: Blob;
			if (edited) {
				const { AudioProcessor } = await import("@/lib/exporter/audioEncoder");
				blob = await new AudioProcessor().renderEditedAudioTrack(
					config.videoUrl,
					undefined,
					undefined,
					config.audioRegions,
					undefined,
					undefined,
					undefined,
					config.clipRegions,
				);
			} else {
				const result = await new ModernVideoExporter(config).export();
				if (!result.success || !result.blob)
					throw new Error(result.error ?? "Duo export returned no MP4");
				blob = result.blob;
			}
			const decoded = await audioContext.decodeAudioData(await blob.arrayBuffer());
			const data = decoded.getChannelData(0);
			const amplitude = (hz: number) => {
				let sine = 0;
				let cosine = 0;
				const start = Math.floor(decoded.sampleRate * (edited ? 0.035 : 0.1));
				const end = Math.floor(decoded.sampleRate * (edited ? 0.125 : 0.3));
				for (let i = start; i < end; i++) {
					const phase = (2 * Math.PI * hz * i) / decoded.sampleRate;
					sine += data[i] * Math.sin(phase);
					cosine += data[i] * Math.cos(phase);
				}
				return (Math.hypot(sine, cosine) * 2) / (end - start);
			};
			results.push({
				mime: blob.type,
				host: amplitude(440),
				guest: amplitude(edited ? 1660 : 830),
			});
		}
		return results;
	} finally {
		for (const url of [host, guest, hostAudio, guestAudio]) URL.revokeObjectURL(url);
	}
}
Object.assign(window, { verifyDuoMp4 });
