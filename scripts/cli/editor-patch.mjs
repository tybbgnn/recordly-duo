const fail = (path, detail) => {
	throw new Error(`${path}: ${detail}`);
};
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const number = (min, max) => (v, p) => {
	if (!Number.isFinite(v) || v < min || v > max) fail(p, `expected number ${min}..${max}`);
};
const integer =
	(min = 0, max = Number.MAX_SAFE_INTEGER) =>
	(v, p) => {
		number(min, max)(v, p);
		if (!Number.isSafeInteger(v)) fail(p, "expected integer");
	};
const boolean = (v, p) => {
	if (typeof v !== "boolean") fail(p, "expected boolean");
};
const string = (v, p) => {
	if (typeof v !== "string" || !v.trim()) fail(p, "expected nonempty string");
};
const choices =
	(...values) =>
	(v, p) => {
		if (!values.includes(v)) fail(p, `expected one of ${values.join(", ")}`);
	};
const nullable = (check) => (v, p) => {
	if (v !== null) check(v, p);
};
const shape =
	(fields, required = []) =>
	(v, p) => {
		if (!object(v)) fail(p, "expected object");
		for (const key of Object.keys(v)) {
			if (!Object.hasOwn(fields, key)) fail(`${p}.${key}`, "unsupported field");
			fields[key](v[key], `${p}.${key}`);
		}
		for (const key of required) if (!Object.hasOwn(v, key)) fail(`${p}.${key}`, "required");
	};
const array = (check) => (v, p) => {
	if (!Array.isArray(v)) fail(p, "expected array");
	const ids = new Set();
	v.forEach((item, index) => {
		check(item, `${p}[${index}]`);
		if (item.id !== undefined) {
			if (ids.has(item.id)) fail(p, `duplicate id ${item.id}`);
			ids.add(item.id);
		}
	});
};
const rangeFields = { startMs: integer(), endMs: integer(1) };
const range =
	(fields = {}, required = []) =>
	(v, p) => {
		shape({ ...rangeFields, ...fields }, ["startMs", "endMs", ...required])(v, p);
		if (v.endMs <= v.startMs) fail(p, "endMs must be greater than startMs");
	};
const region = (fields = {}, required = []) =>
	range({ id: string, ...fields }, ["id", ...required]);
const crop = (v, p) => {
	shape(
		{
			x: number(0, 1),
			y: number(0, 1),
			width: number(Number.MIN_VALUE, 1),
			height: number(Number.MIN_VALUE, 1),
		},
		["x", "y", "width", "height"],
	)(v, p);
	if (v.x + v.width > 1.00000001 || v.y + v.height > 1.00000001)
		fail(p, "crop exceeds source bounds");
};
const webcam = shape({
	enabled: boolean,
	mirror: boolean,
	loop: boolean,
	reactToZoom: boolean,
	sourcePath: nullable(string),
	timeOffsetMs: integer(-Number.MAX_SAFE_INTEGER),
	shape: choices("circle", "squircle", "rectangle"),
	previewFrame: choices("standard", "soft-blur"),
	corner: choices("top-left", "top-right", "bottom-left", "bottom-right"),
	positionPreset: choices(
		"top-left",
		"top-center",
		"top-right",
		"center-left",
		"center",
		"center-right",
		"bottom-left",
		"bottom-center",
		"bottom-right",
		"custom",
	),
	positionX: number(0, 1),
	positionY: number(0, 1),
	size: number(10, 100),
	width: number(10, 100),
	height: number(10, 100),
	roundness: number(0, 100),
	roundnessVersion: choices(1),
	shadow: number(0, 1),
	margin: number(0, 96),
	cropRegion: crop,
	visibleRanges: array(range()),
});
const trackSettings = (v, p) => {
	if (!object(v)) fail(p, "expected track map");
	for (const [key, setting] of Object.entries(v)) {
		if (["__proto__", "prototype", "constructor"].includes(key)) fail(p, "invalid track id");
		shape({ volume: number(0, 1), normalize: boolean }, ["volume", "normalize"])(
			setting,
			`${p}.${key}`,
		);
	}
};
const aspectRatio = (v, p) => {
	if (v === "native") return;
	if (typeof v !== "string" || !/^[1-9]\d*:[1-9]\d*$/.test(v))
		fail(p, "expected native or positive W:H");
};
const padding = (v, p) => {
	if (typeof v === "number") return number(0, 100)(v, p);
	shape(
		{
			top: number(0, 100),
			bottom: number(0, 100),
			left: number(0, 100),
			right: number(0, 100),
			linked: boolean,
		},
		["top", "bottom", "left", "right", "linked"],
	)(v, p);
	if (v.linked && ![v.bottom, v.left, v.right].every((n) => n === v.top))
		fail(p, "linked padding must have equal sides");
};
const audioRegion = (v, p) => {
	region(
		{
			audioPath: string,
			volume: number(0, 1),
			normalize: boolean,
			trackIndex: integer(),
			guestSourceRange: range(),
			guestAudioOffsetMs: integer(-Number.MAX_SAFE_INTEGER),
		},
		["audioPath", "volume"],
	)(v, p);
	if (v.guestAudioOffsetMs !== undefined) {
		if (!v.guestSourceRange) fail(p, "guestAudioOffsetMs requires guestSourceRange");
		const limit = Math.min(
			1000,
			Math.max(
				0,
				Math.floor((v.guestSourceRange.endMs - v.guestSourceRange.startMs - 100) / 10) * 10,
			),
		);
		if (Math.abs(v.guestAudioOffsetMs) > limit)
			fail(p, `guestAudioOffsetMs exceeds segment limit ${limit}`);
	}
};
export const editorPatchFields = {
	trimRegions: array(region()),
	speedRegions: array(region({ speed: choices(0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2) }, ["speed"])),
	zoomRegions: array(
		region(
			{
				depth: choices(1, 2, 3, 4, 5, 6),
				focus: shape({ cx: number(0, 1), cy: number(0, 1) }, ["cx", "cy"]),
				mode: choices("auto", "manual"),
				focusSpace: choices("source", "viewport"),
			},
			["depth", "focus"],
		),
	),
	clipRegions: array(
		region(
			{
				sourceStartMs: integer(),
				sourceMinMs: integer(),
				sourceMaxMs: integer(),
				speed: number(Number.MIN_VALUE, 100),
				muted: boolean,
				showSourceAudio: boolean,
			},
			["speed"],
		),
	),
	audioRegions: array(audioRegion),
	webcam,
	guestCamera: nullable(
		shape({ webcam, segments: array(range({ videoPath: string }, ["videoPath"])) }),
	),
	defaultSourceAudioTrackSettings: trackSettings,
	wallpaper: string,
	aspectRatio,
	padding,
	cropRegion: crop,
	borderRadius: number(0, 50),
	shadowIntensity: number(0, 100),
	backgroundBlur: number(0, 8),
	zoomMotionBlur: number(0, 2),
	showCursor: boolean,
	loopCursor: boolean,
	connectZooms: boolean,
};
export function validateEditorPatch(patch) {
	shape(editorPatchFields)(patch, "editor");
	return patch;
}
export function mergeEditorPatch(editor, patch) {
	const result = { ...editor };
	for (const [key, value] of Object.entries(patch)) {
		result[key] =
			object(value) && object(editor[key]) ? mergeEditorPatch(editor[key], value) : value;
	}
	return result;
}
export function validateProject(project) {
	if (!object(project) || !Number.isInteger(project.version) || ![1, 2].includes(project.version))
		fail("project.version", "supported versions are 1 and 2");
	string(project.videoPath, "project.videoPath");
	if (!object(project.editor)) fail("project.editor", "expected object");
	return project;
}
