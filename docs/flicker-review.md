# Water flicker: review against golden-line

Voyage's sea flickered when the camera moved; golden-line's water never does. This compares the two and lists
the fixes. Source files referenced are in `../golden-line/src`.

## Why golden-line doesn't flicker

1. **Ripples come from a baked, mipmapped texture** (`water/ripples.js`). A 256² tile of 96 waves stores slope
   (x, y) and slope² (x², y²), with trilinear filtering and 16× anisotropy. The GPU averages away detail finer
   than a pixel, and mean(s²) − mean(s)² recovers the roughness that was averaged out, which then widens the
   glitter instead of aliasing. Voyage summed 24 analytic sines per pixel: those can't be filtered.
2. **The water mesh is never displaced.** All wave detail lives in normals. Voyage moved a radial grid with the
   camera and displaced it, so vertices slid through the waves (vertex swimming).
3. **Glitter is a slope-probability lobe, not a lookup of the exact normal** (`water/material.js`): the slope
   needed to mirror the sun is compared with the resolved slope under a Gaussian of the filtered variance.
   Sparkle comes from a world grid of facets whose cell size follows the pixel footprint (two cross-faded
   octaves), each flashing on a quantized clock (`twinkle = time * 7`) with mean 1, so it is stable in time.
4. **Energy limits.** The smooth sheen is normalized to a peak of 2.1; only single facets rise above it, capped at
   22. The bloom has a per-pixel contribution cap. Voyage let lone pixels reach 12–25 HDR, which the bloom
   then amplified frame to frame.
5. **Analytic footprint**: `dist · 2 / (P11 · screenH) / max(V.y, 0.006)` — metres of water per pixel along the
   view, correct at grazing angles. Voyage used `fwidth(p)`, which is noisy per 2×2 quad and too small at
   grazing angles, where most of a sea view is.
6. **Rough water has no grazing face**: Fresnel uses `max(NdotV, 1.15 σ)`, so near-horizon pixels don't flip
   between sky and body colour.
7. **The mirror is sampled with 4 taps** spread by σ, offset anisotropically (2t up/down, 2t·sin(graze)
   sideways) into soft vertical smears. Voyage took one tap of a half-resolution mirror.
8. **Stable world-space patterns**: the floating origin steps by 1024 m, which every world-space tile divides,
   so nothing pops on a shift. **Pixel budget**: the pixel ratio is trimmed above 2560×1440 to hold 60 fps on an
   RTX 4060.

## Fixes applied to Voyage

- `src/ripples.js` (new): golden-line's baked slope + slope² ripple tile, mipmapped, anisotropic.
- `src/ocean.js`:
  - Gerstner swell kept, but only waves the grid samples well (fade below 6× the grid spacing).
  - The 24 detail sines are replaced by three rotated ripple layers along the wind, each handing its slope to
    roughness as the analytic footprint passes its wavelength.
  - Glitter is now a Gaussian slope lobe (tight plus wide) with sheen normalized to a peak, footprint-sized
    twinkling facets, and a cap of 22.
  - The Fresnel floor is `max(NdotV, 1.15 σ)`, and the mirror uses 4 anisotropic taps spread by σ.
  - Foam and noise sample with periodic world coordinates.
- `src/post.js`: bloom high-pass with a per-pixel contribution cap.
- `src/main.js`: pixel-ratio budget (2560×1440) and the floating origin stepping in 1024 m tiles.
- Extra (not in golden-line, whose cameras never look straight down): the sun column now also needs the view
  elevation to be close to the sun's, so top-down shots no longer show a glitter blob beside the hull.

## Result

In a headless frame-to-frame test of the sun shot (yacht, Mediterranean), the share of water pixels jumping
more than 40 grey levels between frames dropped from 24% (original), to 14% (first quick fix), to 8.5% (this
port). The rest is the facets' deliberate twinkle. In the hero shot it is 2.2%. The headless renderer is far
slower than real time, so judge the final result in a browser on the GPU.
