/* End-to-end test of the browser engine in Node: real zip -> zip.js -> Pyodide -> report JSON.
   Usage: PYODIDE_DIR=/path/to/pyodide-0.26.4/pyodide ZIP=/path/takeout.zip node scripts/node-smoke.js
   (PYODIDE_DIR = folder from the full release tarball https://github.com/pyodide/pyodide/releases/tag/0.26.4) */
const fs = require('fs'), path = require('path');
global.self = global;
require('../site/engine.js');
const zipjs = require('@zip.js/zip.js');
const { loadPyodide } = require('pyodide');
(async () => {
  const t0 = Date.now();
  const pyodide = await loadPyodide({ indexURL: process.env.PYODIDE_DIR });
  const blob = new Blob([fs.readFileSync(process.env.ZIP)]);
  const fetchText = async u => fs.readFileSync(path.join(__dirname, '../site', u), 'utf8');
  const result = await PulseEngine.analyze({ blob, pyodide, zipjs, fetchText, progress: (s, m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`) });
  fs.writeFileSync(process.env.OUT || '/tmp/browser-report.json', JSON.stringify(result));
  console.log('done in', ((Date.now() - t0) / 1000).toFixed(0), 's; nights =', result.metrics.sleep.nights);
})().catch(e => { console.error('FAILED:', PulseEngine.friendly(e)); console.error(e.message); process.exit(1); });
