import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../paths/binaries", () => ({ ensureNativeWindowListBinary: vi.fn() }));
vi.mock("../utils", () => ({ parseWindowId: (id: string) => Number(id.split(":")[1]) || null }));
vi.mock("../windowsWindowControl", () => ({ resolveWindowsWindowBounds: vi.fn() }));
import { ensureNativeWindowListBinary } from "../paths/binaries";
import { setCachedNativeMacWindowSources, setCachedNativeMacWindowSourcesAtMs } from "../state";
import { getNativeMacWindowSources } from "./bounds";

let directory: string;
let launches: string;
const windows = [{ id: "window:123:0", name: "Recording window" }];

beforeEach(async () => {
	setCachedNativeMacWindowSources(null);
	setCachedNativeMacWindowSourcesAtMs(0);
	directory = await mkdtemp(path.join(os.tmpdir(), "recordly-window-list-test-"));
	launches = path.join(directory, "launches");
	const helper = path.join(directory, "window-list");
	await writeFile(
		helper,
		`#!${process.execPath}\nconst fs = require('node:fs');\nfs.appendFileSync(${JSON.stringify(launches)}, process.pid + '\\n');\nsetTimeout(() => process.stdout.write(${JSON.stringify(JSON.stringify(windows))}), 100);\n`,
	);
	await chmod(helper, 0o700);
	vi.mocked(ensureNativeWindowListBinary).mockResolvedValue(helper);
});

afterEach(async () => {
	vi.restoreAllMocks();
	await rm(directory, { recursive: true, force: true });
});

it.runIf(process.platform === "darwin")(
	"shares one native enumeration between concurrent callers",
	async () => {
		const results = await Promise.all(
			Array.from({ length: 12 }, () => getNativeMacWindowSources({ maxAgeMs: 250 })),
		);
		expect(results).toEqual(Array.from({ length: 12 }, () => windows));
		expect((await readFile(launches, "utf8")).trim().split("\n")).toHaveLength(1);
	},
);

it.runIf(process.platform === "darwin")(
	"keeps a slow enumeration fresh from its completion time",
	async () => {
		let now = 1000;
		vi.spyOn(Date, "now").mockImplementation(() => now);
		const first = getNativeMacWindowSources({ maxAgeMs: 250 });
		now = 2000;
		expect(await first).toEqual(windows);
		now = 2100;
		expect(await getNativeMacWindowSources({ maxAgeMs: 250 })).toEqual(windows);
		expect((await readFile(launches, "utf8")).trim().split("\n")).toHaveLength(1);
	},
);

it.runIf(process.platform === "darwin")(
	"allows another enumeration after a shared launch failure",
	async () => {
		vi.mocked(ensureNativeWindowListBinary).mockRejectedValueOnce(
			new Error("helper unavailable"),
		);
		expect(await getNativeMacWindowSources({ maxAgeMs: 0 })).toEqual([]);
		expect(await getNativeMacWindowSources({ maxAgeMs: 0 })).toEqual(windows);
	},
);

it
	.runIf(process.platform === "darwin")
	.each(["getNativeMacWindowSources", "getNativeMacWindowsFrontToBack"])(
	"terminates %s when its parent exits",
	async (enumerate) => {
		const { build } = await import("esbuild");
		const { execFile } = await import("node:child_process");
		const { promisify } = await import("node:util");
		const helper = path.join(directory, "window-list");
		await writeFile(
			helper,
			`#!${process.execPath}\nconst fs = require('node:fs');\nfs.appendFileSync(${JSON.stringify(launches)}, process.pid + '\\n');\nsetInterval(() => {}, 1000);\n`,
		);
		const parent = path.join(directory, "parent.cjs");
		await build({
			stdin: {
				contents: `import { existsSync } from 'node:fs'; import { ${enumerate} } from ${JSON.stringify(path.resolve("electron/ipc/cursor/bounds.ts"))}; void ${enumerate}(); setInterval(() => { if (existsSync(${JSON.stringify(launches)})) process.exit(0); }, 10);`,
				resolveDir: process.cwd(),
			},
			bundle: true,
			platform: "node",
			outfile: parent,
			plugins: [
				{
					name: "native-window-fixture",
					setup(builder) {
						builder.onResolve(
							{ filter: /(?:paths\/binaries|windowsWindowControl|\/utils)$/ },
							(args) => ({ path: args.path, namespace: "fixture" }),
						);
						builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({
							contents: args.path.endsWith("binaries")
								? `export const ensureNativeWindowListBinary = async () => ${JSON.stringify(helper)};`
								: args.path.endsWith("utils")
									? "export const parseWindowId = () => null;"
									: "export const resolveWindowsWindowBounds = () => null;",
						}));
					},
				},
			],
		});
		let pid: number | undefined;
		try {
			await promisify(execFile)(process.execPath, [parent], { timeout: 3000 });
			pid = Number((await readFile(launches, "utf8")).trim());
			const isAlive = () => {
				try {
					process.kill(pid!, 0);
					return true;
				} catch {
					return false;
				}
			};
			for (let attempt = 0; attempt < 20 && isAlive(); attempt++)
				await new Promise((resolve) => setTimeout(resolve, 25));
			expect(isAlive()).toBe(false);
		} finally {
			pid ??= Number(await readFile(launches, "utf8").catch(() => "")) || undefined;
			if (pid) {
				try {
					process.kill(pid);
				} catch {}
			}
		}
	},
);
