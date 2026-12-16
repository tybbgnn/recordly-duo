#!/usr/bin/env node
import * as fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
	validateEditorPatch,
	validateProject,
	mergeEditorPatch,
	editorPatchFields,
} from "./cli/editor-patch.mjs";

const APP = "/Users/jessie/ai/codex拆解/final-post/双人版recordly/试用版/Recordly Duo.app";
const scales = [1.25, 1.5, 1.8, 2.2, 3.5, 5];
const help = `Recordly Duo CLI — 录后剪辑与增加缩放

  create VIDEO --output PROJECT.recordly
  inspect PROJECT.recordly
  zoom list PROJECT.recordly
  zoom add PROJECT.recordly --start SECONDS --end SECONDS [--scale 1.8]
       [--x 0.5 --y 0.5] [--mode auto|manual] [--id ID] --output NEW.recordly
  zoom batch PROJECT.recordly --file zooms.json --output NEW.recordly
  zoom remove PROJECT.recordly --id ID --output NEW.recordly
  edit PROJECT.recordly --patch editor.json --output NEW.recordly
  export PROJECT.recordly --output VIDEO.mp4 [--quality good] [--fps 30]
       [--encoding-mode quality|balanced|fast] [--render-backend webgl|webgpu]
       [--backend auto|webcodecs|breeze] [--timeout 600]

时间单位为秒；工程内保存为毫秒。倍率支持 1.25, 1.5, 1.8, 2.2, 3.5, 5。
auto 与界面“增加缩放”一致，有光标数据时跟随光标；manual 固定焦点。
焦点 x/y 是裁剪后画面内的 0..1 坐标。新增缩放不覆盖原缩放。
所有输出必须是新文件。export 需要 macOS 图形会话与固定试用包。
stdout 为 JSON，错误写 stderr 并返回非零退出码。
`;
const commands = {
	create: ["output"],
	inspect: [],
	edit: ["patch", "output"],
	"zoom list": [],
	"zoom add": ["start", "end", "scale", "x", "y", "mode", "id", "output"],
	"zoom batch": ["file", "output"],
	"zoom remove": ["id", "output"],
	export: ["output", "quality", "fps", "timeout", "encoding-mode", "render-backend", "backend"],
};
function parse(args) {
	if (!args.length || args.includes("--help") || args.includes("-h")) return { kind: "help" };
	const first = args.shift();
	const kind = first === "zoom" ? `zoom ${args.shift()}` : first;
	if (!Object.hasOwn(commands, kind)) throw new Error(`Unknown command: ${kind}`);
	const input = args.shift();
	if (!input || input.startsWith("--")) throw new Error("Input path is required");
	const options = {};
	while (args.length) {
		const flag = args.shift();
		const name = flag.startsWith("--") ? flag.slice(2) : "";
		if (!commands[kind].includes(name)) throw new Error(`Unknown option: ${flag}`);
		if (Object.hasOwn(options, name)) throw new Error(`Duplicate option: ${flag}`);
		const value = args.shift();
		if (!value || value.startsWith("--")) throw new Error(`Value required: ${flag}`);
		options[name] = value;
	}
	return { kind, input: path.resolve(input), options };
}
const required = (options, key) => {
	if (options[key] === undefined) throw new Error(`--${key} is required`);
	return options[key];
};
async function json(file) {
	return JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
}
async function project(file) {
	return validateProject(await json(file));
}
async function absent(file) {
	try {
		await fs.lstat(file);
	} catch (e) {
		if (e.code === "ENOENT") return;
		throw e;
	}
	throw new Error(`Output already exists: ${file}`);
}
function output(options, extension) {
	const file = path.resolve(required(options, "output"));
	if (path.extname(file).toLowerCase() !== extension)
		throw new Error(`Output must end in ${extension}`);
	return file;
}
async function writeProject(file, data) {
	await absent(file);
	const staging = await fs.mkdtemp(path.join(path.dirname(file), ".recordly-cli-"));
	try {
		const temp = path.join(staging, "project.recordly");
		await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
		await fs.link(temp, file);
	} finally {
		await fs.rm(staging, { recursive: true, force: true });
	}
	return { success: true, project: file };
}
function numeric(value, name, fallback) {
	if (value === undefined && fallback !== undefined) return fallback;
	if (value === undefined || String(value).trim() === "" || !Number.isFinite(Number(value)))
		throw new Error(`${name} must be a finite number`);
	return Number(value);
}
function zoom(spec) {
	if (!spec || typeof spec !== "object" || Array.isArray(spec))
		throw new Error("Each zoom must be an object");
	for (const key of Object.keys(spec))
		if (!["start", "end", "scale", "x", "y", "mode", "id"].includes(key))
			throw new Error(`Unknown zoom field: ${key}`);
	const scale = numeric(spec.scale, "scale", 1.8);
	if (!scales.includes(scale)) throw new Error(`scale must be one of ${scales.join(", ")}`);
	const region = {
		id: spec.id ?? `zoom-${randomUUID()}`,
		startMs: Math.round(numeric(spec.start, "start") * 1000),
		endMs: Math.round(numeric(spec.end, "end") * 1000),
		depth: scales.indexOf(scale) + 1,
		focus: { cx: numeric(spec.x, "x", 0.5), cy: numeric(spec.y, "y", 0.5) },
		mode: spec.mode ?? "auto",
		focusSpace: "viewport",
	};
	validateEditorPatch({ zoomRegions: [region] });
	return region;
}
function appendZooms(editor, additions) {
	const existing = editor.zoomRegions ?? [];
	validateEditorPatch({ zoomRegions: existing });
	const all = [...existing, ...additions];
	validateEditorPatch({ zoomRegions: all });
	for (const item of additions) {
		if (
			all.some(
				(other) =>
					other !== item && other.startMs < item.endMs && item.startMs < other.endMs,
			)
		)
			throw new Error(`Zoom ${item.id} overlaps another zoom`);
		if (
			editor.clipRegions?.length &&
			!editor.clipRegions.some(
				(clip) => clip.startMs <= item.startMs && clip.endMs >= item.endMs,
			)
		)
			throw new Error(`Zoom ${item.id} must fit inside one timeline clip`);
	}
	return { ...editor, zoomRegions: all };
}
function invalidateHistory(data, editor) {
	const result = { ...data, editor };
	delete result.history;
	return result;
}
function mediaPath(value, base) {
	if (value.startsWith("file:")) return fileURLToPath(value);
	return path.resolve(base, value);
}
function resolveProjectMedia(data, base) {
	const copy = structuredClone(data);
	const files = [copy.videoPath];
	copy.videoPath = mediaPath(copy.videoPath, base);
	for (const overlay of [copy.editor.webcam, copy.editor.guestCamera?.webcam]) {
		if (overlay?.sourcePath) {
			overlay.sourcePath = mediaPath(overlay.sourcePath, base);
			files.push(overlay.sourcePath);
		}
	}
	for (const item of copy.editor.guestCamera?.segments ?? []) {
		item.videoPath = mediaPath(item.videoPath, base);
		files.push(item.videoPath);
	}
	for (const item of copy.editor.audioRegions ?? []) {
		item.audioPath = mediaPath(item.audioPath, base);
		files.push(item.audioPath);
	}
	return { copy, files: files.map((file) => mediaPath(file, base)) };
}
async function exportProject(input, options) {
	if (process.platform !== "darwin") throw new Error("Export requires macOS and Recordly Duo");
	const target = output(options, ".mp4");
	await absent(target);
	const quality = options.quality ?? "good";
	if (!["medium", "good", "high", "source"].includes(quality))
		throw new Error("quality must be medium, good, high, or source");
	const fps = numeric(options.fps, "fps", 30);
	if (![24, 30, 60].includes(fps)) throw new Error("fps must be 24, 30, or 60");
	const encodingMode = options["encoding-mode"];
	if (encodingMode !== undefined && !["quality", "balanced", "fast"].includes(encodingMode))
		throw new Error("encoding-mode must be quality, balanced, or fast");
	const renderBackend = options["render-backend"];
	if (renderBackend !== undefined && !["webgl", "webgpu"].includes(renderBackend))
		throw new Error("render-backend must be webgl or webgpu");
	const backend = options.backend;
	if (backend !== undefined && !["auto", "webcodecs", "breeze"].includes(backend))
		throw new Error("backend must be auto, webcodecs, or breeze");
	const timeout = numeric(options.timeout, "timeout", 600);
	if (timeout < 1 || timeout > 86400) throw new Error("timeout must be 1..86400 seconds");
	const { copy: data, files } = resolveProjectMedia(await project(input), path.dirname(input));
	for (const file of files) await fs.access(file, constants.R_OK);
	await fs.access(APP);
	const staging = await fs.mkdtemp(path.join(path.dirname(target), ".recordly-export-"));
	const profile = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-cli-profile-"));
	const tempOutput = path.join(staging, "video.mp4");
	const tempProject = path.join(staging, "input.recordly");
	await fs.writeFile(tempProject, JSON.stringify(data), { mode: 0o600 });
	const env = { ...process.env };
	for (const key of Object.keys(env))
		if (
			key.startsWith("RECORDLY_SMOKE_") ||
			key.startsWith("RECORDLY_DEV_") ||
			key === "VITE_DEV_SERVER_URL" ||
			key === "ELECTRON_RUN_AS_NODE"
		)
			delete env[key];
	const args = ["-n", "-W", "-a", APP];
	for (const [key, value] of Object.entries({
		RECORDLY_SMOKE_EXPORT: "1",
		RECORDLY_SMOKE_EXPORT_PROJECT: tempProject,
		RECORDLY_SMOKE_EXPORT_OUTPUT: tempOutput,
		RECORDLY_SMOKE_EXPORT_QUALITY: quality,
		RECORDLY_SMOKE_EXPORT_FPS: String(fps),
		...(backend ? { RECORDLY_SMOKE_EXPORT_BACKEND: backend } : {}),
		...(backend === "breeze"
			? { RECORDLY_SMOKE_EXPORT_PIPELINE: "modern", RECORDLY_SMOKE_EXPORT_USE_NATIVE: "1" }
			: {}),
		...(encodingMode ? { RECORDLY_SMOKE_EXPORT_ENCODING_MODE: encodingMode } : {}),
		...(renderBackend ? { RECORDLY_SMOKE_EXPORT_RENDER_BACKEND: renderBackend } : {}),
	}))
		args.push("--env", `${key}=${value}`);
	args.push("--args", `--user-data-dir=${profile}`);
	const child = spawn("/usr/bin/open", args, { env, stdio: ["ignore", "ignore", "pipe"] });
	let launchError = null,
		exitCode = null,
		closed = false,
		stderr = "";
	child.stderr.on("data", (chunk) => {
		stderr = (stderr + chunk).slice(-4000);
	});
	child.on("error", (error) => {
		launchError = error;
	});
	child.on("close", (code) => {
		exitCode = code;
		closed = true;
	});
	const deadline = Date.now() + timeout * 1000;
	let completed = false;
	try {
		while (Date.now() < deadline) {
			if (launchError) throw launchError;
			if (closed && exitCode !== 0)
				throw new Error(`App launch failed (${exitCode}): ${stderr}`);
			let report;
			try {
				report = await json(`${tempOutput}.report.json`);
			} catch (e) {
				if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
			}
			if (report) {
				if (!report.success || report.phase !== "saved")
					throw new Error(`Export failed: ${report.error ?? JSON.stringify(report)}`);
				if (report.outputPath !== tempOutput)
					throw new Error("Export report output path mismatch");
				if (!(await fs.stat(tempOutput)).size)
					throw new Error("Export produced an empty file");
				await fs.copyFile(tempOutput, target, constants.COPYFILE_EXCL);
				completed = true;
				const closeDeadline = Date.now() + 5000;
				while (!closed && Date.now() < closeDeadline)
					await new Promise((resolve) => setTimeout(resolve, 100));
				return {
					success: true,
					output: target,
					report: { ...report, outputPath: target },
					exportSettings: {
						requestedBackend: backend ?? "default",
						actualBackend: report.metrics?.encodeBackend ?? null,
						requestedRenderBackend: renderBackend ?? "default",
						actualRenderBackend: report.metrics?.renderBackend ?? null,
						requestedEncodingMode: encodingMode ?? "default",
						actualEncodingMode: report.encodingMode ?? null,
					},
					...(!closed ? { diagnostics: { staging, profile } } : {}),
				};
			}
			if (closed)
				throw new Error(
					"App exited without an export report. Installed app may not support this CLI.",
				);
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		throw new Error(
			`Export timed out after ${timeout}s. Isolated app may still be running; diagnostics retained at ${staging} and ${profile}`,
		);
	} finally {
		if (!closed) child.kill();
		// Keep the private profile while Electron may still hold it; never remove live app data.
		if (completed && closed) await fs.rm(staging, { recursive: true, force: true });
		if (closed) await fs.rm(profile, { recursive: true, force: true });
	}
}
async function run(command) {
	const { kind, input, options } = command;
	if (kind === "help") {
		process.stdout.write(help);
		return;
	}
	if (kind === "create") {
		if (!(await fs.stat(input)).isFile()) throw new Error("Recording input must be a file");
		return writeProject(output(options, ".recordly"), {
			version: 2,
			videoPath: input,
			editor: {},
		});
	}
	if (kind === "export") return exportProject(input, options);
	const data = await project(input);
	if (kind === "inspect")
		return { ...data, cli: { supportedEditorFields: Object.keys(editorPatchFields) } };
	if (kind === "zoom list")
		return (data.editor.zoomRegions ?? []).map((item) => ({
			id: item.id,
			start: item.startMs / 1000,
			end: item.endMs / 1000,
			scale: scales[item.depth - 1],
			x: item.focus?.cx,
			y: item.focus?.cy,
			mode: item.mode ?? "auto",
			focusSpace: item.focusSpace ?? "viewport",
		}));
	let editor;
	if (kind === "edit")
		editor = mergeEditorPatch(
			data.editor,
			validateEditorPatch(await json(path.resolve(required(options, "patch")))),
		);
	if (kind === "zoom remove") {
		const id = required(options, "id");
		if (!(data.editor.zoomRegions ?? []).some((item) => item.id === id))
			throw new Error(`Zoom not found: ${id}`);
		editor = {
			...data.editor,
			zoomRegions: data.editor.zoomRegions.filter((item) => item.id !== id),
		};
	}
	if (kind === "zoom add") {
		const { output: ignored, ...spec } = options;
		editor = appendZooms(data.editor, [zoom(spec)]);
	}
	if (kind === "zoom batch") {
		const specs = await json(path.resolve(required(options, "file")));
		if (!Array.isArray(specs) || !specs.length)
			throw new Error("Zoom batch file must contain a nonempty JSON array");
		editor = appendZooms(data.editor, specs.map(zoom));
	}
	return writeProject(
		output(options, ".recordly"),
		resolveProjectMedia(invalidateHistory(data, editor), path.dirname(input)).copy,
	);
}
try {
	const result = await run(parse(process.argv.slice(2)));
	if (result !== undefined) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
	process.stderr.write(`${JSON.stringify({ success: false, error: error.message })}\n`);
	process.exitCode = 1;
}
