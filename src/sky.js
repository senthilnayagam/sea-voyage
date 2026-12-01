import * as THREE from 'three';
import { NOISE, SKY_UNIFORMS, SKY } from './glsl.js';

// Sky dome. Centred on whichever camera renders it (main or mirror), drawn first, never writes depth.
export function makeSky(U) {
  const geo = new THREE.SphereGeometry(30000, 96, 48);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uShowSun: { value: 1 } },
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = position;
        vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
        gl_Position = p;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_UNIFORMS}
      uniform float uShowSun;
      ${NOISE}
      ${SKY}
      varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y < 0.0) {
          // below the horizon (only seen through gaps): the hazy far sea
          col = skyBase(vec3(d.x, 0.0, d.z)) * uHazeTint * 0.55;
        } else col = skyColor(d, 1.0, uShowSun);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = -100;
  return { mesh, mat };
}
