'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { calculateOverallScore } = require('../server/hardware');
const { startServer } = require('../server/index');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

function makeBaseLaptop(overrides = {}) {
  return {
    cpu: { brand: 'Intel Core i7-13700H', cores: 14, temperature: 55 },
    storage: {
      disks: [{ name: 'Samsung 990 PRO 2TB', type: 'NVMe', sizeGB: 2000, smartStatus: 'Ok' }],
      nvmeHealth: [{ name: 'Samsung 990 PRO 2TB', mediaType: 'NVMe SSD', healthStatus: 'Healthy', wearPercent: 2, tempC: 42, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 }]
    },
    memory: {
      totalGB: 32,
      slots: [{ sizeGB: 16 }, { sizeGB: 16 }]
    },
    graphics: {
      controllers: [
        { vendor: 'Intel', model: 'Intel Iris Xe Graphics', vramMB: 0 },
        { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060 Laptop GPU', vramMB: 8192 }
      ]
    },
    battery: { hasBattery: true, healthPercent: 95, cycleCount: 45 },
    security: { biosLock: 'Unlocked (No BIOS Password)' },
    ...overrides
  };
}

function postJson(port, path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
    }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

(async () => {
  console.log('\n=== 1. Unit Tests: 8-Category Start-at-100 Scoring ===');

  test('Pristine laptop scores 100 (A+, Strong Buy) with all 8 categories active', () => {
    const data = makeBaseLaptop();
    const res = calculateOverallScore(
      data,
      { display: 'pass', keyboard: 'pass', touchpad: 'pass', audio: 'pass' },
      { gpuIgpu: { status: 'pass', score: 100 }, gpuDgpu: { status: 'pass', score: 100 } },
      { cosmeticGrade: 'A' },
      {}
    );
    assert.strictEqual(res.overall, 100);
    assert.strictEqual(res.grade, 'A+');
    assert.strictEqual(res.verdict.label, 'Strong Buy');
    assert.strictEqual(res.totalWeight, 100);
    assert.strictEqual(res.blockers.length, 0);
  });

  test('N/A Weight Normalization: Desktop (no battery) + pending interactive/physical normalizes cleanly', () => {
    const desktop = makeBaseLaptop({
      battery: { hasBattery: false, healthPercent: null }
    });
    const res = calculateOverallScore(desktop, {}, {}, {}, {});
    // Active weights: CPU(18) + Storage(17) + RAM(15) + GPU(15) + Motherboard(5) = 70
    assert.strictEqual(res.totalWeight, 70);
    assert.strictEqual(res.breakdown.battery.score, null);
    assert.strictEqual(res.breakdown.battery.weight, 0);
    assert.strictEqual(res.breakdown.interactive.score, null);
    assert.strictEqual(res.breakdown.physical.score, null);
    assert.strictEqual(res.overall, 100);
  });

  test('Low-end laptop (Celeron, 4GB RAM, Intel UHD, HDD) scores 100 when healthy (no spec bias)', () => {
    const lowEnd = {
      cpu: { brand: 'Intel Celeron N4020', cores: 2, temperature: 58 },
      storage: {
        disks: [{ name: 'WDC WD5000LPCX', type: 'HD', sizeGB: 500, smartStatus: 'Ok' }],
        nvmeHealth: [{ name: 'WDC WD5000LPCX', mediaType: 'HDD', healthStatus: 'Healthy', wearPercent: 0, tempC: 38, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 }]
      },
      memory: { totalGB: 4, slots: [{ sizeGB: 4 }] },
      graphics: { controllers: [{ vendor: 'Intel', model: 'Intel UHD Graphics 600', vramMB: 128 }] },
      battery: { hasBattery: true, healthPercent: 90, cycleCount: 120 },
      security: { biosLock: 'Unlocked (No BIOS Password)' }
    };
    const res = calculateOverallScore(lowEnd, {}, { gpuIgpu: { status: 'pass', score: 100 } }, {}, {});
    assert.strictEqual(res.overall, 100);
    assert.strictEqual(res.breakdown.gpu.isDualGpu, false);
  });

  test('Ultra-high-end future laptop (RTX 5090 + AMD Radeon 780M, 128GB RAM, 8TB NVMe, 32-core) detects Dual-GPU', () => {
    const highEnd = {
      cpu: { brand: 'AMD Ryzen 9 9955HX', cores: 32, temperature: 62 },
      storage: {
        disks: [{ name: 'Sabrent Rocket 5 8TB', type: 'NVMe', sizeGB: 8000, smartStatus: 'Ok' }],
        nvmeHealth: [{ name: 'Sabrent Rocket 5 8TB', mediaType: 'NVMe SSD', healthStatus: 'Healthy', wearPercent: 0, tempC: 45, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 }]
      },
      memory: { totalGB: 128, slots: [{ sizeGB: 64 }, { sizeGB: 64 }] },
      graphics: {
        controllers: [
          { vendor: 'AMD', model: 'AMD Radeon 780M Graphics', vramMB: 512 },
          { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 5090 Laptop GPU', vramMB: 24576 }
        ]
      },
      battery: { hasBattery: true, healthPercent: 100, cycleCount: 3 },
      security: { biosLock: 'Unlocked (No BIOS Password)' }
    };
    const res = calculateOverallScore(highEnd, {}, { gpuIgpu: { status: 'pass', score: 98 } }, {}, {});
    assert.strictEqual(res.breakdown.gpu.isDualGpu, true, 'Expected AMD Radeon 780M + RTX 5090 to be detected as Dual-GPU');
    assert.strictEqual(res.breakdown.gpu.score, 80, 'Expected Cap 80 when dGPU untested on Dual-GPU');
  });

  test('Intel Arc B580 (Battlemage) + Intel UHD is detected as Dual-GPU', () => {
    const arcSystem = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics 770', vramMB: 128 },
          { vendor: 'Intel', model: 'Intel Arc B580 Graphics', vramMB: 12288 }
        ]
      }
    });
    const res = calculateOverallScore(arcSystem, {}, { gpuIgpu: { status: 'pass', score: 95 } }, {}, {});
    assert.strictEqual(res.breakdown.gpu.isDualGpu, true, 'Expected Intel Arc B580 + UHD to be detected as Dual-GPU');
    assert.strictEqual(res.breakdown.gpu.score, 80);
  });

  console.log('\n=== 2. Unit Tests: Global Overall Safety Caps ===');

  test('Swollen Battery caps overall score <= 35 and triggers Walk Away', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {}, { swollenBattery: true }, {});
    assert.ok(res.overall <= 35, `Expected overall <= 35, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 35);
    assert.ok(res.verdict.label.startsWith('Walk Away'));
  });

  test('BIOS / MDM Lock caps overall score <= 40', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {}, {}, { flags: { biosOrMdmLock: true } });
    assert.ok(res.overall <= 40, `Expected overall <= 40, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 40);
  });

  test('GPU Hard Crash caps overall score <= 40', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      gpuDgpu: { status: 'fail', score: 0, flags: { hardCrash: true } }
    }, {}, {});
    assert.ok(res.overall <= 40, `Expected overall <= 40, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 40);
  });

  test('Failing SMART / Media Errors > 10 caps overall score <= 45', () => {
    const badDisk = makeBaseLaptop({
      storage: {
        disks: [],
        nvmeHealth: [{ name: 'Bad SSD', mediaType: 'NVMe', healthStatus: 'Healthy', wearPercent: 5, tempC: 40, readErrorsUncorrected: 15, writeErrorsUncorrected: 0 }]
      }
    });
    const res = calculateOverallScore(badDisk, {}, {}, {}, {});
    assert.ok(res.overall <= 45, `Expected overall <= 45, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 45);
  });

  test('RAM Bit Errors caps overall score <= 45', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      ramBench: { status: 'fail', detail: '3 Bit Errors' }
    }, {}, {});
    assert.ok(res.overall <= 45, `Expected overall <= 45, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 45);
  });

  test('Liquid Corrosion caps overall score <= 45', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {}, { flags: { liquidCorrosion: true } }, {});
    assert.ok(res.overall <= 45, `Expected overall <= 45, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 45);
  });

  test('CPU Thermal Shutdown caps overall score <= 50', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      cpuHeat: { status: 'fail', sustainedTempC: 100, thermalShutdown: true }
    }, {}, {});
    assert.ok(res.overall <= 50, `Expected overall <= 50, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 50);
  });

  test('GPU Artifacts / Dead dGPU caps overall score <= 50', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      gpuDgpu: { status: 'fail', score: 20, flags: { artifacts: true } }
    }, {}, {});
    assert.ok(res.overall <= 50, `Expected overall <= 50, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 50);
  });

  test('Sustained Write SLC Cache Collapse deducts -15 from Storage (17%)', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      diskSustained: { status: 'warn', detail: 'SLC Cache Collapse (-78%)' }
    }, {}, {});
    assert.strictEqual(res.breakdown.storage.score, 85);
  });

  test('AC Power Drain under stress deducts -15 and caps Battery (15%) at 85', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      acDrain: { status: 'warn', detail: 'Battery dropped 3% on AC' }
    }, {}, {});
    assert.strictEqual(res.breakdown.battery.score, 85);
    assert.strictEqual(res.breakdown.battery.cap, 85);
  });

  test('Generic/unknown SSD brand adds buyer caution in Storage detail without false-failing', () => {
    const genericSsd = makeBaseLaptop({
      storage: {
        disks: [{ name: 'GENERIC NVMe 512GB', type: 'NVMe', sizeGB: 512, smartStatus: 'Ok' }],
        nvmeHealth: [{ name: 'GENERIC NVMe 512GB', mediaType: 'NVMe SSD', healthStatus: 'Healthy', wearPercent: 0, tempC: 40, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 }]
      }
    });
    const res = calculateOverallScore(genericSsd, {}, {}, {}, {});
    assert.strictEqual(res.breakdown.storage.score, 100);
    assert.ok(/generic|unknown|brand/i.test(res.breakdown.storage.detail), `Expected generic brand caution in detail, got: ${res.breakdown.storage.detail}`);
  });

  test('OEM NVMe prefix (SK Hynix NVMe HFM512GD3JX013N) is recognized without generic caution', () => {
    const oemSsd = makeBaseLaptop({
      storage: {
        disks: [{ name: 'NVMe HFM512GD3JX013N', type: 'NVMe', sizeGB: 512, smartStatus: 'Ok' }],
        nvmeHealth: [{ name: 'NVMe HFM512GD3JX013N', mediaType: 'NVMe SSD', healthStatus: 'Healthy', wearPercent: 1, tempC: 39, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 }]
      }
    });
    const res = calculateOverallScore(oemSsd, {}, {}, {}, {});
    assert.strictEqual(res.breakdown.storage.score, 100);
    assert.ok(!/generic|unknown/i.test(res.breakdown.storage.detail), `Unexpected generic caution for OEM NVMe: ${res.breakdown.storage.detail}`);
  });

  test('Dedicated gpuVram fail caps GPU <= 20 and triggers Global Cap <= 50', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      gpuVram: { status: 'fail', detail: 'VRAM allocation fault' }
    }, {}, {});
    assert.ok(res.breakdown.gpu.score <= 20, `Expected GPU <= 20, got ${res.breakdown.gpu.score}`);
    assert.ok(res.overall <= 50, `Expected overall <= 50, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 50);
  });

  test('Dedicated cpuBench fail caps CPU <= 20 and diskSurface fail triggers Global Cap <= 45', () => {
    const rCpu = calculateOverallScore(makeBaseLaptop(), {}, {
      cpuBench: { status: 'fail', detail: 'Missing cores / scaling failure' }
    }, {}, {});
    assert.ok(rCpu.breakdown.cpu.score <= 20, `Expected CPU <= 20, got ${rCpu.breakdown.cpu.score}`);

    const rDisk = calculateOverallScore(makeBaseLaptop(), {}, {
      diskSurface: { status: 'fail', detail: 'Bad sectors detected' }
    }, {}, {});
    assert.ok(rDisk.breakdown.storage.score <= 15, `Expected Storage <= 15, got ${rDisk.breakdown.storage.score}`);
    assert.ok(rDisk.overall <= 45, `Expected overall <= 45, got ${rDisk.overall}`);
  });

  test('Dual-GPU: gpuIgpu fail (0) + gpuDgpu pass (95) MUST keep combined GPU at 0 (fail)', () => {
    const res = calculateOverallScore(makeBaseLaptop(), {}, {
      gpuIgpu: { status: 'fail', score: 0, detail: 'Built-in iGPU 0/100 • Stability 0%' },
      gpuDgpu: { status: 'pass', score: 95, detail: 'Add-on dGPU 95/100 • Stability 96%' }
    }, {}, {});
    assert.strictEqual(res.breakdown.gpu.score, 0, `Expected combined GPU score 0, got ${res.breakdown.gpu.score}`);
    assert.strictEqual(res.breakdown.gpu.status, 'fail', `Expected combined GPU status fail, got ${res.breakdown.gpu.status}`);
  });

  test('Dual-GPU VRAM: gpuVramIgpu and gpuVramDgpu are tracked independently', () => {
    const stress = {
      gpuIgpu: { status: 'pass', score: 95, detail: 'iGPU OK' },
      gpuDgpu: { status: 'pass', score: 95, detail: 'dGPU OK' },
      gpuVramIgpu: { status: 'pass', detail: 'iGPU VRAM OK' },
      gpuVramDgpu: { status: 'fail', detail: 'dGPU VRAM fault' }
    };
    const resFail = calculateOverallScore(makeBaseLaptop(), {}, stress, {}, {});
    assert.ok(resFail.breakdown.gpu.score <= 20, `Expected GPU <= 20 when gpuVramDgpu fails, got ${resFail.breakdown.gpu.score}`);
    assert.strictEqual(resFail.appliedGlobalCap, 50);

    // Clearing only gpuVramDgpu leaves gpuVramIgpu intact and restores healthy score
    delete stress.gpuVramDgpu;
    const resCleared = calculateOverallScore(makeBaseLaptop(), {}, stress, {}, {});
    assert.strictEqual(resCleared.breakdown.gpu.score, 95, `Expected GPU 95 after clearing only gpuVramDgpu, got ${resCleared.breakdown.gpu.score}`);
    assert.strictEqual(resCleared.appliedGlobalCap, null);
  });

  test('Pre-Flight Windows Code 43 GPU fault caps GPU <= 25 and triggers Global Cap <= 50', () => {
    const laptop = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics', vramMB: 128, errorCode: 0 },
          { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050 Laptop GPU', vramMB: 4096, errorCode: 43 }
        ]
      }
    });
    const res = calculateOverallScore(laptop, {}, {}, {}, {});
    assert(res.breakdown.gpu.score <= 25, `Expected GPU <= 25 on Code 43, got ${res.breakdown.gpu.score}`);
    assert.strictEqual(res.breakdown.gpu.status, 'fail');
    assert(res.overall <= 50, `Expected overall <= 50 on Code 43, got ${res.overall}`);
    assert.strictEqual(res.appliedGlobalCap, 50);
  });

  test('Pre-Flight non-zero GPU ConfigManagerErrorCode (Code 10) warns with -15 deduction', () => {
    const laptop = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics', vramMB: 128, errorCode: 0 },
          { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050 Laptop GPU', vramMB: 4096, errorCode: 10 }
        ]
      }
    });
    const res = calculateOverallScore(laptop, {}, {}, {}, {});
    assert.strictEqual(res.breakdown.gpu.score, 85, `Expected GPU 85 on Code 10, got ${res.breakdown.gpu.score}`);
    assert.strictEqual(res.breakdown.gpu.status, 'warn');
    assert.strictEqual(res.appliedGlobalCap, null);
  });

  console.log('\n=== 3. Integration Tests: Express API Endpoints, Per-Test Clear & Disk Session ===');

  const tmpSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flamelion-session-test-'));
  const tmpSessionFile = path.join(tmpSessionDir, 'session.json');
  const getJson = (portNum, reqPath) => new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: portNum, path: reqPath }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });

  const srv = await startServer(0, { sessionFile: tmpSessionFile });
  const port = srv.server.address().port;

  await testAsync('GET/POST /api/session persists to disk and /api/reset-all deletes session.json', async () => {
    const rEmpty = await getJson(port, '/api/session');
    assert.strictEqual(rEmpty.status, 200);
    assert.deepStrictEqual(rEmpty.body, {});

    const sampleSession = {
      gpuSlotStatus: {
        igpu: { status: 'fail', score: 0, renderer: 'Intel Iris Xe' },
        dgpu: { status: 'pass', score: 95, renderer: 'NVIDIA RTX 4060' }
      },
      savedStressResults: {
        gpuIgpu: { status: 'fail', score: 0, detail: 'iGPU 0/100' },
        gpuDgpu: { status: 'pass', score: 95, detail: 'dGPU 95/100' }
      },
      savedAt: 1700000000000
    };
    const rSave = await postJson(port, '/api/session', sampleSession);
    assert.strictEqual(rSave.status, 200);
    assert.strictEqual(rSave.body.ok, true);
    assert.strictEqual(fs.existsSync(tmpSessionFile), true, 'Expected session.json to exist on disk');

    const rLoad = await getJson(port, '/api/session');
    assert.strictEqual(rLoad.status, 200);
    assert.deepStrictEqual(rLoad.body, sampleSession);

    const rReset = await postJson(port, '/api/reset-all', {});
    assert.strictEqual(rReset.status, 200);
    assert.strictEqual(fs.existsSync(tmpSessionFile), false, 'Expected /api/reset-all to delete session.json');

    const rAfterReset = await getJson(port, '/api/session');
    assert.strictEqual(rAfterReset.status, 200);
    assert.deepStrictEqual(rAfterReset.body, {});
  });

  await testAsync('POST /api/stress-result saves metadata and /api/stress-result/clear removes it', async () => {
    const r1 = await postJson(port, '/api/stress-result', {
      type: 'gpuDgpu', status: 'warn', detail: '85°C', score: 78, cap: 85, peakTempC: 85
    });
    assert.strictEqual(r1.status, 200);
    assert.strictEqual(r1.body.stressResults.gpuDgpu.score, 78);

    const r2 = await postJson(port, '/api/stress-result/clear', { types: ['gpuDgpu'] });
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(r2.body.stressResults.gpuDgpu, undefined);
  });

  await testAsync('POST /api/physical-result & /api/board-result update and reset cleanly', async () => {
    const r1 = await postJson(port, '/api/physical-result', {
      cosmeticGrade: 'B', swollenBattery: true, flags: { liquidCorrosion: true }
    });
    assert.strictEqual(r1.status, 200);
    assert.strictEqual(r1.body.physicalResults.cosmeticGrade, 'B');
    assert.strictEqual(r1.body.physicalResults.swollenBattery, true);

    const r2 = await postJson(port, '/api/physical-result', { reset: true });
    assert.strictEqual(r2.status, 200);
    assert.deepStrictEqual(r2.body.physicalResults, {});

    const r3 = await postJson(port, '/api/board-result', { flags: { biosOrMdmLock: true } });
    assert.strictEqual(r3.status, 200);
    assert.strictEqual(r3.body.boardResults.flags.biosOrMdmLock, true);

    const r4 = await postJson(port, '/api/board-result', { reset: true });
    assert.strictEqual(r4.status, 200);
    assert.deepStrictEqual(r4.body.boardResults, {});
  });

  await testAsync('POST /api/reset-all clears interactive, stress, physical, and board results', async () => {
    await postJson(port, '/api/interactive-result', { test: 'keyboard', status: 'fail' });
    await postJson(port, '/api/stress-result', { type: 'cpuBench', status: 'warn', detail: 'Scaling 55%' });
    await postJson(port, '/api/physical-result', { cosmeticGrade: 'C', swollenBattery: true });
    await postJson(port, '/api/board-result', { flags: { biosOrMdmLock: true } });

    const rReset = await postJson(port, '/api/reset-all', {});
    assert.strictEqual(rReset.status, 200);
    assert.strictEqual(rReset.body.ok, true);
    assert.deepStrictEqual(rReset.body.interactiveResults, {});
    assert.deepStrictEqual(rReset.body.stressResults, {});
    assert.deepStrictEqual(rReset.body.physicalResults, {});
    assert.deepStrictEqual(rReset.body.boardResults, {});
  });

  srv.server.close();
  try { fs.rmSync(tmpSessionDir, { recursive: true, force: true }); } catch (_) {}

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
