export interface GuestInvitation {
	room: string;
	hostStreamId: string;
	guestStreamId: string;
	password: string;
}

export function createGuestInvitation(): GuestInvitation {
	const token = () =>
		Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
			b.toString(16).padStart(2, "0"),
		).join("");
	return {
		room: `recordly_${token()}`,
		hostStreamId: `host_${token()}`,
		guestStreamId: `guest_${token()}`,
		password: token(),
	};
}

/** Native VDO guest UI; credentials must match the SDK's original (unencoded) password. */
export function guestInvitationUrl(invite: GuestInvitation): string {
	const url = new URL("https://vdo.ninja/");
	url.search = new URLSearchParams({
		room: invite.room,
		push: invite.guestStreamId,
		view: invite.hostStreamId,
		password: encodeURIComponent(invite.password),
		label: "Guest",
		autostart: "1",
		wss2: "wss.vdo.ninja",
	}).toString();
	return url.href;
}
