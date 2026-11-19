/* PulseEngine: Takeout zip -> (only the needed CSVs) -> Pyodide + the Python engine -> report JSON.
   Shared by the web worker and the node smoke test. Nothing leaves the browser. */
(function (root) {
  const PY_FILES = ['__init__', 'ingest', 'metrics', 'insights', 'web'];

  async function setup(pyodide, fetchText, progress) {
    if (pyodide._pulseReady) return;
    progress('engine', 'Starting the analysis engine…');
    await pyodide.loadPackage(['numpy', 'pandas']);
    pyodide.FS.mkdirTree('/pulse');
    for (const f of PY_FILES) pyodide.FS.writeFile(`/pulse/${f}.py`, await fetchText(`py/pulse/${f}.py`));
    pyodide.runPython("import sys\nif '/' not in sys.path: sys.path.insert(0, '/')\nimport pulse.web as web");
    pyodide._pulseReady = true;
  }

  function friendly(e) {
    const m = String((e && e.message) || e).trim().split('\n').filter(Boolean).pop() || 'Something went wrong.';
    return m.replace(/^(pulse\.ingest\.)?(IngestError|ValueError): /, '');
  }

  async function analyze({ blob, pyodide, zipjs, fetchText, progress }) {
    await setup(pyodide, fetchText, progress);
    progress('read', 'Opening your zip…');
    let reader;
    try { reader = new zipjs.ZipReader(new zipjs.BlobReader(blob)); } catch (e) { throw new Error('That file is not a valid zip.'); }
    let entries;
    try { entries = await reader.getEntries(); } catch (e) { throw new Error('That file is not a valid zip.'); }
    pyodide.globals.set('_names', entries.filter(e => !e.directory).map(e => e.filename).join('\n'));
    const want = new Set(JSON.parse(pyodide.runPython('web.wanted_members(_names)')));
    if (!want.size) throw new Error("No Google Health data found in this zip. In Google Takeout, select 'Google Health' (Fitbit) and export again.");
    let i = 0;
    for (const e of entries) {
      if (!want.has(e.filename)) continue;
      const data = await e.getData(new zipjs.Uint8ArrayWriter());
      const path = '/data/' + e.filename;
      pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      pyodide.FS.writeFile(path, data);
      if (++i % 5 === 0 || i === want.size) progress('read', `Reading your export… ${i} of ${want.size} files`);
    }
    await reader.close();
    progress('crunch', 'Crunching the numbers (this can take up to a minute)…');
    try {
      return JSON.parse(pyodide.runPython("web.analyze_dir('/data')"));
    } finally {
      pyodide.runPython("import shutil; shutil.rmtree('/data', ignore_errors=True)");  // free memory, keep nothing
    }
  }
  root.PulseEngine = { analyze, friendly };
})(typeof self !== 'undefined' ? self : globalThis);
