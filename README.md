# Voyage

![hero](docs/hero.jpg)

**Live demo: https://senthilnayagam.github.io/sea-voyage/** (needs a WebGL2 browser; a dedicated GPU gives 60 fps)

An endless, cinematic sea voyage in the browser. Golden hour slides into sunset, dusk and a moonlit night. The boats, ships, ocean, coastline, islands, sky, weather and sound are all generated in code: the build contains no image files and no 3D model files.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/index.html: one self-contained file you can open directly
npm run gallery    # dev server opening http://localhost:5173/gallery: proof shots and reference photos with credits
```

Pick a vessel and some waters on the start screen, then press **Set sail**. The voyage opens in director mode.

URL options: `?vessel=fishing|yacht|tallship|launch|liner`, `?loc=tropical|med|india|atlantic|fjord`, `?time=golden|sunset|dusk|night|dawn`, `?cam=chase|water|cliff|deck|top|headland`, `?hud=0` (no UI at all, for recording), `?sound=0` (start silent), `?auto=1&director=1` (skip the start screen and go straight into director mode).

## Record a video

```bash
npm run video -- --width 1920 --height 1080 --fps 60 --seconds 10
npm run video -- --res 3840x2160 --fps 30 --seconds 20 --vessel tallship --loc fjord --time sunset --cam chase --format prores-hq
npm run video -- --config video.config.example.json
npm run video -- --help        # every option
```

Every frame advances the world by exactly 1/fps seconds, so the video is perfectly smooth at the requested rate
however long each frame takes to render.

| Format (`--format`) | File | Use |
|---|---|---|
| `mp4` (default) | .mp4, H.264 | sharing, web |
| `mp4-hevc` | .mp4, H.265 | smaller files at the same quality |
| `prores-proxy`, `prores-lt`, `prores`, `prores-hq`, `prores-4444` | .mov, ProRes 10-bit | editing and grading |
| `webm` | .webm, VP9 | web |
| `png` | folder of frames | compositing |

The format can also be implied by the `--out` extension (`.mov` means ProRes HQ, `.webm` means VP9).

**Config file:** `--config file.json` takes the same options as JSON keys (`"res": "3840x2160"` works too), and
options given on the command line override it. A `"clips"` list renders several videos in one run. Each clip
inherits the top-level options and can override any of them. See `video.config.example.json`.

Other options:
- `--cam`: `director` (default, cuts every 6–10 s), `chase`, `water`, `cliff`, `deck`, `rail`, `top` or `headland`
- `--vessel`, `--loc` and `--time`: as in the URL options above
- `--warm`: seconds sailed before recording, so the wake has formed (default 20)
- `--crf`: quality for mp4 and webm
- `--headed`: shows the browser window
- `--keep-frames`: also keeps the PNG frames

Videos go to `recordings/` and have no sound. Needs ffmpeg (`brew install ffmpeg`) and Google Chrome, or run
`npx playwright install chromium` once.

## Controls

| Key | |
|---|---|
| **Esc** | Back to the start screen to choose another vessel or waters; Esc again (or Set sail) resumes |
| **C** | Director mode on/off. It cuts between shots every 6–10 s with slow moves and shows no UI, so it is ready for screen recording |
| **1–6** | Drone chase · water level · cliff/lighthouse · on deck · top-down · into the sun |
| drag / wheel | Look around / zoom |
| **W / S** | Throttle (motor) or sail trim (sail) |
| **A / D** | Steer. The hull carries momentum and heels in turns. After 12 s with no input the autopilot takes the helm back |
| **V / L** | Next vessel / next waters, without reloading |
| **T** | Let time pass (+90 s) |
| **H** | Sound a ship's horn |
| **M** | Sound on/off. Also a toggle on the start screen and a corner button in manual mode. The choice is remembered between visits; `?sound=0` or `?sound=1` overrides it |
| **F** | Fullscreen |

## What's in it

- **Ocean.** A Gerstner sum shaped by a wind-sea spectrum plus each location's swell. The same waves run on the CPU, so hulls, gulls and moored boats sit in the water that is drawn. On top of that are 24 normal-only ripple waves whose lost detail becomes roughness, which is where the sun glitter comes from. The shading has Fresnel sky reflection (the same sky function as the dome), a planar mirror for land and vessels on calm water, depth colour from a seabed height map, crest scattering, whitecaps from crest compression, and surf.
- **Wake.** A ribbon follows the vessel's real path. Each fragment evaluates the Kelvin pattern there: transverse and divergent waves from the stationary-phase solution, plus the 19.47° cusp. On top of that come foam along the hull, a bow wave, and propeller wash for engines. Bow slams throw sunlit spray, and water drops hit the lens on the water-level shot.
- **Vessels.** Five hulls, lofted from stations (plan × section, sheer, flare, rake, transom):
  - a wooden fishing boat
  - a classic yacht whose sails trim to the apparent wind
  - a three-masted tall ship whose yards brace round
  - a planing motor launch
  - an ocean liner

  Each has its own speed, inertia, roll and pitch periods and heel (outward in turns, inward for the launch, and leeward under sail). Each also has red, green and white navigation lights, plus lit cabin windows at night.
- **Locations.** Each one changes the water colour, wave height, light, haze, weather odds and coastline:
  - tropical lagoon: turquoise shallows, palm islands, sandbars
  - Mediterranean: cliff islands, white villages, cypress
  - Indian coast: laterite headlands, gopuram temples, coconut palms, Kochi-style fishing nets, painted boats
  - North Atlantic: grey-green swell, rocky islands, sea stacks, arches, lighthouses
  - Norwegian fjord: a winding channel, terraced walls, waterfalls, snow on the tops

  The land is endless and placed by hashing grid cells. Island meshes are built in time slices, so a new island never costs a frame.
- **Life.** Gulls follow the wake, a dolphin pod sometimes rides the bow, ships pass on the horizon and small boats work nearby.
- **Time and weather.** One clock drives the sun, sky, haze, fill light, exposure and lamps together. The day runs golden hour → sunset → dusk → blue hour → moonlit night → dawn → morning → day. The weather drifts between a calm glassy evening, a fresh breeze with whitecaps, and a distant rain squall with god rays.
- **Sound** (Web Audio, all synthesized): water rushing along the hull, wave slaps, wind, rigging whistle under sail, diesel, V8 and turbine engines, creaking wood, gulls, a distant ship's horn, and a harbour bell near piers.

## Performance

The render path is WebGL2 with 4× MSAA in HDR, then bloom, then ACES tone mapping. The planar reflection renders at half resolution, and the seabed map updates every 6 frames. The sky lighting is refreshed every 3 s. The target is 60 fps at 1080p–1440p on an RTX 4060. If you need headroom, lower the device pixel ratio cap in `src/main.js`.

## How it was built

It was built with the world-taste skill: a declared world, one art direction (golden hour coast), real reference photos per camera, and a browser check after each system. A separate critic then compared screenshots of every camera across vessel and location combos against `refs/`, for five rounds. See `refs/OBSERVATIONS.md` and `refs/CREDITS.md`.

## Credits

All geometry, shaders and sounds are original code. Reference photos (`refs/`, used only for looking, never shipped in the build) come from Wikimedia Commons under free licences. Authors and licences are listed in `refs/CREDITS.md`.
