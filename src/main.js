import { App } from './ui/app.js';

function start() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!gl) throw new Error('WebGL is not available in this browser.');
    window.app = new App();
  } catch (e) {
    console.error(e);
    const s = document.getElementById('stage');
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;color:var(--warn)';
    d.textContent = 'The designer could not start: ' + (e && e.message || e);
    s.appendChild(d);
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
