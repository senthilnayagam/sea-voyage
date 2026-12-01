// Shared GLSL: noise, the sky function (used by the sky dome AND the ocean reflection, so they always agree),
// and aerial-perspective haze (used by every lit material, so far land fades into the sky behind it).

export const NOISE = /* glsl */ `
// normalize() of a zero vector is NaN, and one NaN pixel becomes a black box once the bloom spreads it
vec2 safeNorm2(vec2 v, vec2 fb){ float l = length(v); return l > 1e-5 ? v / l : fb; }
vec3 safeNorm3(vec3 v, vec3 fb){ float l = length(v); return l > 1e-5 ? v / l : fb; }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1, 0)), c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm3(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++){ s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s / 0.875; }
float fbm5(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s / 0.96875; }
// periodic noise: P cells per period. World-space patterns use a period of 1024 m, which the floating origin
// steps by, so nothing pops when the origin moves.
float vnoiseP(vec2 p, float P){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(mod(i, P)), b = hash12(mod(i + vec2(1, 0), P)), c = hash12(mod(i + vec2(0, 1), P)), d = hash12(mod(i + vec2(1, 1), P));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float vnoisePP(vec2 p, vec2 P){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(mod(i, P)), b = hash12(mod(i + vec2(1, 0), P)), c = hash12(mod(i + vec2(0, 1), P)), d = hash12(mod(i + vec2(1, 1), P));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbmP(vec2 p, float P){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * vnoiseP(p, P); p = p * 2.0 + 17.0; P *= 2.0; a *= 0.5; } return s / 0.9375; }
float foamTexP(vec2 p, float P){
  vec2 i = floor(p), f = fract(p); float m = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(x, y); vec2 o = hash22(mod(i + g, P)); m = min(m, length(g + o - f));
  }
  return m;
}
// cellular-ish foam texture
float foamTex(vec2 p){
  vec2 i = floor(p), f = fract(p); float m = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(x, y); vec2 o = hash22(i + g); m = min(m, length(g + o - f));
  }
  return m;
}
`;

export const SKY_UNIFORMS = /* glsl */ `
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGlow;
uniform vec3 uMoonDir; uniform float uNight; uniform float uCloudCover; uniform vec3 uCloudDark; uniform vec3 uCloudLit;
uniform float uTime; uniform vec3 uSquallDir; uniform float uSquall; uniform float uRays; uniform float uSunSize;
uniform float uHazeDensity; uniform float uHazeHeight; uniform vec3 uHazeTint; uniform vec2 uCloudOffset; uniform float uStars;
`;

export const SKY = /* glsl */ `
// Sky without clouds or discs: gradient, horizon band and the glow around the sun. Cheap; used for haze too.
vec3 skyBase(vec3 d){
  float y = max(d.y, 0.0);
  float t = 1.0 - exp(-y * 3.2);
  vec3 mid = mix(uHorizon, uZenith, 0.5) * vec3(1.02, 0.9, 0.96) + uGlow * 0.03;
  vec3 col = t < 0.45 ? mix(uHorizon, mid, t / 0.45) : mix(mid, uZenith, (t - 0.45) / 0.55);
  float mu = dot(d, uSunDir);
  float hor = exp(-y * 7.0);
  float toward = pow(clamp(mu * 0.5 + 0.5, 0.0, 1.0), 5.0);
  col += uGlow * hor * toward * 1.1;
  col += uGlow * pow(max(mu, 0.0), 24.0) * 1.1 + uSunColor * pow(max(mu, 0.0), 90.0) * 1.6;
  col += uSunColor * pow(max(mu, 0.0), 420.0) * 0.6;
  // moon glow
  float mm = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.55, 0.62, 0.75) * uNight * (pow(mm, 60.0) * 0.08 + pow(mm, 800.0) * 0.4);
  return col;
}

float cloudDensity(vec2 p){
  float n = fbm5(p);
  float c = smoothstep(1.0 - uCloudCover, 1.0 - uCloudCover + 0.14, n);
  return c;
}

// Full sky: clouds, sun and moon discs, stars, god rays, the distant squall.
vec3 skyColor(vec3 d, float detail, float withSun){
  vec3 col = skyBase(d);
  float y = d.y;
  float mu = dot(d, uSunDir);
  // stars
  if (uStars > 0.0 && y > 0.0){
    vec3 sd = d * 420.0; vec3 cell = floor(sd); float h = hash13(cell);
    float star = step(0.9965, h) * smoothstep(0.5, 0.0, length(fract(sd) - 0.5));
    star *= 0.6 + 0.4 * sin(uTime * (1.0 + h * 5.0) + h * 40.0);
    col += vec3(0.9, 0.93, 1.0) * star * uStars * smoothstep(0.0, 0.25, y) * (0.5 + 2.5 * fract(h * 97.0));
  }
  // sun disc (HDR, so it blooms) and moon disc
  if (withSun > 0.5){
    float sunA = acos(clamp(mu, -1.0, 1.0));
    float disc = smoothstep(uSunSize, uSunSize * 0.82, sunA);
    col += uSunColor * disc * 22.0 * smoothstep(-0.02, 0.01, y);
    float ma = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
    float mdisc = smoothstep(0.0105, 0.0085, ma);
    col += vec3(1.0, 0.97, 0.9) * mdisc * 2.2 * uNight * smoothstep(-0.01, 0.01, y);
  }
  // clouds on a layer 1500 m up
  if (y > 0.004 && uCloudCover > 0.01){
    float tt = 1500.0 / (y + 0.02);
    vec2 p = d.xz * tt * 0.00042 + uCloudOffset;
    p.x *= 0.55; p.y *= 1.6; p += vec2(fbm3(p * 0.7), fbm3(p * 0.7 + 4.0)) * 0.35;  // stratocumulus bands
    float den = cloudDensity(p);
    if (detail > 0.5) den *= 0.75 + 0.25 * vnoise(p * 9.0);
    // light from the sun side: sample toward the sun to see how thick the cloud is there
    float den2 = cloudDensity(p + uSunDir.xz * 0.09);
    float lit = clamp(0.4 - (den2 - den) * 3.2, 0.0, 1.0);
    float silver = pow(max(mu, 0.0), 6.0) * (1.0 - den) * 2.6;
    float low = exp(-y * 5.0);                       // low clouds catch the warm light from below
    vec3 cc = mix(uCloudDark * 0.85, uCloudLit, clamp(lit * (0.5 + 0.9 * low) + silver, 0.0, 2.6));
    float fade = smoothstep(0.004, 0.09, y);
    float a = den * fade * 0.97;
    col = mix(col, cc, a);
    // god rays through gaps in the cloud near the sun
    if (uRays > 0.0){
      vec3 sx = safeNorm3(cross(uSunDir, vec3(0.0, 1.0, 0.0)), vec3(1.0, 0.0, 0.0));
      vec3 sy = cross(sx, uSunDir);
      float ang = atan(dot(d, sy), dot(d, sx));
      float ray = vnoise(vec2(ang * 22.0, uTime * 0.03)) * vnoise(vec2(ang * 57.0, 3.0));
      float near = pow(max(mu, 0.0), 5.0);
      col += uSunColor * uGlow * smoothstep(0.3, 0.85, ray) * near * uRays * 0.2 * (0.25 + den2) * (1.0 - a * 0.8);
    }
  }
  // the distant squall: a heavy cloud mass with rain shafts under it
  if (uSquall > 0.01){
    vec2 dz = safeNorm2(d.xz, vec2(1.0, 0.0)); float c = dot(dz, safeNorm2(uSquallDir.xz, vec2(1.0, 0.0)));
    float az = smoothstep(0.93, 0.985, c + 0.012 * vnoise(vec2(atan(dz.y, dz.x) * 40.0, 1.0)));
    float body = az * smoothstep(0.012, 0.045, y) * smoothstep(0.32, 0.12, y + 0.08 * vnoise(vec2(atan(dz.y, dz.x) * 18.0, 2.0)));
    float shafts = az * smoothstep(0.045, 0.02, y) * step(0.0, y + 0.001);
    float streak = vnoise(vec2(atan(dz.y, dz.x) * 300.0 + y * 40.0, y * 4.0));
    vec3 dark = uCloudDark * 0.7;
    col = mix(col, dark, body * uSquall * 0.9);
    col = mix(col, mix(dark, uHorizon, 0.45), shafts * uSquall * (0.45 + 0.35 * streak));
  }
  return col;
}

// Aerial perspective: distant things take on the sky colour behind them. Stronger low over the water.
vec3 applyHaze(vec3 col, vec3 wp){
  vec3 dv = wp - cameraPosition; float dist = length(dv); vec3 d = dv / max(dist, 1e-3);
  float hAvg = max(0.0, (wp.y + cameraPosition.y) * 0.5);
  float dens = uHazeDensity * exp(-hAvg / uHazeHeight);
  float f = 1.0 - exp(-dist * dens);
  vec3 hz = skyBase(safeNorm3(vec3(d.x, max(d.y, 0.0) * 0.35, d.z), vec3(0.0, 1.0, 0.0))) * uHazeTint;
  return mix(col, hz, clamp(f, 0.0, 1.0));
}
`;

// Injects the haze into a built-in material (MeshStandardMaterial etc.) and shares the sky uniforms with it.
export function hazeMaterial(mat, U, extra) {
  mat.onBeforeCompile = (s) => {
    for (const k of Object.keys(U)) s.uniforms[k] = U[k];
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 hzw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          hzw = instanceMatrix * hzw;
        #endif
        vHazeWorld = (modelMatrix * hzw).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;\n' + SKY_UNIFORMS + NOISE + SKY)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vHazeWorld);');
    if (extra) extra(s);
  };
  mat.customProgramCacheKey = () => 'haze' + (extra ? extra.key || extra.toString().length : '');
  return mat;
}
