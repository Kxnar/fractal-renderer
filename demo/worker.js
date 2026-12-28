// One historical engine per worker. Only load snapshots bundled with this page.
const snapshots = { original: 'a99ea94', preview: '86fa6fd', wasm: '6f0eab1' };
async function load(stage) {
  const source = 'history/' + snapshots[stage];
  if (stage === 'motion') importScripts('../engine.js', '../geometry-motion.js', '../tree-motion.js');
  else importScripts(source + '.js');
  if (stage === 'wasm') {
    const response = await fetch(source + '.wasm');
    if (!response.ok || !astralWasm(await response.arrayBuffer())) throw Error('SIMD unavailable');
  }
  onmessage = ({ data: job }) => {
    // Call the kernel directly so a trap cannot silently fall back to JS.
    const pixels = stage === 'motion' && job.preview
      ? (job.id === 'tree' ? renderTreeMotion(job) : renderGeometryMotion(job))
      : renderField(job);
    if (!pixels) return postMessage('failed');
    postMessage(pixels, [pixels.buffer]);
  };
  postMessage('ready');
}
onmessage = event => load(event.data).catch(() => postMessage('failed'));
