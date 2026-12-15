# IRON FRONT  /  Black Foundry

![VX-07 Vanguard in the launch bay](docs/images/hangar.jpg)

Pilot the VX-07 Vanguard out of Bay 07. Clear the refinery guard, survive the reinforcements, and bring down ARK-IX Cerberus when it enters the yard. This is a single replayable mission for desktop keyboard and mouse.

## Play

From GitHub, choose **Code → Download ZIP** and extract the archive, or clone the repository. Open **[IRON FRONT.html](./IRON%20FRONT.html)** in desktop Chrome or Edge with hardware acceleration enabled. The offline edition embeds the game, models, shaders, music synthesis, textures and Three.js. Give the first launch a moment to prepare the shaders. Select **Deploy** or press **Enter** to start.

**Inspect Mech** opens the hangar turntable. Drag to orbit, scroll to zoom, and try the six armor finishes. The game remembers paint, volume, sensitivity, render scale, camera shake and performance overlay preferences when local storage is available.

| Action | Input |
| --- | --- |
| Move and strafe | W A S D |
| Walk slowly | Hold C while moving |
| Aim | Mouse or arrow keys |
| Lock or release target | Q or middle mouse |
| Cycle targets | E or mouse wheel |
| Rotary cannon | Hold left mouse |
| Six-missile salvo | Right mouse |
| Quick boost | Shift, with an optional direction |
| Jump and sustain flight | Tap or hold Space |
| Pause or resume | P or Esc |
| Skip deployment | Space, Enter or click |
| Inspect or leave hangar viewer | V |
| Fullscreen / mute | F / M |
| Performance overlay | Backquote |

The camera follows your target while locked. The lock can transfer after a kill. Press Q again when the next formation arrives. If the browser releases the pointer, select **Resume**. You can also use the arrow keys to turn when mouse capture is unavailable.

### Surviving the yard

![Vanguard clears the core sweep during the Cerberus encounter](docs/images/overdrive.jpg)

- Watch heat beside the reticle. Short breaks let the cannon cool before a forced vent. Missiles reload independently.
- Freight crates can be destroyed. Fuel cells explode and can damage nearby units, including Vanguard. Pump stations provide more durable cover. You can land on elevated structures.
- The first two clearances repair up to 260 armor and replenish energy. Flight and quick boosts draw from the same reserve. Land to recharge.
- Cerberus changes its attack pattern at half armor. Leave the red artillery circles. When the core winds up and the deck lights up, fly over the sweep or dash clear of the marked path.

## Build and edit

The editable project includes ready-to-load GLBs and maps. Blender is needed only to regenerate them. On this workstation, run these commands from the project root in PowerShell. Use `npm.cmd ci` for a fresh checkout with no dependencies installed.

```powershell
if (Test-Path .\tools\validate_environment.ps1) { .\tools\validate_environment.ps1 }
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
npm.cmd ci
npm.cmd run dev
```

The development address is [127.0.0.1:5173](http://127.0.0.1:5173/). Run `npm.cmd run standalone` to rebuild both the double-click HTML and the static site in `dist/`. Use `npm.cmd run preview` to serve the latter. For remote hosting, serve all of `dist/` over HTTPS.

| Source | Contents |
| --- | --- |
| [source/vanguard.blend](source/vanguard.blend) | Named pivot hierarchy, layered armor, actuator links, jets and rotary assembly |
| [source/hostiles.blend](source/hostiles.blend) | Wasp, Warden, Sentry and the four-legged Cerberus |
| [source/foundry.blend](source/foundry.blend) | Hangar and industrial modules laid out for individual editing |
| [web/world.js](web/world.js) | Level assembly, instancing, weather, cranes and airlock |
| [web/vanguard.js](web/vanguard.js) · [web/hostiles.js](web/hostiles.js) | Procedural poses, inverse kinematics, animated joints, damage and enemy behavior |
| [web/combat.js](web/combat.js) · [web/fx.js](web/fx.js) | Flight, collisions, targeting, mission state, GPU particles and debris |
| [web/render.js](web/render.js) · [web/surfaces.js](web/surfaces.js) | Lighting, post-processing, metal wear, water and the apron |
| [web/audio.js](web/audio.js) | Procedural PCM generation, Web Audio mixer and adaptive score |
| [web/main.js](web/main.js) · [web/hud.js](web/hud.js) | Scene transitions, input, cameras, preferences and instrumentation |

The Blender scripts overwrite the matching editable files, exported GLBs and generated maps. Save any manual edits under a separate filename first. The scripts bake local occlusion using geometry ray queries, pack material data, and arrange the editable libraries before exporting their runtime versions. The browser animates the rigid assemblies using their named pivots. Keep those names and the custom vertex channels when editing.

```powershell
& 'D:\Blender\blender.exe' -b --factory-startup --python-exit-code 1 -P tools/build_vanguard.py
& 'D:\Blender\blender.exe' -b --factory-startup --python-exit-code 1 -P tools/build_hostiles.py
& 'D:\Blender\blender.exe' -b --factory-startup --python-exit-code 1 -P tools/build_foundry.py
& 'D:\Blender\blender.exe' -b --factory-startup --python-exit-code 1 -P tests/assets.py
npm.cmd run standalone
```

## Rendering

The WebGPU path combines microfacet materials, baked occlusion and procedural HDR environment lighting with moving lights, filtered shadows, a reflected camera for wet patches, GTAO, a shadow-tested 14-step atmospheric integration and temporal reprojection. The final pass applies depth-dependent blur in cinematic shots, bloom, highlight compression, color grading and film grain. TSL builds the shader graphs. The grade has native WGSL and GLSL implementations.

Lighting is a hybrid approximation. The engine does not trace global illumination or reflections in real time. The standard 100% scale caps the internal render at 1920 pixels wide or 1260 high, whichever limit is reached first. The settings slider adjusts that scale between 50% and 125%. Frame rate depends on the browser, display, resolution and GPU.

Use `?stats` to show diagnostics on launch. Use `?fast` for the lighter path or `?webgl` to request WebGL 2. The lighter path keeps PBR, HDR, shadows, bloom, atmospheric fog and particles, uses FXAA, and skips the reflected camera, GTAO, temporal reprojection and ray-marched sun shafts. If no supported GPU backend is available, try a hardware-accelerated desktop browser.

The game uses [Three.js](web/public/THREE-LICENSE.txt), Vite for bundling and Playwright for tests. All game models, maps, paint markings, animation, sound and music are generated from this project's own source. The interface uses local system fonts. Rendering references include the Three.js documentation for [environment prefiltering](https://threejs.org/docs/pages/PMREMGenerator.html), [ambient occlusion](https://threejs.org/docs/pages/GTAONode.html) and [temporal reprojection](https://threejs.org/docs/pages/TemporalReprojectNode.html).

## Verify and record

See the [verification report](docs/IRON-FRONT-QA.md) for frame timing, capture details, asset checks and the tested HTML checksum.

`npm.cmd test` runs deterministic combat fixtures. With the dev server running, the browser tests below use a temporary local Chrome profile and drive keyboard and mouse inputs. They check runtime errors and save images under `captures/`.

```powershell
npm.cmd test
npm.cmd run browser -- --name=flight --defeat
npm.cmd run browser -- --name=compatibility --webgl --skip
npm.cmd run browser -- --name=mission --mission --width=1600
```

To capture the offline version, make FFmpeg available on PATH or set `IRON_FFMPEG` to the full executable path. The recorder samples the game tab at 30 fps, taps the game's own Web Audio output and uses FFmpeg for H.264/AAC encoding. The test never requests a microphone or desktop capture.

```powershell
$env:IRON_URL = [System.Uri]::new((Resolve-Path -LiteralPath '.\IRON FRONT.html').Path).AbsoluteUri
if (Test-Path .\tools\validate_environment.ps1) {
  $env:IRON_FFMPEG = (& .\tools\validate_environment.ps1 -Json | ConvertFrom-Json).ffmpeg.path
}
npm.cmd run browser -- --name=recording --mission --record --width=1600
```
