// Skyline (profile) LDL^T solver with reverse Cuthill-McKee node ordering.

/** Reverse Cuthill-McKee over a node adjacency list. Returns order[] (new position -> node). */
export function rcm(adj) {
  const n = adj.length;
  const deg = adj.map(a => a.length);
  const visited = new Uint8Array(n);
  const order = [];
  const nodesByDeg = [...Array(n).keys()].sort((a, b) => deg[a] - deg[b]);
  for (const start of nodesByDeg) {
    if (visited[start]) continue;
    // pseudo-peripheral start: BFS twice from the lowest-degree node
    let s = start;
    for (let pass = 0; pass < 2; pass++) {
      const lvl = new Int32Array(n).fill(-1);
      const q = [s]; lvl[s] = 0; let last = s;
      for (let h = 0; h < q.length; h++) {
        const u = q[h];
        for (const v of adj[u]) if (lvl[v] < 0) { lvl[v] = lvl[u] + 1; q.push(v); }
        last = u;
      }
      // pick lowest-degree node in the last level
      const L = lvl[last];
      let best = last;
      for (const u of q) if (lvl[u] === L && deg[u] < deg[best]) best = u;
      s = best;
    }
    const q = [s]; visited[s] = 1;
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      const nb = adj[u].filter(v => !visited[v]).sort((a, b) => deg[a] - deg[b]);
      for (const v of nb) { visited[v] = 1; q.push(v); }
    }
    for (const u of q) order.push(u);
  }
  return order.reverse();
}

export class Skyline {
  /** top[j] = first row stored in column j (inclusive). */
  constructor(top) {
    const n = top.length;
    this.n = n;
    this.top = top;
    this.ptr = new Float64Array(n + 1);
    let p = 0;
    for (let j = 0; j < n; j++) { this.ptr[j] = p; p += j - top[j] + 1; }
    this.ptr[n] = p;
    this.size = p;
    this.a = new Float64Array(p);
  }
  idx(i, j) { // i <= j
    return this.ptr[j] + (i - this.top[j]);
  }
  add(i, j, v) {
    if (i > j) { const t = i; i = j; j = t; }
    if (i < this.top[j]) throw new Error('outside profile');
    this.a[this.ptr[j] + (i - this.top[j])] += v;
  }
  diag(j) { return this.a[this.ptr[j] + (j - this.top[j])]; }

  /** In-place LDL^T. Returns list of columns with (near) zero pivots. */
  factor(onProgress) {
    const { n, top, ptr, a } = this;
    const bad = [];
    const dOrig = new Float64Array(n);
    for (let j = 0; j < n; j++) dOrig[j] = this.diag(j);
    let lastReport = 0;
    for (let j = 0; j < n; j++) {
      const tj = top[j], pj = ptr[j];
      // G_ij = K_ij - sum_k L_ki G_kj
      for (let i = tj; i < j; i++) {
        const ti = top[i], pi = ptr[i];
        const k0 = ti > tj ? ti : tj;
        let s = 0;
        let ai = pi + (k0 - ti), aj = pj + (k0 - tj);
        for (let k = k0; k < i; k++) s += a[ai++] * a[aj++];
        a[pj + (i - tj)] -= s;
      }
      let dj = a[pj + (j - tj)];
      for (let i = tj; i < j; i++) {
        const g = a[pj + (i - tj)];
        if (g === 0) continue;
        const l = g / a[ptr[i] + (i - top[i])];
        dj -= l * g;
        a[pj + (i - tj)] = l;
      }
      const ref = Math.abs(dOrig[j]);
      if (!(dj > 1e-10 * ref) || ref === 0) {
        bad.push(j);
        dj = ref > 0 ? ref : 1; // regularise so the solve can continue
      }
      a[pj + (j - tj)] = dj;
      if (onProgress && j - lastReport > 2000) { lastReport = j; onProgress(j / n); }
    }
    return bad;
  }

  solve(b) {
    const { n, top, ptr, a } = this;
    const x = Float64Array.from(b);
    for (let j = 0; j < n; j++) {
      const tj = top[j], pj = ptr[j];
      let s = 0;
      for (let i = tj; i < j; i++) s += a[pj + (i - tj)] * x[i];
      x[j] -= s;
    }
    for (let j = 0; j < n; j++) x[j] /= a[ptr[j] + (j - top[j])];
    for (let j = n - 1; j >= 0; j--) {
      const tj = top[j], pj = ptr[j], xj = x[j];
      for (let i = tj; i < j; i++) x[i] -= a[pj + (i - tj)] * xj;
    }
    return x;
  }
}
