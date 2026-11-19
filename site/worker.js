importScripts('vendor/zip.min.js', 'engine.js', 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js');
zip.configure({ useWebWorkers: false });
let pyodideP;
const fetchText = u => fetch(u).then(r => { if (!r.ok) throw new Error('Could not load ' + u); return r.text(); });
self.onmessage = async ({ data }) => {
  const progress = (step, msg) => self.postMessage({ type: 'progress', step, msg });
  try {
    progress('engine', 'Loading the analysis engine (first visit downloads ~30 MB, then it is cached)…');
    pyodideP = pyodideP || loadPyodide();
    const pyodide = await pyodideP;
    const result = await PulseEngine.analyze({ blob: data.file, pyodide, zipjs: zip, fetchText, progress });
    self.postMessage({ type: 'done', result });
  } catch (e) {
    self.postMessage({ type: 'error', message: PulseEngine.friendly(e) });
  }
};
