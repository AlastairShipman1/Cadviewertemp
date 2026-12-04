import fs from 'node:fs';
import { parseDesign, cabinetDoc } from '../src/model/cabinet.js';
const html = fs.readFileSync(process.argv[2], 'utf8');
const a = parseDesign(html), b = cabinetDoc();
const sig = d => d.parts.map(p => p.name + JSON.stringify(p.pos || p.pts) + JSON.stringify(p.size)).join('|');
if (sig(a) !== sig(b)) throw new Error('page import differs from built-in model (pass the page the built-in data came from)');
const j = parseDesign(JSON.stringify(b));
if (j.parts.length !== b.parts.length) throw new Error('json round trip');
console.log('import ok', a.parts.length, 'parts,', a.supports.length, 'support at', a.supports[0].pos);
