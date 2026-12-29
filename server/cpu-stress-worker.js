'use strict';

const os = require('os');
const { Worker } = require('worker_threads');

function parseStressConfig() {
  const cfg = {
    threads: null,
    paced: null,
    lowPriority: false,
    durationSec: 30
  };

  // 1. Parse JSON from environment variable if provided
  if (process.env.FLAMELION_STRESS_CONFIG) {
    try {
      const parsed = JSON.parse(process.env.FLAMELION_STRESS_CONFIG);
      if (parsed && typeof parsed === 'object') {
        Object.assign(cfg, parsed);
      }
    } catch (_) {}
  }

  // 2. Parse discrete environment variables if provided
  if (process.env.STRESS_THREADS !== undefined) cfg.threads = Number(process.env.STRESS_THREADS);
  if (process.env.STRESS_PACED !== undefined) cfg.paced = process.env.STRESS_PACED === 'true' || process.env.STRESS_PACED === '1';
  if (process.env.STRESS_LOW_PRIORITY !== undefined) cfg.lowPriority = process.env.STRESS_LOW_PRIORITY === 'true' || process.env.STRESS_LOW_PRIORITY === '1';
  if (process.env.STRESS_DURATION_SEC !== undefined) cfg.durationSec = Number(process.env.STRESS_DURATION_SEC);

  // 3. Parse CLI arguments (JSON positional arg or --key=value flags)
  for (const arg of process.argv.slice(2)) {
    if (!arg) continue;
    if (arg.startsWith('{')) {
      try {
        const parsed = JSON.parse(arg);
        if (parsed && typeof parsed === 'object') {
          Object.assign(cfg, parsed);
        }
      } catch (_) {}
      continue;
    }
    const m = arg.match(/^--([a-zA-Z0-9_-]+)=(.*)$/);
    if (!m) continue;
    const [, key, val] = m;
    if (key === 'threads') cfg.threads = Number(val);
    else if (key === 'paced') cfg.paced = val === 'true' || val === '1';
    else if (key === 'lowPriority' || key === 'low-priority') cfg.lowPriority = val === 'true' || val === '1';
    else if (key === 'durationSec' || key === 'duration-sec') cfg.durationSec = Number(val);
  }

  const logicalCores = Math.max(1, os.cpus().length || 1);
  const threads = Math.max(1, Math.floor(Number(cfg.threads) || logicalCores));
  const lowPriority = Boolean(cfg.lowPriority);
  const paced = typeof cfg.paced === 'boolean' ? cfg.paced : Boolean(logicalCores <= 2 && lowPriority);
  const durationSec = Math.min(Math.max(Number(cfg.durationSec) || 30, 1), 1800);

  return { threads, paced, lowPriority, durationSec };
}

const config = parseStressConfig();

// Lower child process scheduling priority BEFORE spawning worker_threads so all
// internal burn threads inherit BELOW_NORMAL_PRIORITY_CLASS without PID races.
if (config.lowPriority) {
  try {
    os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch (_) {}
}

// Continuous mixed FPU + Float64Array memory-traffic burn (128 KB per thread)
// Staggered 50ms/2ms yield is enabled ONLY when paced (threads <= 2 && lowPriority).
const burnWorkerCode = `
  'use strict';
  const { workerData } = require('worker_threads');
  const buf = new Float64Array(16384);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = (i + 1) * 0.0001234567;
  }
  let acc = 1.000001 + (workerData.threadIndex || 0) * 0.001;
  let idx = (workerData.threadIndex || 0) * 137;

  function stepBlock() {
    const len = buf.length;
    for (let i = 0; i < 4096; i++) {
      const p = (idx + i) & (len - 1);
      const v = buf[p];
      acc = Math.sqrt(acc * 1.0000001 + v * v + 1.23456789) * 0.999999 + v * 0.125;
      buf[p] = acc - Math.floor(acc);
    }
    idx = (idx + 4096) & (len - 1);
    if (!Number.isFinite(acc) || acc > 1e6) acc = 1.000001;
  }

  if (workerData.paced) {
    function burnCycle() {
      const end = Date.now() + 50;
      while (Date.now() < end) {
        stepBlock();
      }
      setTimeout(burnCycle, 2);
    }
    const staggerMs = (workerData.threadIndex || 0) * 10;
    if (staggerMs > 0) setTimeout(burnCycle, staggerMs);
    else burnCycle();
  } else {
    while (true) {
      stepBlock();
    }
  }
`;

const workers = [];
let shuttingDown = false;
let safetyTimer = null;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (safetyTimer) {
    clearTimeout(safetyTimer);
    safetyTimer = null;
  }
  const hardExit = setTimeout(() => process.exit(exitCode), 400);
  if (typeof hardExit.unref === 'function') hardExit.unref();

  Promise.allSettled(workers.map(w => w.terminate().catch(() => {})))
    .finally(() => {
      clearTimeout(hardExit);
      process.exit(exitCode);
    });
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));
process.on('disconnect', () => shutdown(0));
process.on('message', (msg) => {
  if (msg === 'stop' || (msg && typeof msg === 'object' && msg.type === 'stop')) {
    shutdown(0);
  }
});

for (let i = 0; i < config.threads; i++) {
  const w = new Worker(burnWorkerCode, {
    eval: true,
    workerData: { paced: config.paced, threadIndex: i }
  });
  w.on('error', () => {});
  workers.push(w);
}

safetyTimer = setTimeout(() => shutdown(0), config.durationSec * 1000 + 2000);
if (typeof safetyTimer.unref === 'function') safetyTimer.unref();

if (typeof process.send === 'function') {
  try {
    process.send({
      type: 'started',
      pid: process.pid,
      threads: config.threads,
      lowPriority: config.lowPriority,
      paced: config.paced,
      durationSec: config.durationSec
    });
  } catch (_) {}
}
