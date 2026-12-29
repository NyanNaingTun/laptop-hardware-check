const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Server } = require('socket.io');
const hw = require('./hardware');

const VALID_STRESS_TYPES = [
  'cpuBench',
  'cpuHeat',
  'gpuStress',
  'gpuIgpu',
  'gpuDgpu',
  'gpuCombinedIgpu',
  'gpuCombinedDgpu',
  'gpuComputeIgpu',
  'gpuComputeDgpu',
  'gpuTransferIgpu',
  'gpuTransferDgpu',
  'gpuRenderIgpu',
  'gpuRenderDgpu',
  'gpuRepeatIgpu',
  'gpuRepeatDgpu',
  'gpuVram',
  'gpuVramIgpu',
  'gpuVramDgpu',
  'ramBench',
  'diskBench',
  'diskSustained',
  'diskSurface',
  'acDrain',
  'fanNoise'
];

let sessionWriteSeq = 0;

function getDefaultSessionFile() {
  return path.join(process.env.APPDATA || os.homedir(), 'FlameLion DeskCheck', 'session.json');
}

function startServer(port = process.env.PORT || 3456, options = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const sessionFile = options.sessionFile || getDefaultSessionFile();

  app.use(express.json({ limit: '5mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  let lastScan = null;
  let interactiveResults = {};
  let stressResults = {};
  let physicalResults = {};
  let boardResults = {};

  const recomputeScore = () => {
    if (lastScan) {
      lastScan.score = hw.calculateOverallScore(
        lastScan,
        interactiveResults,
        stressResults,
        physicalResults,
        boardResults
      );
    }
    return lastScan ? lastScan.score : null;
  };

  app.get('/api/scan', async (req, res) => {
    try {
      lastScan = await hw.runFullScan();
      recomputeScore();
      res.json(lastScan);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/interactive-result', (req, res) => {
    const { test, status } = req.body || {};
    if (test && ['pass', 'fail', 'skip'].includes(status)) {
      interactiveResults[test] = status;
      recomputeScore();
    }
    res.json({
      interactiveResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/stress-result', (req, res) => {
    const body = req.body || {};
    const { type, status, detail } = body;
    if (VALID_STRESS_TYPES.includes(type) && ['pass', 'warn', 'fail'].includes(status)) {
      const nextEntry = {
        status,
        detail: typeof detail === 'string' ? detail : '',
        ...(typeof body.score === 'number' ? { score: body.score } : {}),
        ...(typeof body.cap === 'number' ? { cap: body.cap } : {}),
        ...(Array.isArray(body.deductions) ? { deductions: body.deductions } : {}),
        ...(typeof body.peakTempC === 'number' ? { peakTempC: body.peakTempC } : {}),
        ...(typeof body.sustainedTempC === 'number' ? { sustainedTempC: body.sustainedTempC } : {}),
        ...(typeof body.clockDropPct === 'number' ? { clockDropPct: body.clockDropPct } : {}),
        ...(body.thermalAutoStop ? { thermalAutoStop: true } : {}),
        ...(body.thermalShutdown ? { thermalShutdown: true } : {}),
        ...(body.crash ? { crash: true } : {}),
        ...(body.wheaError ? { wheaError: true } : {}),
        ...(body.killSource === 'cpu' || body.killSource === 'gpu' ? { killSource: body.killSource } : {}),
        ...(body.flags && typeof body.flags === 'object' ? { flags: body.flags } : {})
      };

      // Never let a preventive killSource='cpu' thermalAutoStop downgrade a worse existing cpuHeat fault
      if (type === 'cpuHeat' && nextEntry.thermalAutoStop && !nextEntry.thermalShutdown && !nextEntry.wheaError && !nextEntry.crash) {
        const prev = stressResults.cpuHeat;
        if (prev && (prev.thermalShutdown || prev.wheaError || prev.crash)) {
          if (prev.thermalShutdown) nextEntry.thermalShutdown = true;
          if (prev.wheaError) nextEntry.wheaError = true;
          if (prev.crash) nextEntry.crash = true;
          nextEntry.status = 'fail';
          if (typeof prev.peakTempC === 'number') {
            nextEntry.peakTempC = typeof nextEntry.peakTempC === 'number'
              ? Math.max(prev.peakTempC, nextEntry.peakTempC)
              : prev.peakTempC;
          }
          if (typeof prev.sustainedTempC === 'number') {
            nextEntry.sustainedTempC = typeof nextEntry.sustainedTempC === 'number'
              ? Math.max(prev.sustainedTempC, nextEntry.sustainedTempC)
              : prev.sustainedTempC;
          }
          if (typeof prev.clockDropPct === 'number') {
            nextEntry.clockDropPct = typeof nextEntry.clockDropPct === 'number'
              ? Math.max(prev.clockDropPct, nextEntry.clockDropPct)
              : prev.clockDropPct;
          }
          if (prev.detail && !nextEntry.detail) {
            nextEntry.detail = prev.detail;
          }
        }
      }

      stressResults[type] = nextEntry;
      recomputeScore();
    }
    res.json({
      stressResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/stress-result/clear', (req, res) => {
    const types = Array.isArray(req.body?.types) ? req.body.types : (req.body?.type ? [req.body.type] : []);
    for (const t of types) {
      if (VALID_STRESS_TYPES.includes(t)) {
        delete stressResults[t];
      }
    }
    recomputeScore();
    res.json({
      stressResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.get('/api/gpu-stress-state', (req, res) => {
    res.json({ ok: true, state: hw.getGpuStressState() });
  });

  app.post('/api/gpu-stress-state', (req, res) => {
    const body = req.body || {};
    const state = hw.setGpuStressState({
      active: Boolean(body.active),
      slot: body.slot === 'dgpu' ? 'dgpu' : (body.slot === 'igpu' ? 'igpu' : null),
      isDiscrete: Boolean(body.isDiscrete)
    });
    res.json({ ok: true, state });
  });

  app.post('/api/physical-result', (req, res) => {
    const body = req.body || {};
    if (body.reset) {
      physicalResults = {};
    } else {
      if (['A', 'B', 'C', null, ''].includes(body.cosmeticGrade)) {
        physicalResults.cosmeticGrade = body.cosmeticGrade || null;
      }
      if (typeof body.swollenBattery === 'boolean') {
        physicalResults.swollenBattery = body.swollenBattery;
      }
      if (typeof body.missingBattery === 'boolean') {
        physicalResults.missingBattery = body.missingBattery;
      }
      if (body.flags && typeof body.flags === 'object') {
        physicalResults.flags = { ...(physicalResults.flags || {}), ...body.flags };
      }
    }
    recomputeScore();
    res.json({
      physicalResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/board-result', (req, res) => {
    const body = req.body || {};
    if (body.reset) {
      boardResults = {};
    } else {
      if (body.flags && typeof body.flags === 'object') {
        boardResults.flags = { ...(boardResults.flags || {}), ...body.flags };
      }
    }
    recomputeScore();
    res.json({
      boardResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.get('/api/session', (req, res) => {
    try {
      if (!fs.existsSync(sessionFile)) {
        return res.json({});
      }
      const raw = fs.readFileSync(sessionFile, 'utf8');
      const parsed = JSON.parse(raw);
      return res.json(parsed && typeof parsed === 'object' ? parsed : {});
    } catch (_) {
      return res.json({});
    }
  });

  app.post('/api/session', (req, res) => {
    let tmpFile = null;
    try {
      const payload = req.body && typeof req.body === 'object' ? req.body : {};
      fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
      tmpFile = `${sessionFile}.${process.pid}.${Date.now()}.${++sessionWriteSeq}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');

      let renamed = false;
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          fs.renameSync(tmpFile, sessionFile);
          renamed = true;
          break;
        } catch (err) {
          lastErr = err;
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
            break;
          }
          const waitUntil = Date.now() + 15 * (attempt + 1);
          while (Date.now() < waitUntil) {
            // Brief backoff for Windows Defender / AV file handle release
          }
        }
      }

      if (!renamed) {
        try {
          fs.copyFileSync(tmpFile, sessionFile);
        } catch (copyErr) {
          throw lastErr || copyErr;
        }
      }

      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    } finally {
      if (tmpFile) {
        try {
          if (fs.existsSync(tmpFile)) {
            fs.unlinkSync(tmpFile);
          }
        } catch (_) {}
      }
    }
  });

  app.post('/api/reset-all', (req, res) => {
    interactiveResults = {};
    stressResults = {};
    physicalResults = {};
    boardResults = {};
    hw.stopCpuThermalStress();
    hw.setGpuStressState({ active: false, slot: null, isDiscrete: false });
    try {
      if (fs.existsSync(sessionFile)) {
        fs.unlinkSync(sessionFile);
      }
    } catch (_) {}
    recomputeScore();
    res.json({
      ok: true,
      interactiveResults,
      stressResults,
      physicalResults,
      boardResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/bench/disk', async (req, res) => {
    try {
      const result = await hw.runDiskBenchmark();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/bench/disk-sustained', async (req, res) => {
    try {
      const result = await hw.runSustainedWriteTest();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/bench/surface', async (req, res) => {
    try {
      const sizeMB = req.body?.sizeMB || 32;
      const result = await hw.runQuickSurfaceSample(sizeMB);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/bench/ram', async (req, res) => {
    try {
      const result = await hw.runRamTest();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/bench/ram-deep', async (req, res) => {
    try {
      const mode = req.body?.mode === 'home' ? 'home' : 'shop';
      const result = await hw.runDeepRamStress(mode);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/bench/cpu', async (req, res) => {
    try {
      const result = await hw.runCpuStress();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/stress/cpu/start', (req, res) => {
    const durationSec = req.body?.durationSec || 30;
    const reserveThreads = req.body?.reserveThreads ?? 0;
    const state = hw.startCpuThermalStress(durationSec, reserveThreads);
    res.json({ ok: true, state });
  });

  app.post('/api/stress/cpu/stop', (req, res) => {
    const state = hw.stopCpuThermalStress();
    res.json({ ok: true, state });
  });

  // Live telemetry stream every 2s while clients are connected
  let liveInterval = null;
  let disconnectGraceTimer = null;
  let closed = false;

  const cleanupRuntimeResources = () => {
    if (disconnectGraceTimer) {
      clearTimeout(disconnectGraceTimer);
      disconnectGraceTimer = null;
    }
    if (liveInterval) {
      clearInterval(liveInterval);
      liveInterval = null;
    }
    try { hw.stopCpuThermalStress(); } catch (_) {}
    try { hw.setGpuStressState({ active: false, slot: null, isDiscrete: false }); } catch (_) {}
    try { hw.stopTelemetryWorker(); } catch (_) {}
  };

  io.on('connection', (socket) => {
    if (disconnectGraceTimer) {
      clearTimeout(disconnectGraceTimer);
      disconnectGraceTimer = null;
    }
    if (!liveInterval && !closed) {
      let telemetryInFlight = false;
      liveInterval = setInterval(async () => {
        if (io.engine.clientsCount === 0 || telemetryInFlight) return;
        telemetryInFlight = true;
        try {
          const telemetry = await hw.getLiveTelemetry();
          io.emit('hardware:live', telemetry);
        } catch (_) {
        } finally {
          telemetryInFlight = false;
        }
      }, 2000);
      if (typeof liveInterval.unref === 'function') liveInterval.unref();
    }

    socket.on('disconnect', () => {
      if (io.engine.clientsCount === 0 && !closed) {
        if (disconnectGraceTimer) clearTimeout(disconnectGraceTimer);
        disconnectGraceTimer = setTimeout(() => {
          disconnectGraceTimer = null;
          if (io.engine.clientsCount === 0) {
            cleanupRuntimeResources();
          }
        }, 6000);
        if (typeof disconnectGraceTimer.unref === 'function') disconnectGraceTimer.unref();
      }
    });
  });

  server.once('close', () => {
    cleanupRuntimeResources();
  });

  const close = () => {
    if (closed) return Promise.resolve();
    closed = true;
    cleanupRuntimeResources();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const failsafe = setTimeout(finish, 2000);
      if (typeof failsafe.unref === 'function') failsafe.unref();

      try {
        io.close(() => {
          clearTimeout(failsafe);
          finish();
        });
      } catch (_) {
        try {
          server.close(() => {
            clearTimeout(failsafe);
            finish();
          });
        } catch (__) {
          clearTimeout(failsafe);
          finish();
        }
      }

      try {
        if (typeof server.closeIdleConnections === 'function') {
          server.closeIdleConnections();
        }
      } catch (_) {}
    });
  };

  return new Promise((resolve, reject) => {
    const onListenError = (err) => {
      cleanupRuntimeResources();
      reject(err);
    };
    server.once('error', onListenError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onListenError);
      const addr = server.address();
      const boundPort = (addr && typeof addr === 'object') ? addr.port : port;
      console.log(`LaptopCheck Portable running at http://localhost:${boundPort}`);
      resolve({ app, server, io, port: boundPort, close });
    });
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
