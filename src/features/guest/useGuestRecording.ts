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
			finished.current = recorder.current.stop();
			recorder.current = null;
		}
		return finished.current;
	}, []);

	const pause = useCallback(() => recorder.current?.pause(), []);
	const resume = useCallback(() => recorder.current?.resume(), []);
	return { begin, stop, pause, resume };
}
