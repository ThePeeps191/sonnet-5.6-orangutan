# Orangutan, lowland rainforest

A real-time Three.js film of an adult flanged male Bornean orangutan.
Every model, texture and bit of environment is generated in code. There are no
model, image, HDRI or font files. The only download is Three.js 0.187.0 from
the jsDelivr CDN, so you need to be online the first time you open it.

## The prompt

> Using Three.js, build a beautiful scene of a highly super realistic orangutan in its natural habitat. genuinely photorealistic like a real 4k video.
>
> The one firm rule: everything has to be made in code. Build every model from geometry, write every texture procedurally (canvas, shaders or noise) and generate the environment too. Don't load any external models, images or HDRIs. You can split it across as many files as you like, and pulling in Three.js and its addons from a CDN or npm is fine. As beautiful and amazing as you can. Work entirely within the current folder

## Build details

| | |
| --- | --- |
| Builder | Claude Sonnet 5.5 (`claude-sonnet-5-5`) in Claude Code |
| Reviewer | Claude Fable 5.2 (`claude-fable-5-2`) through Claude Code's advisor tool, 5 completed reviews |
| Prompts | One, with no follow-up messages during the build |
| Time | 1 h 17 min from the prompt to the final summary on 28 November 2026, including renders and tests |
| Work | 130 model responses and 180 tool calls by the builder, with no subagents |

### Tokens

| Token type | Builder (Sonnet 5.5) | Reviewer (Fable 5.2) |
| --- | ---: | ---: |
| Output | 362,559 | 40,082 |
| Uncached input | 278 | 1,213,662 |
| Cache writes | 530,934 | 0 |
| Cache reads | 50,048,504 | 0 |
| **Total** | **50,942,275** | **1,253,744** |

The builder's output includes 133,185 thinking tokens. Both models together come
to 52,196,019 tokens, but about 96% of that is cache reads, mostly the growing
conversation being read again on each response.

These figures come from the Claude Code session log. They cover the build only,
not the later work of adding these details and publishing the repo.

### How the work was checked

The builder rendered the scene in headless Chrome on the Mac's GPU, looked at
57 renders and close-up crops, and fixed what looked wrong. The reviewer's notes
drove several of those fixes. A major one was the cheek pads, which first looked
like big ears. To check their shape, the builder viewed three Wikimedia Commons
photos of flanged males. Those photos are not in this repo, and the scene does
not load them.

## Run it

```sh
node serve.mjs            # then open http://localhost:5173
```

Any static file server works too (`python3 -m http.server 5173`). Opening
`index.html` directly from disk does not, because it uses ES modules.

After you open the page, generating the scene takes about 9 seconds on an Apple M6.

## Controls

| Key | Action |
| --- | --- |
| `1` – `6` | Hold a shot: Portrait, Eye contact, Habitat, Hands, Canopy light, Profile |
| `C` | Cinematic mode: cycles through the shots like an edited film (default) |
| `O` | Free orbit: drag, scroll, right-drag to pan |
| `P` | Save a 3840 × 2160 PNG of the current frame (32 samples, 4× MSAA) |
| `R` | Start / stop recording the live view to a video file |
| `F` / `H` / `Space` | Fullscreen / hide controls / pause |

URL options: `?quality=4k` renders live at up to 3840 × 2160 (needs a strong
GPU), `?quality=low` caps it at 1600 × 900, and `?hair=0.5` (0.25–1.4) changes
strand density.

## Performance

Measured on an Apple M6 in headless Chrome, running the live loop through the
shot rotation. Final run, with ordinary desktop apps open:

| Mode | Frame rate | Internal render |
| --- | --- | --- |
| 1920 × 1080 window | 43–55 fps | full resolution |
| 2560 × 1440 window | 30–37 fps | full resolution |
| `?quality=4k` | 15–19 fps | 3840 × 2160 |

Frame rate varied between runs, and the cause was not established. Some earlier
runs at 1440p fell to about 17–25 fps. In a controlled test at 1440p with the
resolution scaler off, it held 34–36 fps through 14 window resizes and two 4K
stills, and the GPU texture, geometry and shader counts did not change.

When the frame rate drops below about 27 fps, the default mode lowers the
internal resolution, to no less than 70 %. The live view is not true 4K by
default. Press `P` for a true 4K still. The 4K live timing was taken in one
earlier run. Recordings (`R`) capture the live canvas at its current internal
resolution.

## How it is made

**The animal**
- **Sculpt** (`src/orangutan/head.js`, `body.js`): signed-distance fields meshed
  with a custom surface-nets polygonizer. Wrinkles are splines pressed into the
  mesh. Hand and foot joints are solved around the branch each one grips.
- **Skin** (`materials.js`, `detailTexture.js`): a generated 3D volume of skin
  cells, pores and wrinkles, with pigment, occlusion and thickness baked per
  vertex.
- **Eyes** (`materials.js`, `lids.js`): refracted iris under a cornea bulge,
  procedural reflections and catch-light, eyelids that rotate around the eyeball.
- **Coat** (`groom.js`, `furMaterial.js`): roughly 160,000 strands combed along
  flow fields, draped with gravity and collision, gathered into locks, with
  self-shadowing baked through a density grid and three-lobe hair shading.
- **Performance** (`rig.js`): breathing, head turns, eye contact, saccades,
  blinks and chewing.

**The forest** (`src/env/`)
- Leaf textures painted on canvas. Displaced bark with lichen, moss and moss
  sprigs. Lianas, ferns and epiphytes.
- A far canopy of procedural leaves rendered once into an HDR cubemap.
- Falling leaves, drifting motes and a Rajah Brooke's birdwing.

**The camera** (`src/render/`, `src/camera/`): two shadowed suns with moving
canopy dapple, volumetric shafts, temporal anti-aliasing, bokeh depth of field,
bloom, an AgX-style grade, grain and vignette, plus composed shots with focus
pulls.
