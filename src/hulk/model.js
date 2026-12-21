import * as THREE from 'three';
import { SKELETON, LANDMARKS } from './anatomy.js';
import { hulkMaterial } from './skin.js';
import { quality } from '../quality.js';

// ---------------------------------------------------------------------------
// Runtime model: one skeleton (57 bones incl. fingers, toes, jaw, brow, upper
// lip) shared by three SkinnedMesh LODs built by the SDF mesher. Meshes are
// produced in a worker (lowest LOD first, so the character can appear at
// once and sharpen as finer LODs arrive); results are cached per session.
// ---------------------------------------------------------------------------
let CACHE = null;          // Promise per level
const listeners = [];

function buildInWorker(level) {
  return new Promise((resolve, reject) => {
    let w;
    try {
      w = new Worker(new URL('./build.worker.js', import.meta.url), { type: 'module' });
    } catch (e) { reject(e); return; }
    w.onmessage = (e) => { resolve(e.data.r); w.terminate(); };
    w.onerror = (e) => { w.terminate(); reject(e); };
    w.postMessage({ level });
  });
}

async function buildFallback(level) {
  const { buildLod } = await import('./mesher.js');
  return buildLod(level);
}

export function lodData() {
  if (CACHE) return CACHE;
  CACHE = [2, 1, 0].map((l) => buildInWorker(l).catch(() => buildFallback(l)));
  // keep index order 0..2
  CACHE = [CACHE[2], CACHE[1], CACHE[0]];
  return CACHE;
}

function geometryFrom(r) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(r.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(r.normal, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(r.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(r.skinWeight, 4));
  g.setAttribute('aSkin', new THREE.BufferAttribute(r.skin, 4));
  g.setIndex(new THREE.BufferAttribute(r.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.9, 0), 3.3);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.5, 0, -0.6), new THREE.Vector3(1.5, 3.9, 0.7));
  return g;
}

export const LOD_DIST = [24, 95];
// gameplay scale of the actor: the mesh / rig are authored ~3.85 m tall and
// the whole root is scaled (animations and leg IK stay in model space)
export const HULK_SCALE = 2;

export class HulkModel {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'hulk';
    // skeleton
    this.bones = {};
    const list = [];
    for (const b of SKELETON) {
      const bone = new THREE.Bone();
      bone.name = b.name;
      const parent = b.parent ? SKELETON.find((x) => x.name === b.parent) : null;
      bone.position.set(b.pos[0] - (parent ? parent.pos[0] : 0), b.pos[1] - (parent ? parent.pos[1] : 0), b.pos[2] - (parent ? parent.pos[2] : 0));
      bone.userData.rest = bone.position.clone();
      this.bones[b.name] = bone;
      list.push(bone);
      if (b.parent) this.bones[b.parent].add(bone);
    }
    this.root.add(this.bones.root);
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(list);
    this.material = hulkMaterial();
    this.meshes = [null, null, null];
    this.lod = -1;
    this.ready = false;
    this.castShadow = true;
    this.landmarks = LANDMARKS;
    this.tris = [0, 0, 0];
  }

  // resolves once the coarsest LOD exists; finer ones swap in when done
  load() {
    const data = lodData();
    const attach = (level) => data[level].then((r) => {
      const geo = geometryFrom(r);
      const m = new THREE.SkinnedMesh(geo, this.material);
      m.name = 'hulkLod' + level;
      m.bind(this.skeleton, new THREE.Matrix4());
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.9, 0), 3.4);
      m.castShadow = false;
      m.receiveShadow = true;
      m.visible = false;
      this.root.add(m);
      this.meshes[level] = m;
      this.tris[level] = r.index.length / 3;
      this.buildMs = Math.max(this.buildMs || 0, r.ms);
      return m;
    });
    const ps = [attach(0), attach(1), attach(2)];
    this.loading = Promise.all(ps);
    return ps[2].then(() => { this.ready = true; return this; });
  }

  // pick the LOD for a camera distance (falls back to whatever is built)
  // shadows: quality preset flag (on from medium up, like the other casters)
  updateLod(dist, shadows = quality.p.shadows) {
    let want = dist < LOD_DIST[0] ? 0 : dist < LOD_DIST[1] ? 1 : 2;
    while (want >= 0 && want < 3 && !this.meshes[want]) want++;
    if (want > 2) { want = 2; while (want >= 0 && !this.meshes[want]) want--; }
    if (want < 0) return;
    if (want !== this.lod) {
      for (let i = 0; i < 3; i++) if (this.meshes[i]) this.meshes[i].visible = i === want;
      this.lod = want;
    }
    // shadows from the coarse mesh only when far; LOD0 near
    const m = this.meshes[want];
    m.castShadow = shadows && this.castShadow && dist < 260;
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of this.meshes) if (m) m.geometry.dispose();
    this.material.dispose();
  }
}
