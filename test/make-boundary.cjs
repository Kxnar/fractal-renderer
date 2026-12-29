'use strict';
// Reuse the direct oracle, but sample new locations near sensitive pixels.
// Run serially so that generating the smaller corpus needs no worker pool.
const fs = require('node:fs');
const { reference } = require('./make-truth.cjs');
function draw(s, scene, seed) {
  const anchors = s.points.filter((_, k) => s.stable[k] === '0' && s.converged[k] === '1');
  if (!anchors.length) return;
  const random = () => (seed = Math.imul(seed, 48271) >>> 0) / 2 ** 32;
  const seen = new Set(s.points.map(String)),
    points = [];
  while (points.length < 32) {
    const anchor = anchors[Math.floor(random() * anchors.length)];
    const p = anchor.map(v => v + (random() - 0.5) / 1080);
    if (p.some(v => Math.abs(v) >= 0.5) || seen.has(String(p))) continue;
    seen.add(String(p));
    points.push(p);
  }
  const { id, name, zoom, span, x, y } = s;
  return { scene, id, name, zoom, span, x, y, points };
}
module.exports = { draw };
if (require.main === module) {
  const scenes = [];
  for (const [scene, s] of require('./truth.json').entries()) {
    const fresh = draw(s, scene, 0x5ea10001 + scene);
    if (fresh) scenes.push({ ...fresh, ...reference(fresh) });
  }
  fs.writeFileSync(__dirname + '/boundary.json', '[\n' + scenes.map(s => JSON.stringify(s)).join(',\n') + '\n]\n');
}
