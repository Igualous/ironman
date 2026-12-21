import * as THREE from 'three';
import { splitGeometry } from './chunk.js';
import { ENV, GLSL_NOISE, GLSL_LIGHTMAP } from '../shared.js';
import { CITY, LANE_W } from './layout.js';
import { GEO } from './geo.js';
import { outskirtsGround, outskirtsRoads } from './outskirts.js';

// ---------------------------------------------------------------------------
// Road surfaces, sidewalks, terrain and river.
//
// Roads are flat quads carrying their own road-space coordinates (u across,
// v along, lane layout). One shader paints asphalt + every marking from those
// coordinates, so there is no repeated texture anywhere and each road type
// gets the right cross-section.
// ---------------------------------------------------------------------------

const KIND = { road: 0, junction: 1, roundabout: 2, lot: 4 };

export class QuadBuilder {
  constructor(attrs) {
    this.pos = []; this.nrm = []; this.idx = [];
    this.attrs = {};
    for (const [name, size] of Object.entries(attrs)) this.attrs[name] = { size, data: [] };
  }
  // corners: 4 world points [x,y,z], per-corner attribute arrays
  quad(corners, attrs, normal = [0, 1, 0]) {
    const base = this.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      this.pos.push(...corners[k]);
      this.nrm.push(...(Array.isArray(normal[0]) ? normal[k] : normal));
      for (const [name, a] of Object.entries(this.attrs)) {
        const v = attrs[name];
        a.data.push(...(Array.isArray(v[0]) ? v[k] : v));  // per-corner or shared
      }
    }
    this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    for (const [name, a] of Object.entries(this.attrs)) g.setAttribute(name, new THREE.Float32BufferAttribute(a.data, a.size));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Road material
// ---------------------------------------------------------------------------
export function roadMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = ENV.uWet;
    shader.uniforms.uTime = ENV.uTime;
    shader.uniforms.uLightMap = ENV.uLightMap;
    shader.uniforms.uLightMapRect = ENV.uLightMapRect;
    shader.uniforms.uCityLights = ENV.uCityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aRoad; attribute vec4 aLane; attribute vec4 aSeg;
        varying vec4 vRoad; varying vec4 vLane; varying vec4 vSeg; varying vec3 vWorld;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRoad = aRoad; vLane = aLane; vSeg = aSeg;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vRoad; varying vec4 vLane; varying vec4 vSeg; varying vec3 vWorld;
        uniform float uWet; uniform float uTime;
        ${GLSL_NOISE}
        ${GLSL_LIGHTMAP}
        float band(float x, float a, float b) { return step(a, x) * step(x, b); }
        float aaBand(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
        vec3 gRoadCol; float gRough; float gPaint; float gPuddle;
        void roadSurface() {
          vec2 wp = vWorld.xz;
          float kind = vRoad.w;
          float u = vRoad.x, v = vRoad.y;
          float n1 = fbm3(wp * 0.045);
          float n2 = vnoise(wp * 0.7);
          float n3 = vnoise(wp * 4.3);
          // asphalt: large-scale tone drift, aggregate grain
          vec3 col = vec3(0.085, 0.085, 0.09) * (0.75 + 0.5 * n1) * (0.9 + 0.2 * n2) * (0.94 + 0.12 * n3);
          float rough = 0.86 + 0.1 * n2;
          // rectangular repair patches (fresher, darker or bleached)
          vec2 pcell = floor(wp / vec2(9.0, 5.0));
          float ph = hash12(pcell);
          vec2 pf = fract(wp / vec2(9.0, 5.0));
          if (ph > 0.88 && pf.x > 0.12 && pf.x < 0.82 && pf.y > 0.18 && pf.y < 0.86) {
            col *= ph > 0.95 ? 1.35 : 0.72;
            rough -= 0.06;
          }
          // crack network
          float cr = abs(fbm3(wp * 0.31 + 7.0) - 0.5);
          float crack = (1.0 - smoothstep(0.0, 0.006, cr)) * smoothstep(0.55, 0.8, n1);
          col *= 1.0 - crack * 0.3;
          float laneMask = 0.0;
          float paint = 0.0;
          vec3 paintCol = vec3(0.42, 0.42, 0.4);
          if (kind < 0.5) {
            float au = abs(u);
            float med = vLane.y * 0.5, lanes = vLane.x, bike = vLane.z, park = vLane.w;
            float carriage = med + lanes * ${LANE_W.toFixed(2)};
            // tire tracks: two polished dark paths per lane
            float lu = mod(au - med, ${LANE_W.toFixed(2)});
            float track = (aaBand(lu, 0.55, 1.15, 0.2) + aaBand(lu, 2.25, 2.85, 0.2)) * step(au, carriage);
            col *= 1.0 - track * 0.18;
            rough -= track * 0.12;
            // oil drips at lane centers near stop lines
            float nearStop = u > 0.0 ? (1.0 - smoothstep(4.0, 25.0, vSeg.x - v)) : (1.0 - smoothstep(4.0, 25.0, v));
            float drip = (1.0 - smoothstep(0.0, 0.55, abs(lu - 1.7))) * nearStop * smoothstep(0.4, 0.8, vnoise(wp * 1.3));
            col *= 1.0 - drip * 0.35;
            // centre: double yellow or median edge
            if (med < 0.1) {
              float dy = aaBand(au, 0.08, 0.2, 0.02);
              paint = max(paint, dy);
              if (dy > 0.0) paintCol = vec3(0.5, 0.33, 0.05);
            } else {
              paint = max(paint, aaBand(au, med + 0.1, med + 0.25, 0.02));
            }
            // lane dividers: 3 m dash, 6 m gap
            for (int k = 1; k < 5; k++) {
              if (float(k) >= lanes) break;
              float lx = med + float(k) * ${LANE_W.toFixed(2)};
              float dash = step(fract(v / 9.0), 0.34);
              paint = max(paint, aaBand(au, lx - 0.07, lx + 0.07, 0.02) * dash);
            }
            // edge of travel lanes
            if (bike + park > 0.1) paint = max(paint, aaBand(au, carriage - 0.08, carriage + 0.08, 0.02));
            // bike lane: green with dashed buffer and periodic symbol block
            if (bike > 0.1 && au > carriage + 0.1 && au < carriage + bike) {
              col = mix(col, vec3(0.06, 0.22, 0.1), 0.85);
              float sym = band(mod(v, 40.0), 18.0, 20.0) * band(au, carriage + 0.45, carriage + bike - 0.35);
              paint = max(paint, sym * step(0.5, fract((au - carriage) * 3.0 + v * 2.0)));
              rough -= 0.05;
            }
            // parking lane: T marks every 6 m
            float pk0 = carriage + bike;
            if (park > 0.1 && au > pk0 && au < pk0 + park) {
              float t = aaBand(mod(v, 6.0), 0.0, 0.12, 0.02) * band(au, pk0 + 0.3, pk0 + park - 0.2);
              paint = max(paint, t);
            }
            // turn-lane arrows ahead of the stop line on multi-lane approaches
            if (vSeg.w > 0.5 && lanes > 1.5 && vSeg.x > 45.0 && au > med && au < carriage) {
              float dist = u > 0.0 ? (vSeg.x - 5.4 - v) : (v - 5.4);
              float ay = 15.0 - dist;
              if (ay > 0.0 && ay < 6.0) {
                float li = floor((au - med) / ${LANE_W.toFixed(2)});
                float ax = (au - med) - (li + 0.5) * ${LANE_W.toFixed(2)};
                bool tl = li < 0.5 && lanes > 2.5;
                bool tr = li > lanes - 1.5 && lanes > 2.5;
                float arrow = band(ax, -0.12, 0.12) * band(ay, 0.0, (tl || tr) ? 3.6 : 4.2);
                if (!tl && !tr) {
                  arrow = max(arrow, step(4.2, ay) * step(abs(ax), (6.0 - ay) * 0.4));
                } else {
                  float bx = ax * (tl ? -1.0 : 1.0);
                  arrow = max(arrow, band(ay, 3.3, 3.62) * band(bx, -0.12, 0.85));
                  arrow = max(arrow, step(0.8, bx) * step(bx, 1.55) * step(abs(ay - 3.46), (1.55 - bx) * 0.75));
                }
                paint = max(paint, arrow);
              }
            }
            // crosswalks at both ends
            float cw = 0.0;
            if (vSeg.y > 0.5) cw = max(cw, band(v, 0.8, 4.6));
            if (vSeg.z > 0.5) cw = max(cw, band(v, vSeg.x - 4.6, vSeg.x - 0.8));
            if (cw > 0.0) paint = max(paint, step(fract(u / 1.1), 0.55) * step(au, vRoad.z - 0.4));
            // stop lines for the approaching side
            float stopV = u > 0.0 ? vSeg.x - 5.4 : 5.4;
            if (vSeg.w > 0.5) paint = max(paint, aaBand(v, stopV - 0.22, stopV + 0.22, 0.02) * band(au, med + 0.2, carriage));
            // manholes in lane centres
            float cellV = floor(v / 37.0);
            float hm = hash12(vec2(cellV, floor(au / ${LANE_W.toFixed(2)}) + vSeg.x));
            if (hm > 0.6) {
              vec2 mc = vec2(med + (floor((au - med) / ${LANE_W.toFixed(2)}) + 0.5) * ${LANE_W.toFixed(2)}, cellV * 37.0 + 8.0 + hm * 20.0);
              float d = length(vec2(au, v) - mc);
              if (d < 0.42 && au < carriage) {
                float grid = step(0.5, fract((au + v) * 6.0)) * 0.3 + 0.7;
                col = vec3(0.07, 0.068, 0.065) * grid * (d > 0.36 ? 0.6 : 1.0);
                rough = 0.45;
              }
            }
            laneMask = step(au, carriage);
          } else if (kind < 1.5) {
            // junction box: faded tire swirls
            col *= 0.94 + 0.08 * vnoise(wp * 0.3);
          } else if (kind < 2.5) {
            // roundabout: ring lane divider + yield triangles
            float r = length(vRoad.xy);
            float R = vLane.x;
            float ang = atan(vRoad.y, vRoad.x);
            float dash = step(fract(ang * R / 9.0), 0.4);
            paint = max(paint, aaBand(r, R + ${LANE_W.toFixed(2)} - 0.07, R + ${LANE_W.toFixed(2)} + 0.07, 0.02) * dash);
            paint = max(paint, aaBand(r, R + 0.15, R + 0.35, 0.03));
          } else if (kind > 3.5) {
            // parking lot: stalls
            float sx = mod(vRoad.x, 2.7), sz = mod(vRoad.y, 16.0);
            paint = max(paint, aaBand(sx, 0.0, 0.12, 0.02) * (band(sz, 0.5, 5.6) + band(sz, 10.4, 15.5)));
            col *= 0.95 + 0.1 * hash12(floor(vRoad.xy / vec2(2.7, 8.0)));
          }
          // paint wear
          paint *= smoothstep(0.15, 0.55, vnoise(wp * 2.1) * 0.6 + 0.5 * vnoise(wp * 9.0) + 0.2);
          col = mix(col, paintCol * (0.85 + 0.15 * n3), paint * 0.92);
          rough = mix(rough, 0.62, paint);
          // wetness: darken, gloss, puddles in low spots & tire ruts
          float puddle = smoothstep(0.58, 0.66, fbm3(wp * 0.09 + 3.0) + laneMask * 0.03) * uWet;
          col *= mix(1.0, 0.58, uWet);
          col = mix(col, vec3(0.02, 0.022, 0.026), puddle * 0.85);
          rough = mix(rough, 0.2, uWet * 0.8);
          rough = mix(rough, 0.02, puddle);
          gRoadCol = col; gRough = clamp(rough, 0.02, 1.0); gPaint = paint; gPuddle = puddle;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        roadSurface();
        diffuseColor.rgb = gRoadCol;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = gRough;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (gPuddle > 0.1) {
          // rain ripples on puddles
          vec2 rp = vWorld.xz * 2.5;
          float rt = uTime * 1.7;
          vec2 rn = vec2(vnoise(rp + rt) - 0.5, vnoise(rp.yx - rt) - 0.5) * 0.25 * gPuddle * min(uWet * 1.5, 1.0);
          normal = normalize(normal + (viewMatrix * vec4(rn.x, 0.0, rn.y, 0.0)).xyz);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 cl = cityLightAt(vWorld);
          totalEmissiveRadiance += gRoadCol * cl * 1.4 + cl * (gPuddle * 0.55 + uWet * 0.12) + cl * gPaint * 0.25;
        }`);
  };
  m.customProgramCacheKey = () => 'road-v1';
  return m;
}

// ---------------------------------------------------------------------------
// Ground material: sidewalks, curbs, plazas, grass, concrete, gravel yards.
// aGround = (mode, sidewalkWidth, styleSeed, unused); aBlock = block rect.
// ---------------------------------------------------------------------------
export const GROUND = { sidewalk: 0, grass: 1, plaza: 2, concrete: 3, yard: 4, curbSide: 5, sand: 6, mud: 7, rock: 8, lawn: 9, forest: 10, boards: 11, gravel: 12, bike: 13, tiles: 14 };

export function groundMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = ENV.uWet;
    shader.uniforms.uLightMap = ENV.uLightMap;
    shader.uniforms.uLightMapRect = ENV.uLightMapRect;
    shader.uniforms.uCityLights = ENV.uCityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aGround; attribute vec4 aBlock;
        varying vec4 vGround; varying vec4 vBlock; varying vec3 vWorld; varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGround = aGround; vBlock = aBlock;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * normal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vGround; varying vec4 vBlock; varying vec3 vWorld; varying vec3 vWN;
        uniform float uWet;
        ${GLSL_NOISE}
        ${GLSL_LIGHTMAP}
        vec3 gCol; float gRough;
        void groundSurface() {
          vec2 wp = vWorld.xz;
          float mode = vGround.x;
          float n1 = fbm3(wp * 0.06), n2 = vnoise(wp * 1.7), n3 = vnoise(wp * 7.0);
          vec3 col = vec3(0.5); float rough = 0.85;
          if (mode < 0.5) {
            float d = min(min(wp.x - vBlock.x, vBlock.z - wp.x), min(wp.y - vBlock.y, vBlock.w - wp.y));
            float sw = vGround.y;
            float style = vGround.z;
            if (d < 0.32) {
              // granite curb
              col = vec3(0.24, 0.24, 0.245) * (0.85 + 0.25 * n2);
              rough = 0.7;
            } else if (d < sw) {
              if (style < 0.33) {
                // concrete slabs 1.5 m with joints
                vec2 cell = floor(wp / 1.5);
                vec2 f = fract(wp / 1.5);
                float joint = 1.0 - step(0.03, f.x) * step(0.03, f.y);
                col = vec3(0.23, 0.225, 0.215) * (0.88 + 0.18 * hash12(cell)) * (0.9 + 0.15 * n1);
                col *= 1.0 - joint * 0.45;
              } else if (style < 0.66) {
                // brick pavers, herringbone-ish
                vec2 q = wp * vec2(4.0, 8.0);
                q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
                vec2 cell = floor(q);
                vec2 f = fract(q);
                float joint = 1.0 - step(0.06, f.x) * step(0.1, f.y);
                col = vec3(0.19, 0.085, 0.06) * (0.8 + 0.35 * hash12(cell));
                col *= 1.0 - joint * 0.5;
              } else {
                // large stone slabs
                vec2 cell = floor(wp / vec2(2.4, 1.2));
                vec2 f = fract(wp / vec2(2.4, 1.2));
                float joint = 1.0 - step(0.015, f.x) * step(0.03, f.y);
                col = vec3(0.28, 0.27, 0.25) * (0.85 + 0.2 * hash12(cell));
                col *= 1.0 - joint * 0.4;
              }
              // gum spots and stains
              col *= 1.0 - step(0.985, hash12(floor(wp * 5.0))) * 0.5;
              col *= 0.85 + 0.15 * smoothstep(0.3, 0.7, n1);
              rough = 0.82;
            } else {
              // lot interior (plaza between buildings)
              col = vec3(0.2, 0.195, 0.185) * (0.85 + 0.2 * n1);
              vec2 f = fract(wp / 3.0);
              col *= 1.0 - (1.0 - step(0.02, f.x) * step(0.02, f.y)) * 0.35;
            }
          } else if (mode < 1.5) {
            // grass with dry patches and clover noise
            col = mix(vec3(0.03, 0.06, 0.015), vec3(0.065, 0.085, 0.025), n1);
            col = mix(col, vec3(0.1, 0.085, 0.04), smoothstep(0.62, 0.8, fbm3(wp * 0.13)));
            col *= 0.8 + 0.4 * n3;
            rough = 0.95;
          } else if (mode < 2.5) {
            // plaza: large polished stone with inlaid rings
            vec2 f = fract(wp / 4.0);
            float joint = 1.0 - step(0.012, f.x) * step(0.012, f.y);
            col = vec3(0.32, 0.31, 0.3) * (0.9 + 0.12 * hash12(floor(wp / 4.0)));
            float rr = length(wp);
            col = mix(col, vec3(0.22, 0.24, 0.27), step(0.5, fract(rr / 9.0)) * step(rr, 54.0) * 0.35);
            col *= 1.0 - joint * 0.4;
            rough = 0.45;
          } else if (mode < 3.5) {
            // poured concrete
            col = vec3(0.22, 0.22, 0.215) * (0.8 + 0.3 * n1) * (0.95 + 0.1 * n3);
            col *= 1.0 - smoothstep(0.7, 0.9, fbm3(wp * 0.3 + vWorld.y)) * 0.3;
            rough = 0.9;
          } else if (mode < 4.5) {
            // industrial yard: cracked concrete + oil + gravel
            col = vec3(0.15, 0.145, 0.135) * (0.7 + 0.5 * n1) * (0.85 + 0.3 * n3);
            col *= 1.0 - smoothstep(0.6, 0.75, fbm3(wp * 0.2)) * 0.5;
            rough = 0.95;
          } else if (mode < 5.5) {
            // vertical curb / wall faces
            col = vec3(0.22, 0.22, 0.22) * (0.8 + 0.3 * n2);
            col *= 0.6 + 0.4 * smoothstep(-6.0, 1.0, vWorld.y);
            rough = 0.85;
          } else if (mode < 6.5) {
            col = vec3(0.45, 0.4, 0.3) * (0.8 + 0.3 * n1);
          } else if (mode < 7.5) {
            // river bed: dark silt with ripples
            col = vec3(0.05, 0.045, 0.04) * (0.7 + 0.6 * n1) * (0.9 + 0.2 * n3);
            rough = 0.98;
          } else if (mode < 8.5) {
            // natural rock: strata + lichen
            float st = vnoise(vec2(wp.x * 0.5 + wp.y * 0.2, vWorld.y * 3.0));
            col = mix(vec3(0.17, 0.165, 0.155), vec3(0.26, 0.24, 0.21), n2) * (0.75 + 0.5 * st);
            col = mix(col, vec3(0.05, 0.08, 0.03), smoothstep(0.55, 0.8, fbm3(wp * 0.35)) * 0.6);
            rough = 0.92;
          } else if (mode < 9.5) {
            // manicured lawn: mowing stripes, tint variation in vGround.y
            float stripe = step(0.5, fract(dot(wp, vec2(0.7071, 0.7071)) / 7.0));
            col = mix(vec3(0.035, 0.085, 0.02), vec3(0.06, 0.11, 0.03), n1 + vGround.y * 0.25);
            col *= 0.9 + 0.12 * stripe;
            col = mix(col, vec3(0.1, 0.09, 0.045), smoothstep(0.72, 0.9, fbm3(wp * 0.11)) * 0.5);
            col *= 0.85 + 0.3 * n3;
            rough = 0.95;
          } else if (mode < 10.5) {
            // forest floor: leaf litter, moss, ferns
            col = mix(vec3(0.03, 0.045, 0.018), vec3(0.075, 0.05, 0.022), smoothstep(0.35, 0.7, fbm3(wp * 0.09)));
            col = mix(col, vec3(0.02, 0.06, 0.02), smoothstep(0.6, 0.85, fbm3(wp * 0.21 + 7.0)) * 0.7);
            col *= 0.75 + 0.5 * n3;
            rough = 0.97;
          } else if (mode < 11.5) {
            // timber boardwalk planks
            float pl = fract(wp.x * 5.0 + wp.y * 0.0);
            vec2 cell = floor(vec2(wp.x * 5.0, wp.y / 3.0));
            col = vec3(0.17, 0.105, 0.06) * (0.75 + 0.5 * hash12(cell)) * (1.0 - step(0.93, pl) * 0.5);
            rough = 0.8;
          } else if (mode < 12.5) {
            // gravel / stabilised path
            col = vec3(0.3, 0.265, 0.21) * (0.8 + 0.3 * n2) * (0.85 + 0.3 * n3);
            rough = 0.95;
          } else if (mode < 13.5) {
            // red bike-path asphalt
            col = vec3(0.3, 0.085, 0.06) * (0.85 + 0.25 * n2);
            col *= 1.0 - smoothstep(0.495, 0.5, abs(fract(vGround.y) - 0.5)) * 0.0;
            rough = 0.75;
          } else {
            // promenade stone tiles
            vec2 f = fract(wp / vec2(2.0, 1.0));
            float joint = 1.0 - step(0.02, f.x) * step(0.04, f.y);
            col = vec3(0.3, 0.29, 0.275) * (0.88 + 0.2 * hash12(floor(wp / vec2(2.0, 1.0)))) * (1.0 - joint * 0.4);
            rough = 0.55;
          }
          float wet = uWet * (mode > 0.5 && mode < 1.5 ? 0.5 : 1.0);
          float puddle = smoothstep(0.62, 0.7, fbm3(wp * 0.1)) * wet * step(abs(vWN.y), 2.0) * step(0.9, vWN.y);
          col *= mix(1.0, 0.6, wet);
          rough = mix(rough, 0.25, wet * 0.8);
          rough = mix(rough, 0.04, puddle);
          gCol = col; gRough = rough;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        groundSurface();
        diffuseColor.rgb = gCol;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = gRough;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 cl = cityLightAt(vWorld) * smoothstep(-1.0, 0.5, vWN.y);
          totalEmissiveRadiance += gCol * cl * 1.4 + cl * uWet * 0.12;
        }`);
  };
  m.customProgramCacheKey = () => 'ground-v2';
  return m;
}

export class GroundBuilder extends QuadBuilder {
  constructor() { super({ aGround: 4, aBlock: 4 }); }
  rect(x0, z0, x1, z1, y, mode, extra = [0, 0, 0], block = [x0, z0, x1, z1]) {
    this.quad([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], { aGround: [mode, ...extra], aBlock: block });
  }
  // vertical wall strip from (x0,z0) to (x1,z1), y range, facing normal
  wall(x0, z0, x1, z1, y0, y1, n, mode = GROUND.curbSide) {
    this.quad([[x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]], { aGround: [mode, 0, 0, 0], aBlock: [0, 0, 0, 0] }, n);
  }
  // raised slab with curb sides
  slab(x0, z0, x1, z1, y, mode, extra, block) {
    this.rect(x0, z0, x1, z1, y, mode, extra, block);
    this.wall(x0, z1, x1, z1, 0, y, [0, 0, 1]);
    this.wall(x1, z0, x0, z0, 0, y, [0, 0, -1]);
    this.wall(x1, z1, x1, z0, 0, y, [1, 0, 0]);
    this.wall(x0, z0, x0, z1, 0, y, [-1, 0, 0]);
  }
}

// ---------------------------------------------------------------------------
// Build roads + sidewalks + terrain from the layout.
// ---------------------------------------------------------------------------
export function buildRoads(layout, scene) {
  const roads = new QuadBuilder({ aRoad: 4, aLane: 4, aSeg: 4 });
  const ground = new GroundBuilder();
  const lamps = [];       // {x, z, yaw, double}
  const crossings = [];   // pedestrian crossings for the crowd

  const laneOf = (r) => [r.lanes, r.median, r.bike, r.parking];
  const Y = 0.0;

  // road segments
  for (const seg of layout.segments) {
    const r = seg.road;
    const hw = r.width / 2;
    const L = seg.length;
    const stopA = seg.a.type !== 'roundabout' ? 1 : 0;
    const crossA = 1, crossB = 1;
    const segAttr = [L, crossA, crossB, stopA];
    if (seg.bridge) {
      // the bridge module draws the deck; only the pedestrian crossings at the ends remain
      for (const end of [0, 1]) {
        const s = end === 0 ? seg.s0 + 2.7 : seg.s1 - 2.7;
        crossings.push({ node: end === 0 ? seg.a : seg.b, axis: 'ns', a: [seg.x - hw - 1.5, s], b: [seg.x + hw + 1.5, s] });
      }
      continue;
    }
    if (seg.axis === 'ns') {
      // +s = +z, right side = -x  => u = -(x - pos)
      const x0 = seg.x - hw, x1 = seg.x + hw;
      roads.quad(
        [[x0, Y, seg.s0], [x1, Y, seg.s0], [x1, Y, seg.s1], [x0, Y, seg.s1]],
        { aRoad: [[hw, 0, hw, 0], [-hw, 0, hw, 0], [-hw, L, hw, 0], [hw, L, hw, 0]], aLane: laneOf(r), aSeg: segAttr }
      );
    } else {
      // +s = +x, right side = +z => u = z - pos
      const z0 = seg.z - hw, z1 = seg.z + hw;
      roads.quad(
        [[seg.s0, Y, z0], [seg.s1, Y, z0], [seg.s1, Y, z1], [seg.s0, Y, z1]],
        { aRoad: [[-hw, 0, hw, 0], [-hw, L, hw, 0], [hw, L, hw, 0], [hw, 0, hw, 0]], aLane: laneOf(r), aSeg: segAttr }
      );
    }
    // street lamps every ~30 m on both sidewalks, offset per side
    const spacing = r.type === 'street' ? 34 : 30;
    const count = Math.max(1, Math.floor(L / spacing));
    for (let k = 0; k < count; k++) {
      const s = seg.s0 + (k + 0.5) * (L / count);
      for (const side of [-1, 1]) {
        if (k % 2 === (side > 0 ? 1 : 0) && r.type === 'street') continue;
        const off = hw + 0.8;
        if (seg.axis === 'ns') lamps.push({ x: seg.x + side * off, z: s, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2, kind: 'side' });
        else lamps.push({ x: s, z: seg.z + side * off, yaw: side > 0 ? Math.PI : 0, kind: 'side' });
      }
      if (r.median > 0 && k % 2 === 0) {
        if (seg.axis === 'ns') lamps.push({ x: seg.x, z: s, yaw: 0, kind: 'median' });
        else lamps.push({ x: s, z: seg.z, yaw: Math.PI / 2, kind: 'median' });
      }
    }
    // pedestrian crossings at each end (block corner to block corner)
    for (const end of [0, 1]) {
      const s = end === 0 ? seg.s0 + 2.7 : seg.s1 - 2.7;
      const node = end === 0 ? seg.a : seg.b;
      if (seg.axis === 'ns') crossings.push({ node, axis: 'ns', a: [seg.x - hw - 1.5, s], b: [seg.x + hw + 1.5, s] });
      else crossings.push({ node, axis: 'ew', a: [s, seg.z - hw - 1.5], b: [s, seg.z + hw + 1.5] });
    }
  }

  // intersections
  for (const n of layout.nodes) {
    const kind = n.type === 'roundabout' ? KIND.roundabout : KIND.junction;
    roads.quad(
      [[n.x - n.hx, Y, n.z - n.hz], [n.x + n.hx, Y, n.z - n.hz], [n.x + n.hx, Y, n.z + n.hz], [n.x - n.hx, Y, n.z + n.hz]],
      {
        aRoad: [[-n.hx, -n.hz, 0, kind], [n.hx, -n.hz, 0, kind], [n.hx, n.hz, 0, kind], [-n.hx, n.hz, 0, kind]],
        aLane: [n.radius || 0, 0, 0, 0], aSeg: [0, 0, 0, 0],
      }
    );
  }

  const extraRoads = [];

  // tag segments' lamp lists for the tunnel (lamps inside the tunnel are
  // replaced by ceiling strips)
  if (layout.tunnel) {
    const t = layout.tunnel;
    for (let i = lamps.length - 1; i >= 0; i--) {
      const l = lamps[i];
      if (l.x > t.x0 - 2 && l.x < t.x1 + 2 && Math.abs(l.z - t.z) < t.halfW + 2) lamps.splice(i, 1);
    }
  }

  // sidewalks + lot ground per block
  for (const b of layout.blocks) {
    if (b.big || b.zone === 'river' || b.zone === 'canal') continue;   // terrain.js builds these
    const style = ((b.i * 7 + b.j * 13) % 10) / 10;
    const blockRect = [b.x0, b.z0, b.x1, b.z1];
    let mode = GROUND.sidewalk;
    if (b.zone === 'park') mode = GROUND.sidewalk;
    ground.slab(b.x0, b.z0, b.x1, b.z1, 0.15, mode, [b.sidewalk, style, 0], blockRect);
    // inner surfaces sit a hair above the slab
    const ix0 = b.x0 + b.sidewalk, ix1 = b.x1 - b.sidewalk, iz0 = b.z0 + b.sidewalk, iz1 = b.z1 - b.sidewalk;
    if (b.zone === 'park' || b.zone === 'suburb' || b.zone === 'riverside') ground.rect(ix0, iz0, ix1, iz1, 0.16, GROUND.grass, b.zone === 'park' ? [0, 0, 0] : [0, 0.3, 0]);
    else if (b.zone === 'plaza' || b.zone === 'plazaSmall' || b.zone === 'tech' || b.zone === 'northbank' || b.zone === 'cultural' || b.zone === 'landmark') ground.rect(ix0, iz0, ix1, iz1, 0.16, GROUND.plaza);
    else if (b.zone === 'industrial' || b.zone === 'logistics') ground.rect(ix0, iz0, ix1, iz1, 0.16, GROUND.yard);
    else if (b.poi) {
      const k = b.poi.key;
      const mode = k === 'stadium' || k === 'university' || k === 'obsTower' || k === 'museum' || k === 'hospital' ? GROUND.grass
        : k === 'refinery' || k === 'construction' || k === 'station' ? GROUND.yard
        : k === 'luxHotel' || k === 'convention' || k === 'research' || k === 'mall' ? GROUND.plaza : GROUND.concrete;
      ground.rect(ix0, iz0, ix1, iz1, 0.16, mode);
    }
    else if (b.zone === 'parking') {
      roads.quad(
        [[ix0, 0.16, iz0], [ix1, 0.16, iz0], [ix1, 0.16, iz1], [ix0, 0.16, iz1]],
        { aRoad: [[0, 0, 0, KIND.lot], [ix1 - ix0, 0, 0, KIND.lot], [ix1 - ix0, iz1 - iz0, 0, KIND.lot], [0, iz1 - iz0, 0, KIND.lot]], aLane: [0, 0, 0, 0], aSeg: [0, 0, 0, 0] }
      );
    }
  }

  // ground under the grade-separated bridge approaches (between the riverfront rows' street blocks)
  for (const br of layout.bridges) {
    const hw = br.road.width / 2 + br.road.sidewalk;
    ground.rect(br.x - hw, GEO.zRoadN - 2, br.x + hw, GEO.zNorthLand - GEO.marginalW - 0.5, 0.02, GROUND.concrete);
    ground.rect(br.x - hw, GEO.zNorthLand + 0.5, br.x + hw, GEO.zNorthLand + 4, 0.02, GROUND.concrete);
    ground.rect(br.x - hw, GEO.zSouthLand + GEO.marginalW + 0.5, br.x + hw, GEO.zRingN + 1, 0.02, GROUND.concrete);
  }

  // terrain outside the grid: concrete apron, grass beyond. The river corridor
  // (ring avenue .. River Drive) is a heightfield built by terrain.js.
  const R = 9600;
  const edge = 20;
  const gx0 = layout.bounds.xMin - edge, gx1 = layout.bounds.xMax + edge, gz1 = layout.bounds.zMax + edge;
  const cN = GEO.corridor[0] - 20, cS = GEO.corridor[1];
  const zN = layout.bounds.zNorth - edge;
  ground.rect(gx0, cS, gx1, gz1, -0.01, GROUND.grass);
  // north land: the reserve, Meridian Park and the canal blocks have their own heightfields (lakes, canal and
  // hills sit below the flat ground plane), so punch holes where they are
  const N = layout.north, holes = [N.reserve, N.central];
  if (N.canalBlocks.length) holes.push({ x0: N.canalBlocks[0].x0, x1: N.canalBlocks[0].x1, z0: Math.min(...N.canalBlocks.map((q) => q.z0)), z1: Math.max(...N.canalBlocks.map((q) => q.z1)) });
  const sub = (r) => {
    let out = [r];
    for (const h of holes) {
      const next = [];
      for (const q of out) {
        if (h.x1 <= q[0] || h.x0 >= q[2] || h.z1 <= q[1] || h.z0 >= q[3]) { next.push(q); continue; }
        if (q[1] < h.z0) next.push([q[0], q[1], q[2], h.z0]);
        if (q[3] > h.z1) next.push([q[0], h.z1, q[2], q[3]]);
        const a = Math.max(q[1], h.z0), b = Math.min(q[3], h.z1);
        if (q[0] < h.x0) next.push([q[0], a, h.x0, b]);
        if (q[2] > h.x1) next.push([h.x1, a, q[2], b]);
      }
      out = next;
    }
    return out;
  };
  const north = (x0, z0, x1, z1, y, mode) => { for (const q of sub([x0, z0, x1, z1])) ground.rect(q[0], q[1], q[2], q[3], y, mode); };
  ground.rect(gx0, cS, gx1, gz1, -0.01, GROUND.grass);
  north(gx0, zN, gx1, cN, -0.01, GROUND.grass);
  outskirtsGround(ground, GROUND, layout.outskirts);
  outskirtsRoads(roads, layout.outskirts);
  ground.rect(-R, gz1, R, R, -0.02, GROUND.grass);
  ground.rect(-R, cS, gx0, gz1, -0.02, GROUND.grass);
  ground.rect(gx1, cS, R, gz1, -0.02, GROUND.grass);
  north(-R, zN, gx0, cN, -0.02, GROUND.grass);
  north(gx1, zN, R, cN, -0.02, GROUND.grass);
  north(-R, -R, R, zN, -0.02, GROUND.grass);

  // spatial chunks so the (now twice as big) city only draws what the camera can see
  const roadMat = roadMaterial();
  let roadMesh = null, groundMesh = null;
  for (const cg of splitGeometry(roads.build(), 400)) {
    const m = new THREE.Mesh(cg, roadMat);
    m.receiveShadow = true;
    scene.add(m);
    roadMesh = roadMesh || m;
  }
  const groundMat = groundMaterial();
  for (const cg of splitGeometry(ground.build(), 400)) {
    const m = new THREE.Mesh(cg, groundMat);
    m.receiveShadow = true;
    scene.add(m);
    groundMesh = groundMesh || m;
  }

  return { roadMesh, groundMesh, groundMat, lamps, crossings, extraRoads, roadMat: roadMesh.material };
}
