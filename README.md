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

One 30-second flight on an Apple M4 Pro on AC power in headless Chrome, with adaptive detail enabled. The renderer stayed at 1920×1080 for the entire flight.

| Metric | Result |
|---|---|
| 🌲 Trees in the world | 5,047,411 across 10.24 × 10.24 km |
| 👀 Trees drawn per frame | 492k median, 1.37M peak |
| ⏱️ GPU time per frame | 8.46 ms median, 10.27 ms at the 95th percentile |
| 🎯 GPU samples over the 11 ms budget | 1.44% of 1,801 samples |
| 🎞️ Chrome compositor | 60.03 events per second |

GPU clocks, power settings and background load affect these results. Adaptive rendering spends available time on finer branches. In this run the median detail target was 3 pixels, the finest setting. Compare fixed-detail runs when measuring the cost of a rendering change.

## 🎮 Controls

| Mode | Key | What you do |
|---|---|---|
| 🎬 Flight | `1` | Watch the 30-second camera flight. `Space` pauses |
| 🏂 Ride | `2` | `A`/`D` steer, `W` tuck, `W` with a turn to dig the edge in, `Shift` boost, `S` brake, hold and release `Space` to jump, `R` restart |
| 🦅 Explore | `3` | `WASD` move, drag to look, `Q`/`E` down and up, `Shift` fast |

`L` switches on blinking Christmas lights on every tree, in every mode. The scene eases to dusk while they are lit. `M` turns the sound on or off; it starts with your first click or key press. `H` hides the panel. On a touchscreen, drag to steer and tap with a second finger to jump.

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
| `?lights` | Start with the Christmas lights on |
| `?mute` | Start with the sound off |
| `?mode=ride` | Start in a mode: `cine`, `ride` or `fly` |

## 🔧 How it works

1. 🗺️ **World.** Compute shaders raise the mountains, the run and its jumps are carved into them, and every tree is planted on the GPU at load.
2. ✂️ **Culling.** Each frame tests 25,600 tiles, then trees, then clusters of foliage, against the view and last frame's depth pyramid. Hidden trees are never drawn.
3. 🔍 **Detail.** A tree is an ordered list of small opaque clumps, and any prefix of that list is a valid coarser tree. The engine draws just enough to keep each clump a few pixels wide, so detail changes smoothly with distance. Far trees become 5-triangle, then 1-triangle silhouettes.
4. 🖌️ **Drawing.** Seven indirect draw calls cover every tree.
5. 🎄 **Lights.** Bulbs reuse the visible-tree lists, so hidden trees cost nothing. Five more indirect draws hang up to 160 bulbs on each nearby tree, at the tips of branches that every detail level keeps. Trees drawn as silhouettes light up in their own fragment shader. The bulbs glow but do not light other objects.
6. 🌅 **Shadows.** Three cached levels follow the camera and refresh a slice at a time. A fourth map covers the whole world and is baked once.
7. 🏂 **Board.** Steering tips the board onto its edge. The sidecut and edge angle set the turn radius, and the snow sets how much force the edge can hold before it skids. Holding a turn tightens it, and releasing a clean one gives back some speed. Trees, rocks, posts, cabins and rails are solid: a graze knocks him, a direct hit throws him. Nets catch him, and gates bend and spring back.
8. ❄️ **Snow.** The board presses its track into a height map around the rider, 2.5 cm per texel. The terrain shader gives it depth and shadow. Carving cuts a slot, skidding scrapes a wide band, and powder takes a deep trench.
9. 🔊 **Sound.** Everything is synthesised in the browser, with no audio files: wind, trees, birds, the edge on snow, landings and falls.
10. 📷 **Finish.** Temporal anti-aliasing, motion blur, bloom and a colour grade.

The renderer uses the display’s pixel density up to about 1.44 megapixels on touch devices and 2.36 megapixels on desktop. Rotating a phone preserves the pixel budget. The `res` option overrides that budget with a height limit.

Desktop rendering gradually thins trees below 2.3 pixels of estimated height. The selection stays fixed per tree, and shadow maps keep the full forest. Terrain patches switch to a coarser index buffer once all their vertices lie on the parent surface. Distant shadow maps can move farther before refreshing.

On touch devices, the renderer uses a smaller shadow map and terrain grid, draws fewer distant trees with subpixel crowns, and reduces branch detail as the short edge drops toward 540 pixels.

A controller watches GPU time and adjusts clump size to stay inside the budget. If frames are still arriving late, it lowers the resolution by up to a quarter, or further on a GPU that cannot hold about 45 fps, and raises it again within seconds once there is room. High GPU times alone never lower it. On screens faster than 60 Hz it aims for the screen's full rate, and shows every second frame evenly if that cannot be held. If the lowest resolution is still too slow, it also thins distant trees and bulbs. Browsers without GPU timestamps are timed by how long each frame takes to complete, and they start at a lower resolution, as do Intel and software GPUs.

## 📁 Layout

```
engine/   renderer, culling, tree and world generation, shaders
game/     course, features, solid objects, rider, sound, cameras and UI
tools/    dev server, benchmark, checks, screenshots
```

## 🧪 Checks

These drive an installed copy of Google Chrome. Run `npm install` first.

```sh
npm run bench                      # startup time and real-time flight with GPU percentiles
npm run bench -- --json=flight.json # save frame samples and compositor event times
node tools/stability.mjs           # measure shimmer at three stationary cameras
node tools/verify.mjs all          # occlusion, riding, course memory and GPU timing
node tools/ride.mjs                # board physics, with pictures of the track it leaves
node tools/hits.mjs                # rides into every solid object at two speeds
node tools/ghost.mjs               # trails left on the sky behind trees at speed
node tools/trackmap.mjs            # the snow track stays right as its map wraps round
node tools/ridebench.mjs           # GPU and CPU time per frame while riding
node tools/pace.mjs                # even frame spacing on 60 to 144 Hz screens (simulated)
node tools/sound.mjs               # each mode's sound rendered to WAV, with level checks
node tools/mobile.mjs              # wide phone view at 540p, timed on the host GPU
node tools/recover.mjs             # resolution climbs back after an overload
npm run shots -- shots 2 9 24      # stills at chosen times
```

Close other GPU-heavy apps before running the benchmark. For comparisons at the same detail level, use `npm run bench -- 'fixed&lod=6.5&res=1080'`. The default flight adapts detail and resolution.

The benchmark reports browser callback intervals, Chrome display compositor events and GPU timestamps separately. Compositor events measure Chrome’s display cadence, including in headless mode. They cannot confirm physical monitor scanout. The JSON export includes resolution changes and GPU samples tagged with the frame, resolution, detail and shadow slice count at submission. Match samples to callbacks by frame number. Visibility and triangle counters use the last completed asynchronous readback. GPU passes can overlap, so their medians do not add up to total frame time. Missing timestamps or compositor events produce null timing summaries.

## 🚧 Known limits

- 📱 Not yet tested on real phones or in Safari.
- 🌬️ Trees are static, with no wind.

## 🙏 Inspiration

Inspired by [Steven Ickman's](https://x.com/stevenic) five-million-tree snowboarding scene, which draws on ideas from [@ToniMacaroniy](https://x.com/ToniMacaroniy). This is an independent implementation, written from scratch, and shares no code or assets with either.
