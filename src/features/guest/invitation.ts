export const GUEST_SIGNALING_HOSTS = ["wss.vdo.ninja", "wss.socialstream.ninja"] as const;

export interface GuestInvitation {
	room: string;
	hostStreamId: string;
	guestStreamId: string;
	password: string;
}

export function createGuestInvitation(): GuestInvitation {
	const token = (bytes = 16) =>
		Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
			b.toString(16).padStart(2, "0"),
		).join("");
	return {
		// The hosted guest page truncates room IDs longer than 30 characters.
		room: `rl${token(14)}`,
		hostStreamId: `host_${token()}`,
		guestStreamId: `guest_${token()}`,
		password: token(),
	};
}

/** Native VDO guest UI; credentials must match the SDK's original (unencoded) password. */
export function guestInvitationUrl(
	invite: GuestInvitation,
	host: (typeof GUEST_SIGNALING_HOSTS)[number] = GUEST_SIGNALING_HOSTS[0],
): string {
	const url = new URL("https://vdo.ninja/");
	url.search = new URLSearchParams({
		room: invite.room,
		push: invite.guestStreamId,
		view: invite.hostStreamId,
		password: encodeURIComponent(invite.password),
		label: "Guest",
		autostart: "1",
		wss2: host,
	}).toString();
	return url.href;
}
