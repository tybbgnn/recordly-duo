import { Container, Graphics } from "pixi.js";
import type { GuestVideoSegment } from "@/components/video-editor/guestMedia";
import { getNormalizedMediaResourceUrl } from "./localMediaSource";
import type { FrameRenderContext } from "./modernFrameRenderer";
import { FrameTextures } from "./modernFrameTextures";
import { FrameWebcam } from "./modernFrameWebcam";
import { FrameWebcamFrames } from "./modernFrameWebcamFrames";
import { FrameWebcamMedia } from "./modernFrameWebcamMedia";

/** Independent camera decoder and compositor. Screen and host camera retain their own clocks and textures. */
export class FrameGuestCamera {
	private activeSegment: GuestVideoSegment | undefined;
	private readonly root = new Container();
	private readonly textures: FrameTextures;
	private readonly media: FrameWebcamMedia;
	private readonly webcam: FrameWebcam;
	private readonly config: FrameRenderContext["config"];
	private cancelled = false;

	constructor(owner: FrameRenderContext, overlay: Container) {
		const body = new Container();
		const mask = new Graphics();
		body.addChild(mask);
		body.mask = mask;
		this.root.addChild(body);
		this.root.visible = false;
		overlay.addChild(this.root);

		this.config = { ...owner.config, webcam: undefined, webcamUrl: null };
		this.textures = new FrameTextures(owner);
		const common = { config: this.config };
		const webcamFrames = new FrameWebcamFrames(common);
		const context = {
			...common,
			get currentVideoTime() {
				return owner.currentVideoTime;
			},
			motion: owner.motion,
			textures: this.textures,
			scene: {
				webcamRootContainer: this.root,
				webcamContainer: body,
				webcamMaskGraphics: mask,
			},
			webcamFrames,
			get webcam(): FrameWebcam {
				return self.webcam;
			},
			get webcamMedia(): FrameWebcamMedia {
				return self.media;
			},
		};
		const self = this;
		this.webcam = new FrameWebcam(context);
		this.media = new FrameWebcamMedia(context);
	}

	hide() {
		this.root.visible = false;
		this.webcam.webcamMotionBlur.reset();
	}

	async update(sourceTime: number, frameTimeMs: number) {
		const guest = this.config.guestCamera;
		if (this.cancelled || !guest?.webcam.enabled) return;
		const sourceTimeMs = sourceTime * 1000;
		const segment = guest.segments.find(
			({ startMs, endMs }) => sourceTimeMs >= startMs && sourceTimeMs < endMs,
		);
		if (!segment) {
			this.hide();
			return;
		}
		if (segment !== this.activeSegment) {
			this.hide();
			this.activeSegment = segment;
			this.config.webcam = {
				...guest.webcam,
				sourcePath: segment.videoPath,
				timeOffsetMs: segment.startMs + guest.webcam.timeOffsetMs,
				loop: false,
			};
			this.config.webcamUrl = getNormalizedMediaResourceUrl(segment.videoPath);
			await this.media.setupWebcamSource();
			if (this.cancelled) {
				this.releaseMedia();
				return;
			}
			if (!this.media.webcamForwardFrameSource && !this.media.webcamVideoElement) {
				throw new Error("Could not open guest camera footage for export.");
			}
		}
		await this.media.syncWebcamFrame(sourceTime);
		if (!this.cancelled) this.webcam.updateWebcamOverlay(sourceTime, frameTimeMs);
		else this.releaseMedia();
	}

	private releaseMedia() {
		const decoder = this.media.webcamForwardFrameSource;
		this.media.webcamForwardFrameSource = null;
		decoder?.cancel();
		void decoder?.destroy();
		this.media.closeWebcamDecodedFrame();
		this.media.clearWebcamMediaElement();
	}

	cancelPendingMedia() {
		this.cancelled = true;
		this.media.webcamForwardFrameSource?.cancel();
	}

	destroy() {
		this.cancelPendingMedia();
		this.releaseMedia();
		this.textures.closeRetainedVideoFrame("webcam");
		this.webcam.webcamMotionBlur.destroy();
		this.root.destroy({ children: true, texture: true, textureSource: true });
	}
}
