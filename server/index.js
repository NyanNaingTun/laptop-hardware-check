const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Server } = require('socket.io');
const hw = require('./hardware');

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
    const validTypes = ['cpuBench', 'cpuHeat', 'gpuStress', 'gpuIgpu', 'gpuDgpu', 'gpuVram', 'gpuVramIgpu', 'gpuVramDgpu', 'ramBench', 'diskBench', 'diskSustained', 'diskSurface', 'acDrain', 'fanNoise'];
    if (validTypes.includes(type) && ['pass', 'warn', 'fail'].includes(status)) {
      stressResults[type] = {
        status,
        detail: typeof detail === 'string' ? detail : '',
        ...(typeof body.score === 'number' ? { score: body.score } : {}),
        ...(typeof body.cap === 'number' ? { cap: body.cap } : {}),
        ...(Array.isArray(body.deductions) ? { deductions: body.deductions } : {}),
        ...(typeof body.peakTempC === 'number' ? { peakTempC: body.peakTempC } : {}),
        ...(typeof body.sustainedTempC === 'number' ? { sustainedTempC: body.sustainedTempC } : {}),
        ...(typeof body.clockDropPct === 'number' ? { clockDropPct: body.clockDropPct } : {}),
        ...(body.thermalShutdown ? { thermalShutdown: true } : {}),
        ...(body.crash ? { crash: true } : {}),
        ...(body.wheaError ? { wheaError: true } : {}),
        ...(body.flags && typeof body.flags === 'object' ? { flags: body.flags } : {})
      };
      recomputeScore();
    }
    res.json({
      stressResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/stress-result/clear', (req, res) => {
    const types = Array.isArray(req.body?.types) ? req.body.types : (req.body?.type ? [req.body.type] : []);
    const validTypes = ['cpuBench', 'cpuHeat', 'gpuStress', 'gpuIgpu', 'gpuDgpu', 'gpuVram', 'gpuVramIgpu', 'gpuVramDgpu', 'ramBench', 'diskBench', 'diskSustained', 'diskSurface', 'acDrain', 'fanNoise'];
    for (const t of types) {
      if (validTypes.includes(t)) {
        delete stressResults[t];
      }
    }
    recomputeScore();
    res.json({
      stressResults,
      score: lastScan ? lastScan.score : null
    });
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
    try {
      const payload = req.body && typeof req.body === 'object' ? req.body : {};
      fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
      const tmpFile = `${sessionFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpFile, sessionFile);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/reset-all', (req, res) => {
    interactiveResults = {};
    stressResults = {};
    physicalResults = {};
    boardResults = {};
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
  io.on('connection', (socket) => {
    if (!liveInterval) {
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
    }

    socket.on('disconnect', () => {
      if (io.engine.clientsCount === 0) {
        hw.stopCpuThermalStress();
        if (liveInterval) {
          clearInterval(liveInterval);
          liveInterval = null;
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      console.log(`LaptopCheck Portable running at http://localhost:${port}`);
      resolve({ app, server, port });
    });
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
