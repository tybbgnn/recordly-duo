# Long MP4 export fixes

Preserve resolution, frame rate and the selected bitrate. The native H.264 path now honors the existing encoding-mode preference, keeps threshold batching under encoder backpressure, and avoids complete rerenders for disk, permission, quota and I/O failures. Actual encoder failures retain their fallback. Quality mode remains quality mode.

## Validation

The five relevant Vitest files pass 110 tests. TypeScript and the production build pass. Tests cover mode negotiation, cancellation, ordered batches, draining the final partial batch and both retry layers.

A real project excerpt was exported at 2938×1652, 60 fps, quality mode, 8 seconds and 480 frames. Five alternating runs isolated the batching change. The other two fixes were present on both sides and do not affect a successful quality-mode export.

| Run | Baseline seconds | Candidate seconds |
| --- | ---: | ---: |
| 1 | 34.382 | 33.117 |
| 2 | 29.863 | 24.001 |
| 3 | 24.739 | 23.892 |
| 4 | 24.693 | 24.326 |
| 5 | 23.006 | 23.136 |

Median elapsed time was 24.739 versus 24.001 seconds. The difference is smaller than the observed spread, so this does not establish a repeatable overall speedup. The M5 machine had 16GB RAM and an existing long export continued during the comparison. Timings cover the application's export-to-save operation, excluding process startup.

All ten outputs succeeded, contained 480 frames at 60 fps and an audio track, and decoded completely. The final pair had identical decoded frames, SSIM 1.000000, and identical compressed audio payload hashes. The excerpt contained both camera overlays but only the guest audio sidecar; it is not a dual-voice acceptance test. The full long project was not rerun.

Two of three existing browser guest-camera tests failed to open their 450ms MediaRecorder fixture in the available Chromium build. The edited-audio test passed. This suite is not reported as passing. The real export comparison separately exercised both overlays.

Discarding alpha and adding an intermediate 2D canvas were tested separately and were not adopted. A synthetic encoder-only latency-mode comparison also did not establish a speedup.

The staged application was assembled from the verified installed runtime and this checkout's compiled renderer/main files. All 164 compiled files matched, ASAR header integrity was updated, and `codesign --verify --deep --strict` passed. It has not replaced or normally launched in place of the running application. Installed-app permissions and a complete long-recording acceptance remain unverified.
