// Build: bundles the worker, then the app, and inlines everything into dist/index.html.
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const prod = !process.argv.includes('--dev');
const workerOut = await esbuild.build({ entryPoints: ['src/fe/worker.js'], bundle: true, format: 'iife', minify: prod, write: false });
const workerSrc = workerOut.outputFiles[0].text;
const virtualWorker = {
  name: 'virtual-worker',
  setup(b) {
    b.onResolve({ filter: /^virtual:worker$/ }, () => ({ path: 'worker', namespace: 'vw' }));
    b.onLoad({ filter: /.*/, namespace: 'vw' }, () => ({ contents: `export default ${JSON.stringify(workerSrc)};`, loader: 'js' }));
  },
};
export const plugins = [virtualWorker];

const entry = process.argv.find(a => a.startsWith('--entry='))?.slice(8);
if (entry) {
  // test bundles for node
  await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: process.argv.find(a => a.startsWith('--out=')).slice(6), plugins, external: ['playwright'] });
} else {
  const app = await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: prod, write: false, plugins, legalComments: 'none' });
  const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = fs.readFileSync('src/index.html', 'utf8');
  fs.mkdirSync('dist', { recursive: true });
  const parts = html.split('<!--APP-->');
  fs.writeFileSync('dist/index.html', parts[0] + '<script>' + js + '</script>' + parts[1]);
  console.log(`dist/index.html ${(fs.statSync('dist/index.html').size / 1024).toFixed(0)} KB`);
}
