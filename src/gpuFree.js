import * as THREE from 'three';

// ---------------------------------------------------------------------------
// CPU-copy release for static geometry.
//
// three.js keeps every BufferAttribute's typed array alive after it has been
// uploaded to the GPU. For big static meshes (armor skins, city chunks, tower
// interior) that is the dominant JS-side memory: the Free Roam scene held >1 GB
// of arrays that were never read again. releaseAfterUpload() hooks the upload
// so the array is dropped the moment the GPU owns the data.
//
// Only use it on geometry that is never read, cloned, raycast or re-uploaded
// on the CPU afterwards (bounds must already be computed or computable before
// the first render: call geometry.computeBoundingSphere() first when in doubt).
// Limitation: a lost WebGL context (or geometry.dispose() followed by another
// render) needs the arrays back; the game has no context-restore path today.
// ---------------------------------------------------------------------------
export function releaseAfterUpload(geometry, { keep = [] } = {}) {
  if (!geometry || geometry.userData.cpuReleased !== undefined) return geometry;
  geometry.userData.cpuReleased = false;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const hook = (attr) => {
    if (!attr || attr.isInterleavedBufferAttribute || attr.isGLBufferAttribute) return;
    if (attr.usage !== THREE.StaticDrawUsage || !attr.array) return;
    attr.onUpload(function () { this.gpuBytes = this.array.byteLength; this.array = null; geometry.userData.cpuReleased = true; });
  };
  for (const [name, attr] of Object.entries(geometry.attributes)) if (!keep.includes(name)) hook(attr);
  hook(geometry.index);
  return geometry;
}

// bytes of typed arrays a geometry still holds on the CPU (diagnostics)
export function cpuBytes(geometry) {
  let b = 0;
  for (const a of Object.values(geometry.attributes)) b += a.array?.byteLength || 0;
  if (geometry.index) b += geometry.index.array?.byteLength || 0;
  return b;
}
