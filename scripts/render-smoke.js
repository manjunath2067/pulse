/* Renders a report JSON with report.js inside jsdom (Chart.js stubbed) to catch runtime errors. */
const fs = require('fs'), { JSDOM } = require('jsdom');
const data = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/browser-report.json', 'utf8'));
const dom = new JSDOM('<body><div id="out"></div></body>', { runScripts: 'outside-only' });
const w = dom.window; let charts = 0;
w.Chart = function (el, cfg) { if (!el) throw new Error('canvas missing'); charts++; this.destroy = () => {}; };
w.Chart.defaults = { color: '', borderColor: '' };
w.eval(fs.readFileSync(__dirname + '/../site/report.js', 'utf8'));
w.renderReport(data, w.document.getElementById('out'));
const t = w.document.body.textContent;
for (const s of ['avg sleep', 'What stands out', 'VO2 max check', 'Correlations', 'Runs', 'Data notes', 'Later bedtime']) if (!t.includes(s)) throw new Error('missing: ' + s);
if (/undefined|NaN|\[object/.test(t)) throw new Error('bad value in output: ' + (t.match(/.{20}(undefined|NaN|\[object).{20}/) || [''])[0]);
console.log('render ok; charts:', charts, '| text length:', t.length);
