import * as THREE from 'three';
import { ENV, GLSL_NOISE, GLSL_LIGHTMAP } from '../shared.js';
import { quality } from '../quality.js';
import { BLACKOUT_DISCS } from './lightmap.js';

// extra facade detail (window frames, slab edges, sills, marquees); off on the minimum preset
const DET = { value: quality.key === 'min' ? 0 : 1 };
quality.listeners.push((p, key) => { DET.value = key === 'min' ? 0 : 1; });

// ---------------------------------------------------------------------------
// Procedural facade material shared by every building shell.
//
// Per-vertex attributes:
//   aFac  = (style, floorH, bayW, seed)
//   aFac2 = (baseY, storefrontH, litBias, glassMix)
//   aTint = wall colour
// Styles: 0 glass curtain wall · 1 punched concrete office · 2 brick
// residential · 3 modern residential panels · 4 metal ribbon windows ·
// 5 corrugated industrial · 6 art-deco stone · 7 Stark glass · 8 tech
// louvres + LED slab lines · 9 open parking deck · 10 clapboard siding
// (houses) · 11 classic rusticated stone (hotels, civic buildings)
// ---------------------------------------------------------------------------
export const STYLE = { glass: 0, office: 1, brick: 2, modern: 3, ribbon: 4, industrial: 5, deco: 6, stark: 7, tech: 8, garage: 9, siding: 10, classic: 11 };

export function facadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uDet: DET, uTime: ENV.uTime, uNight: ENV.uNight, uWet: ENV.uWet,
      uLightMap: ENV.uLightMap, uLightMapRect: ENV.uLightMapRect, uCityLights: ENV.uCityLights, uBlk: BLACKOUT_DISCS,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aFac; attribute vec4 aFac2; attribute vec3 aTint;
        varying vec4 vFac; varying vec4 vFac2; varying vec3 vTint; varying vec3 vWorld; varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFac = aFac; vFac2 = aFac2; vTint = aTint;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * normal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vFac; varying vec4 vFac2; varying vec3 vTint; varying vec3 vWorld; varying vec3 vWN;
        uniform float uDet; uniform float uTime; uniform float uNight; uniform float uWet;
        uniform vec4 uBlk[4];
        ${GLSL_NOISE}
        ${GLSL_LIGHTMAP}
        vec3 fAlbedo; float fRough; float fMetal; vec3 fEmit; float fGlass;

        // ---- interior mapping: trace a fake room behind the window ----
        // o: entry point in room space (x,y in 0..1 across the room cell),
        // d: view ray in facade space (x along facade, y up, z into building)
        vec3 roomColor(vec2 o, vec3 d, vec2 roomSize, float depth, vec2 rid, float lit, float shop, float style) {
          vec3 rd = vec3(d.x / roomSize.x, d.y / roomSize.y, d.z / depth);
          float tx = ((rd.x > 0.0 ? 1.0 : 0.0) - o.x) / rd.x;
          float ty = ((rd.y > 0.0 ? 1.0 : 0.0) - o.y) / rd.y;
          float tz = 1.0 / max(rd.z, 1e-3);
          float t = min(min(tx, ty), tz);
          vec3 p = vec3(o, 0.0) + rd * t;
          float h = hash12(rid + vFac.w);
          float h2 = hash12(rid * 1.7 + 3.1);
          vec3 wall = mix(vec3(0.82, 0.78, 0.7), vec3(0.62, 0.68, 0.74), h);
          if (h2 > 0.8) wall = vec3(0.75, 0.55, 0.42);
          vec3 c;
          float shade;
          if (t == tz) {
            c = wall;
            // furniture silhouettes along the back wall
            float desk = step(p.y, 0.32) * step(0.12, fract(p.x * 2.0 + h));
            float shelf = step(0.55, p.y) * step(p.y, 0.8) * step(0.6, fract(p.x * 3.0 + h2)) * step(0.5, h2);
            c *= 1.0 - desk * 0.55 - shelf * 0.4;
            if (shop > 0.5) {
              // product shelves: coloured stripes
              float row = step(0.35, fract(p.y * 4.0));
              vec3 prod = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + hash12(floor(p.xy * vec2(9.0, 4.0)) + rid)));
              c = mix(c, mix(prod, vec3(dot(prod, vec3(0.33))), 0.45), row * 0.55 * step(p.y, 0.85));
            }
            shade = 0.75;
          } else if (t == ty) {
            if (rd.y > 0.0) {
              // ceiling with light panels
              c = vec3(0.9);
              vec2 cp = fract(p.xz * vec2(2.0, 3.0));
              float panel = step(0.25, cp.x) * step(cp.x, 0.75) * step(0.3, cp.y) * step(cp.y, 0.7);
              c += panel * lit * 3.5;
              shade = 1.0;
            } else {
              c = mix(vec3(0.32, 0.22, 0.15), vec3(0.3, 0.32, 0.36), h2);
              shade = 0.55;
            }
          } else {
            c = wall * 0.85;
            shade = 0.65;
          }
          // depth fog inside the room
          shade *= mix(1.0, 0.55, clamp(p.z, 0.0, 1.0));
          // light: on at night if lit; faint daylight otherwise
          vec3 warm = mix(vec3(1.0, 0.78, 0.5), vec3(0.75, 0.88, 1.0), step(0.72, h));
          if (style == 1.0 || style == 4.0 || style == 0.0 || style == 7.0 || style == 8.0) warm = mix(warm, vec3(0.85, 0.92, 1.0), 0.5);
          float day = 1.0 - uNight;
          vec3 light = warm * lit * (1.1 + shop * 1.4) * (0.12 + 0.88 * uNight) + vec3(0.6, 0.7, 0.8) * day * 0.12;
          // TV flicker in a few dark residential rooms
          if (lit < 0.5 && h2 > 0.9 && (style == 2.0 || style == 3.0 || style == 10.0)) {
            light += vec3(0.25, 0.35, 0.6) * (0.5 + 0.5 * sin(uTime * 13.0 + h * 40.0)) * uNight;
          }
          return c * shade * light;
        }

        void facade() {
          vec3 N = normalize(vWN);
          float style = floor(vFac.x + 0.5);
          float floorH = vFac.y, bayW = vFac.z, seed = vFac.w;
          float baseY = vFac2.x, shopH = vFac2.y, litBias = vFac2.z;
          vec3 wallCol = vTint;
          fRough = 0.8; fMetal = 0.0; fEmit = vec3(0.0); fGlass = 0.0;

          // roofs
          if (N.y > 0.5) {
            vec2 rp = vWorld.xz;
            float g = 0.8 + 0.3 * vnoise(rp * 1.3) * (0.7 + 0.3 * vnoise(rp * 9.0));
            fAlbedo = vec3(0.085, 0.085, 0.09) * g;
            vec2 f = fract(rp / 6.0);
            fAlbedo *= 1.0 - (1.0 - step(0.02, f.x) * step(0.02, f.y)) * 0.3;
            fAlbedo = mix(fAlbedo, vec3(0.06), uWet * 0.4);
            fRough = mix(0.9, 0.3, uWet);
            return;
          }
          if (N.y < -0.5) { fAlbedo = wallCol * 0.4; return; }

          vec3 T = normalize(vec3(-N.z, 0.0, N.x));
          float u = dot(vWorld, T) + seed * 37.0;
          float v = vWorld.y - baseY;
          vec3 V = normalize(vWorld - cameraPosition);
          vec3 Vf = vec3(dot(V, T), V.y, dot(V, -N));  // facade space, z into the building

          vec2 cell = vec2(floor(u / bayW), floor(v / floorH));
          vec2 f = vec2(fract(u / bayW), fract(v / floorH));

          // ---- style parameters: window rect within the bay cell ----
          vec2 w0 = vec2(0.1, 0.25), w1 = vec2(0.9, 0.85);
          float reveal = 0.25;      // window recess depth (m)
          float transm = 0.75;      // how much interior shows through
          vec3 glassTint = vec3(0.35, 0.42, 0.48);
          float glassRef = 0.4;
          if (style == 0.0 || style == 7.0) {
            w0 = vec2(0.03, 0.2); w1 = vec2(0.97, 0.97); reveal = 0.04; transm = 0.32;
            glassTint = style == 7.0 ? vec3(0.4, 0.55, 0.65) : mix(vec3(0.25, 0.38, 0.45), vec3(0.42, 0.4, 0.32), vFac2.w);
            glassRef = 0.9;
          } else if (style == 1.0) { w0 = vec2(0.18, 0.28); w1 = vec2(0.82, 0.84); reveal = 0.35; }
          else if (style == 2.0) { w0 = vec2(0.28, 0.24); w1 = vec2(0.72, 0.8); reveal = 0.22; }
          else if (style == 3.0) { w0 = vec2(0.08, 0.3); w1 = vec2(0.86, 0.82); reveal = 0.12; }
          else if (style == 4.0) { w0 = vec2(0.0, 0.42); w1 = vec2(1.0, 0.88); reveal = 0.06; transm = 0.5; glassRef = 0.75; }
          else if (style == 5.0) { w0 = vec2(0.0, 0.0); w1 = vec2(0.0, 0.0); }
          else if (style == 6.0) { w0 = vec2(0.26, 0.18); w1 = vec2(0.74, 0.86); reveal = 0.45; }
          else if (style == 8.0) { w0 = vec2(0.0, 0.3); w1 = vec2(1.0, 0.93); reveal = 0.55; transm = 0.45; glassTint = vec3(0.3, 0.42, 0.5); glassRef = 0.8; }
          else if (style == 9.0) { w0 = vec2(0.03, 0.36); w1 = vec2(0.97, 0.9); reveal = 0.0; }
          else if (style == 10.0) { w0 = vec2(0.32, 0.3); w1 = vec2(0.68, 0.8); reveal = 0.1; }
          else if (style == 11.0) { w0 = vec2(0.3, 0.2); w1 = vec2(0.7, 0.8); reveal = 0.4; }

          bool shop = shopH > 0.1 && v < shopH;
          if (shop) {
            cell = vec2(floor(u / 4.5), -1.0);
            f = vec2(fract(u / 4.5), v / shopH);
            w0 = vec2(0.06, 0.04); w1 = vec2(0.94, 0.72); reveal = 0.18; transm = 0.9;
            glassRef = 0.3;
          }
          // industrial: clerestory strip near the top only
          if (style == 5.0 && !shop) {
            float top = vFac2.w;
            if (v > top - 2.2 && v < top - 0.8) { w0 = vec2(0.05, 0.0); w1 = vec2(0.95, 1.0); f.y = (v - (top - 2.2)) / 1.4; transm = 0.6; }
          }

          // ---- wall material ----
          vec3 albedo = wallCol;
          float rough = 0.85;
          if (style == 2.0) {
            vec2 bq = vec2(u * 4.4, v * 13.0);
            bq.x += step(1.0, mod(floor(bq.y), 2.0)) * 0.5;
            vec2 bf = fract(bq);
            float mortar = 1.0 - step(0.06, bf.x) * step(0.12, bf.y);
            albedo *= (0.8 + 0.35 * hash12(floor(bq))) * (1.0 - mortar * 0.35);
          } else if (style == 5.0) {
            albedo *= 0.8 + 0.25 * abs(sin(u * 3.14159 * 5.0));   // corrugation
            rough = 0.55; fMetal = 0.5;
            albedo *= 1.0 - smoothstep(0.5, 0.8, fbm3(vec2(u, v) * 0.15)) * 0.35;  // rust
          } else if (style == 6.0) {
            float pier = step(0.82, f.x) + step(f.x, 0.16);
            albedo *= 1.0 + pier * 0.12;
            albedo *= 1.0 - step(0.86, f.y) * step(f.y, 0.94) * 0.25;
          } else if (style == 1.0) {
            albedo *= 0.9 + 0.1 * hash12(cell);
          } else if (style == 3.0) {
            albedo *= 0.88 + 0.2 * step(0.5, hash12(vec2(cell.x, floor(cell.y / 2.0))));
          } else if (style == 4.0) {
            vec2 pf = fract(vec2(u / 1.5, v / 1.1));
            albedo *= 1.0 - (1.0 - step(0.03, pf.x) * step(0.04, pf.y)) * 0.25;
            fMetal = 0.6; rough = 0.45;
          } else if (style == 0.0 || style == 7.0) {
            albedo = mix(wallCol, vec3(0.12, 0.13, 0.15), 0.6);  // spandrel panels
            fMetal = 0.7; rough = 0.3;
          } else if (style == 8.0) {
            // white composite panels with horizontal louvres and vertical fins
            float louv = step(0.5, fract(f.y * floorH * 2.5));
            albedo *= 0.92 + 0.08 * louv;
            if (f.x < 0.07 || f.x > 0.93) albedo *= 1.12;
            fMetal = 0.35; rough = 0.4;
          } else if (style == 10.0) {
            // painted clapboard siding
            float board = fract(v * 4.2);
            albedo *= 0.86 + 0.14 * smoothstep(0.0, 0.12, board);
            rough = 0.75;
          } else if (style == 11.0) {
            // rusticated base, smooth ashlar above, string course every floor
            if (v < 6.0) { vec2 bq = vec2(u * 0.8, v * 1.6); bq.x += step(1.0, mod(floor(bq.y), 2.0)) * 0.5; vec2 bf = fract(bq); albedo *= 1.0 - (1.0 - step(0.05, bf.x) * step(0.1, bf.y)) * 0.35; }
            albedo *= 1.0 - step(0.9, f.y) * 0.18;
            rough = 0.8;
          } else if (style == 9.0) {
            albedo *= 0.95 + 0.05 * hash12(cell);
            rough = 0.9;
          }
          // grime streaks from ledges, darker base
          float streak = smoothstep(0.55, 0.9, vnoise(vec2(u * 1.7, v * 0.05 + seed)));
          albedo *= 1.0 - streak * 0.18 * (1.0 - fMetal);
          albedo *= 0.75 + 0.25 * smoothstep(0.0, 3.0, v);

          // storefront fascia: sign band above shop windows
          if (shop && f.y > 0.76 && f.y < 0.95) {
            float sh = hash12(vec2(floor(u / 9.0), seed));
            vec3 signCol = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + sh));
            float letters = step(0.35, vnoise(vec2(u * 3.0, f.y * 8.0) + sh * 50.0)) * step(0.8, f.y) * step(f.y, 0.92);
            albedo = mix(vec3(0.08), signCol * 0.6, 0.5);
            fEmit += signCol * letters * (0.4 + 2.6 * uNight) * step(0.25, sh);
          }

          // near-only architectural detail (cheap: no geometry, fades to flat with distance)
          float nearD = 1.0 - smoothstep(70.0, 160.0, length(vWorld - cameraPosition));
          if (uDet > 0.5 && nearD > 0.01) {
            if (shop) {
              // marquee / awning band over the shopfront with a lit underside edge, and a recessed door every few bays
              float mq = smoothstep(0.93, 0.95, f.y);
              albedo = mix(albedo, vec3(0.07, 0.07, 0.08), mq * nearD);
              fMetal = mix(fMetal, 0.7, mq * nearD);
              fEmit += vec3(1.0, 0.85, 0.6) * step(0.93, f.y) * step(f.y, 0.945) * uNight * 0.8 * nearD;
              float dh = hash12(vec2(floor(u / 4.5), seed + 4.0));
              if (dh > 0.72 && f.x > 0.38 && f.x < 0.62 && f.y < 0.7) {
                albedo = mix(albedo, vec3(0.1, 0.09, 0.08), nearD);
                if (abs(f.x - 0.58) < 0.012 && f.y > 0.3 && f.y < 0.4) { albedo = vec3(0.6); fMetal = 1.0; }
              }
            } else if (style != 0.0 && style != 7.0 && style != 4.0 && style != 8.0 && style != 9.0 && style != 5.0) {
              // stone sill under each window, and a shadow line from the lintel above
              float sx = step(w0.x - 0.04, f.x) * step(f.x, w1.x + 0.04);
              float sill = sx * step(w0.y - 0.045, f.y) * step(f.y, w0.y);
              albedo = mix(albedo, albedo * 1.3 + 0.03, sill * nearD);
              float lint = sx * step(w1.y, f.y) * step(f.y, w1.y + 0.03);
              albedo *= 1.0 - lint * 0.3 * nearD;
            }
          }

          // ---- window? (with recess parallax) ----
          vec2 fw = f;
          bool inWin = f.x > w0.x && f.x < w1.x && f.y > w0.y && f.y < w1.y;
          if (style == 8.0 && !shop && f.y < 0.05) fEmit += vec3(0.35, 0.85, 1.0) * (0.15 + 1.4 * uNight) * step(0.3, hash12(vec2(cell.y, seed)));
          if (style == 9.0 && inWin && !shop) {
            // open parking deck: dark slab soffit, parked-car silhouettes, sodium tubes
            float gy = (f.y - w0.y) / (w1.y - w0.y);
            vec3 deck = vec3(0.035, 0.035, 0.04);
            float car = step(gy, 0.38) * step(0.35, hash12(floor(vec2(u / 2.6, cell.y))));
            vec3 carCol = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + hash12(floor(vec2(u / 2.6, cell.y + 3.0)))));
            deck = mix(deck, carCol * 0.12, car * step(0.08, gy));
            float tube = step(0.9, gy) * step(0.6, fract(u / 6.0));
            fEmit += vec3(1.0, 0.62, 0.25) * tube * (0.3 + 2.0 * uNight) + vec3(1.0, 0.7, 0.4) * 0.06 * uNight * (1.0 - gy);
            albedo = deck;
            fMetal = 0.0; rough = 0.95;
            inWin = false;
          }
          if (inWin) {
            // where does the view ray hit the recessed glass plane?
            vec2 cellSize = shop ? vec2(4.5, shopH) : vec2(bayW, floorH);
            vec2 g = f + (Vf.xy / max(Vf.z, 0.05)) * reveal / cellSize;
            bool onGlass = g.x > w0.x && g.x < w1.x && g.y > w0.y && g.y < w1.y;
            if (!onGlass) {
              // looking at the reveal (window jamb/sill): wall in shadow
              albedo *= 0.55;
            } else {
              // per-room lighting state changes slowly over the night
              float epoch = floor(uTime / 45.0 + hash12(cell + seed) * 7.0);
              float rh = hash12(cell * vec2(1.31, 2.17) + seed + epoch * 0.013);
              float floorBias = hash12(vec2(cell.y, seed)) * 0.35;
              float litP = mix(0.1, 0.32 + litBias + floorBias, uNight);
              float lit = shop ? 1.0 : step(rh, litP);
              // blinds
              float bh = hash12(cell + 9.7 + seed);
              float blind = bh > 0.55 ? (bh - 0.55) * 1.9 : 0.0;
              float gy = (g.y - w0.y) / (w1.y - w0.y);
              vec2 roomO = vec2(g.x, g.y);
              vec3 inside;
              if (!shop && gy > 1.0 - blind) {
                vec3 bc = vec3(0.78, 0.74, 0.66) * (0.85 + 0.15 * step(0.5, fract(gy * 30.0)));
                inside = bc * (0.08 + lit * (0.6 + 1.2 * uNight));
              } else {
                inside = roomColor(roomO, Vf, cellSize, cellSize.x * 1.6, cell, lit, shop ? 1.0 : 0.0, style);
              }
              // wet glass: drips running down
              float drip = 0.0;
              if (uWet > 0.01) {
                float col = floor(u * 14.0);
                float sp = 0.4 + hash11(col) * 0.8;
                float yy = fract(v * 0.35 + uTime * sp * 0.25 + hash11(col * 3.1));
                drip = step(0.82, hash11(col + 0.5)) * smoothstep(0.0, 0.08, yy) * (1.0 - smoothstep(0.08, 0.5, yy)) * uWet;
              }
              float fres = pow(1.0 - max(-dot(V, N), 0.0), 4.0);
              fGlass = 1.0;
              albedo = glassTint * (0.25 + 0.75 * glassRef) * 0.8;
              fMetal = glassRef;
              // not fully mirror-smooth: a near-zero roughness concentrates the
              // sun into a blinding specular spot that blows out the bloom
              rough = mix(0.34, 0.4, drip);   // was 0.2: still glared on high presets
              fEmit += inside * transm * (1.0 - fres * 0.8);
              // metal window frame around the glass (reads as a real opening, not a decal)
              if (!shop && uDet > 0.5) {
                vec2 gn = (g - w0) / (w1 - w0);
                float fr = min(min(gn.x, 1.0 - gn.x) * (w1.x - w0.x) * bayW, min(gn.y, 1.0 - gn.y) * (w1.y - w0.y) * floorH);
                if (fr < 0.07) { albedo = vec3(0.13, 0.13, 0.14) * (0.8 + 0.4 * step(0.035, fr)); fMetal = 0.6; rough = 0.45; fEmit = vec3(0.0); fGlass = 0.0; }
              }
              // mullion crosses on punched windows
              if (!shop && style != 0.0 && style != 7.0 && style != 4.0 && style != 8.0) {
                float mx = abs(gy - 0.62);
                float mu = abs((g.x - w0.x) / (w1.x - w0.x) - 0.5);
                if (mx < 0.018 || mu < 0.012) { albedo = vec3(0.1); fMetal = 0.2; fEmit *= 0.1; rough = 0.6; fGlass = 0.0; }
              }
            }
          }
          // curtain wall mullions (thin bright metal lines)
          if ((style == 0.0 || style == 7.0) && !shop) {
            float mu = min(f.x, 1.0 - f.x) * bayW;
            float mv = min(f.y, 1.0 - f.y) * floorH;
            if (mu < 0.045 || mv < 0.05) { albedo = vec3(0.3, 0.32, 0.35); fMetal = 1.0; rough = 0.5; fEmit = vec3(0.0); }
            if (style == 7.0 && mv < 0.05) fEmit += vec3(0.4, 0.8, 1.0) * 0.6 * uNight;
          }
          // slab edges / spandrel band catch light; lower floors get warm uplighting at night
          if (!shop && fGlass < 0.5 && uDet > 0.5) {
            float slab = 1.0 - smoothstep(0.03, 0.08, f.y);
            albedo = mix(albedo, albedo * 1.35 + 0.02, slab);
            fEmit += albedo * vec3(1.0, 0.68, 0.38) * 0.35 * uNight * (1.0 - smoothstep(0.0, 28.0, max(v, 0.0))) * (0.5 + 0.5 * hash12(vec2(cell.x, seed)));
          }
          // wetness darkens walls and shines them
          albedo *= mix(1.0, 0.7, uWet * (1.0 - fGlass));
          rough = mix(rough, rough * 0.5, uWet);
          // street light spill on the lower floors
          vec3 cl = cityLightAt(vWorld - N * 2.0) * exp(-max(v, 0.0) / 9.0);
          fEmit += albedo * cl * 1.2;
          // distant facades: average out sparkle
          fAlbedo = albedo; fRough = rough;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        facade();
        diffuseColor.rgb = fAlbedo;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = fRough;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = fMetal;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // regional blackout: windows, signs and uplighting go dark inside the discs (r = 0 -> unused)
          float blk = 1.0;
          for (int i = 0; i < 4; i++) { vec4 o = uBlk[i]; if (o.z > 0.0) blk *= smoothstep(o.z * 0.9, o.z, length(vWorld.xz - o.xy)); }
          totalEmissiveRadiance += fEmit * blk;
        }`);
  };
  m.customProgramCacheKey = () => 'facade-v6';
  return m;
}

// ---------------------------------------------------------------------------
// Detail material: cornices, roof gear, balconies, AC units, tanks, pipes...
// Vertex colour = albedo; aDet = (emissive strength, metalness, roughness, nightOnly)
// ---------------------------------------------------------------------------
export function detailMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.2 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uNight: ENV.uNight, uWet: ENV.uWet, uTime: ENV.uTime,
      uLightMap: ENV.uLightMap, uLightMapRect: ENV.uLightMapRect, uCityLights: ENV.uCityLights });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aDet; varying vec4 vDet; varying vec3 vWorldD;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDet = aDet; vWorldD = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vDet; varying vec3 vWorldD; uniform float uNight; uniform float uWet; uniform float uTime;
        ${GLSL_LIGHTMAP}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(vDet.z, vDet.z * 0.45, uWet);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = vDet.y;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float on = mix(1.0, uNight, vDet.w);
          // blinking aviation lights encode a negative emissive
          if (vDet.x < 0.0) on *= step(0.0, sin(uTime * 2.6 + vWorldD.x * 0.1));
          totalEmissiveRadiance += diffuseColor.rgb * abs(vDet.x) * on;
          totalEmissiveRadiance += diffuseColor.rgb * cityLightAt(vWorldD) * exp(-max(vWorldD.y, 0.0) / 9.0);
          diffuseColor.rgb *= mix(1.0, 0.7, uWet);
        }`);
  };
  m.customProgramCacheKey = () => 'detail-v1';
  return m;
}
