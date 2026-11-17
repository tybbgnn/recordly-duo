import { useCallback, useRef } from "react";
import { toast } from "@/components/ui/toast";
import type { GuestSegment } from "@/types/guestRecording";
import { GuestRecorder } from "./GuestRecorder";
import { guestSession } from "./GuestSession";

export function getGuestCallCamera() {
	return guestSession.getSnapshot().localStream?.getVideoTracks()[0];
}

export function getGuestCallMicrophone() {
	const track = guestSession.getSnapshot().localStream?.getAudioTracks()[0];
	return track?.readyState === "live" ? track : undefined;
}

async function finalizeGuestVideoRanges(segments: GuestSegment[]): Promise<GuestSegment[]> {
	return Promise.all(
		segments.map(async (segment) => {
			try {
				const result = await window.electronAPI.probeNativeVideoMetadata(segment.videoPath);
				const duration = result.success ? result.metadata?.duration : undefined;
				if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
					return {
						...segment,
						videoEndMs: Math.min(segment.endMs, segment.startMs + duration * 1000),
					};
				}
			} catch {
				// The capture interval still provides a fallback when the probe cannot read metadata.
			}
			return segment;
		}),
	);
}

export function useGuestRecording(clock: (now: number) => number) {
	const recorder = useRef<GuestRecorder | null>(null);
	const finished = useRef<Promise<GuestSegment[]> | undefined>(undefined);

	const begin = useCallback(() => {
		finished.current = undefined;
		const guest = guestSession.getSnapshot();
		if (guest.status === "idle" || guest.status === "error") return;
		const capture = new GuestRecorder(
			guestSession,
			() => clock(Date.now()),
			window.electronAPI,
			(message) => toast.error(message),
		);
		capture.start();
		recorder.current = capture;
	}, [clock]);

	const stop = useCallback(() => {
		if (recorder.current) {
			finished.current = recorder.current.stop().then(finalizeGuestVideoRanges);
			recorder.current = null;
		}
		return finished.current;
	}, []);

	const pause = useCallback(() => recorder.current?.pause(), []);
	const resume = useCallback(() => recorder.current?.resume(), []);
	return { begin, stop, pause, resume };
}
