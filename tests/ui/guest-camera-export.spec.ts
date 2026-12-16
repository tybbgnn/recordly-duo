import { expect, test } from "@playwright/test";
import type { verifyGuestFrames } from "./guest-camera-export";

test.beforeEach(async ({ page }) => {
	test.setTimeout(90_000);
	await page.route("**/tests/ui/wasm/web-demuxer.wasm", (route) =>
		route.fulfill({ path: "public/wasm/web-demuxer.wasm", contentType: "application/wasm" }),
	);
});

test("export keeps the host visible through a guest disconnect and uses the new guest source", async ({
	page,
}) => {
	await page.goto("/tests/ui/guest-camera-export.html");
	await expect.poll(() => page.evaluate(() => "verifyGuestFrames" in window)).toBe(true);
	const frames = await page.evaluate(() =>
		(window as Window & { verifyGuestFrames: typeof verifyGuestFrames }).verifyGuestFrames(),
	);
	expect(frames).toEqual([
		[true, true, false],
		[true, false, false],
		[true, false, true],
	]);
});

test("the MP4 mixes both audio regions and muting the guest preserves the host", async ({
	page,
}) => {
	await page.goto("/tests/ui/guest-camera-export.html");
	await expect.poll(() => page.evaluate(() => "verifyDuoMp4" in window)).toBe(true);
	const [mixed, muted] = await page.evaluate(() =>
		(
			window as Window & { verifyDuoMp4: typeof import("./guest-camera-export").verifyDuoMp4 }
		).verifyDuoMp4(),
	);
	expect(mixed.mime).toBe("video/mp4");
	expect(mixed.host).toBeGreaterThan(0.03);
	expect(mixed.guest).toBeGreaterThan(0.03);
	expect(muted.host).toBeGreaterThan(0.03);
	expect(muted.guest).toBeLessThan(0.003);
});

test("guest audio follows retained source time and clip speed in the offline export mix", async ({
	page,
}) => {
	await page.goto("/tests/ui/guest-camera-export.html");
	await expect.poll(() => page.evaluate(() => "verifyDuoMp4" in window)).toBe(true);
	const [edited] = await page.evaluate(() =>
		(
			window as Window & { verifyDuoMp4: typeof import("./guest-camera-export").verifyDuoMp4 }
		).verifyDuoMp4(true),
	);
	expect(edited.guest).toBeGreaterThan(0.03);
});
