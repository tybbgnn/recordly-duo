import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { captureGuestScreen } from "./captureGuestScreen";
import { guestSession } from "./GuestSession";

export function useGuestSnapshot() {
	return useSyncExternalStore(guestSession.subscribe, guestSession.getSnapshot);
}

function Camera({ stream, local }: { stream: MediaStream; local: boolean }) {
	const ref = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		const video = ref.current;
		if (!video) return;
		video.srcObject = stream;
		return () => {
			video.srcObject = null;
		};
	}, [stream]);
	return (
		<video
			ref={ref}
			className="aspect-video w-36 rounded-md bg-black object-cover"
			autoPlay
			playsInline
			muted={local}
			aria-label={local ? "Host camera" : "Guest camera"}
		/>
	);
}

export function GuestControls({
	busy,
	hasSelectedSource,
	onInvite,
}: {
	busy: boolean;
	hasSelectedSource: boolean;
	onInvite: () => Promise<void>;
}) {
	const guest = useGuestSnapshot();
	const [starting, setStarting] = useState(false);
	const start = async () => {
		setStarting(true);
		try {
			await onInvite();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setStarting(false);
		}
	};
	const copy = async () => {
		if (!guest.invitationUrl) return;
		try {
			if (!(await window.electronAPI.writeClipboardText(guest.invitationUrl)).success)
				throw new Error();
			toast.success("Guest link copied");
		} catch {
			toast.error("Could not copy the guest link");
		}
	};
	const toggleShare = async () => {
		try {
			if (guest.screenShare === "on") await guestSession.stopScreenShare();
			else await guestSession.startScreenShare(captureGuestScreen);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};
	const sharing = guest.screenShare === "on" || guest.screenShare === "stopping";
	return (
		<div
			data-hud-surface
			className="launch-theme pointer-events-auto mb-2 rounded-lg bg-background p-2 text-foreground shadow-md"
		>
			<div className="flex items-center gap-2">
				{guest.status === "idle" || guest.status === "error" ? (
					<Button
						size="sm"
						variant="ghost"
						disabled={busy || starting}
						onClick={() => void start()}
					>
						Invite guest
					</Button>
				) : (
					<>
						<span role="status" className="text-xs">
							{guest.status === "ready"
								? "Guest connected"
								: guest.status === "disconnected"
									? "Guest disconnected"
									: "Waiting for guest"}
						</span>
						{guest.invitationUrl && (
							<Button size="sm" variant="ghost" onClick={() => void copy()}>
								Copy link
							</Button>
						)}
						{(guest.status === "ready" || guest.screenShare !== "off") && (
							<Button
								size="sm"
								variant={sharing ? "default" : "ghost"}
								disabled={
									guest.screenShare === "starting" ||
									guest.screenShare === "stopping" ||
									(!sharing && !hasSelectedSource)
								}
								onClick={() => void toggleShare()}
							>
								{sharing ? "Stop sharing" : "Share screen"}
							</Button>
						)}
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => void guestSession.close()}
						>
							End call
						</Button>
					</>
				)}
			</div>
			{guest.error && (
				<p role="alert" className="max-w-xs text-xs">
					{guest.error}
				</p>
			)}
			{guest.localStream && (
				<div className="mt-2 flex gap-2">
					<Camera stream={guest.localStream} local />
					{guest.remoteStream && (
						<div className={guest.status === "ready" ? undefined : "hidden"}>
							<Camera stream={guest.remoteStream} local={false} />
						</div>
					)}
				</div>
			)}
		</div>
	);
}
