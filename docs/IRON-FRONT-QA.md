# IRON FRONT verification

The offline HTML, local Vite preview and editable Vite project were tested on Windows. The graphic above the Deploy button is an original canvas wordmark. The mech behind it is rendered by the same engine and model used in the mission.

## Full missions

Playwright piloted the game through keyboard and mouse inputs in an isolated Chrome 159.0.8154.59 profile. The mission test read the visible phase, target and player telemetry and held, released or pressed controls. It did not set the level, hit points, damage or victory flag. Both runs used the single-file HTML with WebGPU, full effects and 100% render scale. Each run defeated four initial defenders, five reinforcements and Cerberus, including the overdrive sweep and collapse. No JavaScript or GPU validation errors were reported.

| View | Outcome | Frame sample | Average FPS | 99th percentile | Longest interval |
| --- | --- | --- | --- | --- | --- |
| 1600 × 900 with video | Victory, 10 kills, 463 armor | 3,408 | 59.60 | 16.8 ms | 200.0 ms |
| 1920 × 1080 with screenshots | Victory, 10 kills, 634 armor | 3,441 | 59.36 | 16.8 ms | 149.9 ms |

These are wall-clock animation frame intervals during the visible mission, measured while the harness took screenshots. They exclude loading, the deployment film, the main menu and the results screen. Four intervals exceeded 25 ms at 900p and 20 at 1080p. Brief stalls are possible. These figures describe this machine and capture setup only. Chrome exposed NVIDIA and Ampere. Its adapter description field was empty.

The in-app browser showed **WebGPU**, **nvidia ampere**, **TRAA / GTAO / HDR**, and **No runtime errors**. An inspection sample at 1121 × 856 showed 60.0 FPS, 16.7 ms, 114 draws and 332,179 triangles. The overlay was toggled off after verification.

In the working directory the full capture is `captures/playthrough/Iron-Front.mp4`. FFmpeg verified 68.93 seconds, H.264 at 1600 × 900 and 30 fps, plus two-channel AAC. The audio begins at the first menu action. Peak sample level was −2.8 dB. Frame summaries are in `captures/playthrough/mission.json` and `captures/benchmark/mission.json`. The editable project archive omits the full recording and working screenshots.

## Other checks

- The forced WebGL 2 path was exercised in the offline file at 1280 × 720. The run covered inspection, paint changes, orbit, zoom, controls, settings, skipping deployment, locking, both attacks, flight, dash, pause, resume, backing against the wall, defeat, retry to 1000 armor, and return to the menu. No HTTP dependencies were requested.
- The simulation suite checks movement and cover, altitude, targeting convergence, projectile impacts, blast timing, evasion, heat, cooling, missile cadence, the core sweep, defeat, resets, the second boss phase and victory. Stationary test actors isolate the simulation at 30, 60, 120 and 144 Hz. These tests do not measure rendered performance.
- Blender 5.3 reopened every source file in background mode. The validation script checked for linked libraries and missing external images, then parsed the self-contained GLBs.

| Library | Editable mesh objects | GLB nodes | GLB triangles |
| --- | --- | --- | --- |
| Vanguard | 23 | 23 | 76,244 |
| Hostiles | 54 | 53 | 84,280 |
| Foundry kit | 28 | 28 | 85,604 |

The foundry file holds the individual modules. The browser instances them into the battle area. On-screen triangle totals include multiple rendering passes and vary with camera position.

## Reproducibility

Use the commands in [README.md](../README.md). The tests use scripted input against a real-time simulation. Input timing, camera direction, scattered shots, effects and remaining armor vary from one playthrough to another.

SHA-256 of the tested offline edition

`CC7391FE3800EC7CE64ABE966141DB11C17AB9FBB7EE49D8BC634D110D5AE1ED`
