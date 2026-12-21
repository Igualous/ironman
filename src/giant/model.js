// ---------------------------------------------------------------------------
// TIDEBREAKER: an original colossal armored crustacean-amphibian (~38 m nose to tail fan).
//   * faceted carapace (displaced icosphere) with a procedural scale bump map, four breakable dorsal
//     plates over a glowing core slit, flank gills, two eye stalks, a mandibled maw
//   * asymmetric claws (a huge crusher on the right, a slim cutter on the left): 2-bone IK toward a target
//   * six legs: 2-bone IK feet that plant and step (alternating tripods) -> organic walk
//   * eight-segment tail ending in a flat fan, driven by a sweep angle + a travelling wave
//   * bioluminescent spots (one InstancedMesh) that breathe; everything shared / cached per instance
// The model is a pure rig: giant.js drives it through `update(dt, S)` and reads part centres back.
// Convention: the creature faces -Z (like the suit); `body` carries position / yaw / pitch / roll.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { canvas2d } from '../gfx.js';

const UP = new THREE.Vector3(0, 1, 0), ZERO = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const L_LEG1 = 9.5, L_LEG2 = 12, L_ARM1 = 9, L_ARM2 = 10.5, N_TAIL = 8;

// hex-ish scale bump
function scaleTexture() {
  const [c, g] = canvas2d(256, 256);
  g.fillStyle = '#777'; g.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 14; r++) for (let q = 0; q < 14; q++) {
    const x = q * 20 + (r % 2) * 10, y = r * 18, grad = g.createRadialGradient(x, y, 1, x, y, 13);
    grad.addColorStop(0, '#d8d8d8'); grad.addColorStop(0.7, '#9a9a9a'); grad.addColorStop(1, '#3a3a3a');
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, 12, 0, 6.3); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 3);
  return t;
}

function carapaceGeo() {
  const g = new THREE.IcosahedronGeometry(1, 5), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 7.1 + v.z * 3.3) * Math.cos(v.y * 5.7 - v.z * 4.1);
    const ridge = Math.max(0, 1 - Math.abs(v.x) * 3.2) * 0.07 * (v.y > 0 ? 1 : 0);        // dorsal ridge
    const k = 1 + n * 0.05 + ridge;
    v.multiply(new THREE.Vector3(9.2 * k, 3.7 * k * (v.y < 0 ? 0.75 : 1), 11.5 * k));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
function taperGeo(r0, r1) { return new THREE.CylinderGeometry(r1, r0, 1, 8).translate(0, 0.5, 0); }
function pincerGeo() { return new THREE.ConeGeometry(1.0, 6.5, 6).rotateX(-Math.PI / 2).translate(0, 0, -3.2); }

export function buildGiant(scene) {
  const own = { geo: [], mat: [], tex: [] };
  const G = (g) => (own.geo.push(g), g), M = (m) => (own.mat.push(m), m);
  const bump = scaleTexture(); own.tex.push(bump);
  const mat = {
    shell: M(new THREE.MeshStandardMaterial({ color: 0x2d3d45, roughness: 0.55, metalness: 0.35, bumpMap: bump, bumpScale: 1.6, flatShading: true })),
    plate: M(new THREE.MeshStandardMaterial({ color: 0x6c6a5a, roughness: 0.45, metalness: 0.5, bumpMap: bump, bumpScale: 1.1, emissive: 0x0a2a30, emissiveIntensity: 0.6 })),
    flesh: M(new THREE.MeshStandardMaterial({ color: 0x4a2a2e, roughness: 0.7, metalness: 0.1 })),
    claw: M(new THREE.MeshStandardMaterial({ color: 0x5b4a3c, roughness: 0.5, metalness: 0.4, bumpMap: bump, bumpScale: 1.2, flatShading: true })),
    glow: M(new THREE.MeshStandardMaterial({ color: 0x103840, emissive: 0x3fe8ff, emissiveIntensity: 2.4 })),
    eye: M(new THREE.MeshStandardMaterial({ color: 0x201010, emissive: 0x7ff2ff, emissiveIntensity: 3 })),
    core: M(new THREE.MeshStandardMaterial({ color: 0x401000, emissive: 0xff7a1a, emissiveIntensity: 1.2 })),
    wound: M(new THREE.MeshStandardMaterial({ color: 0x301008, emissive: 0xff5a10, emissiveIntensity: 2 })),
    gill: M(new THREE.MeshStandardMaterial({ color: 0x401820, emissive: 0xff4a7a, emissiveIntensity: 1.4 })),
    mark: M(new THREE.MeshBasicMaterial({ color: 0xffc83a, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false })),
    foam: M(new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide })),
  };
  const geo = {
    carapace: G(carapaceGeo()), sph: G(new THREE.SphereGeometry(1, 14, 10)), sphLo: G(new THREE.SphereGeometry(1, 8, 6)), dod: G(new THREE.DodecahedronGeometry(1, 1)),
    leg1: G(taperGeo(1.5, 1.0)), leg2: G(taperGeo(1.0, 0.35)), arm1: G(taperGeo(1.9, 1.4)), arm2: G(taperGeo(1.5, 1.2)), seg: G(taperGeo(1, 0.8)),
    cone: G(new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0)), pincer: G(pincerGeo()), diamond: G(new THREE.OctahedronGeometry(1, 0)),
    fan: G(new THREE.CircleGeometry(1, 14, 0, Math.PI).rotateX(-Math.PI / 2)), foam: G(new THREE.RingGeometry(0.7, 1, 40).rotateX(-Math.PI / 2)),
  };
  const mesh = (g, m, parent) => { const o = new THREE.Mesh(g, m); o.castShadow = false; o.frustumCulled = false; if (parent) parent.add(o); return o; };

  const root = new THREE.Group(); root.userData.bigev = 1; scene.add(root);
  const body = new THREE.Group(); root.add(body);
  const limbs = new THREE.Group(); root.add(limbs);    // world-space limb meshes (root stays at the origin)
  const fxg = new THREE.Group(); root.add(fxg);

  // ---- carapace, belly, ridge spines
  mesh(geo.carapace, mat.shell, body);
  const spines = new THREE.InstancedMesh(geo.cone, mat.claw, 16); spines.frustumCulled = false;
  for (let i = 0; i < 16; i++) {
    const z = -9 + i * 1.2, s = 0.8 + 0.7 * Math.sin((i / 15) * Math.PI);
    _m.compose(new THREE.Vector3(0, 3.5 * (1 - Math.abs(z) / 24), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.2, 0, 0)), new THREE.Vector3(0.7 * s, 2.4 * s, 0.7 * s));
    spines.setMatrixAt(i, _m);
  }
  body.add(spines);
  // bioluminescent spots
  const N_SPOT = 110, spots = new THREE.InstancedMesh(geo.sphLo, mat.glow, N_SPOT); spots.frustumCulled = false;
  for (let i = 0; i < N_SPOT; i++) {
    const u = Math.random() * 6.283, v = Math.random() * 1.15 - 0.15, s = 0.14 + Math.random() * 0.34;
    const cy = Math.cos(v * 1.4), x = Math.cos(u) * cy * 9.3, y = Math.sin(v * 1.4) * 3.8 + 0.1, z = Math.sin(u) * cy * 11.6;
    _m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s)); spots.setMatrixAt(i, _m);
  }
  body.add(spots);

  // ---- dorsal plates (breakable) + wounds under them; core slit between the big pair
  const plates = [], plateDef = [
    { p: [-3.1, 3.05, -1.2], s: [2.7, 0.8, 5.4], r: [0.0, 0.1, 0.26] }, { p: [3.1, 3.05, -1.2], s: [2.7, 0.8, 5.4], r: [0.0, -0.1, -0.26] },
    { p: [-4.4, 2.4, 6.2], s: [2.5, 0.75, 3.3], r: [-0.18, 0.2, 0.4] }, { p: [4.4, 2.4, 6.2], s: [2.5, 0.75, 3.3], r: [-0.18, -0.2, -0.4] },
  ];
  for (const d of plateDef) {
    const g = new THREE.Group(); g.position.set(...d.p); g.rotation.set(...d.r); body.add(g);
    const m = mesh(geo.dod, mat.plate, g); m.scale.set(...d.s);
    const rim = mesh(geo.sphLo, mat.glow, g); rim.scale.set(0.35, 0.18, 0.35); rim.position.set(0, d.s[1] * 0.85, -d.s[2] * 0.3);
    const wound = mesh(geo.sphLo, mat.wound, body); wound.position.set(d.p[0], d.p[1] - 0.5, d.p[2]); wound.scale.set(d.s[0] * 0.7, 0.6, d.s[2] * 0.7); wound.visible = false;
    plates.push({ g, wound, broken: false, local: new THREE.Vector3(...d.p) });
  }
  const coreM = mesh(geo.sph, mat.core, body); coreM.position.set(0, 2.5, 0.2); coreM.scale.set(1.6, 0.9, 3.4);
  const coreLocal = new THREE.Vector3(0, 3.0, 0.2);

  // ---- head (tracks the player): maw, mandibles, eye stalks
  const head = new THREE.Group(); head.position.set(0, -0.2, -10.2); body.add(head);
  mesh(geo.sph, mat.shell, head).scale.set(4.4, 2.8, 4.2);
  const mouth = mesh(geo.sph, mat.gill, head); mouth.scale.set(2.2, 1.0, 1.6); mouth.position.set(0, -1.1, -3.2);
  const mands = [-1, 1].map((sd) => { const g = new THREE.Group(); g.position.set(sd * 1.6, -1.3, -3.6); head.add(g); const m = mesh(geo.cone, mat.claw, g); m.scale.set(0.7, 5, 0.7); m.rotation.x = -Math.PI / 2; return { g, sd }; });
  const eyes = [-1, 1].map((sd, i) => {
    const g = new THREE.Group(); g.position.set(sd * 2.8, 1.9, -2.2); g.rotation.set(0.35, 0, sd * -0.5); head.add(g);
    const st = mesh(geo.leg2, mat.flesh, g); st.scale.set(0.9, 3.4, 0.9);
    const ball = mesh(geo.sph, mat.eye, g); ball.position.y = 3.6; ball.scale.setScalar(1.15);
    return { g, ball, broken: false, sd };
  });

  // ---- gills (flank, breakable)
  const gills = [-1, 1].map((sd) => {
    const g = new THREE.Group(); g.position.set(sd * 8.4, 0.4, -2.0); body.add(g);
    for (let k = 0; k < 4; k++) { const s = mesh(geo.sph, mat.gill, g); s.scale.set(0.35, 1.6 - k * 0.12, 0.35); s.position.set(sd * 0.1, 0.1, k * 1.15 - 1.7); }
    return { g, broken: false, sd, local: new THREE.Vector3(sd * 8.8, 0.4, -2.0) };
  });

  // ---- legs (three pairs, planted feet)
  const legs = [];
  for (const sd of [-1, 1]) for (let k = 0; k < 3; k++) {
    const hip = new THREE.Vector3(sd * 7.2, -1.8, -5 + k * 5.4), upper = mesh(geo.leg1, mat.claw, limbs), lower = mesh(geo.leg2, mat.claw, limbs), knee = mesh(geo.sphLo, mat.shell, limbs);
    knee.scale.setScalar(1.35);
    legs.push({ sd, k, hip, upper, lower, knee, foot: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), stepT: 1, planted: false, init: false, grp: (k + (sd > 0 ? 1 : 0)) % 2 });
  }
  // ---- arms (claws)
  const arms = [{ sd: 1, big: 1.35 }, { sd: -1, big: 0.95 }].map((d) => {
    const upper = mesh(geo.arm1, mat.shell, limbs), fore = mesh(geo.arm2, mat.claw, limbs), elbow = mesh(geo.sph, mat.shell, limbs); elbow.scale.setScalar(1.8 * d.big);
    const hand = new THREE.Group(); limbs.add(hand); hand.scale.setScalar(d.big);
    const palm = mesh(geo.sph, mat.claw, hand); palm.scale.set(2.3, 1.9, 3);
    const fixed = mesh(geo.pincer, mat.claw, hand); fixed.position.set(0, -0.9, -1.8); fixed.scale.set(1.05, 0.7, 1);
    const pivot = new THREE.Group(); pivot.position.set(0, 0.9, -1.8); hand.add(pivot);
    const mov = mesh(geo.pincer, mat.claw, pivot); mov.scale.set(1.0, 0.75, 1.1);
    return { ...d, upper, fore, elbow, hand, pivot, pos: new THREE.Vector3(), shoulder: new THREE.Vector3(d.sd * 7.4, 0.8, -7.4), tgt: new THREE.Vector3(), open: 0.3, wrist: new THREE.Vector3() };
  });

  // ---- tail chain
  const tail = [];
  for (let i = 0; i < N_TAIL; i++) { const m = mesh(geo.seg, i % 2 ? mat.claw : mat.shell, limbs); tail.push({ m, a: new THREE.Vector3() }); }
  const fan = mesh(geo.fan, mat.plate, limbs); fan.scale.set(5.2, 1, 6.5);
  const fanRim = mesh(geo.sphLo, mat.glow, limbs); fanRim.scale.set(0.5, 0.4, 0.5);
  const tailEnd = new THREE.Vector3(), tailDir = new THREE.Vector3();

  // ---- weak-point markers (billboards of an octahedron, always on top)
  const markers = {};
  const mk = (id) => { const m = mesh(geo.diamond, mat.mark, fxg); m.renderOrder = 999; m.visible = false; m.scale.setScalar(1); markers[id] = m; };
  plates.forEach((_, i) => mk('plate' + i)); mk('gillL'); mk('gillR'); mk('eyeL'); mk('eyeR'); mk('core');

  // ---- foam rings around the body at the waterline
  const foam = [0, 1, 2].map(() => { const m = mesh(geo.foam, mat.foam.clone(), fxg); own.mat.push(m.material); m.visible = false; return m; });

  const parts = {};      // id -> world centre (refreshed by update)
  for (const id of ['hull', 'core', 'gillL', 'gillR', 'eyeL', 'eyeR', 'plate0', 'plate1', 'plate2', 'plate3', 'clawR', 'clawL', 'tail']) parts[id] = new THREE.Vector3();

  const walk = { phase: 0 };
  const self = {
    root, body, parts, plates, gills, eyes, arms, legs, markers, mat, headQ: new THREE.Quaternion(), tailEnd, tailDir, foam,
    // S: pos (body centre, world), yaw, pitch, roll, speed, t, headAt (Vector3|null), arm: [{tgt|null, open}], tailSwing, tailCurl, mandOpen, rage, floorY(x,z), water
    update(dt, S) {
      body.position.copy(S.pos); body.rotation.set(S.pitch || 0, S.yaw, S.roll || 0, 'YXZ'); body.updateMatrixWorld(true);
      const breath = Math.sin(S.t * 1.6) * 0.5 + 0.5;
      body.scale.set(1 + breath * 0.012, 1 + breath * 0.03, 1);
      const rage = S.rage || 0;
      mat.glow.emissiveIntensity = 1.6 + breath * 1.4 + rage * 1.6;
      mat.glow.emissive.setRGB(0.25 + rage * 0.75, 0.9 - rage * 0.55, 1 - rage * 0.8);
      mat.eye.emissive.setRGB(0.5 + rage * 0.5, 0.95 - rage * 0.75, 1 - rage * 0.9);
      mat.core.emissiveIntensity = 1.0 + breath * 0.8 + (S.exposed ? 2.2 : 0);
      mat.gill.emissiveIntensity = 1.0 + breath * 0.6 + rage * 1.2 + (S.roar || 0) * 2;
      const toW = (v, out) => out.copy(v).applyMatrix4(body.matrixWorld);
      // head tracking: yaw / pitch toward the target in body space, damped by the caller (S.headAt)
      if (S.headAt) {
        _a.copy(S.headAt); head.parent.worldToLocal(_a); _a.sub(head.position);
        const yw = THREE.MathUtils.clamp(Math.atan2(-_a.x, -_a.z), -0.85, 0.85), pt = THREE.MathUtils.clamp(Math.atan2(_a.y, Math.hypot(_a.x, _a.z)), -0.4, 0.5);
        head.rotation.y += (yw - head.rotation.y) * Math.min(1, dt * 3.2); head.rotation.x += (-pt - head.rotation.x) * Math.min(1, dt * 3.2);
      }
      head.position.z = -10.2 - (S.roar || 0) * 0.8;
      for (const m of mands) m.g.rotation.y = m.sd * (0.12 + (S.mandOpen || 0) * 0.55 + Math.sin(S.t * 2.1) * 0.04);
      for (const e of eyes) { e.g.rotation.x = 0.35 + Math.sin(S.t * 1.3 + e.sd) * 0.05 - (S.roar || 0) * 0.25; e.ball.scale.setScalar(e.broken ? 0.01 : 1.15 + Math.sin(S.t * 3) * 0.04); }
      for (const g of gills) g.g.scale.set(1 + (S.roar || 0) * 0.4, 1 + (S.roar || 0) * 0.5, 1);

      // ---- legs: plant / step
      walk.phase += dt * Math.min(2.4, S.speed * 0.12);
      for (const L of legs) {
        toW(L.hip, _a);
        const rest = _b.set(L.hip.x * 1.9, 0, L.hip.z * 1.15 + (S.speed > 1 ? -S.speed * 0.35 : 0)).applyMatrix4(body.matrixWorld);
        rest.y = S.floorY(rest.x, rest.z);
        if (!L.init) { L.foot.copy(rest); L.init = true; L.planted = true; }
        const away = Math.hypot(L.foot.x - rest.x, L.foot.z - rest.z);
        const alt = ((walk.phase + L.grp * 0.5) % 1) < 0.5;
        if (L.planted && away > (S.speed > 1 ? 4.5 : 8) && alt) { L.planted = false; L.stepT = 0; L.from.copy(L.foot); L.to.copy(rest); L.to.x += (rest.x - L.foot.x) * 0.4; L.to.z += (rest.z - L.foot.z) * 0.4; L.to.y = S.floorY(L.to.x, L.to.z); }
        if (!L.planted) {
          L.stepT += dt * (2.2 + S.speed * 0.08);
          const k = Math.min(1, L.stepT); L.foot.lerpVectors(L.from, L.to, k * k * (3 - 2 * k)); L.foot.y += Math.sin(k * Math.PI) * 3.2;
          if (L.stepT >= 1) { L.planted = true; L.foot.y = L.to.y; if (S.onStep) S.onStep(L.foot, L); }
        }
        ik2(_a, L.foot, L_LEG1, L_LEG2, _c.set(L.sd * 0.5, 1, -0.1), _d);
        limb(L.upper, _a, _d, 1.0); limb(L.lower, _d, L.foot, 1.0); L.knee.position.copy(_d);
      }

      // ---- arms
      for (let i = 0; i < arms.length; i++) {
        const A = arms[i], c = S.arm?.[i] || {};
        toW(A.shoulder, _a);
        if (c.tgt) A.tgt.lerp(c.tgt, Math.min(1, dt * (c.speed || 8)));
        else {
          _b.set(A.sd * 11 + Math.sin(S.t * 0.9 + i * 2) * 0.8, -1.5 + Math.sin(S.t * 1.3 + i) * 0.6, -17).applyMatrix4(body.matrixWorld);
          A.tgt.lerp(_b, Math.min(1, dt * 3));
        }
        A.open += ((c.open ?? 0.25) - A.open) * Math.min(1, dt * 7);
        ik2(_a, A.tgt, L_ARM1 * A.big, L_ARM2 * A.big, _c.set(A.sd * 0.9, 1, 0.1), _d, true);
        limb(A.upper, _a, _d, A.big); limb(A.fore, _d, A.wrist.copy(A.tgt).lerp(_d, 0.0), A.big); A.elbow.position.copy(_d);
        _b.copy(A.tgt).sub(_d); if (_b.lengthSq() < 1e-4) _b.set(0, 0, -1);
        _m.lookAt(ZERO, _b.normalize(), UP); A.hand.quaternion.setFromRotationMatrix(_m); A.hand.position.copy(A.tgt);
        A.pivot.rotation.x = A.open * 0.9; A.pos.copy(A.tgt);
      }

      // ---- tail: integrate a chain of segments; swing yaws it, curl lifts it, wave ripples it
      let p = _a.set(0, 0.2, 10.4), yaw = 0, pitch = 0.18 + (S.tailCurl || 0) * 0.5;
      const sw = S.tailSwing || 0;
      for (let i = 0; i < N_TAIL; i++) {
        const T = tail[i], len = 3.4 - i * 0.18;
        yaw += sw * 0.17 + Math.sin(S.t * 1.7 - i * 0.7) * 0.05 * (1 - Math.abs(sw));
        pitch += (S.tailCurl || 0) * 0.05 + Math.sin(S.t * 1.2 - i * 0.5) * 0.015;
        _d.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).normalize();
        _b.copy(p).addScaledVector(_d, len);
        toW(p, T.a); toW(_b, _c);
        limb(T.m, T.a, _c, 2.5 - i * 0.2);
        p.copy(_b); tailDir.copy(_d);
      }
      toW(p, tailEnd); tailDir.transformDirection(body.matrixWorld);
      fan.position.copy(tailEnd); fan.rotation.set(0, body.rotation.y + Math.atan2(tailDir.x, tailDir.z) - body.rotation.y + Math.PI, 0); fanRim.position.copy(tailEnd).addScaledVector(tailDir, 5.5);
      fan.quaternion.setFromRotationMatrix(_m.lookAt(ZERO, tailDir, UP)); fan.rotateY(Math.PI);

      // ---- part centres (world) + markers
      toW(_b.set(0, 0.5, 0), parts.hull);
      toW(coreLocal, parts.core);
      plates.forEach((pl, i) => toW(pl.local, parts['plate' + i]));
      gills.forEach((g) => toW(g.local, parts[g.sd < 0 ? 'gillL' : 'gillR']));
      eyes.forEach((e) => e.ball.getWorldPosition(parts[e.sd < 0 ? 'eyeL' : 'eyeR']));
      parts.clawR.copy(arms[0].pos); parts.clawL.copy(arms[1].pos); parts.tail.copy(tailEnd);
      self.markerUpdate(S);
      // foam rings at the waterline
      for (let i = 0; i < foam.length; i++) {
        const f = foam[i]; f.visible = !!S.water;
        if (!S.water) continue;
        const k = ((S.t * 0.35 + i / foam.length) % 1);
        f.position.set(S.pos.x, S.water, S.pos.z); f.scale.set(11 + k * 16, 1, 14 + k * 20); f.material.opacity = 0.5 * (1 - k);
      }
    },
    markerUpdate(S) {
      const t = S.t, pulse = 1 + 0.25 * Math.sin(t * 7);
      const show = (id, on, r) => { const m = markers[id]; m.visible = on; if (on) { m.position.copy(parts[id]); m.rotation.y = t * 2; m.scale.setScalar(r * pulse); } };
      plates.forEach((pl, i) => show('plate' + i, !pl.broken && !!S.marks, 1.5));
      gills.forEach((g) => show(g.sd < 0 ? 'gillL' : 'gillR', !g.broken && !!S.marks, 1.2));
      eyes.forEach((e) => show(e.sd < 0 ? 'eyeL' : 'eyeR', !e.broken && !!S.marks, 0.9));
      show('core', !!S.exposed && !!S.marks, 2.2);
    },
    breakPlate(i) { const p = plates[i]; if (p.broken) return; p.broken = true; p.g.visible = false; p.wound.visible = true; },
    breakGill(sd) { const g = gills.find((x) => x.sd === sd); if (g) { g.broken = true; g.g.visible = false; } },
    breakEye(sd) { const e = eyes.find((x) => x.sd === sd); if (e) e.broken = true; },
    // pull-down for the death animation
    dispose() {
      scene.remove(root);
      for (const g of own.geo) g.dispose();
      for (const m of own.mat) m.dispose();
      for (const t of own.tex) t.dispose();
      spines.dispose(); spots.dispose();
      own.geo.length = own.mat.length = own.tex.length = 0;
    },
  };
  return self;
}

// two-bone IK: elbow/knee position into `out`; pole picks the bend side
function ik2(h, f, l1, l2, pole, out, soft) {
  _m.identity();
  const dx = f.x - h.x, dy = f.y - h.y, dz = f.z - h.z;
  let d = Math.hypot(dx, dy, dz) || 1e-3;
  const dmax = l1 + l2 - 0.05; if (d > dmax) d = dmax;
  const ux = dx / (Math.hypot(dx, dy, dz) || 1), uy = dy / (Math.hypot(dx, dy, dz) || 1), uz = dz / (Math.hypot(dx, dy, dz) || 1);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0.01, l1 * l1 - a * a));
  // pole orthogonal to the limb axis
  const dot = pole.x * ux + pole.y * uy + pole.z * uz;
  let px = pole.x - ux * dot, py = pole.y - uy * dot, pz = pole.z - uz * dot;
  const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl;
  out.set(h.x + ux * a + px * hh, h.y + uy * a + py * hh, h.z + uz * a + pz * hh);
  void soft;
  return out;
}
// stretch a unit cylinder (base at origin, along +Y) from a to b with radius r
function limb(m, a, b, r) {
  _q.setFromUnitVectors(UP, _e.copy(b).sub(a).normalize()); m.position.copy(a); m.quaternion.copy(_q);
  m.scale.set(r, a.distanceTo(b), r);
}
