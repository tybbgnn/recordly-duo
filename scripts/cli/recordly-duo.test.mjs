import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const cli = fileURLToPath(new URL("../recordly-duo.mjs", import.meta.url));
function run(args, ok = true) {
	const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
	assert.equal(result.status, ok ? 0 : 1, result.stderr);
	return JSON.parse(ok ? result.stdout : result.stderr);
}
async function fixture(fn) {
	const dir = await mkdtemp(path.join(os.tmpdir(), "duo-cli-test-"));
	try {
		const original = {
			version: 2,
			videoPath: path.join(dir, "video.mp4"),
			custom: "retain",
			history: { past: [1] },
			editor: {
				zoomRegions: [],
				webcam: { enabled: true, sourcePath: "/camera.mp4", mirror: true },
				guestCamera: {
					segments: [{ startMs: 0, endMs: 10000, videoPath: "/guest.mp4" }],
					webcam: { enabled: true },
				},
				audioRegions: [
					{
						id: "guest-audio",
						startMs: 0,
						endMs: 10000,
						audioPath: "/guest.m4a",
						volume: 0.5,
					},
				],
				unknownFuture: { keep: true },
			},
		};
		const input = path.join(dir, "original.recordly");
		await writeFile(input, JSON.stringify(original));
		await fn(dir, input, original);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
test("zoom add/list/batch/remove preserves original and duo settings", () =>
	fixture(async (dir, input, original) => {
		const first = path.join(dir, "first.recordly");
		run([
			"zoom",
			"add",
			input,
			"--start",
			"1.25",
			"--end",
			"3",
			"--scale",
			"2.2",
			"--x",
			".7",
			"--y",
			".3",
			"--mode",
			"manual",
			"--id",
			"zoom-one",
			"--output",
			first,
		]);
		const saved = JSON.parse(await readFile(first));
		assert.deepEqual(saved.editor.zoomRegions, [
			{
				id: "zoom-one",
				startMs: 1250,
				endMs: 3000,
				depth: 4,
				focus: { cx: 0.7, cy: 0.3 },
				mode: "manual",
				focusSpace: "viewport",
			},
		]);
		for (const key of ["webcam", "guestCamera", "audioRegions", "unknownFuture"])
			assert.deepEqual(saved.editor[key], original.editor[key]);
		assert.equal(saved.custom, "retain");
		assert.equal(saved.history, undefined);
		assert.deepEqual(JSON.parse(await readFile(input)), original);
		assert.equal(run(["zoom", "list", first])[0].scale, 2.2);
		const specs = path.join(dir, "zooms.json");
		await writeFile(
			specs,
			JSON.stringify([
				{ start: 4, end: 5, id: "zoom-two" },
				{ start: 6, end: 8, scale: 5, id: "zoom-three" },
			]),
		);
		const second = path.join(dir, "second.recordly");
		run(["zoom", "batch", first, "--file", specs, "--output", second]);
		assert.equal(run(["zoom", "list", second]).length, 3);
		const third = path.join(dir, "third.recordly");
		run(["zoom", "remove", second, "--id", "zoom-two", "--output", third]);
		assert.deepEqual(
			run(["zoom", "list", third]).map((z) => z.id),
			["zoom-one", "zoom-three"],
		);
	}));
test("invalid zooms, unknown flags, duplicates and existing output fail without writes", () =>
	fixture(async (dir, input) => {
		const target = path.join(dir, "out.recordly");
		const base = ["zoom", "add", input, "--output", target];
		for (const spec of [
			["--start", "3", "--end", "2"],
			["--start", "1", "--end", "2", "--scale", "2"],
			["--start", "1", "--end", "2", "--x", "1.1"],
			["--start", "x", "--end", "2"],
			["--start", "1", "--end", "2", "--mode", "yes"],
			["--start", "1", "--end", "2", "--wat", "x"],
			["--start", "1", "--start", "2", "--end", "3"],
		])
			run([...base, ...spec], false);
		await writeFile(target, "retain");
		run([...base, "--start", "1", "--end", "2"], false);
		assert.equal(await readFile(target, "utf8"), "retain");
		run(["zoom", "remove", input, "--id", "missing", "--output", target], false);
	}));
test("overlapping batch fails as a whole", () =>
	fixture(async (dir, input) => {
		const specs = path.join(dir, "zooms.json");
		await writeFile(
			specs,
			JSON.stringify([
				{ start: 1, end: 3 },
				{ start: 2, end: 4 },
			]),
		);
		assert.match(
			run(
				[
					"zoom",
					"batch",
					input,
					"--file",
					specs,
					"--output",
					path.join(dir, "out.recordly"),
				],
				false,
			).error,
			/overlaps/,
		);
	}));
test("create and validated deep edit preserve untouched nested settings", () =>
	fixture(async (dir, input) => {
		const video = path.join(dir, "recording.mp4");
		await writeFile(video, "fixture");
		const created = path.join(dir, "created.recordly");
		run(["create", video, "--output", created]);
		assert.equal(run(["inspect", created]).videoPath, video);
		const patch = path.join(dir, "patch.json");
		await writeFile(
			patch,
			JSON.stringify({
				webcam: { mirror: false },
				trimRegions: [{ id: "cut-1", startMs: 0, endMs: 500 }],
				speedRegions: [{ id: "speed-1", startMs: 500, endMs: 1000, speed: 1.5 }],
			}),
		);
		const edited = path.join(dir, "edited.recordly");
		run(["edit", input, "--patch", patch, "--output", edited]);
		const result = run(["inspect", edited]);
		assert.equal(result.editor.webcam.sourcePath, "/camera.mp4");
		assert.equal(result.editor.webcam.mirror, false);
		await writeFile(patch, '{"webcam":{"miror":false}}');
		run(["edit", input, "--patch", patch, "--output", path.join(dir, "bad.recordly")], false);
	}));
test("export validates options and output before app launch", () =>
	fixture(async (dir, input) => {
		const target = path.join(dir, "existing.mp4");
		await writeFile(target, "original");
		run(["export", input, "--output", target], false);
		assert.equal(await readFile(target, "utf8"), "original");
		run(["export", input, "--output", path.join(dir, "out.mp4"), "--fps", "25"], false);
	}));
test("saving into another directory keeps relative media references", () =>
	fixture(async (dir, input, original) => {
		original.videoPath = "video.mp4";
		original.editor.webcam.sourcePath = "camera.mp4";
		original.editor.guestCamera.segments[0].videoPath = "guest.mp4";
		original.editor.audioRegions[0].audioPath = "guest.m4a";
		await writeFile(input, JSON.stringify(original));
		await mkdir(path.join(dir, "nested"));
		const out = path.join(dir, "nested", "moved.recordly");
		run(["zoom", "add", input, "--start", "1", "--end", "2", "--output", out]);
		const saved = JSON.parse(await readFile(out));
		assert.equal(saved.videoPath, path.join(dir, "video.mp4"));
		assert.equal(saved.editor.webcam.sourcePath, path.join(dir, "camera.mp4"));
		assert.equal(saved.editor.guestCamera.segments[0].videoPath, path.join(dir, "guest.mp4"));
		assert.equal(saved.editor.audioRegions[0].audioPath, path.join(dir, "guest.m4a"));
	}));

test("export rejects unsupported encoding modes and rendering backends before media access", () =>
	fixture(async (dir, input) => {
		for (const [flag, value, message] of [
			["--encoding-mode", "ultrafast", "encoding-mode must be quality, balanced, or fast"],
			["--render-backend", "canvas", "render-backend must be webgl or webgpu"],
			["--backend", "native", "backend must be auto, webcodecs, or breeze"],
		]) {
			const result = run(["export", input, "--output", path.join(dir, "out.mp4"), flag, value], false);
			assert.equal(result.error, message);
		}
	}));
test("export accepts explicit backend and encoding choices without changing the source project", () =>
	fixture(async (dir, input, original) => {
		for (const backend of ["webgl", "webgpu"]) {
			for (const mode of ["quality", "balanced", "fast"]) {
				const result = run([
					"export", input, "--output", path.join(dir, "out.mp4"),
					"--render-backend", backend, "--encoding-mode", mode,
				], false);
				assert.match(result.error, /ENOENT/);
			}
		}
		assert.deepEqual(JSON.parse(await readFile(input, "utf8")), original);
	}));

test("export accepts each encoding backend without modifying the project", () =>
	fixture(async (dir, input, original) => {
		for (const backend of ["auto", "webcodecs", "breeze"]) {
			const result = run(["export", input, "--output", path.join(dir, "out.mp4"), "--backend", backend], false);
			assert.match(result.error, /ENOENT/);
		}
		assert.deepEqual(JSON.parse(await readFile(input, "utf8")), original);
	}));
