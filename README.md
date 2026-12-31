# 🌲 Timberline

**Five million snow-covered trees in your browser, at 60 fps.**

A WebGPU engine and snowboarding demo with zero runtime dependencies.

### 🏔️ [Try it live → trees.lulzx.com](https://trees.lulzx.com)

![A winding ski run through a snowy valley at sunset, seen from a cliff-edged ridge with long tree shadows](docs/opening.jpg)

| 🏂 On the run | 🌲 Over the forest | ❄️ Up close |
|---|---|---|
| ![Snowboarder taking off from a kicker](docs/ride.jpg) | ![Low flight over the treetops and village](docs/forest.jpg) | ![Snow-laden conifers up close](docs/closeup.jpg) |

## 🎿 The course

| 🏘️ The village | 🚩 The jump line |
|---|---|
| ![Cabins with lit windows beside the run](docs/village.jpg) | ![Kickers with flags above the village](docs/kicker.jpg) |

- 🛫 Ten kickers, a halfpipe, a mogul field and two sets of rollers
- 🪵 Seven log rails you can grind: land on one, then jump off
- 🏘️ A village with lit windows, and a chairlift up its own cut line
- 🚩 Slalom gates, safety nets on the tight bends, old ski tracks and boulders
- 🌲 A side trail through the trees, and ledge roads across the big slope

## ⚡ Performance

Measured over the full 30-second flight on an Apple M4 Pro in Chrome at 1920×1080:

| | |
|---|---|
| 🌲 Trees in the world | 5.05 million, across 10 × 10 km |
| 👀 Trees drawn per frame | about 500k typical, 1.4M in the widest views |
| ⏱️ GPU time per frame | 8.7 ms median, 10.6 ms at the 95th percentile |
| 🎯 Frames over the 11 ms budget | 2.3% |
| 🎞️ Frame rate | 60 fps, slowest frame 16.8 ms |

The timings are from the build just before the opening ridge was reshaped, and will be measured again on mains power. Results vary with power and load. In the worst runs on a busy laptop, 10–15% of frames went over budget. Below 20% battery, browser frames dropped to 30 fps, which matches Chrome's Energy Saver.

## 🎮 Controls

| Mode | Key | What you do |
|---|---|---|
| 🎬 Flight | `1` | Watch the 30-second camera flight. `Space` pauses |
| 🏂 Ride | `2` | `A`/`D` steer, `W` tuck, `S` brake, `Space` jump, `R` restart |
| 🦅 Explore | `3` | `WASD` move, drag to look, `Q`/`E` down and up, `Shift` fast |

`H` hides the panel. On a touchscreen, drag to steer and tap with a second finger to jump.

## 🚀 Run it locally

You need Node.js and a browser with WebGPU. There is nothing to install or build.

```sh
git clone https://github.com/Lulzx/timberline.git
cd timberline
npm start        # http://localhost:5173
```

URL options:

| Option | Effect |
|---|---|
| `?budget=11` | GPU time target, in milliseconds |
| `?res=1080` | Maximum render height |
| `?fixed&lod=4.2` | Turn the budget controller off and fix the detail level |
| `?mode=ride` | Start in a mode: `cine`, `ride` or `fly` |

## 🔧 How it works

1. 🗺️ **World.** Compute shaders raise the mountains, the run and its jumps are carved into them, and every tree is planted on the GPU at load.
2. ✂️ **Culling.** Each frame tests 25,600 tiles, then trees, then clusters of foliage, against the view and last frame's depth pyramid. Hidden trees are never drawn.
3. 🔍 **Detail.** A tree is an ordered list of small opaque clumps, and any prefix of that list is a valid coarser tree. The engine draws just enough to keep each clump a few pixels wide, so detail changes smoothly with distance. Far trees become 5-triangle, then 1-triangle silhouettes.
4. 🖌️ **Drawing.** Seven indirect draw calls cover every tree.
5. 🌅 **Shadows.** Three cached levels follow the camera and refresh a slice at a time. A fourth map covers the whole world and is baked once.
6. 📷 **Finish.** Temporal anti-aliasing, motion blur, bloom and a colour grade.

The renderer uses the display’s pixel density up to about 1.44 megapixels on touch devices and 2.36 megapixels on desktop. Rotating a phone preserves the pixel budget. The `res` option overrides that budget with a height limit.

On touch devices, the renderer uses a smaller shadow map and terrain grid, draws fewer distant trees with subpixel crowns, and reduces branch detail as the short edge drops toward 540 pixels.

A controller watches GPU time and adjusts clump size to stay inside the budget. If the GPU is still about to miss 60 fps, it lowers the resolution, and raises it again once there is room.

## 📁 Layout

```
engine/   renderer, culling, tree and world generation, shaders
game/     course, features, rider, cameras and UI
tools/    dev server, benchmark, checks, screenshots
```

## 🧪 Checks

These drive an installed copy of Google Chrome. Run `npm install` first.

```sh
npm run bench                      # startup time and real-time flight with GPU percentiles
node tools/verify.mjs occlusion    # culling must not change the picture
node tools/verify.mjs ride         # physics, collisions, kickers and rails
node tools/mobile.mjs              # wide phone view at 540p, timed on the host GPU
node tools/recover.mjs             # resolution climbs back after an overload
npm run shots -- shots 2 9 24      # stills at chosen times
```

Close other GPU-heavy apps before running the benchmark.

## 🚧 Known limits

- 📱 Not yet tested on real phones or in Safari.
- 🌬️ Trees are static, with no wind.

## 🙏 Inspiration

Inspired by [Steven Ickman's](https://x.com/stevenic) five-million-tree snowboarding scene, which draws on ideas from [@ToniMacaroniy](https://x.com/ToniMacaroniy). This is an independent implementation, written from scratch, and shares no code or assets with either.
