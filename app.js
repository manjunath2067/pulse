const $ = s => document.querySelector(s);
const worker = new Worker('worker.js');
let result = null, timer = null, t0 = 0;
const SUBS = { engine: 'First visit only: downloads the analysis engine, then it is cached.', read: 'Picking out the files that matter. Everything stays on your device.', crunch: 'Cleaning duplicates, computing trends and correlations.' };

function busy(on) {
  $('#prog').style.display = on ? 'block' : 'none';
  $('#drop').style.display = on || result ? 'none' : 'block';
  clearInterval(timer);
  if (on) { t0 = Date.now(); timer = setInterval(() => { $('#sub').dataset.t = Math.round((Date.now() - t0) / 1000); $('#sub').textContent = ($('#sub').dataset.s || '') + ' (' + $('#sub').dataset.t + ' s)'; }, 500); }
}
function start(file) {
  if (!file) return;
  result = null; $('#err').style.display = 'none'; $('#out').innerHTML = ''; $('#bar').style.display = 'none';
  busy(true); worker.postMessage({ file });
}
worker.onmessage = ({ data }) => {
  if (data.type === 'progress') { $('#msg').textContent = data.msg; $('#sub').dataset.s = SUBS[data.step] || ''; }
  else if (data.type === 'done') {
    result = data.result; busy(false);
    renderReport(result, $('#out')); $('#bar').style.display = 'flex';
  } else {
    busy(false); $('#drop').style.display = 'block';
    $('#err').style.display = 'block'; $('#err').textContent = data.message;
  }
};
$('#f').onchange = e => start(e.target.files[0]);
const dz = $('#drop');
dz.ondragover = e => { e.preventDefault(); dz.classList.add('on'); };
dz.ondragleave = () => dz.classList.remove('on');
dz.ondrop = e => { e.preventDefault(); dz.classList.remove('on'); start(e.dataTransfer.files[0]); };
$('#again').onclick = () => { result = null; $('#out').innerHTML = ''; $('#bar').style.display = 'none'; $('#drop').style.display = 'block'; $('#f').value = ''; };
$('#pr').onclick = () => print();
function save(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#js').onclick = () => save(`pulse-${result.metrics.meta.end}.json`, JSON.stringify(result, null, 2), 'application/json');
$('#dl').onclick = async () => {
  const [css, chart, rep] = await Promise.all(['styles.css', 'vendor/chart.umd.min.js', 'report.js'].map(u => fetch(u).then(r => r.text())));
  const data = JSON.stringify(result).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pulse report ${result.metrics.meta.end}</title><style>${css}</style></head><body><h1>Pulse report</h1><div id="out"></div><script>${chart}<\/script><script>${rep}<\/script><script>renderReport(${data}, document.getElementById('out'))<\/script></body></html>`;
  save(`pulse-report-${result.metrics.meta.end}.html`, html, 'text/html');
};
