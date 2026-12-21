import * as THREE from 'three';
import { DetailBuilder, linRGB } from '../city/geobuf.js';
import { detailMaterial } from '../city/facade.js';
import { SUITS, buildSuit } from '../suits.js';
// armory/lab display suits are looked at from a few metres: coarser than the
// worn armor (see buildSuit lodScale), the floor of the tessellation is 0.3
const DISPLAY_LOD = 0.4;
import { heroStance, articulate } from '../armor/rig.js';
import { RobotArm } from '../suitup/robotarm.js';
import { ROOMS, ELEVATOR, CAB, OBSTACLES, hangarPods, GANTRY, FLOOR_ORDER } from './plan.js';

// ---------------------------------------------------------------------------
// Furnished Stark Tower interior, streamed in when the player gets close and
// disposed when they leave. Static furniture is merged per room into one
// mesh (city detail material: no new shader programs); animated pieces —
// holograms, elevator doors, robot arms, the armory pods — are separate.
// Only the room the player is in (or looking into) is drawn.
// ---------------------------------------------------------------------------

const MT = {
  white: [linRGB(0.55, 0.55, 0.56), [0, 0.1, 0.3, 0]],
  marble: [linRGB(0.46, 0.46, 0.48), [0, 0.15, 0.2, 0]],
  steel: [linRGB(0.55, 0.58, 0.62), [0, 0.9, 0.3, 0]],
  dark: [linRGB(0.09, 0.1, 0.11), [0, 0.5, 0.4, 0]],
  gun: [linRGB(0.22, 0.24, 0.27), [0, 0.8, 0.35, 0]],
  red: [linRGB(0.55, 0.06, 0.05), [0, 0.6, 0.3, 0]],
  gold: [linRGB(0.85, 0.62, 0.25), [0, 0.9, 0.3, 0]],
  cyan: [linRGB(0.6, 0.92, 1), [1.2, 0, 0.4, 0]],
  cyanDim: [linRGB(0.4, 0.8, 1), [0.85, 0, 0.4, 0]],
  amber: [linRGB(1, 0.72, 0.3), [1.1, 0, 0.4, 0]],
  green: [linRGB(0.4, 1, 0.5), [1.8, 0, 0.4, 0]],
  leaf: [linRGB(0.16, 0.3, 0.12), [0, 0, 0.85, 0]],
  soil: [linRGB(0.2, 0.15, 0.1), [0, 0, 0.95, 0]],
  black: [linRGB(0.03, 0.03, 0.035), [0, 0.6, 0.15, 0]],
};

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class TowerInterior {
  constructor({ cx, cz, fx }) {
    this.cx = cx; this.cz = cz; this.fx = fx;
    this.group = new THREE.Group();
    this.group.position.set(cx, 0, cz);
    this.group.name = 'starkInterior';
    this.rooms = {};
    this.own = [];          // geometries/materials/textures this module created
    this.anim = [];         // (dt, t) => void, per room
    this.cabs = {};
    this.pods = [];
    this.t = 0;
    this.detMat = this._keep(detailMaterial());
    this.holoMat = this._keep(new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.holoWire = this._keep(new THREE.MeshBasicMaterial({ color: 0x8fe6ff, wireframe: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.coneMat = this._keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(0.75, 0.88, 1) }, uK: { value: 0.08 } },
      vertexShader: 'varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vY = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uColor; uniform float uK; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float edge = pow(abs(dot(vN, vV)), 1.5); gl_FragColor = vec4(uColor * uK * vY * edge, 1.0); }',
    }));
    for (const key of FLOOR_ORDER) {
      const g = new THREE.Group();
      g.name = key;
      this.rooms[key] = g;
      this.group.add(g);
      this.anim.push(null);
    }
    this.animBy = { lobby: [], lab: [], hangar: [] };
    this._lobby();
    this._lab();
    this._hangar();
    for (const key of FLOOR_ORDER) this._cab(key);
    // static furniture never moves: skip per-frame matrix work
    this.group.updateMatrixWorld(true);
  }

  _keep(o) { this.own.push(o); return o; }

  // merged static furniture for a room
  _static(key, D) {
    const g = D.build();
    if (!g) return;
    const m = new THREE.Mesh(this._keep(g), this.detMat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    this.rooms[key].add(m);
  }

  _screen(key, tex, w, h, x, y, z, rotY = 0, k = 1.4, kScale = 0.65) {
    const mat = this._keep(new THREE.MeshBasicMaterial({ map: this._keep(tex), color: new THREE.Color(k * kScale, k * kScale, k * kScale), transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    const m = new THREE.Mesh(this._keep(new THREE.PlaneGeometry(w, h)), mat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    this.rooms[key].add(m);
    return m;
  }

  // ------------------------------------------------------------------ lobby
  _lobby() {
    const R = ROOMS.lobby, y0 = R.y0, D = new DetailBuilder();
    const ob = (id) => OBSTACLES.lobby.filter((o) => o.id === id);
    // reception desk: a white arc facing the doors, glowing kick line
    const C = { x: 0, z: 1.6 }, r = 4.4;
    for (let a = -1.0; a <= 1.001; a += 0.2) {
      const x = C.x + Math.sin(a) * r, z = C.z + Math.cos(a) * r;
      D.add('box', x, y0 + 0.55, z, 1.0, 1.1, 0.7, ...MT.white, a);
      D.add('box', x, y0 + 1.12, z + 0.02, 1.02, 0.05, 0.9, ...MT.marble, a);
      D.add('box', Math.sin(a) * (r + 0.36) + C.x, y0 + 0.1, Math.cos(a) * (r + 0.36) + C.z, 1.0, 0.04, 0.04, ...MT.cyan, a);
    }
    // a pair of terminals on the desk
    for (const s of [-1, 1]) {
      D.add('box', s * 1.4, y0 + 1.45, 5.2, 0.7, 0.45, 0.04, ...MT.black, s * 0.25);
      D.add('box', s * 1.4, y0 + 1.45, 5.18, 0.64, 0.39, 0.02, ...MT.cyanDim, s * 0.25);
    }
    // pillars clad in brushed steel with light seams
    for (const o of ob('pillar')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2;
      D.add('box', x, y0 + o.h / 2, z, 1.2, o.h, 1.2, ...MT.steel);
      for (const [dx, dz] of [[0.61, 0], [-0.61, 0], [0, 0.61], [0, -0.61]]) D.add('box', x + dx, y0 + o.h / 2, z + dz, dx ? 0.02 : 0.08, o.h - 1, dz ? 0.02 : 0.08, ...MT.cyanDim);
    }
    for (const o of ob('bench')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2;
      D.add('box', x, y0 + 0.42, z, o.x1 - o.x0, 0.1, o.z1 - o.z0, ...MT.dark);
      for (const s of [-1, 1]) D.add('box', x + s * 1.2, y0 + 0.2, z, 0.12, 0.4, 0.6, ...MT.steel);
    }
    for (const o of ob('planter')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2;
      D.add('box', x, y0 + 0.45, z, 1.8, 0.9, 1.8, ...MT.gun);
      D.add('box', x, y0 + 0.88, z, 1.6, 0.05, 1.6, ...MT.soil);
      for (let i = 0; i < 6; i++) {
        const a = i * 1.1;
        D.add('sphere', x + Math.cos(a) * 0.35, y0 + 1.5 + (i % 3) * 0.35, z + Math.sin(a) * 0.35, 0.9, 1.1, 0.9, ...MT.leaf);
      }
      D.add('cyl6', x, y0 + 1.2, z, 0.12, 0.8, 0.12, ...MT.soil);
    }
    // security gates between the entrance and the elevators
    for (const x of [-6, -4, 4, 6]) {
      D.add('box', x, y0 + 0.5, -1, 0.25, 1.0, 1.4, ...MT.steel);
      D.add('box', x, y0 + 1.01, -1, 0.27, 0.03, 1.4, ...MT.cyan);
    }
    // hologram pedestal
    D.add('cyl20', 0, y0 + 0.5, 15, 2.4, 1.0, 2.4, ...MT.dark);
    D.add('torus', 0, y0 + 1.0, 15, 2.3, 2.3, 0.7, ...MT.cyan, 0, Math.PI / 2);
    // entrance mats + floor inlay leading in from the doors
    D.add('box', 0, y0 + 0.01, 20.5, 6, 0.02, 4, ...MT.dark);
    D.add('box', 0, y0 + 0.012, 10, 0.12, 0.02, 20, ...MT.cyanDim);
    // logo wall backing above the elevator
    D.add('box', 0, y0 + 7.5, R.z0 + 0.12, 14, 5.2, 0.2, ...MT.dark);
    this._static('lobby', D);

    // STARK INDUSTRIES logo and wall screens
    const logo = canvasTex(1024, 384, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#e8f6ff';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 170px Orbitron, "Arial Black", Arial, sans-serif';
      g.fillText('STARK', w / 2, h * 0.42);
      g.font = '600 60px Orbitron, Arial, sans-serif';
      g.fillStyle = '#7fd8ff';
      g.fillText('I N D U S T R I E S', w / 2, h * 0.82);
    });
    this._screen('lobby', logo, 12, 4.5, 0, y0 + 7.5, R.z0 + 0.25, 0, 2.2);
    const news = canvasTex(1024, 512, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, '#05121c'); grd.addColorStop(1, '#0a2436');
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      g.fillStyle = '#6fe3ff'; g.font = '700 46px Orbitron, Arial, sans-serif';
      g.fillText('STARK INDUSTRIES', 40, 80);
      g.font = '500 30px Rajdhani, Arial, sans-serif';
      g.fillStyle = '#cfefff';
      ['CLEAN ENERGY · ARC REACTOR GRID 98% ONLINE', 'R&D · LEVEL 52 · ACCESS RESTRICTED', 'ARMORY · LEVEL 56 · LANDING DECK ACTIVE', 'VISITORS PLEASE CHECK IN AT RECEPTION'].forEach((t, i) => g.fillText(t, 40, 170 + i * 70));
      g.strokeStyle = '#ffc857'; g.lineWidth = 4; g.strokeRect(20, 20, w - 40, h - 40);
    });
    this._screen('lobby', news, 6, 3, R.x0 + 0.3, y0 + 4.5, 2, Math.PI / 2, 1.6);
    this._screen('lobby', news, 6, 3, R.x1 - 0.3, y0 + 4.5, 2, -Math.PI / 2, 1.6);

    // arc reactor hologram over the pedestal
    const holo = new THREE.Group();
    holo.position.set(0, y0 + 4.4, 15);
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(this._keep(new THREE.TorusGeometry(0.75 + i * 0.28, 0.03, 6, 48)), this.holoMat);
      m.rotation.x = Math.PI / 2 + i * 0.5;
      holo.add(m); rings.push(m);
    }
    const core = new THREE.Mesh(this._keep(new THREE.IcosahedronGeometry(0.42, 1)), this.holoWire);
    holo.add(core);
    const beam = new THREE.Mesh(this._keep(new THREE.CylinderGeometry(1.1, 1.15, 3.4, 24, 1, true)), this.coneMat);
    beam.position.y = -1.7;
    holo.add(beam);
    this.rooms.lobby.add(holo);
    this.animBy.lobby.push((dt, t) => {
      rings.forEach((m, i) => { m.rotation.z += dt * (0.4 + i * 0.25) * (i % 2 ? -1 : 1); m.rotation.x += dt * 0.1 * (i - 1); });
      core.rotation.y += dt * 0.6;
      holo.position.y = y0 + 4.4 + Math.sin(t * 1.2) * 0.08;
      this.holoMat.opacity = 0.5 + Math.sin(t * 23) * 0.04 + (Math.random() < 0.01 ? -0.3 : 0);
    });
  }

  // ------------------------------------------------------------------ lab
  _lab() {
    const R = ROOMS.lab, y0 = R.y0, D = new DetailBuilder();
    const ob = (id) => OBSTACLES.lab.filter((o) => o.id === id);
    // holo table
    D.add('cyl20', 0, y0 + 0.45, 0, 4.0, 0.9, 4.0, ...MT.dark);
    D.add('cyl20', 0, y0 + 0.93, 0, 4.2, 0.06, 4.2, ...MT.gun);
    D.add('torus', 0, y0 + 0.97, 0, 3.9, 3.9, 0.6, ...MT.cyan, 0, Math.PI / 2);
    // workbenches with monitors, tools and parts
    for (const o of ob('bench')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2, w = o.x1 - o.x0, d = o.z1 - o.z0;
      D.add('box', x, y0 + o.h - 0.04, z, w, 0.08, d, ...MT.gun);
      D.add('box', x, y0 + o.h - 0.1, z, w + 0.02, 0.02, d + 0.02, ...MT.cyanDim);
      for (const s of [-1, 1]) for (const t of [-1, 1]) D.add('box', x + s * (w / 2 - 0.1), y0 + (o.h - 0.08) / 2, z + t * (d / 2 - 0.1), 0.1, o.h - 0.08, 0.1, ...MT.steel);
      // monitors along the long side
      const long = d > w;
      for (let i = -1; i <= 1; i += 2) {
        const mx = long ? x + Math.sign(-x || 1) * -0.2 * 0 + (x < 0 ? -0.55 : 0.55) : x + i * 0.9;
        const mz = long ? z + i * 1.4 : z + 0.5;
        const ry = long ? (x < 0 ? Math.PI / 2 : -Math.PI / 2) : Math.PI;
        D.add('box', mx, y0 + o.h + 0.42, mz, 1.0, 0.6, 0.05, ...MT.black, ry);
        D.add('box', mx, y0 + o.h + 0.15, mz, 0.1, 0.3, 0.1, ...MT.steel, ry);
      }
      // parts: gauntlet shells, a repulsor disc, tools
      D.add('cyl12', x + 0.2, y0 + o.h + 0.08, z - 0.6, 0.3, 0.08, 0.3, ...MT.cyan);
      D.add('box', x - 0.3, y0 + o.h + 0.12, z + 0.2, 0.25, 0.2, 0.5, ...MT.red);
      D.add('box', x - 0.1, y0 + o.h + 0.05, z + 1.0, 0.5, 0.06, 0.08, ...MT.steel);
    }
    // server racks with blinking status lights
    for (const o of ob('rack')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2;
      D.add('box', x, y0 + o.h / 2, z, o.x1 - o.x0, o.h, o.z1 - o.z0, ...MT.black);
      for (let px = o.x0 + 0.6; px < o.x1 - 0.3; px += 1.1) {
        for (let k = 0; k < 6; k++) D.add('box', px, y0 + 0.4 + k * 0.36, o.z1 + 0.01, 0.6, 0.03, 0.02, ...(k % 3 ? MT.cyanDim : MT.green));
      }
    }
    // maintenance frame for an armor under repair
    const F = ob('frame')[0];
    const fx = (F.x0 + F.x1) / 2, fz = (F.z0 + F.z1) / 2;
    D.add('cyl20', fx, y0 + 0.15, fz, 3.4, 0.3, 3.4, ...MT.gun);
    D.add('torus', fx, y0 + 0.31, fz, 3.2, 3.2, 0.6, ...MT.amber, 0, Math.PI / 2);
    for (const [dx, dz] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9]]) D.add('box', fx + dx, y0 + F.h / 2, fz + dz, 0.25, F.h, 0.25, ...MT.steel);
    for (const s of [-1, 1]) { D.add('box', fx, y0 + F.h, fz + s * 1.9, 4.0, 0.2, 0.25, ...MT.steel); D.add('box', fx + s * 1.9, y0 + F.h, fz, 0.25, 0.2, 4.0, ...MT.steel); }
    D.add('box', fx, y0 + F.h - 0.1, fz, 4.0, 0.06, 0.06, ...MT.cyan);
    // engineering kit: tool cabinet, gas bottles, cable reels, a test stand
    D.add('box', -3, y0 + 0.9, -11.3, 2.4, 1.8, 0.9, ...MT.red);
    for (let i = 0; i < 5; i++) D.add('box', -3, y0 + 0.25 + i * 0.32, -10.84, 2.2, 0.02, 0.02, ...MT.steel);
    for (const x of [1, 1.5, 2]) D.add('cyl12', x, y0 + 0.75, -11.3, 0.36, 1.5, 0.36, ...MT.gun);
    // floor hazard border around the work zone
    D.add('box', fx, y0 + 0.01, fz, 5.4, 0.02, 0.15, ...MT.amber);
    this._static('lab', D);

    // screens
    const code = canvasTex(512, 320, (g, w, h) => {
      g.fillStyle = '#030a10'; g.fillRect(0, 0, w, h);
      g.font = '15px monospace';
      for (let i = 0; i < 16; i++) { g.fillStyle = i % 4 ? '#5fd0ff' : '#ffc857'; g.fillText(['repulsor.calib(0.982)', 'flux > 3.2e4 GW', 'mk.armor.plate[41].stress', 'thruster_pid.tune()', 'arc::core.temp 312K', 'nano.lattice.sync OK'][i % 6] + '  ' + (Math.random() * 1e4).toFixed(0), 14, 22 + i * 18); }
      g.strokeStyle = '#6fe3ff'; g.beginPath();
      for (let x = 0; x < w; x += 4) g.lineTo(x, 280 + Math.sin(x * 0.05) * 18 + Math.random() * 6);
      g.stroke();
    });
    for (const o of ob('bench')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2, long = o.z1 - o.z0 > o.x1 - o.x0;
      for (const i of [-1, 1]) {
        if (long) this._screen('lab', code, 0.94, 0.54, x + (x < 0 ? -0.52 : 0.52), y0 + o.h + 0.42, z + i * 1.4, x < 0 ? Math.PI / 2 : -Math.PI / 2, 1.3);
        else this._screen('lab', code, 0.94, 0.54, x + i * 0.9, y0 + o.h + 0.42, z + 0.47, Math.PI, 1.3);
      }
    }
    // holo table: suit schematic (scan sweep) and orbiting data panels
    const sch = new THREE.Group();
    sch.position.set(0, y0 + 1.1, 0);
    const helm = new THREE.Mesh(this._keep(new THREE.SphereGeometry(0.55, 14, 10)), this.holoWire);
    helm.scale.set(0.85, 1.05, 1);
    helm.position.y = 0.9;
    const torsoH = new THREE.Mesh(this._keep(new THREE.CylinderGeometry(0.5, 0.35, 1.1, 12, 3)), this.holoWire);
    torsoH.position.y = 0.0;
    const reactor = new THREE.Mesh(this._keep(new THREE.TorusGeometry(0.14, 0.03, 6, 24)), this.holoMat);
    reactor.position.set(0, 0.2, -0.36);
    const scanMat = this._keep(this.holoMat.clone());
    scanMat.opacity = 0.16;
    const scan = new THREE.Mesh(this._keep(new THREE.RingGeometry(0.2, 1.2, 32)), scanMat);
    scan.rotation.x = -Math.PI / 2;
    sch.add(helm, torsoH, reactor, scan);
    const panels = [];
    for (let i = 0; i < 3; i++) {
      const p = this._screen('lab', code, 1.2, 0.75, 0, 0, 0, 0, 1.1);
      this.rooms.lab.remove(p);
      sch.add(p);
      panels.push(p);
    }
    const beam = new THREE.Mesh(this._keep(new THREE.CylinderGeometry(1.9, 1.9, 2.6, 28, 1, true)), this.coneMat);
    beam.position.y = 0.3;
    beam.rotation.x = Math.PI;
    sch.add(beam);
    this.rooms.lab.add(sch);
    this.animBy.lab.push((dt, t) => {
      sch.rotation.y += dt * 0.35;
      scan.position.y = -0.6 + ((t * 0.5) % 1) * 2.1;
      panels.forEach((p, i) => {
        const a = t * 0.25 + i * (Math.PI * 2 / 3);
        p.position.set(Math.cos(a) * 1.9, 1.0 + Math.sin(t + i) * 0.1, Math.sin(a) * 1.9);
        p.rotation.y = -a + Math.PI / 2 - sch.rotation.y * 0;
        p.lookAt(sch.localToWorld(new THREE.Vector3(0, 1, 0)).add(new THREE.Vector3(0, 0, 0)));
      });
    });

    // robot arms working (the lab "assistants")
    const arms = [];
    for (const o of ob('arm')) {
      const a = new RobotArm({ name: 'lab', pedestal: 0.5, L1: 1.1, L2: 1.0, Lg: 0.26 });
      a.root.position.set((o.x0 + o.x1) / 2, y0, (o.z0 + o.z1) / 2);
      a.root.rotation.y = o.x0 < 0 ? Math.PI * 0.75 : -Math.PI * 0.25;
      a.light = 'idle';
      this.rooms.lab.add(a.root);
      arms.push(a);
    }
    this.animBy.lab.push((dt, t) => {
      arms.forEach((a, i) => {
        const k = t * 0.6 + i * 2;
        a.setAngles(Math.sin(k * 0.5) * 0.8, 0.4 + Math.sin(k) * 0.25, 1.3 + Math.sin(k * 1.3) * 0.3, 0.6 + Math.sin(k * 0.8) * 0.3, k);
        a.light = Math.sin(k) > 0.6 ? 'move' : 'idle';
        a.update(dt, t);
      });
    });

    // an armor under repair in the frame, half its plating still off. Built
    // the first time the lab is drawn (see update): a display suit is ~25 MB
    // of geometry nobody pays for until they look at it.
    this._lazyRepair = () => {
      const def = SUITS.find((s) => s.id === 'mk7') || SUITS[0];
      const S = buildSuit(def, { lodScale: DISPLAY_LOD });   // display suit: coarser tessellation
      heroStance(S);
      S.arms.right.shoulder.rotation.set(-0.2, 0, 1.1);
      S.arms.right.elbow.rotation.x = 0.7;
      articulate(S);
      S.root.position.set(fx, y0 + 0.3, fz);
      S.root.rotation.y = -Math.PI / 2 - 0.4;
      S.assemble.uAsm.value = 0.62;
      this.rooms.lab.add(S.root);
      S.root.updateMatrixWorld(true);
      const center = S.reactor.getWorldPosition(new THREE.Vector3());
      S.assemble.uAsmCenter.value.copy(center);
      S.root.traverse((o) => { o.matrixAutoUpdate = false; if (o.isMesh) { o.castShadow = false; } });
      this.repair = { S, at: new THREE.Vector3(this.cx + fx, y0 + 1.4, this.cz + fz) };
      this.animBy.lab.push((dt, t) => {
        S.assemble.uAsm.value = 0.6 + Math.sin(t * 0.15) * 0.05;
        // welding sparks from an arm on the frame
        if (this.fx && Math.random() < dt * 2.5) {
          const p = this.repair.at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, (Math.random() - 0.3) * 0.8, (Math.random() - 0.5) * 0.6));
          this.fx.sparks(p, new THREE.Color(1, 0.8, 0.45));
        }
      });
    };
  }

  // ------------------------------------------------------------------ hangar
  _hangar() {
    const R = ROOMS.hangar, y0 = R.y0, D = new DetailBuilder();
    // floor: hazard lanes to the pad, gantry ring, crane rails overhead
    for (const s of [-1, 1]) D.add('box', s * 3.2, y0 + 0.01, -7.5, 0.2, 0.02, 16, ...MT.amber);
    for (let z = -14.5; z < -1.5; z += 1.6) D.add('box', 0, y0 + 0.012, z, 1.2, 0.02, 0.3, ...MT.cyanDim, 0);
    D.add('cyl20', GANTRY.x, y0 + 0.11, GANTRY.z, 3.2, 0.22, 3.2, ...MT.gun);
    D.add('torus', GANTRY.x, y0 + 0.23, GANTRY.z, 3.1, 3.1, 0.6, ...MT.cyan, 0, Math.PI / 2);
    D.add('torus', GANTRY.x, y0 + 0.235, GANTRY.z, 2.0, 2.0, 0.4, ...MT.amber, 0, Math.PI / 2);
    for (const o of OBSTACLES.hangar.filter((o) => o.id === 'gantryPost')) {
      const x = (o.x0 + o.x1) / 2, z = (o.z0 + o.z1) / 2;
      D.add('box', x, y0 + o.h / 2, z, 0.5, o.h, 0.5, ...MT.steel);
      D.add('box', x, y0 + o.h / 2, z, 0.52, o.h - 0.6, 0.06, ...MT.cyanDim);
    }
    // overhead gantry ring + rails for the assembly arms
    D.add('torus', GANTRY.x, y0 + 5.7, GANTRY.z, 5.2, 5.2, 3, ...MT.steel, 0, Math.PI / 2);
    for (const s of [-1, 1]) D.add('box', GANTRY.x + s * 2, y0 + 5.75, GANTRY.z, 0.3, 0.3, 4.6, ...MT.steel);
    for (const x of [-6, 6]) D.add('box', x, R.y1 - 0.6, 0, 0.6, 0.5, 24, ...MT.gun);
    // armory terminal console
    const T = OBSTACLES.hangar.find((o) => o.id === 'terminal');
    const tx = (T.x0 + T.x1) / 2, tz = (T.z0 + T.z1) / 2;
    D.add('box', tx, y0 + 0.5, tz, 1.4, 1.0, 1.0, ...MT.dark);
    D.add('box', tx, y0 + 1.08, tz - 0.1, 1.5, 0.12, 1.1, ...MT.gun, 0, 0.25);
    D.add('box', tx, y0 + 1.15, tz - 0.12, 1.3, 0.02, 0.8, ...MT.cyanDim, 0, 0.25);
    // tool chests and spare-part racks between the side pods
    for (const s of [-1, 1]) {
      D.add('box', s * 12.6, y0 + 0.6, -11.3, 1.4, 1.2, 1.2, ...MT.red);
      D.add('box', s * 12.6, y0 + 2.6, 11.2, 1.4, 0.08, 0.9, ...MT.steel);
    }
    // vestibule: glass-side light posts and pad-door markings
    for (const s of [-1, 1]) D.add('box', s * 4.5, y0 + 1.1, -14.8, 0.15, 2.2, 0.15, ...MT.cyan);
    this._static('hangar', D);

    // pods (suits are filled in by setSuits)
    const slots = hangarPods(SUITS.length);
    const PD = new DetailBuilder();
    slots.forEach((p) => {
      const fx = -Math.sin(p.rot), fz = -Math.cos(p.rot);
      PD.add('cyl20', p.x, y0 + 0.16, p.z, 2.3, 0.32, 2.3, ...MT.gun);
      PD.add('torus', p.x, y0 + 0.33, p.z, 2.2, 2.2, 0.5, ...MT.cyan, 0, Math.PI / 2);
      PD.add('cyl20', p.x, y0 + 0.33, p.z, 1.5, 0.02, 1.5, ...MT.black);
      // back frame: two posts, a top clamp arm reaching over the shoulders
      const bx = p.x - fx * 1.05, bz = p.z - fz * 1.05;
      const ax = Math.abs(fx) > 0.5;
      for (const s of [-1, 1]) {
        const px = bx + (ax ? 0 : s * 0.8), pz = bz + (ax ? s * 0.8 : 0);
        PD.add('box', px, y0 + 1.8, pz, 0.22, 3.6, 0.22, ...MT.steel);
        PD.add('box', px, y0 + 1.8, pz, ax ? 0.24 : 0.04, 3.2, ax ? 0.04 : 0.24, ...MT.cyanDim);
      }
      PD.add('box', bx, y0 + 3.5, bz, ax ? 0.3 : 1.9, 0.25, ax ? 1.9 : 0.3, ...MT.steel);
      PD.add('box', bx + fx * 0.45, y0 + 3.3, bz + fz * 0.45, ax ? 0.9 : 0.3, 0.18, ax ? 0.3 : 0.9, ...MT.gun);
      PD.add('box', bx - fx * 0.05, y0 + 1.6, bz - fz * 0.05, ax ? 0.08 : 1.5, 2.8, ax ? 1.5 : 0.08, ...MT.dark);
      // spot fixture in the ceiling above the pod
      PD.add('cyl12', p.x, R.y1 - 0.15, p.z, 0.8, 0.3, 0.8, ...MT.gun);
      PD.add('cyl12', p.x, R.y1 - 0.31, p.z, 0.6, 0.02, 0.6, ...MT.white);
    });
    const podMesh = PD.build();
    const pm = new THREE.Mesh(this._keep(podMesh), this.detMat);
    pm.matrixAutoUpdate = false;
    pm.receiveShadow = true;
    this.rooms.hangar.add(pm);
    // light shafts from the ceiling fixtures
    const coneGeo = this._keep(new THREE.CylinderGeometry(0.3, 1.25, R.y1 - y0 - 0.5, 20, 1, true));
    coneGeo.translate(0, (R.y1 - y0 - 0.5) / 2, 0);
    // uv.y: 1 at the bottom of the shaft so it fades toward the ceiling
    const uv = coneGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.pods = slots.map((p, i) => {
      const cone = new THREE.Mesh(coneGeo, this.coneMat);
      cone.position.set(p.x, y0 + 0.2, p.z);
      this.rooms.hangar.add(cone);
      const plateTex = canvasTex(512, 128, () => {});
      const plate = this._screen('hangar', plateTex, 1.6, 0.4, p.x - Math.sin(p.rot) * 1.25, y0 + 0.55, p.z - Math.cos(p.rot) * 1.25, p.rot, 1.5);
      plate.rotation.x = -0.5;
      plate.rotation.order = 'YXZ';
      return { ...p, index: i, def: null, suit: null, cone, plate, plateTex };
    });

    // terminal screen
    this.termTex = canvasTex(512, 320, (g, w, h) => this._drawTerminal(g, w, h, null));
    this.term = this._screen('hangar', this.termTex, 1.25, 0.78, tx, y0 + 1.75, tz + 0.05, Math.PI, 1.7);
    this.term.rotation.x = -0.15;
    this.term.rotation.order = 'YXZ';
    this.animBy.hangar.push((dt, t) => {
      this.coneMat.uniforms.uK.value = 0.15 + Math.sin(t * 1.7) * 0.01;
      this.term.position.y = y0 + 1.75 + Math.sin(t * 1.5) * 0.02;
    });
  }

  _drawTerminal(g, w, h, info) {
    g.fillStyle = 'rgba(3, 14, 22, 0.92)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#6fe3ff'; g.lineWidth = 3; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#ffc857'; g.font = '700 34px Orbitron, Arial, sans-serif';
    g.fillText('ARMORY', 28, 58);
    g.fillStyle = '#6fe3ff'; g.font = '500 22px Rajdhani, Arial, sans-serif';
    g.fillText('SUIT-UP GANTRY · LEVEL 56', 28, 92);
    g.fillStyle = '#cfefff'; g.font = '600 26px Rajdhani, Arial, sans-serif';
    const lines = info ? [`WORN: ${info.worn}`, `ARMORS READY: ${info.ready}/${info.total}`, '', 'PRESS  E  TO SELECT'] : ['STANDBY'];
    lines.forEach((t, i) => g.fillText(t, 28, 150 + i * 36));
  }

  // ------------------------------------------------------------------ elevators
  _cab(key) {
    const R = ROOMS[key], E = ELEVATOR[key], y0 = R.y0, D = new DetailBuilder();
    const hw = CAB.w / 2, hd = CAB.d / 2, f = E.face;
    const back = E.z - f * hd, front = E.z + f * hd;
    // walls, ceiling light, handrail, floor
    for (const s of [-1, 1]) D.add('box', E.x + s * (hw + 0.15), y0 + (CAB.h + 0.4) / 2, E.z, 0.3, CAB.h + 0.4, CAB.d, ...MT.steel);
    D.add('box', E.x, y0 + (CAB.h + 0.4) / 2, back - f * 0.15, CAB.w + 0.6, CAB.h + 0.4, 0.3, ...MT.gun);
    D.add('box', E.x, y0 + CAB.h + 0.2, E.z, CAB.w + 0.6, 0.4, CAB.d, ...MT.gun);
    D.add('box', E.x, y0 + CAB.h - 0.02, E.z, CAB.w - 0.6, 0.04, CAB.d - 0.6, ...(key === 'lobby' ? [linRGB(1, 0.9, 0.75), [1.2, 0, 0.4, 0]] : MT.cyan));
    D.add('box', E.x, y0 + 0.02, E.z, CAB.w, 0.04, CAB.d, ...MT.black);
    D.add('box', E.x, y0 + 1.0, back - f * 0.02 + f * 0.06, CAB.w - 0.4, 0.05, 0.05, ...MT.steel);
    // door frame on the room side
    for (const s of [-1, 1]) D.add('box', E.x + s * (hw - 0.4), y0 + (CAB.h + 0.4) / 2, front + f * 0.12, 0.8, CAB.h + 0.4, 0.25, ...MT.steel);
    D.add('box', E.x, y0 + CAB.h + 0.2, front + f * 0.12, CAB.w + 0.6, 0.4, 0.25, ...MT.steel);
    this._static(key, D);
    // sliding doors
    const doorMat = this._keep(new THREE.MeshStandardMaterial({ color: 0x8c949c, metalness: 0.9, roughness: 0.28 }));
    const doorGeo = this._keep(new THREE.BoxGeometry(1.2, CAB.h, 0.08));
    const doors = [-1, 1].map((s) => {
      const m = new THREE.Mesh(doorGeo, doorMat);
      m.position.set(E.x + s * 0.6, y0 + CAB.h / 2, front + f * 0.1);
      this.rooms[key].add(m);
      return { m, s, x: E.x + s * 0.6 };
    });
    // floor indicator above the doors (room side)
    const ind = canvasTex(256, 96, () => {});
    const indM = this._screen(key, ind, 1.4, 0.52, E.x, y0 + CAB.h + 0.75, front + f * 0.26, f > 0 ? 0 : Math.PI, 1.8);
    // call panel inside the cab (side wall)
    const panel = canvasTex(128, 256, (g, w, h) => {
      g.fillStyle = '#0a141c'; g.fillRect(0, 0, w, h);
      FLOOR_ORDER.slice().reverse().forEach((k, i) => {
        g.strokeStyle = '#6fe3ff'; g.lineWidth = 3;
        g.beginPath(); g.arc(w / 2, 50 + i * 72, 26, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#cfefff'; g.font = '700 22px Orbitron, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(ROOMS[k].floor, w / 2, 50 + i * 72);
      });
    });
    this._screen(key, panel, 0.4, 0.8, E.x + hw - 0.02, y0 + 1.3, E.z + f * 0.8, -Math.PI / 2, 1.4);
    this.cabs[key] = { E, doors, open: 0, want: 0, ind, indM, front };
    this.setIndicator(key, ROOMS[key].floor, '');
  }

  setIndicator(key, label, arrow) {
    const c = this.cabs[key];
    if (!c) return;
    const g = c.ind.image.getContext('2d');
    g.fillStyle = '#04101a'; g.fillRect(0, 0, 256, 96);
    g.fillStyle = '#ffc857'; g.font = '700 54px Orbitron, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(`${arrow}${label}`, 128, 50);
    c.ind.needsUpdate = true;
  }

  // ------------------------------------------------------------------ armory
  // Fill the pods with the real Free Roam armors; the one being worn is on
  // the player, so its pod stands empty.
  setSuits({ worn, unlocked }) {
    const T = this;
    this._suitArgs = { worn, unlocked };
    this.pods.forEach((p, i) => {
      const def = SUITS[i];
      if (!def) return;
      if (p.def !== def) {
        if (p.suit) { this.rooms.hangar.remove(p.suit.root); p.suit.root.traverse((o) => { o.matrixAutoUpdate = true; }); p.suit = null; }
        p.def = def;
      }
      const isWorn = i === worn;
      const open = unlocked(i);
      if (p.suit) p.suit.root.visible = !isWorn;
      p.cone.visible = !isWorn;
      p.empty = isWorn;
      p.locked = !open;
      const g = p.plateTex.image.getContext('2d');
      g.clearRect(0, 0, 512, 128);
      g.fillStyle = 'rgba(4, 16, 26, 0.75)'; g.fillRect(0, 0, 512, 128);
      g.strokeStyle = !open ? '#ff5340' : isWorn ? '#6fe3ff' : '#ffc857'; g.lineWidth = 5; g.strokeRect(4, 4, 504, 120);
      g.fillStyle = '#ffffff'; g.font = '700 44px Orbitron, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(def.name, 256, 50);
      g.font = '600 26px Rajdhani, Arial';
      g.fillStyle = !open ? '#ff8a7a' : isWorn ? '#6fe3ff' : '#ffc857';
      g.fillText(!open ? 'LOCKED · STORY PROGRESSION' : isWorn ? 'DEPLOYED · IN USE' : 'READY', 256, 98);
      p.plateTex.needsUpdate = true;
    });
    const g = this.termTex.image.getContext('2d');
    const ready = this.pods.filter((p) => p.def && !p.locked).length;
    this._drawTerminal(g, 512, 320, { worn: SUITS[worn]?.name || '—', ready, total: this.pods.filter((p) => p.def).length });
    this.termTex.needsUpdate = true;
    void T;
  }

  // One armory pod's display suit. The models are built only once the hangar
  // is drawn, one per frame (each is a few MB and tens of ms to tessellate).
  _buildPod(p) {
    const S = buildSuit(p.def, { lodScale: DISPLAY_LOD });   // display suit: coarser tessellation
    heroStance(S);
    articulate(S);
    S.root.position.set(p.x, ROOMS.hangar.y0 + 0.33, p.z);
    S.root.rotation.y = p.rot;
    S.assemble.uAsm.value = 1;
    this.rooms.hangar.add(S.root);
    S.root.updateMatrixWorld(true);
    S.root.traverse((o) => { o.matrixAutoUpdate = false; if (o.isMesh) o.castShadow = false; });
    S.root.visible = !p.empty;
    p.suit = S;
  }

  // ------------------------------------------------------------------ frame
  update(dt, visible, cabWant) {
    this.t += dt;
    if (visible.has('lab') && this._lazyRepair) { const f = this._lazyRepair; this._lazyRepair = null; f(); }
    if (visible.has('hangar')) {
      const next = this.pods.find((p) => p.def && !p.suit);
      if (next) this._buildPod(next);
    }
    for (const key of FLOOR_ORDER) {
      const on = visible.has(key);
      this.rooms[key].visible = on;
      if (!on) continue;
      for (const fn of this.animBy[key]) fn(dt, this.t);
    }
    for (const [key, c] of Object.entries(this.cabs)) {
      c.want = cabWant[key] ? 1 : 0;
      const prev = c.open;
      c.open += Math.sign(c.want - c.open) * Math.min(Math.abs(c.want - c.open), dt * 1.8);
      if (c.open !== prev || !c.init) {
        c.init = true;
        for (const d of c.doors) { d.m.position.x = d.x + d.s * c.open * 1.15; d.m.updateMatrix(); }
      }
    }
  }

  dispose() {
    // pooled armor instances go back to the pool in their stock state
    const release = (S) => {
      if (!S) return;
      S.root.parent?.remove(S.root);
      S.root.traverse((o) => { o.matrixAutoUpdate = true; if (o.isMesh) o.castShadow = true; });
      S.root.visible = true;
      S.assemble.uAsm.value = 1;
    };
    for (const p of this.pods) release(p.suit);
    release(this.repair?.S);
    this.group.parent?.remove(this.group);
    for (const o of this.own) o.dispose?.();
    this.own.length = 0;
  }
}
