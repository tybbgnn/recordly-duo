import { describe, expect, it } from "vitest";
import { createGuestInvitation, guestInvitationUrl } from "./invitation";

describe("guest invitations", () => {
	it("creates independent unguessable room and stream names for each session", () => {
		const a = createGuestInvitation();
		const b = createGuestInvitation();
		expect(a).not.toEqual(b);
		expect(new Set(Object.values(a)).size).toBe(4);
		expect(a.room).toMatch(/^recordly_[a-f0-9]{32}$/);
	});
	it("publishes the guest and subscribes only to the host in the matching room", () => {
		const invite = createGuestInvitation();
		const url = new URL(guestInvitationUrl(invite));
		expect(url.origin).toBe("https://vdo.ninja");
		expect(url.searchParams.get("push")).toBe(invite.guestStreamId);
		expect(url.searchParams.get("view")).toBe(invite.hostStreamId);
		expect(url.searchParams.get("room")).toBe(invite.room);
	});
	it("preserves literal percent and special characters after native VDO double decoding", () => {
		const invite = { ...createGuestInvitation(), password: "secret%20&+中" };
		const url = new URL(guestInvitationUrl(invite));
		expect(decodeURIComponent(url.searchParams.get("password")!)).toBe(invite.password);
	});
});
