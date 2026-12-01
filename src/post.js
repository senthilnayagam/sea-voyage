import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Post: MSAA HDR render, bloom on real light only (sun, glints, lamps), water drops on the lens for the low
// water-level shot, then ACES tone mapping. Nothing painterly.
const ND = 24;

export function makePost(renderer, scene, camera) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  rt.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
  const composer = new EffectComposer(renderer, rt);
  const rp = new RenderPass(scene, camera); composer.addPass(rp);
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.5, 5.5); composer.addPass(bloom);
  // the most any one pixel may give to the bloom: a lone hot glint can't blossom and flicker (golden-line)
  const hp = bloom.materialHighPassFilter;
  // A soft knee instead of three's 0.01 hard edge: water glints (held below 4 by the reflection threshold) sat right
  // on a hard bloom threshold and switched the glow on and off every frame. Now they stay out of the bloom; only
  // real light sources (the sun disc, lamps) cross 5.5, and they fade in over 3 units.
  hp.uniforms.smoothWidth.value = 3.0;
  hp.uniforms.uCap = { value: 8 };
  hp.fragmentShader = `
    uniform sampler2D tDiffuse; uniform float luminosityThreshold; uniform float smoothWidth; uniform float uCap; varying vec2 vUv;
    void main(){ vec4 texel = texture2D(tDiffuse, vUv); if (any(isnan(texel)) || any(isinf(texel))) texel = vec4(0.0); texel.rgb = max(texel.rgb, vec3(0.0)); float v = dot(texel.rgb, vec3(0.299, 0.587, 0.114));
      float keep = min(1.0, uCap / max(v, 1e-4));
      gl_FragColor = mix(vec4(0.0), vec4(texel.rgb * keep, texel.a), smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, v)); }`;
  hp.needsUpdate = true;
  const drops = Array.from({ length: ND }, () => new THREE.Vector4(0, 0, 0, 99));
  const lens = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uDrops: { value: drops }, uAspect: { value: size.x / size.y }, uOn: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse; uniform vec4 uDrops[${ND}]; uniform float uAspect, uOn; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; vec3 add = vec3(0.0); float blur = 0.0;
        if (uOn > 0.5) for (int i = 0; i < ${ND}; i++){
          vec4 d = uDrops[i]; if (d.w > 6.0) continue;
          float fade = smoothstep(6.0, 2.5, d.w);
          vec2 q = (vUv - d.xy) * vec2(uAspect, 1.0);
          q.y *= 1.0 + 0.35 * smoothstep(0.0, 1.0, d.w);  // drops elongate as they run
          float r = d.z; float l = length(q);
          if (l < r){
            float k = l / r;
            uv += (d.xy - vUv) * (0.45 - 0.3 * k) * fade;          // a drop is a little lens: it flips what is behind it
            add += vec3(0.015) * smoothstep(0.8, 1.0, k) * fade - vec3(0.02) * smoothstep(0.9, 1.0, k) * fade;  // bright rim
            blur += fade * 0.5;
          }
        }
        vec3 c = texture2D(tDiffuse, uv).rgb;
        if (blur > 0.0){ vec3 s = texture2D(tDiffuse, uv + vec2(0.004, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(0.004, 0.0)).rgb + texture2D(tDiffuse, uv + vec2(0.0, 0.004)).rgb; c = mix(c, (c + s) * 0.25, min(blur, 0.6)); }
        gl_FragColor = vec4(c * (1.0 + add * 3.0) + add, 1.0);
      }`,
  });
  composer.addPass(lens);
  composer.addPass(new OutputPass());
  const api = {
    composer, bloom, rp,
    lens: {
      splash(strength = 1) {
        const n = Math.floor(3 + strength * 9);
        for (let k = 0; k < n; k++) {
          let slot = drops.findIndex((d) => d.w > 6); if (slot < 0) slot = Math.floor(Math.random() * ND);
          drops[slot].set(Math.random() * 0.95 + 0.025, 0.15 + Math.random() * 0.8, 0.008 + Math.random() * Math.random() * 0.03 * strength, 0);
        }
      },
      update(dt, on) {
        lens.uniforms.uOn.value = on ? 1 : 0;
        for (const d of drops) { if (d.w > 6) continue; d.w += dt; d.y -= dt * 0.012 * (d.z * 30) * Math.min(1, d.w); if (!on) d.w = 99; }
      },
    },
    setSize(w, h) { composer.setSize(w, h); lens.uniforms.uAspect.value = w / h; },
  };
  return api;
}
