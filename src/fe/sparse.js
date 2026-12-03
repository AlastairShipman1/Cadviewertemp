// Sparse LDL^T (up-looking, elimination tree; after T. Davis' LDL) with a
// geometric nested-dissection node ordering. 6 DOFs per node, dense 6x6 node blocks.

/** Nested dissection over nodes using coordinates. adj: array of neighbour arrays. Returns order (new -> node). */
export function ndOrder(adj, xyz) {
  const n = adj.length;
  const side = new Int8Array(n);
  const out = [];
  const stack = [[...Array(n).keys()]];
  const rec = (nodes) => {
    if (nodes.length <= 32) { for (const v of nodes) out.push(v); return; }
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const v of nodes) for (let k = 0; k < 3; k++) { const c = xyz[3 * v + k]; if (c < mn[k]) mn[k] = c; if (c > mx[k]) mx[k] = c; }
    const ext = mx.map((v, k) => v - mn[k]);
    const a = ext.indexOf(Math.max(...ext));
    const vals = nodes.map(v => xyz[3 * v + a]).sort((p, q) => p - q);
    // try a few cut positions near the median, keep the smallest separator
    let best = null;
    for (const f of [0.5, 0.42, 0.58, 0.35, 0.65]) {
      const med = vals[Math.floor(vals.length * f)];
      for (const v of nodes) side[v] = xyz[3 * v + a] < med ? 1 : 2;
      const B1 = [], B2 = [];
      for (const v of nodes) {
        let sep = false;
        for (const w of adj[v]) if (side[w] && side[w] !== side[v]) { sep = true; break; }
        if (sep) (side[v] === 1 ? B1 : B2).push(v);
      }
      const S = B1.length <= B2.length ? B1 : B2;
      const cnt1 = nodes.filter(v => side[v] === 1).length;
      const bal = Math.min(cnt1, nodes.length - cnt1) / nodes.length;
      const score = S.length / Math.max(0.15, bal);
      if (!best || score < best.score) best = { score, med, sepSide: S === B1 ? 1 : 2, S: S.slice() };
      for (const v of nodes) side[v] = 0;
    }
    for (const v of nodes) side[v] = xyz[3 * v + a] < best.med ? 1 : 2;
    const inS = new Set(best.S);
    const L = [], R = [], S = best.S;
    for (const v of nodes) if (!inS.has(v)) (side[v] === 1 ? L : R).push(v);
    for (const v of nodes) side[v] = 0;
    if (!L.length || !R.length) { for (const v of nodes) out.push(v); return; }
    rec(L); rec(R);
    for (const v of S) out.push(v);
  };
  rec(stack[0]);
  return out;
}

export class BlockLDL {
  /**
   * adj: neighbour lists over active nodes (local indices 0..nn-1), order: elimination order of nodes.
   * DOF of (node, comp) = 6 * pos[node] + comp.
   */
  constructor(adj, order) {
    const nn = adj.length;
    this.nn = nn;
    const pos = this.pos = new Int32Array(nn);
    order.forEach((v, i) => { pos[v] = i; });
    const n = this.n = 6 * nn;
    // lower neighbours (by position) for each node, sorted by position
    this.lower = new Array(nn);
    this.rank = new Array(nn);
    const Ap = this.Ap = new Int32Array(n + 1);
    for (let P = 0; P < nn; P++) {
      const J = order[P];
      const lo = adj[J].filter(I => pos[I] < P).sort((a, b) => pos[a] - pos[b]);
      this.lower[J] = lo;
      const rk = new Map();
      lo.forEach((I, k) => rk.set(I, k));
      this.rank[J] = rk;
      for (let c = 0; c < 6; c++) Ap[6 * P + c + 1] = 6 * lo.length + c + 1;
    }
    for (let j = 0; j < n; j++) Ap[j + 1] += Ap[j];
    const Ai = this.Ai = new Int32Array(Ap[n]);
    for (let P = 0; P < nn; P++) {
      const J = order[P], lo = this.lower[J];
      for (let c = 0; c < 6; c++) {
        let q = Ap[6 * P + c];
        for (const I of lo) for (let r = 0; r < 6; r++) Ai[q++] = 6 * pos[I] + r;
        for (let r = 0; r <= c; r++) Ai[q++] = 6 * P + r;
      }
    }
    this.Ax = new Float64Array(Ap[n]);
  }
  /** Add v at (node I comp r, node J comp c), any order. */
  add(I, r, J, c, v) {
    let pi = this.pos[I], pj = this.pos[J];
    if (pi > pj || (pi === pj && r > c)) { [I, J] = [J, I]; [r, c] = [c, r]; [pi, pj] = [pj, pi]; }
    const col = 6 * pj + c;
    const k = I === J ? this.lower[J].length : this.rank[J].get(I);
    this.Ax[this.Ap[col] + 6 * k + r] += v;
  }
  diagIndex(j) { return this.Ap[j + 1] - 1; }
  /** Impose u = 0 on a DOF: zero its row/column, unit diagonal. */
  fix(dofList) {
    const fixed = new Uint8Array(this.n);
    for (const d of dofList) fixed[d] = 1;
    const { Ap, Ai, Ax, n } = this;
    for (let j = 0; j < n; j++) for (let p = Ap[j]; p < Ap[j + 1]; p++) {
      const i = Ai[p];
      if (fixed[i] || fixed[j]) Ax[p] = i === j ? 1 : 0;
    }
    this.fixed = fixed;
  }

  factor(onProgress) {
    const { n, Ap, Ai, Ax } = this;
    const Parent = new Int32Array(n), Lnz = new Int32Array(n), Flag = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      Parent[k] = -1; Flag[k] = k; Lnz[k] = 0;
      for (let p = Ap[k]; p < Ap[k + 1]; p++) {
        let i = Ai[p];
        if (i < k) {
          for (; Flag[i] !== k; i = Parent[i]) {
            if (Parent[i] === -1) Parent[i] = k;
            Lnz[i]++;
            Flag[i] = k;
          }
        }
      }
    }
    const Lp = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) Lp[k + 1] = Lp[k] + Lnz[k];
    const nnzL = Lp[n];
    this.nnzL = nnzL;
    const Li = new Int32Array(nnzL), Lx = new Float64Array(nnzL), D = new Float64Array(n);
    const Y = new Float64Array(n), Pattern = new Int32Array(n);
    const bad = [];
    let last = 0;
    for (let k = 0; k < n; k++) {
      Y[k] = 0;
      let top = n;
      Flag[k] = k;
      Lnz[k] = 0;
      const p2 = Ap[k + 1];
      for (let p = Ap[k]; p < p2; p++) {
        let i = Ai[p];
        Y[i] += Ax[p];
        let len = 0;
        for (; Flag[i] !== k; i = Parent[i]) { Pattern[len++] = i; Flag[i] = k; }
        while (len > 0) Pattern[--top] = Pattern[--len];
      }
      let dk = Y[k];
      const akk = Ax[p2 - 1];
      Y[k] = 0;
      for (; top < n; top++) {
        const i = Pattern[top];
        const yi = Y[i];
        Y[i] = 0;
        const s = Lp[i], e = s + Lnz[i];
        for (let p = s; p < e; p++) Y[Li[p]] -= Lx[p] * yi;
        const l = yi / D[i];
        dk -= l * yi;
        Li[e] = k; Lx[e] = l;
        Lnz[i]++;
      }
      if (!(dk > 1e-11 * Math.abs(akk))) { bad.push(k); dk = Math.abs(akk) || 1; }
      D[k] = dk;
      if (onProgress && k - last > 3000) { last = k; onProgress(k / n); }
    }
    Object.assign(this, { Lp, Li, Lx, D, Lnz });
    return bad;
  }
  solve(b) {
    const { n, Lp, Li, Lx, D, Lnz } = this;
    const x = Float64Array.from(b);
    for (let j = 0; j < n; j++) {
      const xj = x[j];
      if (xj === 0) continue;
      for (let p = Lp[j], e = Lp[j] + Lnz[j]; p < e; p++) x[Li[p]] -= Lx[p] * xj;
    }
    for (let j = 0; j < n; j++) x[j] /= D[j];
    for (let j = n - 1; j >= 0; j--) {
      let s = x[j];
      for (let p = Lp[j], e = Lp[j] + Lnz[j]; p < e; p++) s -= Lx[p] * x[Li[p]];
      x[j] = s;
    }
    return x;
  }
}
