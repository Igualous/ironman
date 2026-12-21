// WASM port of src/wasm/kernels.js (emitPrim / bounds / expand). Keep both files in lock-step:
// doubles everywhere the JS uses numbers, identical operation order, no FMA contraction
// (-ffp-contract=off), so the output is bit-identical to the JS kernels.
//
// Freestanding: no libc, no malloc. JS asks geo_alloc() for scratch from a bump arena that lives
// above __heap_base; geo_mark() pins the primitive table, geo_reset() releases everything above it.
#include <stddef.h>
#include <stdint.h>
#include <math.h>

extern unsigned char __heap_base;
static size_t g_top = 0, g_mark = 0;

static const float* TP; static const float* TN; static const int32_t* TOFF;
static const int CMD = 24;

extern "C" {

void* geo_alloc(size_t n) {
  if (!g_top) g_top = ((size_t)&__heap_base + 15) & ~(size_t)15;
  size_t at = g_top;
  size_t need = at + ((n + 15) & ~(size_t)15);
  size_t have = __builtin_wasm_memory_size(0) * 65536;
  if (need > have) {
    size_t pages = (need - have + 65535) / 65536;
    if (__builtin_wasm_memory_grow(0, pages) == (size_t)-1) return 0;
  }
  g_top = need;
  return (void*)at;
}
void geo_mark() { g_mark = g_top; }
void geo_reset() { g_top = g_mark; }
void geo_table(const float* pos, const float* nrm, const int32_t* off) { TP = pos; TN = nrm; TOFF = off; }

int geo_count(const double* cmds, int n) {
  int total = 0;
  for (int k = 0; k < n; k++) { int p = (int)cmds[k * CMD]; total += TOFF[p + 1] - TOFF[p]; }
  return total;
}

// out: P,N,C (3 floats/vertex), D (4 floats/vertex); bnd: 10 doubles (min xyz, max xyz, centre xyz, radius)
void geo_expand(const double* cmds, int n, float* P, float* N, float* C, float* D, double* bnd) {
  int vo = 0;
  for (int k = 0; k < n; k++) {
    const double* c = cmds + k * CMD;
    int pi = (int)c[0];
    int v0 = TOFF[pi], cnt = TOFF[pi + 1] - v0;
    const double c0 = c[1], c1 = c[2], c2 = c[3], d0 = c[4], d1 = c[5], d2 = c[6], d3 = c[7];
    const double* m = c + 8;
    const double e0 = m[0], e1 = m[1], e2 = m[2], e4 = m[4], e5 = m[5], e6 = m[6];
    const double e8 = m[8], e9 = m[9], e10 = m[10], e12 = m[12], e13 = m[13], e14 = m[14];
    const double n11 = e0, n21 = e1, n31 = e2, n12 = e4, n22 = e5, n32 = e6, n13 = e8, n23 = e9, n33 = e10;
    const double t11 = n33 * n22 - n32 * n23, t12 = n32 * n13 - n33 * n12, t13 = n23 * n12 - n22 * n13;
    const double det = n11 * t11 + n21 * t12 + n31 * t13;
    double q0 = 0, q1 = 0, q2 = 0, q3 = 0, q4 = 0, q5 = 0, q6 = 0, q7 = 0, q8 = 0;
    if (det != 0) {
      const double di = 1 / det;
      const double a0 = t11 * di, a1 = (n31 * n23 - n33 * n21) * di, a2 = (n32 * n21 - n31 * n22) * di;
      const double a3 = t12 * di, a4 = (n33 * n11 - n31 * n13) * di, a5 = (n31 * n12 - n32 * n11) * di;
      const double a6 = t13 * di, a7 = (n21 * n13 - n23 * n11) * di, a8 = (n22 * n11 - n21 * n12) * di;
      q0 = a0; q1 = a3; q2 = a6; q3 = a1; q4 = a4; q5 = a7; q6 = a2; q7 = a5; q8 = a8;
    }
    float* pp = P + vo * 3; float* np = N + vo * 3; float* cp = C + vo * 3; float* dp = D + vo * 4;
    const float* sp = TP + v0 * 3; const float* sn = TN + v0 * 3;
    for (int i = 0; i < cnt; i++) {
      const double x = sp[0], y = sp[1], z = sp[2];
      pp[0] = (float)(e0 * x + e4 * y + e8 * z + e12);
      pp[1] = (float)(e1 * x + e5 * y + e9 * z + e13);
      pp[2] = (float)(e2 * x + e6 * y + e10 * z + e14);
      const double nx = sn[0], ny = sn[1], nz = sn[2];
      const double ox = q0 * nx + q3 * ny + q6 * nz, oy = q1 * nx + q4 * ny + q7 * nz, oz = q2 * nx + q5 * ny + q8 * nz;
      double l = sqrt(ox * ox + oy * oy + oz * oz);
      if (l == 0) l = 1;
      np[0] = (float)(ox / l); np[1] = (float)(oy / l); np[2] = (float)(oz / l);
      cp[0] = (float)c0; cp[1] = (float)c1; cp[2] = (float)c2;
      dp[0] = (float)d0; dp[1] = (float)d1; dp[2] = (float)d2; dp[3] = (float)d3;
      sp += 3; sn += 3; pp += 3; np += 3; cp += 3; dp += 4;
    }
    vo += cnt;
  }
  if (!vo) return;
  double x0 = INFINITY, y0 = INFINITY, z0 = INFINITY, x1 = -INFINITY, y1 = -INFINITY, z1 = -INFINITY;
  for (int i = 0, m = vo * 3; i < m; i += 3) {
    const double x = P[i], y = P[i + 1], z = P[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const double cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
  double r2 = 0;
  for (int i = 0, m = vo * 3; i < m; i += 3) {
    const double dx = cx - P[i], dy = cy - P[i + 1], dz = cz - P[i + 2];
    const double d = dx * dx + dy * dy + dz * dz;
    if (d > r2) r2 = d;
  }
  bnd[0] = x0; bnd[1] = y0; bnd[2] = z0; bnd[3] = x1; bnd[4] = y1; bnd[5] = z1; bnd[6] = cx; bnd[7] = cy; bnd[8] = cz; bnd[9] = sqrt(r2);
}

} // extern "C"
