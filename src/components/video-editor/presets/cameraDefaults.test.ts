import { beforeEach, afterEach, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ previous: { current: null as unknown } }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	useRef: () => hooks.previous,
	useEffect: (effect: () => void) => effect(),
}));

import {
	DEFAULT_EDITOR_PREFERENCES,
	loadEditorPreferences,
	saveEditorPreferences,
} from "../editorPreferences";
import { guestMediaFromRecording } from "../guestMedia";
import { normalizeProjectEditor } from "../projectPersistence";
import { useEditorPreferencesPersistence } from "./useEditorPreferencesPersistence";

type Input = Parameters<typeof useEditorPreferencesPersistence>[0];
const restoringPreferencesRef = { current: false };
const segments = [
	{ startMs: 100, endMs: 1000, videoPath: "/new-guest.webm", audioPath: "/new-audio.webm" },
];
function render(appearance: Partial<Input["appearance"]> = {}) {
	useEditorPreferencesPersistence({
		enabled: true,
		restoringPreferencesRef,
		appearance: { ...DEFAULT_EDITOR_PREFERENCES, ...appearance } as Input["appearance"],
		aspectRatio: "native",
		whisperExecutablePath: null,
		whisperModelPath: null,
	});
}
beforeEach(() => {
	hooks.previous.current = null;
	restoringPreferencesRef.current = false;
	const store = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => store.set(key, value),
	});
});
afterEach(() => vi.unstubAllGlobals());

it("remembers independent camera edits for the next recording without carrying its sources or timing", () => {
	const guestCamera = guestMediaFromRecording(segments, loadEditorPreferences().guestWebcam)
		.guest!;
	const webcam = { ...DEFAULT_EDITOR_PREFERENCES.webcam };
	render({ webcam, guestCamera });
	render({
		webcam: {
			...webcam,
			width: 23,
			shadow: 0,
			sourcePath: "/old-host.webm",
			timeOffsetMs: 400,
		},
		guestCamera: {
			...guestCamera,
			webcam: {
				...guestCamera.webcam,
				width: 27,
				mirror: true,
				positionX: 0.12,
				timeOffsetMs: 800,
				visibleRanges: [{ startMs: 10, endMs: 20 }],
				loop: true,
			},
		},
	});
	const saved = loadEditorPreferences();
	expect(saved.webcam).toMatchObject({ width: 23, shadow: 0, sourcePath: null, timeOffsetMs: 0 });
	expect(saved.guestWebcam).toMatchObject({
		width: 27,
		mirror: true,
		positionX: 0.12,
		sourcePath: null,
		timeOffsetMs: 0,
		loop: false,
	});
	const next = guestMediaFromRecording(segments, saved.guestWebcam).guest!;
	expect(next.webcam).toMatchObject({
		width: 27,
		mirror: true,
		positionX: 0.12,
		enabled: true,
		sourcePath: null,
		timeOffsetMs: 0,
		loop: false,
	});
	expect(next.webcam.visibleRanges).toBeUndefined();
	expect(next.segments).toEqual([{ startMs: 100, endMs: 1000, videoPath: "/new-guest.webm" }]);
});

it("reopens the project's own guest look and only later explicit edits update defaults", () => {
	saveEditorPreferences({ guestWebcam: { width: 29, shadow: 0.4 } });
	render();
	const guestCamera = guestMediaFromRecording(segments).guest!;
	const reopened = normalizeProjectEditor({
		guestCamera: { ...guestCamera, webcam: { ...guestCamera.webcam, width: 40, shadow: 0.7 } },
	}).guestCamera!;
	restoringPreferencesRef.current = true;
	render({ guestCamera: reopened });
	expect(reopened.webcam.width).toBe(40);
	expect(loadEditorPreferences().guestWebcam).toMatchObject({ width: 29, shadow: 0.4 });
	render({ guestCamera: { ...reopened, webcam: { ...reopened.webcam, width: 32 } } });
	expect(loadEditorPreferences().guestWebcam).toMatchObject({ width: 32, shadow: 0.4 });
	render({ guestCamera: null });
	expect(loadEditorPreferences().guestWebcam.width).toBe(32);
});

it("uses the observed usual guest look when no guest preference exists and preserves host settings", () => {
	saveEditorPreferences({ webcam: { width: 21, shadow: 0 } });
	expect(loadEditorPreferences().webcam).toMatchObject({ width: 21, shadow: 0 });
	expect(loadEditorPreferences().guestWebcam).toMatchObject({
		shape: "circle",
		width: 20,
		height: 50,
		size: 20,
		positionPreset: "custom",
		positionX: 0.05,
		positionY: 0.95,
		mirror: false,
		shadow: 0.2,
		margin: 10,
		previewFrame: "standard",
	});
});
