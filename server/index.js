const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const hw = require('./hardware');

function startServer(port = process.env.PORT || 3456) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);

  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  let lastScan = null;
  let interactiveResults = {};
  let stressResults = {};

  app.get('/api/scan', async (req, res) => {
    try {
      lastScan = await hw.runFullScan();
      lastScan.score = hw.calculateOverallScore(lastScan, interactiveResults, stressResults);
      res.json(lastScan);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/interactive-result', (req, res) => {
    const { test, status } = req.body || {};
    if (test && ['pass', 'fail', 'skip'].includes(status)) {
      interactiveResults[test] = status;
      if (lastScan) {
        lastScan.score = hw.calculateOverallScore(lastScan, interactiveResults, stressResults);
      }
    }
    res.json({
      interactiveResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/stress-result', (req, res) => {
    const { type, status, detail } = req.body || {};
    const validTypes = ['cpuHeat', 'gpuStress', 'gpuIgpu', 'gpuDgpu', 'ramBench', 'diskBench', 'fanNoise'];
    if (validTypes.includes(type) && ['pass', 'warn', 'fail'].includes(status)) {
      stressResults[type] = { status, detail: typeof detail === 'string' ? detail : '' };
      if (lastScan) {
        lastScan.score = hw.calculateOverallScore(lastScan, interactiveResults, stressResults);
      }
    }
    res.json({
      stressResults,
      score: lastScan ? lastScan.score : null
    });
  });

  app.post('/api/stress-result/clear', (req, res) => {
    const types = Array.isArray(req.body?.types) ? req.body.types : (req.body?.type ? [req.body.type] : []);
    const validTypes = ['cpuHeat', 'gpuStress', 'gpuIgpu', 'gpuDgpu', 'ramBench', 'diskBench', 'fanNoise'];
    for (const t of types) {
      if (validTypes.includes(t)) {
        delete stressResults[t];
      }
    }
    if (lastScan) {
      lastScan.score = hw.calculateOverallScore(lastScan, interactiveResults, stressResults);
    }
    res.json({
      stressResults,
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
    const state = hw.startCpuThermalStress(durationSec);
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
