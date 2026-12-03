// Finite element stiffness matrices. Units: N, mm, MPa.
// Local DOF order per node: [u, v, w, rx, ry, rz].

const G2 = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
const XI = [-1, 1, 1, -1];
const ETA = [-1, -1, 1, 1];

function zeros(n, m) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) a[i] = new Float64Array(m);
  return a;
}

// K += f * B^T D B   (B: r x n, D: r x r)
function addBtDB(K, B, D, f, idx) {
  const r = B.length, n = B[0].length;
  const DB = zeros(r, n);
  for (let i = 0; i < r; i++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < r; k++) s += D[i][k] * B[k][j];
    DB[i][j] = s;
  }
  for (let i = 0; i < n; i++) {
    const I = idx ? idx[i] : i;
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < r; k++) s += B[k][i] * DB[k][j];
      if (s !== 0) K[I][idx ? idx[j] : j] += f * s;
    }
  }
}

function invert(A) {
  const n = A.length;
  const M = A.map((row, i) => {
    const r = new Float64Array(2 * n);
    r.set(row);
    r[n + i] = 1;
    return r;
  });
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map(r => r.slice(n));
}

export function planeStressD(E, nu) {
  const c = E / (1 - nu * nu);
  return [[c, c * nu, 0], [c * nu, c, 0], [0, 0, c * (1 - nu) / 2]];
}

/**
 * Flat rectangular shell: Q6 incompatible-mode membrane + MITC4 Mindlin plate.
 * Element is 2a x 2b in its local x/y plane, nodes CCW from (-a,-b).
 * Returns a 24x24 local stiffness matrix.
 */
export function shellRectLocal(a, b, t, E, nu) {
  const K = zeros(24, 24);
  const Dm = planeStressD(E, nu).map(r => r.map(v => v * t));
  const Db = planeStressD(E, nu).map(r => r.map(v => v * t * t * t / 12));
  const G = E / (2 * (1 + nu));
  const ks = 5 / 6 * G * t;
  const Ds = [[ks, 0], [0, ks]];
  const detJ = a * b;

  // ---- membrane (Q6) ----
  const Kcc = zeros(8, 8), Kci = zeros(8, 4), Kii = zeros(4, 4);
  for (const xi of G2) for (const eta of G2) {
    const Bc = zeros(3, 8), Bi = zeros(3, 4);
    for (let n = 0; n < 4; n++) {
      const dx = 0.25 * XI[n] * (1 + eta * ETA[n]) / a;
      const dy = 0.25 * ETA[n] * (1 + xi * XI[n]) / b;
      Bc[0][2 * n] = dx;
      Bc[1][2 * n + 1] = dy;
      Bc[2][2 * n] = dy;
      Bc[2][2 * n + 1] = dx;
    }
    Bi[0][0] = -2 * xi / a;
    Bi[2][1] = -2 * eta / b;
    Bi[2][2] = -2 * xi / a;
    Bi[1][3] = -2 * eta / b;
    addBtDB(Kcc, Bc, Dm, detJ);
    addBtDB(Kii, Bi, Dm, detJ);
    // Kci += Bc^T Dm Bi
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) s += Bc[p][i] * Dm[p][q] * Bi[q][j];
      Kci[i][j] += detJ * s;
    }
  }
  const Kiinv = invert(Kii);
  const mIdx = [];
  for (let n = 0; n < 4; n++) mIdx.push(6 * n, 6 * n + 1);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    let s = 0;
    for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) s += Kci[i][p] * Kiinv[p][q] * Kci[j][q];
    K[mIdx[i]][mIdx[j]] += Kcc[i][j] - s;
  }

  // ---- plate bending + MITC4 shear ----
  const pIdx = [];
  for (let n = 0; n < 4; n++) pIdx.push(6 * n + 2, 6 * n + 3, 6 * n + 4); // w, rx, ry
  const shearRows = (xi, eta) => {
    // standard (displacement-based) shear strain rows at a point
    const R = zeros(2, 12);
    for (let n = 0; n < 4; n++) {
      const N = 0.25 * (1 + xi * XI[n]) * (1 + eta * ETA[n]);
      const dx = 0.25 * XI[n] * (1 + eta * ETA[n]) / a;
      const dy = 0.25 * ETA[n] * (1 + xi * XI[n]) / b;
      R[0][3 * n] = dx; R[0][3 * n + 2] = N;   // gxz = w,x + ry
      R[1][3 * n] = dy; R[1][3 * n + 1] = -N;  // gyz = w,y - rx
    }
    return R;
  };
  const SA = shearRows(0, -1)[0], SC = shearRows(0, 1)[0];
  const SD = shearRows(-1, 0)[1], SB = shearRows(1, 0)[1];
  for (const xi of G2) for (const eta of G2) {
    const Bb = zeros(3, 12);
    for (let n = 0; n < 4; n++) {
      const dx = 0.25 * XI[n] * (1 + eta * ETA[n]) / a;
      const dy = 0.25 * ETA[n] * (1 + xi * XI[n]) / b;
      Bb[0][3 * n + 2] = dx;   // kx = ry,x
      Bb[1][3 * n + 1] = -dy;  // ky = -rx,y
      Bb[2][3 * n + 2] = dy;   // kxy = ry,y - rx,x
      Bb[2][3 * n + 1] = -dx;
    }
    addBtDB(K, Bb, Db, detJ, pIdx);
    const Bs = zeros(2, 12);
    for (let j = 0; j < 12; j++) {
      Bs[0][j] = 0.5 * (1 - eta) * SA[j] + 0.5 * (1 + eta) * SC[j];
      Bs[1][j] = 0.5 * (1 - xi) * SD[j] + 0.5 * (1 + xi) * SB[j];
    }
    addBtDB(K, Bs, Ds, detJ, pIdx);
  }

  // ---- drilling stabilisation ----
  const kd = 1e-3 * E * t * t * t;
  for (let n = 0; n < 4; n++) K[6 * n + 5][6 * n + 5] += kd;
  return K;
}

/** Stresses at the element centre from local nodal displacements (24). Returns max von Mises over both faces. */
export function shellRectStress(a, b, t, E, nu, d) {
  const D = planeStressD(E, nu);
  let ex = 0, ey = 0, gxy = 0, kx = 0, ky = 0, kxy = 0;
  for (let n = 0; n < 4; n++) {
    const dx = 0.25 * XI[n] / a, dy = 0.25 * ETA[n] / b;
    const u = d[6 * n], v = d[6 * n + 1], rx = d[6 * n + 3], ry = d[6 * n + 4];
    ex += dx * u; ey += dy * v; gxy += dy * u + dx * v;
    kx += dx * ry; ky += -dy * rx; kxy += dy * ry - dx * rx;
  }
  let vm = 0, sb = 0;
  for (const z of [-t / 2, t / 2]) {
    const e = [ex + z * kx, ey + z * ky, gxy + z * kxy];
    const sx = D[0][0] * e[0] + D[0][1] * e[1];
    const sy = D[1][0] * e[0] + D[1][1] * e[1];
    const txy = D[2][2] * e[2];
    vm = Math.max(vm, Math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy));
    sb = Math.max(sb, Math.abs(sx), Math.abs(sy));
  }
  return { vm, sb };
}

/** 3D Euler-Bernoulli beam, local x along the member. Returns 12x12. */
export function beamLocal(L, E, G, A, Iy, Iz, J) {
  const K = zeros(12, 12);
  const set = (i, j, v) => { K[i][j] += v; if (i !== j) K[j][i] += v; };
  const EA = E * A / L, GJ = G * J / L;
  set(0, 0, EA); set(6, 6, EA); set(0, 6, -EA);
  set(3, 3, GJ); set(9, 9, GJ); set(3, 9, -GJ);
  // bending in local x-y plane (about z): dofs v(1,7), rz(5,11)
  const z1 = 12 * E * Iz / L ** 3, z2 = 6 * E * Iz / L ** 2, z3 = 4 * E * Iz / L, z4 = 2 * E * Iz / L;
  set(1, 1, z1); set(7, 7, z1); set(1, 7, -z1);
  set(1, 5, z2); set(1, 11, z2); set(7, 5, -z2); set(7, 11, -z2);
  set(5, 5, z3); set(11, 11, z3); set(5, 11, z4);
  // bending in local x-z plane (about y): dofs w(2,8), ry(4,10)
  const y1 = 12 * E * Iy / L ** 3, y2 = 6 * E * Iy / L ** 2, y3 = 4 * E * Iy / L, y4 = 2 * E * Iy / L;
  set(2, 2, y1); set(8, 8, y1); set(2, 8, -y1);
  set(2, 4, -y2); set(2, 10, -y2); set(8, 4, y2); set(8, 10, y2);
  set(4, 4, y3); set(10, 10, y3); set(4, 10, y4);
  return K;
}

/** Beam section properties. Rectangle: local y depth h, local z width w. */
export function rectSection(h, w) {
  const a = Math.max(h, w), c = Math.min(h, w);
  const J = a * c ** 3 * (1 / 3 - 0.21 * (c / a) * (1 - c ** 4 / (12 * a ** 4)));
  return { A: h * w, Iz: w * h ** 3 / 12, Iy: h * w ** 3 / 12, J, cy: h / 2, cz: w / 2 };
}
export function roundSection(d) {
  const r = d / 2;
  return { A: Math.PI * r * r, Iz: Math.PI * r ** 4 / 4, Iy: Math.PI * r ** 4 / 4, J: Math.PI * r ** 4 / 2, cy: r, cz: r };
}

/** Max normal stress at either end of a beam from local end displacements (12). */
export function beamStress(L, E, G, sec, d) {
  const K = beamLocal(L, E, G, sec.A, sec.Iy, sec.Iz, sec.J);
  const f = new Float64Array(12);
  for (let i = 0; i < 12; i++) { let s = 0; for (let j = 0; j < 12; j++) s += K[i][j] * d[j]; f[i] = s; }
  let smax = 0;
  for (const o of [0, 6]) {
    const N = f[o], My = f[o + 4], Mz = f[o + 5];
    const s = Math.abs(N) / sec.A + Math.abs(My) * sec.cz / sec.Iy + Math.abs(Mz) * sec.cy / sec.Iz;
    smax = Math.max(smax, s);
  }
  return { vm: smax, sb: smax };
}

/** Rotate a local element matrix to global: K_g = T^T K_l T, T = blockdiag(R) with R rows = local axes. */
export function toGlobal(Kl, R) {
  const n = Kl.length, nb = n / 3;
  const KR = zeros(n, n); // Kl * T
  for (let i = 0; i < n; i++) for (let bj = 0; bj < nb; bj++) {
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += Kl[i][3 * bj + k] * R[k][c];
      KR[i][3 * bj + c] = s;
    }
  }
  const Kg = zeros(n, n);
  for (let bi = 0; bi < nb; bi++) for (let r = 0; r < 3; r++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += R[k][r] * KR[3 * bi + k][j];
    Kg[3 * bi + r][j] = s;
  }
  return Kg;
}

/** Global -> local for a displacement vector. */
export function vecToLocal(dg, R) {
  const n = dg.length, out = new Float64Array(n);
  for (let b = 0; b < n / 3; b++) for (let r = 0; r < 3; r++) {
    let s = 0;
    for (let c = 0; c < 3; c++) s += R[r][c] * dg[3 * b + c];
    out[3 * b + r] = s;
  }
  return out;
}
