import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const [target, host, guest] = process.argv.slice(2);
if (!target || !host || !guest)
	throw Error(
		"Usage: node scripts/verify-duo-audio-sources.mjs target.mp4 host-loop.wav guest-loop.wav",
	);
const ffmpeg =
	process.env.FFMPEG ||
	fileURLToPath(new URL("../node_modules/ffmpeg-static/ffmpeg", import.meta.url));
function envelope(file) {
	const r = spawnSync(
		ffmpeg,
		[
			"-v",
			"error",
			"-i",
			file,
			"-vn",
			"-ac",
			"1",
			"-ar",
			"8000",
			"-af",
			"highpass=f=250,lowpass=f=3400",
			"-f",
			"f32le",
			"pipe:1",
		],
		{ maxBuffer: 256 * 1024 * 1024 },
	);
	if (r.error) throw r.error;
	if (r.status !== 0) throw Error(r.stderr.toString());
	const audio = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength / 4);
	const values = [];
	for (let i = 0; i + 160 <= audio.length; i += 160) {
		let sum = 0;
		for (let j = 0; j < 160; j++) sum += audio[i + j] ** 2;
		values.push(Math.sqrt(sum / 160));
	}
	if (values.length < 250) throw Error(`Audio must contain at least 5 seconds: ${file}`);
	return values;
}
function score(samples, template) {
	let best = -1,
		bestPhase = 0;
	const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
	const centered = samples.map((v) => v - mean),
		sumSq = centered.reduce((a, b) => a + b * b, 0);
	if (sumSq < 1e-12) return { correlation: 0, phaseSeconds: 0 };
	for (let phase = 0; phase < template.length; phase++) {
		let dot = 0,
			ts = 0,
			tss = 0;
		for (let i = 0; i < samples.length; i++) {
			const v = template[(i + phase) % template.length];
			dot += centered[i] * v;
			ts += v;
			tss += v * v;
		}
		const c = dot / Math.sqrt(sumSq * (tss - (ts * ts) / samples.length));
		if (c > best) {
			best = c;
			bestPhase = phase;
		}
	}
	return { correlation: Number(best.toFixed(4)), phaseSeconds: bestPhase * 0.02 };
}
const output = envelope(target),
	h = envelope(host),
	g = envelope(guest),
	windowSeconds = 12,
	rows = [];
for (let start = 0; start + 250 <= output.length; start += 500) {
	const segment = output.slice(start, start + windowSeconds * 50);
	rows.push({
		startSeconds: start * 0.02,
		endSeconds: (start + segment.length) * 0.02,
		host: score(segment, h),
		guest: score(segment, g),
	});
}
console.log(
	JSON.stringify(
		{
			target,
			references: { host, guest },
			method: "250–3400 Hz RMS envelope, 20 ms frames, max circular Pearson correlation; calibration controls required, score is evidence not a universal pass threshold",
			rows,
		},
		null,
		2,
	),
);
