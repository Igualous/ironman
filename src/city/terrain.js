import * as THREE from 'three';
import { splitGeometry } from './chunk.js';
import { ENV, GLSL_NOISE, GLSL_LIGHTMAP } from '../shared.js';
import { GroundBuilder, GROUND, groundMaterial } from './roads.js';
import {
  GEO, reserveEdge, riverBanks, bankType, NATURAL_SLOPE, CANAL, LAKES, lakeField, hillHeight, streamDist, STREAMS, RESERVE,
} from './geo.js';

// ---------------------------------------------------------------------------
// Terrain meshes: the river corridor (banks, quays, bed), the Greenwood
// Reserve hills, Meridian Park's lawns and lakes, the Arts canal block, and
// every water surface (one shader: depth tint, shore foam, ripples, night
// reflections of the city light map).
// ---------------------------------------------------------------------------
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------- water material ----------------
export function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x0b1a1e, roughness: 0.07, metalness: 0.2 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV.uTime;
    shader.uniforms.uRain = ENV.uRain;
    shader.uniforms.uLightMap = ENV.uLightMap;
    shader.uniforms.uLightMapRect = ENV.uLightMapRect;
    shader.uniforms.uCityLights = ENV.uCityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShore; varying float vShore; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShore = aShore; vWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vShore; varying vec3 vWorld; uniform float uTime; uniform float uRain;
        ${GLSL_NOISE}
        ${GLSL_LIGHTMAP}
        float wavesH(vec2 p, float t) {
          return fbm3(p * 0.06 + vec2(t * 0.05, t * 0.02)) + 0.5 * vnoise(p * 0.35 - t * 0.3)
            + 0.12 * vnoise(p * 1.1 + vec2(t * 0.8, -t * 0.5)) + uRain * 0.3 * vnoise(p * 3.0 + t * 4.0);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 p = vWorld.xz;
          float depth = smoothstep(0.0, 0.85, vShore);
          float tone = fbm3(p * 0.012 + 3.0);
          vec3 shallow = vec3(0.028, 0.115, 0.105);
          vec3 deep = vec3(0.008, 0.032, 0.062);
          vec3 c = mix(shallow, deep, depth);
          c *= 0.85 + 0.45 * tone;
          c = mix(c, vec3(0.05, 0.1, 0.05), smoothstep(0.55, 0.9, vnoise(p * 0.03)) * (1.0 - depth) * 0.5);
          // shore foam: breaks up with noise and moves with the ripples
          float fz = 1.0 - smoothstep(0.0, 0.06, vShore + 0.02 * (vnoise(p * 0.8 + uTime * 0.4) - 0.5));
          c = mix(c, vec3(0.5, 0.55, 0.56), fz * 0.5 * smoothstep(0.4, 0.55, vnoise(p * 1.3 - uTime * 0.2)));
          diffuseColor.rgb = c;
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 p = vWorld.xz;
          float t = uTime;
          float e = 0.6;
          float fd = smoothstep(80.0, 420.0, distance(vWorld, cameraPosition));   // calm distant water, no aliasing
          float amp = 1.5 * (0.55 + 0.45 * smoothstep(0.0, 0.4, vShore)) * (1.0 - 0.85 * fd);
          vec3 wn;
          if (fd > 0.995) {
            // far water: one cheap gradient instead of three full wave evaluations
            float h0 = vnoise(p * 0.35 - t * 0.3), hx = vnoise((p + vec2(e, 0.0)) * 0.35 - t * 0.3), hz = vnoise((p + vec2(0.0, e)) * 0.35 - t * 0.3);
            wn = normalize(vec3(-(hx - h0) * amp * 0.5, 1.0, -(hz - h0) * amp * 0.5));
          } else {
            float h0 = wavesH(p, t);
            float hx = wavesH(p + vec2(e, 0.0), t);
            float hz = wavesH(p + vec2(0.0, e), t);
            wn = normalize(vec3(-(hx - h0) * amp, 1.0, -(hz - h0) * amp));
          }
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.05, 0.16, smoothstep(0.55, 0.9, fbm3(vWorld.xz * 0.05 + uTime * 0.05))) + uRain * 0.1;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 cl = cityLightAt(vWorld);
          float sp = 0.6 + 0.6 * vnoise(vWorld.xz * 0.35 + vec2(uTime * 0.5, uTime * 0.3));
          totalEmissiveRadiance += cl * (0.28 + 0.5 * sp) * (0.5 + 0.5 * vShore);
        }`);
  };
  m.customProgramCacheKey = () => 'water-v3';
  return m;
}

// water geometry builder: triangles with a shore attribute
class WaterBuilder {
  constructor() { this.pos = []; this.shore = []; this.idx = []; }
  vert(x, y, z, s) { this.pos.push(x, y, z); this.shore.push(s); return this.pos.length / 3 - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aShore', new THREE.Float32BufferAttribute(this.shore, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------- generic heightfield ----------------
function gridLines(a, b, step, extra = []) {
  const L = [];
  const n = Math.max(1, Math.round((b - a) / step));
  for (let i = 0; i <= n; i++) L.push(a + ((b - a) * i) / n);
  for (const e of extra) if (e > a && e < b) L.push(e);
  L.sort((p, q) => p - q);
  return L;
}
// heightfield on (xs x zs); hf(x,z) -> y; mf(cx,cz,h) -> [mode, a, b]
function heightfield(G, xs, zs, hf, mf) {
  const nx = xs.length, nz = zs.length;
  const H = new Float32Array(nx * nz);
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) H[i * nz + k] = hf(xs[i], zs[k]);
  const hAt = (i, k) => H[Math.max(0, Math.min(nx - 1, i)) * nz + Math.max(0, Math.min(nz - 1, k))];
  const nrm = (i, k) => {
    const dx = (hAt(i + 1, k) - hAt(i - 1, k)), dz = (hAt(i, k + 1) - hAt(i, k - 1));
    const sx = (xs[Math.min(nx - 1, i + 1)] - xs[Math.max(0, i - 1)]) || 1, sz = (zs[Math.min(nz - 1, k + 1)] - zs[Math.max(0, k - 1)]) || 1;
    const v = new THREE.Vector3(-dx / sx, 1, -dz / sz).normalize();
    return [v.x, v.y, v.z];
  };
  for (let i = 0; i < nx - 1; i++) {
    for (let k = 0; k < nz - 1; k++) {
      const x0 = xs[i], x1 = xs[i + 1], z0 = zs[k], z1 = zs[k + 1];
      const y00 = H[i * nz + k], y10 = H[(i + 1) * nz + k], y11 = H[(i + 1) * nz + k + 1], y01 = H[i * nz + k + 1];
      const my = (y00 + y10 + y11 + y01) / 4;
      const [mode, a, b] = mf((x0 + x1) / 2, (z0 + z1) / 2, my, Math.max(y00, y10, y11, y01) - Math.min(y00, y10, y11, y01));
      if (mode < 0) continue;
      G.quad([[x0, y00, z0], [x1, y10, z0], [x1, y11, z1], [x0, y01, z1]], { aGround: [mode, a, b, 0], aBlock: [0, 0, 0, 0] },
        [nrm(i, k), nrm(i + 1, k), nrm(i + 1, k + 1), nrm(i, k + 1)]);
    }
  }
}

// ribbon along a polyline (paths, boardwalks): y follows yFn
export function ribbon(G, pts, width, yFn, mode, extra = [0, 0], lift = 0.04) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
    const nx = (-dz / L) * width / 2, nz = (dx / L) * width / 2;
    const ya = yFn(ax, az) + lift, yb = yFn(bx, bz) + lift;
    G.quad([[ax - nx, ya, az - nz], [ax + nx, ya, az + nz], [bx + nx, yb, bz + nz], [bx - nx, yb, bz - nz]],
      { aGround: [mode, extra[0], extra[1], 0], aBlock: [0, 0, 0, 0] }, [0, 1, 0]);
  }
}
// Catmull-Rom smoothing of a polyline
export function smoothPath(pts, per = 6, closed = false) {
  const n = pts.length, out = [];
  const P = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    for (let t = 0; t < per; t++) {
      const u = t / per, u2 = u * u, u3 = u2 * u;
      out.push([0, 1].map((k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3)));
    }
  }
  if (!closed) out.push(pts[n - 1].slice());
  return out;
}

// ---------------- mesh heights (visual) ----------------
export function meshHeight(x, z) {
  let h = hillHeight(x, z);
  if (STREAMS.length) {
    const sd = streamDist(x, z);
    if (sd < 6) h = Math.min(h, -0.55 + Math.max(0, sd) * 0.28);
  }
  for (const L of LAKES) {
    if (Math.abs(x - L.x) > L.R * 1.5 || Math.abs(z - L.z) > L.R * 1.5) continue;
    const f = lakeField(L, x, z);
    if (f < 1.35) {
      const shore = L.level * (1 - ss(1.35, 1.0, f));
      h = f < 1 ? L.level - (L.depth ?? 1.3) * (1 - f) * (1 - f) * 1.6 : Math.min(h, shore);
    }
  }
  return h;
}
export function lakeNear(x, z) {
  for (const L of LAKES) {
    if (Math.abs(x - L.x) > L.R * 1.5 || Math.abs(z - L.z) > L.R * 1.5) continue;
    const f = lakeField(L, x, z);
    if (f < 1.15) return f;
  }
  return 9;
}

// ---------------- the corridor ----------------
function corridor(G, W, layout) {
  const xs = [];
  for (let x = -1930; x <= 1930; x += 6) xs.push(x);
  for (let x = -4600; x < -1930; x += 36) xs.push(x);
  for (let x = 1966; x <= 4600; x += 36) xs.push(x);
  xs.sort((a, b) => a - b);
  // dedupe
  const X = xs.filter((v, i) => i === 0 || v - xs[i - 1] > 0.5);
  const b = {};
  const cols = X.map((x) => {
    riverBanks(x, b);
    const { zs, zn } = b;
    const w = zs - zn;
    const quayS = bankType('s', x) === 'quay', quayN = bankType('n', x) === 'quay';
    const nat = (zz, sgn, quay) => {
      // stations from the land edge toward the water: [z, y, modeOfQuadToNext]
      if (quay) {
        return [[zz + sgn * 7, 0, GROUND.tiles], [zz, 0, GROUND.curbSide], [zz, -6.2, GROUND.mud]];
      }
      const pts = [];
      const D = [NATURAL_SLOPE, 10.5, 5.2, 0];
      const Y = (d) => { const t = d / NATURAL_SLOPE; return (GEO.waterY + 0.35) * (1 - 0 + 0) * (1 - (t * t * (3 - 2 * t))); };
      pts.push([zz + sgn * D[0], Y(D[0]), GROUND.grass]);
      pts.push([zz + sgn * D[1], Y(D[1]), GROUND.rock]);
      pts.push([zz + sgn * D[2], Y(D[2]), GROUND.rock]);
      pts.push([zz, Y(D[3]), GROUND.mud]);
      pts.push([zz - sgn * 3.5, -6.2, GROUND.mud]);
      return pts;
    };
    // normalise: both variants get 5 stations so columns line up
    const pad = (arr) => { const out = arr.slice(); while (out.length < 5) out.splice(1, 0, out[1].slice()); return out; };
    const south = pad(nat(zs, 1, quayS));         // land -> water
    const north = pad(nat(zn, -1, quayN)).reverse();   // water -> land (order flips)
    const st = [];
    // land side of the south bank: lawn (Riverside Park reach) or the urban blocks (hidden under their slabs),
    // the south River Drive, its sidewalk, then the promenade down to the quay / the natural slope
    const gA = bankType('s', x) === 'natural' ? GROUND.lawn : GROUND.grass;
    st.push([-1140, -0.04, gA]);
    st.push([GEO.zSouthLand + GEO.marginalW + 2, -0.04, gA]);
    st.push([GEO.zSouthLand, -0.04, GROUND.tiles]);
    st.push([GEO.zSouthLand - 4, 0, quayS ? GROUND.tiles : GROUND.lawn]);
    for (const p of south) st.push(p);
    const bedY = (t) => -9.4 - 1.8 * Math.sin(Math.PI * t);
    st.push([zs - w * 0.3, bedY(0.3), GROUND.mud]);
    st.push([zs - w * 0.5, bedY(0.5), GROUND.mud]);
    st.push([zs - w * 0.7, bedY(0.7), GROUND.mud]);
    // north bank: mirror stations (water -> land), modes shift by one because quads belong to the earlier station
    const nMode = [];
    for (let i = 0; i < north.length; i++) nMode.push(north[i]);
    for (const p of nMode) st.push(p);
    const gB = bankType('n', x) === 'natural' ? GROUND.lawn : GROUND.grass;
    st.push([GEO.zNorthLand + 4, 0, GROUND.tiles]);
    st.push([GEO.zNorthLand, -0.04, GROUND.grass]);
    st.push([GEO.zNorthLand - GEO.marginalW - 2, -0.04, gB]);
    st.push([-1820, -0.04, gB]);
    return { x, st, zs, zn, quayS, quayN };
  });
  // the north stations list is reversed (water -> land): their quad modes describe the quad that FOLLOWS the
  // station; for a mirrored bank the following quad is the previous one, so shift modes by one.
  for (const c of cols) {
    const iN0 = 4 + 5 + 3;           // first north station index
    const modes = [];
    for (let k = 0; k < 5; k++) modes.push(c.st[iN0 + k][2]);
    // after reverse the original last element (bed side) is first. mode of quad(k->k+1) = original mode of the station at k+1
    for (let k = 0; k < 4; k++) c.st[iN0 + k][2] = modes[k + 1];
    c.st[iN0 + 4][2] = c.quayN ? GROUND.tiles : GROUND.lawn;
  }
  const nst = cols[0].st.length;
  for (let c = 0; c < cols.length - 1; c++) {
    const A = cols[c], B = cols[c + 1];
    for (let k = 0; k < nst - 1; k++) {
      const a0 = A.st[k], a1 = A.st[k + 1], b0 = B.st[k], b1 = B.st[k + 1];
      const mode = A.st[k][2];
      const corners = [[B.x, b0[1], b0[0]], [A.x, a0[1], a0[0]], [A.x, a1[1], a1[0]], [B.x, b1[1], b1[0]]];
      // degenerate (zero-area) quads happen where stations coincide; skip them
      const e1 = new THREE.Vector3(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]);
      const e2 = new THREE.Vector3(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1], corners[3][2] - corners[0][2]);
      const n = new THREE.Vector3().crossVectors(e1, e2);
      if (n.lengthSq() < 1e-6) continue;
      n.normalize();
      if (mode !== GROUND.curbSide && n.y < 0) n.negate();
      G.quad(corners, { aGround: [mode, 0.0, 0.4, 0], aBlock: [0, 0, 0, 0] }, [n.x, n.y, n.z]);
    }
  }
  // water surface
  const SZ = 9;
  const idx = [];
  cols.forEach((c) => {
    const w = c.zs - c.zn, row = [];
    for (let k = 0; k < SZ; k++) {
      const t = k / (SZ - 1);
      const z = c.zn - 1.4 + t * (w + 2.8);
      const d = Math.min(z - c.zn, c.zs - z) + 0.0;
      row.push(W.vert(c.x, GEO.waterY, z, Math.max(0, Math.min(1, d / 22))));
    }
    idx.push(row);
  });
  for (let c = 0; c < cols.length - 1; c++) {
    for (let k = 0; k < SZ - 1; k++) {
      W.tri(idx[c][k], idx[c][k + 1], idx[c + 1][k]);
      W.tri(idx[c + 1][k], idx[c][k + 1], idx[c + 1][k + 1]);
    }
  }
  void layout;
}

// ---------------- parks / reserve / canal terrain ----------------
function parkTerrain(G, layout) {
  const R = layout.north.reserve, C = layout.north.central;
  // Greenwood Reserve: 8 m hills, forest floor, rock on steep slopes, stream beds
  {
    const xs = gridLines(R.x0, R.x1, 8), zs = gridLines(R.z0, R.z1, 8);
    heightfield(G, xs, zs, meshHeight, (cx, cz, h, rng) => {
      const sd = STREAMS.length ? streamDist(cx, cz) : 9;
      if (rng > 3.4) return [GROUND.rock, 0, 0];
      if (sd < 2.5 || lakeNear(cx, cz) < 1.1) return [GROUND.mud, 0, 0];
      const ed = reserveEdge(cx, cz);
      if (ed < 0.18) return [GROUND.lawn, Math.sin(cx * 0.05) * 0.5, 0];
      if (ed < 0.5 && Math.sin(cx * 0.31 + cz * 0.23) + Math.sin(cz * 0.19 - cx * 0.13) > (ed - 0.18) * 7 - 1.2) return [GROUND.grass, 0, 0];
      return [GROUND.forest, 0, 0];
    });
  }
  // Meridian Park: lawns, lake shores
  {
    const xs = gridLines(C.x0, C.x1, 7), zs = gridLines(C.z0, C.z1, 7);
    heightfield(G, xs, zs, meshHeight, (cx, cz, h) => {
      const f = lakeNear(cx, cz);
      if (f < 1.12) return [GROUND.sand, 0, 0];
      return [GROUND.lawn, ((Math.sin(cx * 0.013) + Math.cos(cz * 0.017)) * 0.5), 0];
    });
  }
  // Arts canal blocks: paved promenades around a deep stone-walled canal and a basin
  for (const b of layout.north.canalBlocks) {
    void b;
  }
  const cb = layout.north.canalBlocks;
  if (cb.length) {
    const x0 = cb[0].x0, x1 = cb[0].x1;
    const z0 = Math.min(...cb.map((q) => q.z0)), z1 = Math.max(...cb.map((q) => q.z1));
    const half = CANAL.w / 2, br = CANAL.basinR, bz = CANAL.basinR * 0.8;
    const xl = [CANAL.x - half, CANAL.x - half + 0.01, CANAL.x + half - 0.01, CANAL.x + half, CANAL.x - br, CANAL.x - br + 0.01, CANAL.x + br - 0.01, CANAL.x + br];
    const zl = [CANAL.z1 - bz, CANAL.z1 - bz + 0.01, CANAL.z1 + bz - 0.01, CANAL.z1 + bz];
    const xs = gridLines(x0, x1, 8, xl), zs = gridLines(z0, z1, 8, zl);
    const inWater = (x, z) => (Math.abs(x - CANAL.x) < half && z < CANAL.z0 + 2 && z > CANAL.z1 - bz) || (Math.abs(x - CANAL.x) < br && Math.abs(z - CANAL.z1) < bz);
    heightfield(G, xs, zs, (x, z) => (inWater(x, z) ? GEO.waterY - 2.2 : 0.15), (cx, cz, h) => {
      if (h < -1) return [GROUND.curbSide, 0, 0];
      return [GROUND.tiles, 0, 0];
    });
    // curbs around the block, same as other blocks
    const y = 0.15;
    G.wall(x0, z1, x1, z1, 0, y, [0, 0, 1]); G.wall(x1, z0, x0, z0, 0, y, [0, 0, -1]);
    G.wall(x1, z1, x1, z0, 0, y, [1, 0, 0]); G.wall(x0, z0, x0, z1, 0, y, [-1, 0, 0]);
  }
}

// ---------------- water for lakes / canal / streams ----------------
function otherWater(W) {
  for (const L of LAKES) {
    const n = 40, c = W.vert(L.x, L.level, L.z, 1);
    const ring = [];
    const cs = Math.cos(L.rot), sn = Math.sin(L.rot);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = (1 + L.wob * Math.sin(L.k * a + L.ph)) * 1.04;      // slightly under the shore
      const lx = Math.cos(a) * L.rx * r, lz = Math.sin(a) * L.rz * r;
      ring.push(W.vert(L.x + lx * cs - lz * sn, L.level, L.z + lx * sn + lz * cs, 0.12));
    }
    for (let i = 0; i < n; i++) W.tri(c, ring[(i + 1) % n], ring[i]);
    // mid ring for a shore gradient
    void c;
  }
  // canal + basin
  {
    const half = CANAL.w / 2, br = CANAL.basinR, bz = CANAL.basinR * 0.8, y = GEO.waterY;
    const quad = (x0, z0, x1, z1, s0, s1) => {
      const a = W.vert(x0, y, z0, s0), b = W.vert(x1, y, z0, s0), c = W.vert(x1, y, z1, s1), d = W.vert(x0, y, z1, s1);
      W.tri(a, d, b); W.tri(b, d, c);
    };
    if (CANAL.z1 < CANAL.z0) {
      quad(CANAL.x - half, CANAL.z1, CANAL.x + half, CANAL.z0 + 2, 0.5, 0.5);
      quad(CANAL.x - br, CANAL.z1 - bz, CANAL.x + br, CANAL.z1 + bz, 0.5, 0.5);
    }
  }
  // streams in the reserve: shallow ribbons at the carved bed level
  for (const S of STREAMS) {
    const pts = smoothPath(S.pts, 5);
    let prev = null;
    for (const [x, z] of pts) {
      const yy = Math.min(meshHeight(x, z), -0.2) + 0.12;
      const a = W.vert(x, yy, z, 0.3);
      const nx = 0, nz = 0;
      void nx; void nz;
      if (prev) { /* built below via ribbon pass */ }
      prev = a;
    }
    const verts = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      const [px, pz] = pts[Math.max(0, i - 1)], [qx, qz] = pts[Math.min(pts.length - 1, i + 1)];
      const dx = qx - px, dz = qz - pz, L = Math.hypot(dx, dz) || 1;
      const nx = (-dz / L) * S.w * 0.65, nz = (dx / L) * S.w * 0.65;
      const yy = Math.max(-0.42, Math.min(meshHeight(x, z), -0.25)) + 0.25;
      verts.push([W.vert(x - nx, yy, z - nz, 0.05), W.vert(x + nx, yy, z + nz, 0.05)]);
    }
    for (let i = 0; i < verts.length - 1; i++) {
      const [a, b] = verts[i], [c, d] = verts[i + 1];
      W.tri(a, c, b); W.tri(b, c, d);
    }
  }
}

export function buildTerrain(layout, scene) {
  const G = new GroundBuilder();
  const W = new WaterBuilder();
  corridor(G, W, layout);
  parkTerrain(G, layout);
  otherWater(W);
  // park paths, plazas and promenades
  const plan = layout.parkPlan;
  if (plan) {
    for (const p of plan.paths) ribbon(G, p.pts, p.w, meshHeight, p.mode, p.extra, p.mode === GROUND.bike ? 0.05 : 0.04);
    for (const q of plan.plazas) {
      if (q.rect) { const r = q.rect; G.rect(r.x - r.w / 2, r.z - r.d / 2, r.x + r.w / 2, r.z + r.d / 2, 0.05, q.mode); continue; }
      const ring = [];
      for (let i = 0; i <= 20; i++) { const a = (i / 20) * Math.PI * 2; ring.push([q.x + Math.cos(a) * q.r * 0.5, q.z + Math.sin(a) * q.r * 0.5]); }
      ribbon(G, ring, q.r, meshHeight, q.mode, [0, 0], 0.045);
    }
  }
  const mat = groundMaterial();
  // spatial chunks: the river / park terrain is huge, so let the frustum cull it
  let mesh = null, wm = null;
  for (const cg of splitGeometry(G.build(), 300)) {
    const m = new THREE.Mesh(cg, mat);
    m.receiveShadow = true;
    scene.add(m);
    mesh = mesh || m;
  }
  const wmat = waterMaterial();
  for (const cg of splitGeometry(W.build(), 300)) {
    const m = new THREE.Mesh(cg, wmat);
    m.receiveShadow = true;
    m.renderOrder = 1;
    scene.add(m);
    wm = wm || m;
  }
  return { mesh, water: wm, ground: G };
}
export { RESERVE };
