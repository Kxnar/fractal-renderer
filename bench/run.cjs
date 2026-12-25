'use strict';

// Unified benchmark runner: executes single-thread, worker-pool, and interaction benchmarks
// and writes bench/results.json and bench/results.md with machine, browser, commit, medians, and spread.
// Usage: node bench/run.cjs [--out-json bench/results.json] [--out-md bench/results.md]
//   [--single-rounds 7] [--worker-rounds 5] [--interaction-rounds 1]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runSingleBench } = require('./bench-single.cjs');
const { runWorkersBench } = require('./bench-workers.cjs');
const { runInteractionBench } = require('./bench-interaction.cjs');

const ROOT = path.resolve(__dirname, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1];
}

function gitInfo() {
  const run = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  try {
    return {
      commit: run(['rev-parse', '--short', 'HEAD']),
      branch: run(['rev-parse', '--abbrev-ref', 'HEAD']),
      dirty: run(['status', '--porcelain']).length > 0,
    };
  } catch {
    return { commit: 'unknown', branch: 'unknown', dirty: false };
  }
}

function machineInfo() {
  const cpus = os.cpus();
  return {
    cpu: cpus[0]?.model || 'unknown',
    logicalCores: cpus.length,
    ramGB: +(os.totalmem() / 1024 ** 3).toFixed(1),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    node: process.version,
  };
}

function formatMarkdown(data) {
  const { meta, single, workers, interaction } = data;
  const lines = [];
  lines.push('# Benchmark Results');
  lines.push('');
  lines.push('Measured under exclusive benchmark lock (`flock`). All medians are reported with interquartile range (IQR = p75 − p25) or p10/p95 spread.');
  lines.push('');
  lines.push('## Environment');
  lines.push('');
  lines.push(`- **Date (UTC):** ${meta.timestamp}`);
  lines.push(`- **Commit:** \`${meta.git.commit}\` (\`${meta.git.branch}\`${meta.git.dirty ? ', dirty working tree' : ''})`);
  lines.push(`- **Machine:** ${meta.machine.cpu} (${meta.machine.logicalCores} logical cores, ${meta.machine.ramGB} GB RAM, ${meta.machine.os})`);
  lines.push(`- **Node:** ${meta.machine.node}`);
  lines.push(`- **Browser:** Chromium ${meta.browser}`);
  lines.push(`- **GPU adapter (gpu mode):** ${interaction.adapters.gpu || 'n/a'}`);
  lines.push(`- **Command:** \`${meta.command}\``);
  lines.push('');

  lines.push(`## 1. Single-thread CPU (${single.size.join('×')}, ${single.rounds} interleaved rounds)`);
  lines.push('');
  lines.push('Full frames in Node comparing plain JS fallback against WebAssembly SIMD128 kernels (byte-for-byte identical RGBA output).');
  lines.push('');
  lines.push('| Fractal | Zoom | JS median (ms) | JS IQR (ms) | WASM median (ms) | WASM IQR (ms) | Speedup |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of single.rows) {
    lines.push(
      `| ${r.id} | ${r.zoom.toExponential(0)} | ${r.js.median.toFixed(2)} | ${r.js.iqr.toFixed(2)} | ${r.wasm.median.toFixed(2)} | ${r.wasm.iqr.toFixed(2)} | ${r.speedup.toFixed(2)}× |`
    );
  }
  lines.push('');

  lines.push(`## 2. Worker Pool in Chromium (${workers.size.join('×')}, ${workers.rounds} interleaved rounds)`);
  lines.push('');
  lines.push(`Dispatch through pixel assembly in Chromium comparing 1 WASM worker against ${workers.workers} WASM workers with interleaved horizontal strips (identical SHA-256 output).`);
  lines.push('');
  lines.push(`| Fractal | Zoom | 1 worker median (ms) | 1 worker IQR (ms) | ${workers.workers} workers median (ms) | ${workers.workers} workers IQR (ms) | Speedup |`);
  lines.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of workers.rows) {
    lines.push(
      `| ${r.id} | ${r.zoom.toExponential(0)} | ${r.serial.median.toFixed(1)} | ${r.serial.iqr.toFixed(1)} | ${r.pool.median.toFixed(1)} | ${r.pool.iqr.toFixed(1)} | ${r.speedup.toFixed(2)}× |`
    );
  }
  lines.push('');

  lines.push(`## 3. Interactive Zoom (${interaction.size.join('×')}, dpr ${interaction.dpr}, 60 wheel frames/depth)`);
  lines.push('');
  lines.push('`dt` is inter-frame duration; `detail` is source texels per CSS pixel actually painted (1.00 = native); `exact` is share of frames painted from a render of that exact view; `settle` is last input to settled full-resolution frame (includes 60 ms debounce).');
  lines.push('');
  lines.push('| Mode | Fractal | Start zoom | dt p50 / p95 / max (ms) | detail p10 / p50 | Exact | Settle (ms) | Settled backend |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---|');
  for (const r of interaction.report) {
    lines.push(
      `| ${r.mode} | ${r.id} | ${r.start.toExponential(0)} | ${r.dt50.toFixed(1)} / ${r.dt95.toFixed(1)} / ${r.dtMax.toFixed(1)} | ${r.detail10.toFixed(2)} / ${r.detail50.toFixed(2)} | ${(r.exact * 100).toFixed(0)}% | ${r.settle50.toFixed(0)} | ${r.backend} |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const outJson = path.resolve(ROOT, arg('out-json', 'bench/results.json'));
  const outMd = path.resolve(ROOT, arg('out-md', 'bench/results.md'));
  const singleRounds = Number(arg('single-rounds', 7));
  const workerRounds = Number(arg('worker-rounds', 5));
  const interactionRounds = Number(arg('interaction-rounds', 1));

  console.log('=== 1/3 Single-thread CPU (Node) ===');
  const single = runSingleBench({ rounds: singleRounds });

  console.log('\n=== 2/3 Worker Pool (Chromium) ===');
  const workers = await runWorkersBench({ rounds: workerRounds });

  console.log('\n=== 3/3 Interactive Zoom (Chromium) ===');
  const interaction = await runInteractionBench({ rounds: interactionRounds });

  const data = {
    meta: {
      timestamp: new Date().toISOString(),
      command: 'node bench/run.cjs',
      git: gitInfo(),
      machine: machineInfo(),
      browser: interaction.browserVersion || workers.browserVersion,
    },
    single,
    workers,
    interaction,
  };

  fs.writeFileSync(outJson, JSON.stringify(data, null, 2) + '\n');
  fs.writeFileSync(outMd, formatMarkdown(data));
  console.log(`\nWrote ${path.relative(ROOT, outJson)} and ${path.relative(ROOT, outMd)}`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
