// Turns a document into analysis input and runs it in a Web Worker (falls back to the main thread).
import { analyze } from './analysis.js';
import { MATERIALS } from './materials.js';
import { bbox, isBoard } from '../model/doc.js';
import WORKER_SRC from 'virtual:worker';

export function buildInput(doc) {
  const parts = [], cuts = [], masses = [];
  for (const p of doc.parts) {
    const b = bbox(p);
    if (p.op === 'cut') { cuts.push({ kind: p.kind, axis: p.axis, min: b.min, max: b.max }); continue; }
    if (p.structural && isBoard(p) && (p.kind === 'box' || p.kind === 'cyl')) {
      parts.push({ id: p.id, name: p.name, kind: p.kind, axis: p.axis, min: b.min, max: b.max, mat: MATERIALS[p.material] || MATERIALS.mdf });
    } else if (p.mass > 0 && p.kind !== 'path') masses.push({ id: p.id, name: p.name, min: b.min, max: b.max, mass: p.mass });
  }
  return {
    parts, cuts, masses,
    pointLoads: doc.loads.map(l => ({ pos: l.pos, F: l.F, partId: l.partId })),
    supports: doc.supports.map(s => ({ pos: s.pos, partId: s.partId, type: s.type })),
    options: { h: doc.fe.h, selfWeight: doc.fe.selfWeight, floor: doc.fe.floor, joints: doc.fe.joints },
  };
}

let worker = null, workerBroken = false, jobId = 0;
function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    worker = new Worker(url);
  } catch (e) { workerBroken = true; worker = null; }
  return worker;
}

/** Runs the analysis; onProgress(fraction, message). Resolves with the result. */
export function runAnalysis(doc, onProgress) {
  const input = buildInput(doc);
  const id = ++jobId;
  const w = getWorker();
  if (!w) return new Promise(res => setTimeout(() => res(analyze(input, onProgress)), 30));
  return new Promise(resolve => {
    const fallback = setTimeout(() => { // worker never answered (blocked by the page's policy)
      workerBroken = true; worker = null;
      resolve(analyze(input, onProgress));
    }, 4000);
    let started = false;
    w.onmessage = e => {
      if (id !== jobId) return;
      if (!started) { started = true; clearTimeout(fallback); }
      if (e.data.progress !== undefined) onProgress(e.data.progress, e.data.msg);
      if (e.data.result) resolve(e.data.result);
    };
    w.onerror = () => { clearTimeout(fallback); workerBroken = true; worker = null; resolve(analyze(input, onProgress)); };
    w.postMessage({ input });
  });
}
