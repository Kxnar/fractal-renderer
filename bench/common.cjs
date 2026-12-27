'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

function parseArg(name, fallback, argv = process.argv) {
  const i = argv.indexOf('--' + name);
  return i < 0 ? fallback : argv[i + 1];
}

function hasFlag(name, argv = process.argv) {
  return argv.includes('--' + name);
}

function quantile(arr, q) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

function summarize(times) {
  const s = times.slice().sort((a, b) => a - b);
  const p25 = quantile(s, 0.25);
  const p50 = quantile(s, 0.5);
  const p75 = quantile(s, 0.75);
  return {
    median: +p50.toFixed(2),
    iqr: +(p75 - p25).toFixed(2),
    min: +s[0].toFixed(2),
    max: +s[s.length - 1].toFixed(2),
  };
}

function startStaticServer(root = ROOT) {
  const server = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0];
    const rel = clean === '/' ? '/index.html' : clean;
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function launchArgs() {
  if (process.env.CHROME && !process.env.CI) {
    return [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--enable-features=Vulkan',
      '--use-angle=vulkan',
      '--enable-gpu',
    ];
  }
  return [];
}

module.exports = {
  ROOT,
  MIME,
  parseArg,
  hasFlag,
  quantile,
  summarize,
  startStaticServer,
  launchArgs,
};
