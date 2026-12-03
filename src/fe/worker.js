import { analyze } from './analysis.js';
self.onmessage = e => {
  try {
    const res = analyze(e.data.input, (f, msg) => self.postMessage({ progress: f, msg }));
    self.postMessage({ result: res });
  } catch (err) {
    self.postMessage({ result: { ok: false, error: String(err && err.message || err), warnings: [] } });
  }
};
