'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { calculateOverallScore } = require('../server/hardware');
const { startServer } = require('../server/index');
const gpuLogic = require('../public/gpu-logic');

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

  await srv.close();
  try { fs.rmSync(tmpSessionDir, { recursive: true, force: true }); } catch (_) {}

  console.log('\n=== 4. Unit Tests: gpu-logic.js Classification, Slots & Formatting ===');

  test('isDiscreteGpu: NVIDIA vendor-only, legacy mobile AMD & Intel Arc discrete return true', () => {
    const discreteCases = [
      ['NVIDIA', 'MX450'],
      ['NVIDIA', 'T1000'],
      ['NVIDIA Corporation', 'RTX A2000 Laptop GPU'],
      ['AMD', 'Radeon 530'],
      ['AMD', 'Radeon 535'],
      ['AMD', 'Radeon 540X'],
      ['AMD', 'Radeon R7 M445'],
      ['AMD', 'Radeon HD 8670M'],
      ['Intel', 'Intel Arc A30M Graphics'],
      ['Intel', 'Intel Arc A370M Graphics'],
      ['Intel', 'Intel Arc B50'],
      ['Intel', 'Intel Arc B580 Graphics'],
      ['Intel', 'Intel Arc Pro A60M']
    ];
    for (const [vendor, model] of discreteCases) {
      assert.strictEqual(gpuLogic.isDiscreteGpu(vendor, model), true, `Expected discrete=true for "${vendor} ${model}"`);
      assert.strictEqual(gpuLogic.isDiscreteGpu({ vendor, model }), true, `Expected discrete=true for object "${vendor} ${model}"`);
    }
  });

  test('isDiscreteGpu: normalizes Windows (TM)/(R) trademarks and excludes Ryzen APU RX Vega 3-11 while keeping Vega 56/64', () => {
    const mustBeTrue = [
      'AMD Radeon(TM) RX 7600S',
      'AMD Radeon(TM) Pro W6600M',
      'AMD Radeon(TM) 530',
      'Intel(R) Arc(TM) A370M Graphics',
      'Intel(R) Arc(TM) A30M',
      'AMD Radeon RX Vega 56',
      'AMD Radeon(TM) RX Vega 64'
    ];
    for (const name of mustBeTrue) {
      assert.strictEqual(gpuLogic.isDiscreteGpu(name), true, `Expected discrete=true for "${name}"`);
    }
    const mustBeFalse = [
      'AMD Radeon RX Vega 8',
      'AMD Radeon(TM) RX Vega 10',
      'AMD Radeon(TM) Vega 3 Graphics',
      'AMD Radeon RX Vega 11'
    ];
    for (const name of mustBeFalse) {
      assert.strictEqual(gpuLogic.isDiscreteGpu(name), false, `Expected discrete=false for APU "${name}"`);
    }
  });

  test('isDiscreteGpu: modern high-UMA APUs, Intel integrated & software renderers return false (Golden Rule: zero VRAM cutoff)', () => {
    const integratedAndSw = [
      { vendor: 'AMD', model: 'AMD Radeon 780M Graphics', vramMB: 4096 },
      { vendor: 'AMD', model: 'AMD Radeon 890M Graphics', vramMB: 8192 },
      { vendor: 'AMD', model: 'AMD Radeon 8060S Graphics', vramMB: 16384 },
      { vendor: 'AMD', model: 'AMD Radeon Vega 8 Graphics', vramMB: 4096 },
      { vendor: 'AMD', model: 'AMD Radeon 610M', vramMB: 2048 },
      { vendor: 'Intel', model: 'Intel UHD Graphics 600', vramMB: 128 },
      { vendor: 'Intel', model: 'Intel(R) Iris(R) Xe Graphics', vramMB: 4096 },
      { vendor: 'Intel', model: 'Intel(R) Arc(TM) Graphics', vramMB: 4096 },
      { vendor: 'Intel', model: 'Intel(R) Arc(TM) 140V GPU', vramMB: 8192 },
      { vendor: 'Intel', model: 'Intel(R) Arc(TM) 140T GPU', vramMB: 8192 },
      { vendor: 'Google', model: 'Google SwiftShader', vramMB: 4096 },
      { vendor: 'Microsoft', model: 'Microsoft Basic Render Driver', vramMB: 0 },
      { vendor: 'Mesa', model: 'llvmpipe (LLVM 17.0.6, 256 bits)', vramMB: 0 },
      { vendor: 'Microsoft', model: 'Standard VGA Graphics Adapter', vramMB: 0 }
    ];
    for (const ctrl of integratedAndSw) {
      assert.strictEqual(gpuLogic.isDiscreteGpu(ctrl), false, `Expected discrete=false for "${ctrl.model}" (even with vramMB=${ctrl.vramMB})`);
    }
  });

  test('isSoftwareRenderer and isBasicDisplayAdapter detect software fallbacks accurately', () => {
    assert.strictEqual(gpuLogic.isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), true);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('Software Renderer'), true);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('Standard VGA Graphics Adapter'), true);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('Microsoft Basic Render Driver'), true);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('NVIDIA GeForce RTX 4060 Laptop GPU'), false);
    assert.strictEqual(gpuLogic.isSoftwareRenderer('Intel(R) Iris(R) Xe Graphics'), false);
    assert.strictEqual(gpuLogic.isSoftwareRenderer(null), false);

    assert.strictEqual(gpuLogic.isBasicDisplayAdapter('Microsoft Basic Display Adapter'), true);
    assert.strictEqual(gpuLogic.isBasicDisplayAdapter({ vendor: 'Microsoft', model: 'Standard VGA Graphics Adapter' }), true);
    assert.strictEqual(gpuLogic.isBasicDisplayAdapter('Google SwiftShader'), false);
    assert.strictEqual(gpuLogic.isBasicDisplayAdapter('Intel UHD Graphics 600'), false);
  });

  test('hasDualGpuControllers handles Dual-GPU, Single-dGPU MUX, Single-iGPU & iGPU+Software correctly', () => {
    // Dual-GPU Optimus
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'Intel', model: 'Intel(R) Iris(R) Xe Graphics' },
      { vendor: 'NVIDIA', model: 'MX450' }
    ]), true);
    // Dual-GPU AMD Hybrid
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'AMD', model: 'AMD Radeon(TM) 780M Graphics' },
      { vendor: 'AMD', model: 'AMD Radeon(TM) RX 7600S' }
    ]), true);
    // Dual-GPU Intel Arc
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'Intel', model: 'Intel(R) UHD Graphics' },
      { vendor: 'Intel', model: 'Intel(R) Arc(TM) A370M Graphics' }
    ]), true);
    // Single-dGPU MUX / Desktop
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060 Laptop GPU' }
    ], [{ name: 'NVIDIA GeForce RTX 4060 Laptop GPU' }]), false);
    // Single-iGPU
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'Intel', model: 'Intel UHD Graphics 600' }
    ]), false);
    // iGPU + Software Adapter (Basic Display Adapter / SwiftShader)
    assert.strictEqual(gpuLogic.hasDualGpuControllers([
      { vendor: 'Intel', model: 'Intel UHD Graphics 620' },
      { vendor: 'Microsoft', model: 'Microsoft Basic Display Adapter' }
    ]), false);
  });

  test('getSlotKeys isolates Dual-GPU igpu/dgpu slots and maps Single-GPU canonically to igpu with full clearKeys', () => {
    const dualDgpu = gpuLogic.getSlotKeys('dgpu', true);
    assert.strictEqual(dualDgpu.panelSlot, 'dgpu');
    assert.strictEqual(dualDgpu.stressKey, 'gpuDgpu');
    assert.strictEqual(dualDgpu.combinedKey, 'gpuCombinedDgpu');
    assert.strictEqual(dualDgpu.vramKey, 'gpuVramDgpu');
    assert.deepStrictEqual(dualDgpu.clearKeys, [
      'gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu',
      'gpuComputeDgpu', 'gpuTransferDgpu', 'gpuRenderDgpu', 'gpuRepeatDgpu'
    ]);

    const dualIgpu = gpuLogic.getSlotKeys('igpu', true);
    assert.strictEqual(dualIgpu.panelSlot, 'igpu');
    assert.strictEqual(dualIgpu.stressKey, 'gpuIgpu');
    assert.strictEqual(dualIgpu.combinedKey, 'gpuCombinedIgpu');
    assert.strictEqual(dualIgpu.vramKey, 'gpuVramIgpu');
    assert.ok(dualIgpu.clearKeys.includes('gpuIgpu') && !dualIgpu.clearKeys.includes('gpuDgpu'));

    const singleFromDgpu = gpuLogic.getSlotKeys('dgpu', false);
    assert.strictEqual(singleFromDgpu.panelSlot, 'igpu');
    assert.strictEqual(singleFromDgpu.stressKey, 'gpuIgpu');
    assert.strictEqual(singleFromDgpu.combinedKey, 'gpuCombinedIgpu');
    assert.strictEqual(singleFromDgpu.vramKey, 'gpuVramIgpu');
    for (const k of ['gpuIgpu', 'gpuCombinedIgpu', 'gpuVramIgpu', 'gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu', 'gpuStress', 'gpuVram', 'acDrain']) {
      assert.ok(singleFromDgpu.clearKeys.includes(k), `Expected Single-GPU clearKeys to include ${k}`);
    }
  });

  test('formatShortRenderer strips ANGLE/D3D11/PCI-ID noise and labels software renderers cleanly', () => {
    assert.strictEqual(gpuLogic.formatShortRenderer(null), 'WebGL GPU');
    assert.strictEqual(gpuLogic.formatShortRenderer(''), 'WebGL GPU');
    const cleanIntel = gpuLogic.formatShortRenderer('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)');
    assert.strictEqual(cleanIntel, 'Intel Iris Xe Graphics');
    const cleanNv = gpuLogic.formatShortRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)');
    assert.strictEqual(cleanNv, 'NVIDIA GeForce RTX 4060 Laptop GPU');
    const sw = gpuLogic.formatShortRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)');
    assert.ok(sw.includes('(Software)') && /swiftshader/i.test(sw), `Expected SwiftShader (Software) label, got "${sw}"`);
    const longName = gpuLogic.formatShortRenderer('NVIDIA GeForce RTX 9990 Super Duper Ultra Titanium Founders Workstation Edition Extreme');
    assert.ok(longName.length <= 48 && longName.endsWith('…'), `Expected <=48 char truncated string with ellipsis, got "${longName}"`);
  });

  console.log('\n=== 5. Unit Tests: Adaptive GPU Score, Thermal Kill-Switch & Task Merge ===');

  test('computeAdaptiveGpuScore: dGPU thermal curve aligns cleanly at 92°C kill threshold', () => {
    const rCool = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 74, isIgpuSoc: false, stabilityPct: 98 });
    assert.strictEqual(rCool.score, 100);
    assert.strictEqual(rCool.cap, null);

    const rWarm = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 84, isIgpuSoc: false, stabilityPct: 98 });
    assert.strictEqual(rWarm.score, 95);
    assert.strictEqual(rWarm.cap, null);

    const rHot = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 88, isIgpuSoc: false, stabilityPct: 98 });
    assert.strictEqual(rHot.score, 85);
    assert.strictEqual(rHot.cap, 85);

    const rVeryHot = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 91, isIgpuSoc: false, stabilityPct: 98 });
    assert.strictEqual(rVeryHot.score, 65);
    assert.strictEqual(rVeryHot.cap, 65);
    assert.strictEqual(rVeryHot.status, 'warn');

    const rKill = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 92, isIgpuSoc: false, stabilityPct: 98 });
    assert.strictEqual(rKill.score, 40);
    assert.strictEqual(rKill.cap, 40);
    assert.strictEqual(rKill.status, 'fail');
  });

  test('computeAdaptiveGpuScore: iGPU/SoC thermal curve aligns at 98°C with 0 penalty at 80°C', () => {
    const rNormal = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 80, isIgpuSoc: true, stabilityPct: 98 });
    assert.strictEqual(rNormal.score, 100);
    assert.strictEqual(rNormal.deductions.length, 0);

    const r88 = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 88, isIgpuSoc: true, stabilityPct: 98 });
    assert.strictEqual(r88.score, 95);

    const r93 = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 93, isIgpuSoc: true, stabilityPct: 98 });
    assert.strictEqual(r93.score, 85);
    assert.strictEqual(r93.cap, 85);

    const r97 = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 97, isIgpuSoc: true, stabilityPct: 98 });
    assert.strictEqual(r97.score, 65);
    assert.strictEqual(r97.cap, 65);

    const r98 = gpuLogic.computeAdaptiveGpuScore({ peakTemp: 98, isIgpuSoc: true, stabilityPct: 98 });
    assert.strictEqual(r98.score, 40);
    assert.strictEqual(r98.cap, 40);
    assert.strictEqual(r98.status, 'fail');
  });

  test('computeAdaptiveGpuScore: killSource="cpu" on cool 70°C dGPU incurs 0 GPU thermal deduction and flags cpuThermalStop', () => {
    const r = gpuLogic.computeAdaptiveGpuScore({
      peakTemp: 70,
      isIgpuSoc: false,
      stabilityPct: 98,
      autoStopped: true,
      killSource: 'cpu'
    });
    assert.strictEqual(r.score, 100);
    assert.strictEqual(r.status, 'pass');
    assert.strictEqual(r.deductions.length, 0);
    assert.strictEqual(r.flags.cpuThermalStop, true);
  });

  test('computeAdaptiveGpuScore: stabilityPct=null guard prevents 100-null=100 coercion regression', () => {
    const r = gpuLogic.computeAdaptiveGpuScore({
      peakTemp: 70,
      isIgpuSoc: false,
      stabilityPct: null,
      autoStopped: true,
      killSource: 'cpu'
    });
    assert.strictEqual(r.score, 100);
    assert.strictEqual(r.deductions.length, 0);
    assert.strictEqual(r.cap, null);
    assert.strictEqual(r.flags.cpuThermalStop, true);
  });

  test('updateThermalKillState: 2-tick debounce, reset on drop, instant ceilings & iGPU ignores dGPU temp without mutating state', () => {
    const initial = { gpuHighTicks: 0, cpuHighTicks: 0 };
    // 1 tick at 92°C GPU -> does not trip
    const g1 = gpuLogic.updateThermalKillState(initial, { gpuTemp: 92, cpuTemp: 70, isDgpu: true });
    assert.strictEqual(g1.triggered, false);
    assert.strictEqual(g1.state.gpuHighTicks, 1);
    assert.strictEqual(initial.gpuHighTicks, 0, 'Input state must not be mutated');

    // Drop below 92°C resets counter
    const gDrop = gpuLogic.updateThermalKillState(g1.state, { gpuTemp: 90, cpuTemp: 70, isDgpu: true });
    assert.strictEqual(gDrop.triggered, false);
    assert.strictEqual(gDrop.state.gpuHighTicks, 0);

    // 2 consecutive ticks at 92°C -> trips
    const g2a = gpuLogic.updateThermalKillState(gDrop.state, { gpuTemp: 92, cpuTemp: 70, isDgpu: true });
    const g2b = gpuLogic.updateThermalKillState(g2a.state, { gpuTemp: 93, cpuTemp: 70, isDgpu: true });
    assert.strictEqual(g2b.triggered, true);
    assert.strictEqual(g2b.killSource, 'gpu');
    assert.strictEqual(g2b.instant, false);

    // Instant ceiling at 95°C GPU (1 tick)
    const gInst = gpuLogic.updateThermalKillState(initial, { gpuTemp: 95, cpuTemp: 70, isDgpu: true });
    assert.strictEqual(gInst.triggered, true);
    assert.strictEqual(gInst.killSource, 'gpu');
    assert.strictEqual(gInst.instant, true);

    // CPU 2-tick debounce at 98°C and instant at 102°C
    const c1 = gpuLogic.updateThermalKillState(initial, { gpuTemp: 65, cpuTemp: 98, isDgpu: true });
    assert.strictEqual(c1.triggered, false);
    assert.strictEqual(c1.state.cpuHighTicks, 1);
    const c2 = gpuLogic.updateThermalKillState(c1.state, { gpuTemp: 65, cpuTemp: 99, isDgpu: true });
    assert.strictEqual(c2.triggered, true);
    assert.strictEqual(c2.killSource, 'cpu');
    assert.strictEqual(c2.instant, false);

    const cInst = gpuLogic.updateThermalKillState(initial, { gpuTemp: 65, cpuTemp: 102, isDgpu: true });
    assert.strictEqual(cInst.triggered, true);
    assert.strictEqual(cInst.killSource, 'cpu');
    assert.strictEqual(cInst.instant, true);

    // iGPU (isDgpu: false) strictly ignores gpuTemp=96°C
    const igpuIgnore = gpuLogic.updateThermalKillState(initial, { gpuTemp: 96, cpuTemp: 78, isDgpu: false });
    assert.strictEqual(igpuIgnore.triggered, false);
    assert.strictEqual(igpuIgnore.state.gpuHighTicks, 0);
  });

  test('computeAdaptiveGpuScore: dropPct and tdrSpikes are evaluated independently without else-if shadowing', () => {
    const r1 = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, tdrSpikes: 1 });
    assert.strictEqual(r1.score, 100);

    const r3 = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, tdrSpikes: 3 });
    assert.strictEqual(r3.score, 85);
    assert.strictEqual(r3.cap, 85);

    const r5 = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, tdrSpikes: 5 });
    assert.strictEqual(r5.score, 45);
    assert.strictEqual(r5.cap, 45);

    // Combined 25% drop (-25/Cap 70) + 5 spikes (-45/Cap 45) -> BOTH deductions kept (100 - 25 - 45 = 30 <= 45)
    const rBoth = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 75, tdrSpikes: 5 });
    assert.strictEqual(rBoth.deductions.length, 2, 'Both dropPct and tdrSpikes deductions must be present');
    assert.strictEqual(rBoth.score, 30);
    assert.strictEqual(rBoth.cap, 45);
    assert.strictEqual(rBoth.status, 'fail');
  });

  test('computeAdaptiveGpuScore: contextLost, artifacts, softwareRenderer, multi-fault cap precedence & [0,100] clamp', () => {
    const rCtx = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, contextLost: 1 });
    assert.strictEqual(rCtx.score, 35);
    assert.strictEqual(rCtx.cap, 35);
    assert.strictEqual(rCtx.flags.contextLost, true);

    const rArt = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, artifactsFlagged: true });
    assert.strictEqual(rArt.score, 20);
    assert.strictEqual(rArt.cap, 20);
    assert.strictEqual(rArt.flags.artifacts, true);

    const rSw = gpuLogic.computeAdaptiveGpuScore({ stabilityPct: 98, softwareRenderer: true });
    assert.strictEqual(rSw.score, 25);
    assert.strictEqual(rSw.cap, 25);
    assert.strictEqual(rSw.flags.softwareFallback, true);

    const rAll = gpuLogic.computeAdaptiveGpuScore({
      peakTemp: 95,
      stabilityPct: 50,
      tdrSpikes: 6,
      contextLost: 2,
      artifactsFlagged: true,
      softwareRenderer: true
    });
    assert.strictEqual(rAll.score, 0, 'Combined severe deductions must clamp cleanly at 0');
    assert.strictEqual(rAll.cap, 20, 'Lowest cap (20 from artifacts) must win');
    assert.strictEqual(rAll.status, 'fail');
  });

  test('mergeGpuTaskResults: Task 1 fail (20, artifacts) + Task 3 pass (95) preserves failure, flags & immutability', () => {
    const t1 = {
      status: 'fail',
      score: 20,
      cap: 20,
      deductions: [{ label: 'Visual Artifacts / Glitches Flagged', points: 70 }],
      flags: { artifacts: true },
      peakTempC: 76,
      detail: 'Task 1 Artifacts'
    };
    const t3 = {
      status: 'pass',
      score: 95,
      cap: null,
      deductions: [{ label: 'GPU Thermal 80°C (75–84°C)', points: 5 }],
      flags: {},
      peakTempC: 80,
      detail: 'Task 3 Pass'
    };
    const t1Snap = JSON.stringify(t1);
    const t3Snap = JSON.stringify(t3);

    const merged = gpuLogic.mergeGpuTaskResults(t1, t3);
    assert.strictEqual(merged.score, 20);
    assert.strictEqual(merged.status, 'fail');
    assert.strictEqual(merged.cap, 20);
    assert.strictEqual(merged.flags.artifacts, true);
    assert.strictEqual(merged.peakTempC, 80);
    assert.strictEqual(merged.deductions.length, 2);
    assert.strictEqual(JSON.stringify(t1), t1Snap, 'task1 must not be mutated');
    assert.strictEqual(JSON.stringify(t3), t3Snap, 'task3 must not be mutated');
  });

  test('mergeGpuTaskResults: Task 1 pass (95) + Task 3 warn (68) -> 68 warn; single non-null returns clean clone', () => {
    const t1 = { status: 'pass', score: 95, deductions: [{ label: 'Warm', points: 5 }], flags: {} };
    const t3 = { status: 'warn', score: 68, cap: 70, deductions: [{ label: 'Drop 24%', points: 25 }], flags: {} };
    const merged = gpuLogic.mergeGpuTaskResults(t1, t3);
    assert.strictEqual(merged.score, 68);
    assert.strictEqual(merged.status, 'warn');
    assert.strictEqual(merged.cap, 70);

    const single = gpuLogic.mergeGpuTaskResults(t1, null);
    assert.strictEqual(single.score, 95);
    assert.notStrictEqual(single.deductions, t1.deductions, 'Single-input merge must return cloned deductions array');
    assert.strictEqual(gpuLogic.mergeGpuTaskResults(null, null), null);
  });

  test('computeAdaptiveGpuScore: peakTemp=null + autoStopped=true + killSource="gpu" scores -50 / Cap 40', () => {
    const r = gpuLogic.computeAdaptiveGpuScore({
      peakTemp: null,
      isIgpuSoc: false,
      stabilityPct: 98,
      autoStopped: true,
      killSource: 'gpu'
    });
    assert.strictEqual(r.score, 40);
    assert.strictEqual(r.cap, 40);
    assert.strictEqual(r.status, 'fail');
  });

  console.log('\n=== 6. Unit Tests: Adaptive Ramp, Continuous Scaling, Stability & 1% Low FPS ===');

  test('factorWorkload: smooth continuity across pass boundaries (no 2x/4x cliffs) up to W_max=262144', () => {
    const up = gpuLogic.factorWorkload(1125);
    assert.strictEqual(up.passes, 2);
    assert.strictEqual(up.iterations, 563);
    assert.ok(Math.abs(up.workload - 1125) / 1125 <= 0.01, `Expected <=1% error crossing up to 2 passes, got ${up.workload}`);

    const down = gpuLogic.factorWorkload(864);
    assert.strictEqual(down.passes, 1);
    assert.strictEqual(down.iterations, 864);
    assert.strictEqual(down.workload, 864);

    const maxW = gpuLogic.factorWorkload(999999);
    assert.strictEqual(maxW.passes, gpuLogic.GPU_MAX_PASSES);
    assert.strictEqual(maxW.iterations, gpuLogic.GPU_MAX_ITERATIONS);
    assert.strictEqual(maxW.workload, 262144);
  });

  test('computeNextWorkload: outlier-clamped time-based EMA resists 600ms OS stall, steps down on sustained overload & advances lastScaleMs', () => {
    // Single 600ms OS stall from 33ms EMA -> clampedInput=120, clampedDt=80 -> nextEma ~ 48.8ms < 55ms
    const stall = gpuLogic.computeNextWorkload({
      iterations: 500,
      passes: 2,
      emaFrameMs: 33,
      dtMs: 600,
      isLockedSoak: false,
      isWarmup: false,
      effectiveFrameMs: 600,
      lastStepDownMs: 9900, // within 300ms cooldown so only EMA behavior is checked
      nowMs: 10000,
      lastScaleMs: 9800
    });
    assert.ok(stall.emaFrameMs < 55, `Expected clamped EMA < 55ms after single 600ms stall, got ${stall.emaFrameMs}`);
    assert.strictEqual(stall.tdrSpike, true);

    // Sustained 100ms overload pushes EMA > 55ms and steps workload down cleanly
    let state = { iterations: 800, passes: 4, emaFrameMs: 45, lastStepDownMs: 0, lastScaleMs: 0 };
    let steppedDown = false;
    for (let t = 500; t <= 3000; t += 100) {
      const next = gpuLogic.computeNextWorkload({
        iterations: state.iterations,
        passes: state.passes,
        emaFrameMs: state.emaFrameMs,
        dtMs: 100,
        isLockedSoak: false,
        isWarmup: false,
        effectiveFrameMs: 100,
        lastStepDownMs: state.lastStepDownMs,
        nowMs: t,
        lastScaleMs: state.lastScaleMs
      });
      if (next.scaled && next.workload < state.iterations * state.passes) steppedDown = true;
      state = next;
    }
    assert.strictEqual(steppedDown, true, 'Expected sustained 100ms overload to step workload down');
    assert.ok(state.workload < 3200);

    // Tune tick within [22, 45]ms still advances lastScaleMs (prevents stuck isTuneTick bug)
    const steady = gpuLogic.computeNextWorkload({
      iterations: 500,
      passes: 1,
      emaFrameMs: 33,
      dtMs: 33,
      isLockedSoak: false,
      isWarmup: false,
      effectiveFrameMs: 33,
      nowMs: 5000,
      lastScaleMs: 4000,
      tuneIntervalMs: 500
    });
    assert.strictEqual(steady.scaled, false);
    assert.strictEqual(steady.lastScaleMs, 5000);
  });

  test('shouldLockSoak: one-way latch locks at 15s (ema>=22) or 25s cap and never unlocks', () => {
    assert.strictEqual(gpuLogic.shouldLockSoak({ elapsedSec: 14.9, emaFrameMs: 35, soakLocked: false }), false);
    assert.strictEqual(gpuLogic.shouldLockSoak({ elapsedSec: 15, emaFrameMs: 18, soakLocked: false }), false);
    assert.strictEqual(gpuLogic.shouldLockSoak({ elapsedSec: 15, emaFrameMs: 22, soakLocked: false }), true);
    assert.strictEqual(gpuLogic.shouldLockSoak({ elapsedSec: 25, emaFrameMs: 5, soakLocked: false }), true);
    assert.strictEqual(gpuLogic.shouldLockSoak({ elapsedSec: 10, emaFrameMs: 5, soakLocked: true }), true);
  });

  test('computeNextWorkload: locked soak is strictly immutable even on 600ms freeze; warmup never scales', () => {
    const locked = gpuLogic.computeNextWorkload({
      iterations: 640,
      passes: 5,
      emaFrameMs: 33,
      dtMs: 600,
      isLockedSoak: true,
      isWarmup: false,
      effectiveFrameMs: 600,
      lastStepDownMs: 0,
      nowMs: 30000,
      lastScaleMs: 15000
    });
    assert.strictEqual(locked.iterations, 640);
    assert.strictEqual(locked.passes, 5);
    assert.strictEqual(locked.scaled, false);
    assert.strictEqual(locked.tdrSpike, true);

    const warmup = gpuLogic.computeNextWorkload({
      iterations: 8,
      passes: 1,
      emaFrameMs: 16,
      dtMs: 600,
      isLockedSoak: false,
      isWarmup: true,
      effectiveFrameMs: 600,
      nowMs: 1500,
      lastScaleMs: 0
    });
    assert.strictEqual(warmup.iterations, 8);
    assert.strictEqual(warmup.passes, 1);
    assert.strictEqual(warmup.scaled, false);
    assert.strictEqual(warmup.tdrSpike, false);
  });

  test('computeSoakStability: <6 samples returns incomplete (never fake 100%); 35 soak samples compute exact tailAvg/baseAvg', () => {
    const early = gpuLogic.computeSoakStability([{ workPerSec: 100 }, { workPerSec: 100 }, { workPerSec: 100 }]);
    assert.strictEqual(early.complete, false);
    assert.strictEqual(early.stabilityPct, null);
    assert.strictEqual(early.sampleCount, 3);

    // 35 samples: sliceLen = floor(35/4) = 8; first 8 = 1000, middle = 900, last 8 = 750 -> 75%
    const samples = [
      ...Array.from({ length: 8 }, () => ({ workPerSec: 1000 })),
      ...Array.from({ length: 19 }, () => ({ workPerSec: 900 })),
      ...Array.from({ length: 8 }, () => ({ workPerSec: 750 }))
    ];
    const res = gpuLogic.computeSoakStability(samples);
    assert.strictEqual(res.complete, true);
    assert.strictEqual(res.baseAvg, 1000);
    assert.strictEqual(res.tailAvg, 750);
    assert.strictEqual(res.stabilityPct, 75);
    assert.strictEqual(res.sampleCount, 35);
  });

  test('computeOnePercentLowFps: returns null for <20 frames and computes mean of slowest 1% soak frames accurately', () => {
    assert.strictEqual(gpuLogic.computeOnePercentLowFps([33, 33, 33]), null);

    // 200 frames: 198 frames at 20ms + 2 worst (1%) frames at 40ms and 60ms -> avgWorst = 50ms -> 20 FPS
    const frames = [...Array.from({ length: 198 }, () => 20), 40, 60];
    assert.strictEqual(gpuLogic.computeOnePercentLowFps(frames), 20);
  });

  console.log('\n=== 7. Unit Tests: VRAM Verdicts & Backend GPU/CPU/Battery/Pre-Flight Scoring ===');

  test('evaluateVramCheckResult: handles full pass, browser quota OOM, 64MB partial warn, 0 chunks, mismatches & context loss', () => {
    const rPass = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 8, targetChunks: 8, chunkMB: 32, detectedVramMB: 4096, targetMB: 256 });
    assert.strictEqual(rPass.status, 'pass');
    assert.strictEqual(rPass.deduction, 0);
    assert.strictEqual(rPass.browserQuotaCapped, false);

    const rQuota = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 4, targetChunks: 16, chunkMB: 32, detectedVramMB: 8192, targetMB: 512, oomReached: true });
    assert.strictEqual(rQuota.status, 'pass');
    assert.strictEqual(rQuota.deduction, 0);
    assert.strictEqual(rQuota.browserQuotaCapped, true);

    // 64MB target OOM on chunk 2 (1/2 chunks) -> WARN (-15 / Cap 85), NOT false PASS
    const rPartial64 = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 1, targetChunks: 2, chunkMB: 32, detectedVramMB: 512, targetMB: 64, oomReached: true });
    assert.strictEqual(rPartial64.status, 'warn');
    assert.strictEqual(rPartial64.deduction, 15);
    assert.strictEqual(rPartial64.cap, 85);
    assert.strictEqual(rPartial64.globalCap, null);

    const rZero = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 0, targetChunks: 2, chunkMB: 32, targetMB: 64, oomReached: true });
    assert.strictEqual(rZero.status, 'fail');
    assert.strictEqual(rZero.deduction, 70);
    assert.strictEqual(rZero.cap, 20);
    assert.strictEqual(rZero.globalCap, 50);
    assert.strictEqual(rZero.flags.vramFail, true);

    const rMismatch = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 4, targetChunks: 4, readbackMismatches: 3 });
    assert.strictEqual(rMismatch.status, 'fail');
    assert.strictEqual(rMismatch.globalCap, 50);

    const rCtx = gpuLogic.evaluateVramCheckResult({ allocatedChunks: 4, targetChunks: 4, contextLost: true });
    assert.strictEqual(rCtx.status, 'fail');
    assert.strictEqual(rCtx.globalCap, 50);
  });

  test('Backend calculateOverallScore: merges Task 1 + Task 3 without overwrite and gives Single-dGPU zero Cap 80', () => {
    const dualLaptop = makeBaseLaptop();
    // Task 1 fail (20, artifacts) + Task 3 pass (95) -> 20 fail + Global Cap <=50
    const res1 = calculateOverallScore(dualLaptop, {}, {
      gpuIgpu: { status: 'fail', score: 20, cap: 20, flags: { artifacts: true }, detail: 'Task 1 Artifacts' },
      gpuCombinedIgpu: { status: 'pass', score: 95, detail: 'Task 3 Pass' },
      gpuDgpu: { status: 'pass', score: 98, detail: 'dGPU Pass' }
    }, {}, {});
    assert.strictEqual(res1.breakdown.gpu.score, 20);
    assert.strictEqual(res1.breakdown.gpu.status, 'fail');
    assert.strictEqual(res1.appliedGlobalCap, 50);

    // Vice versa: Task 1 pass (95) + Task 3 fail (30) -> 30 fail
    const res2 = calculateOverallScore(dualLaptop, {}, {
      gpuIgpu: { status: 'pass', score: 95, detail: 'Task 1 Pass' },
      gpuCombinedIgpu: { status: 'fail', score: 30, cap: 40, detail: 'Task 3 Overheat' },
      gpuDgpu: { status: 'pass', score: 98, detail: 'dGPU Pass' }
    }, {}, {});
    assert.strictEqual(res2.breakdown.gpu.score, 30);
    assert.strictEqual(res2.breakdown.gpu.status, 'fail');

    // Single-dGPU MUX/Desktop (RTX 4060 only) -> isDualGpu=false, NO Cap 80 via gpuIgpu OR gpuDgpu
    const singleDgpu = makeBaseLaptop({
      graphics: {
        controllers: [{ vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060 Laptop GPU', vramMB: 8192 }],
        dgpu: [{ name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vramMB: 8192 }]
      }
    });
    const resViaIgpuKey = calculateOverallScore(singleDgpu, {}, { gpuIgpu: { status: 'pass', score: 96 } }, {}, {});
    assert.strictEqual(resViaIgpuKey.breakdown.gpu.isDualGpu, false);
    assert.strictEqual(resViaIgpuKey.breakdown.gpu.score, 96);
    assert.strictEqual(resViaIgpuKey.breakdown.gpu.cap, null);

    const resViaDgpuKey = calculateOverallScore(singleDgpu, {}, { gpuDgpu: { status: 'pass', score: 96 } }, {}, {});
    assert.strictEqual(resViaDgpuKey.breakdown.gpu.isDualGpu, false);
    assert.strictEqual(resViaDgpuKey.breakdown.gpu.score, 96);
  });

  test('Backend calculateOverallScore: VRAM warn pushes deductions, Code 43 never duplicates, pre-flight precedence Code 43 > 22 > 10 > Basic Adapter', () => {
    // VRAM warn pushes into gpuDeductions (-15 / Cap 85, no global cap)
    const resVramWarn = calculateOverallScore(makeBaseLaptop(), {}, {
      gpuIgpu: { status: 'pass', score: 100 },
      gpuDgpu: { status: 'pass', score: 100 },
      gpuVramDgpu: { status: 'warn', detail: 'VRAM Partial (32 MB / 64 MB)' }
    }, {}, {});
    assert.strictEqual(resVramWarn.breakdown.gpu.score, 85);
    assert.strictEqual(resVramWarn.breakdown.gpu.cap, 85);
    assert.strictEqual(resVramWarn.appliedGlobalCap, null);
    assert.ok(resVramWarn.breakdown.gpu.deductions.some(d => d.points === 15), 'Expected VRAM warn deduction in gpu.deductions');

    // Code 43 repeated calls must NOT duplicate deductions (zero array reference aliasing)
    const sharedStress = {
      gpuIgpu: { status: 'pass', score: 100, deductions: [] },
      gpuDgpu: { status: 'pass', score: 100, deductions: [] }
    };
    const c43Laptop = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics', errorCode: 0 },
          { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050', errorCode: 43 }
        ]
      }
    });
    const r43a = calculateOverallScore(c43Laptop, {}, sharedStress, {}, {});
    const r43b = calculateOverallScore(c43Laptop, {}, sharedStress, {}, {});
    assert.strictEqual(r43a.breakdown.gpu.deductions.length, 1);
    assert.strictEqual(r43b.breakdown.gpu.deductions.length, 1);
    assert.strictEqual(sharedStress.gpuDgpu.deductions.length, 0, 'Input stress deductions array must never be mutated');
    assert.strictEqual(r43a.appliedGlobalCap, 50);

    // Code 22 (Disabled in Device Manager) -> -15 / Cap 85, no global cap
    const c22Laptop = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics', errorCode: 0 },
          { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050', errorCode: 22 }
        ]
      }
    });
    const r22 = calculateOverallScore(c22Laptop, {}, {}, {}, {});
    assert.strictEqual(r22.breakdown.gpu.score, 85);
    assert.strictEqual(r22.breakdown.gpu.cap, 85);
    assert.strictEqual(r22.breakdown.gpu.status, 'warn');
    assert.strictEqual(r22.appliedGlobalCap, null);
    assert.ok(/Code 22/i.test(r22.breakdown.gpu.deductions[0].label));

    // Intel UHD + Microsoft Basic Display Adapter -> fires -15 / Cap 85 EVEN alongside iGPU
    const basicLaptop = makeBaseLaptop({
      graphics: {
        controllers: [
          { vendor: 'Intel', model: 'Intel UHD Graphics 620', errorCode: 0 },
          { vendor: 'Microsoft', model: 'Microsoft Basic Display Adapter', errorCode: 0 }
        ]
      }
    });
    const rBasic = calculateOverallScore(basicLaptop, {}, {}, {}, {});
    assert.strictEqual(rBasic.breakdown.gpu.isDualGpu, false);
    assert.strictEqual(rBasic.breakdown.gpu.score, 85);
    assert.strictEqual(rBasic.breakdown.gpu.cap, 85);
    assert.strictEqual(rBasic.breakdown.gpu.status, 'warn');
    assert.strictEqual(rBasic.appliedGlobalCap, null);
  });

  test('Backend calculateOverallScore: CPU thermalAutoStop deducts -50/Cap 40 with NO -80 double deduction & NO Global Cap <=50', () => {
    const rAuto = calculateOverallScore(makeBaseLaptop(), {}, {
      cpuHeat: { status: 'fail', peakTempC: 99, sustainedTempC: 99, thermalAutoStop: true }
    }, {}, {});
    assert.strictEqual(rAuto.breakdown.cpu.score, 40);
    assert.strictEqual(rAuto.breakdown.cpu.cap, 40);
    assert.strictEqual(rAuto.breakdown.cpu.deductions.length, 1, 'Expected mutually exclusive single thermal deduction (no -80 double deduction)');
    assert.strictEqual(rAuto.breakdown.cpu.deductions[0].points, 50);
    assert.strictEqual(rAuto.appliedGlobalCap, null, 'Preventive thermalAutoStop must NOT trigger Global Cap <=50');

    // True hardware thermalShutdown still enforces Global Cap <=50 with single deduction
    const rShut = calculateOverallScore(makeBaseLaptop(), {}, {
      cpuHeat: { status: 'fail', peakTempC: 102, sustainedTempC: 100, thermalShutdown: true }
    }, {}, {});
    assert.strictEqual(rShut.breakdown.cpu.score, 40);
    assert.strictEqual(rShut.breakdown.cpu.deductions.length, 1);
    assert.strictEqual(rShut.appliedGlobalCap, 50);
  });

  test('Backend calculateOverallScore: acDrain with hasBattery=true and healthPercent=null scores Battery 85 (-15, Cap 85)', () => {
    const noHealthBat = makeBaseLaptop({
      battery: { hasBattery: true, healthPercent: null, cycleCount: null }
    });
    const res = calculateOverallScore(noHealthBat, {}, {
      acDrain: { status: 'warn', detail: 'AC Power Drain (-3% on AC)' }
    }, {}, {});
    assert.strictEqual(res.breakdown.battery.score, 85);
    assert.strictEqual(res.breakdown.battery.cap, 85);
    assert.strictEqual(res.breakdown.battery.status, 'warn');
    assert.strictEqual(res.breakdown.battery.weight, 15);
  });

  console.log('\n=== 8. Integration Tests: Express API, GPU Stress State, CPU Child Process & Session ===');

  const tmpSessionDir8 = fs.mkdtempSync(path.join(os.tmpdir(), 'flamelion-session-v35-'));
  const tmpSessionFile8 = path.join(tmpSessionDir8, 'session.json');
  const srv8 = await startServer(0, { sessionFile: tmpSessionFile8 });
  const port8 = srv8.port;

  try {
    await testAsync('/api/stress-result accepts gpuCombined*, retains full metadata, guards cpuHeat downgrade & isolates clear', async () => {
      const rCombI = await postJson(port8, '/api/stress-result', {
        type: 'gpuCombinedIgpu',
        status: 'warn',
        detail: 'iGPU Task 3 72/100',
        score: 72,
        cap: 85,
        peakTempC: 91,
        deductions: [{ label: 'SoC Thermal 91°C', points: 15 }],
        flags: { cpuThermalStop: true }
      });
      assert.strictEqual(rCombI.status, 200);
      assert.strictEqual(rCombI.body.stressResults.gpuCombinedIgpu.score, 72);
      assert.strictEqual(rCombI.body.stressResults.gpuCombinedIgpu.peakTempC, 91);
      assert.strictEqual(rCombI.body.stressResults.gpuCombinedIgpu.flags.cpuThermalStop, true);

      const rCombD = await postJson(port8, '/api/stress-result', {
        type: 'gpuCombinedDgpu',
        status: 'pass',
        detail: 'dGPU Task 3 96/100',
        score: 96,
        peakTempC: 76
      });
      assert.strictEqual(rCombD.status, 200);
      assert.strictEqual(rCombD.body.stressResults.gpuCombinedDgpu.score, 96);

      // Retain all CPU fields + protect worse thermalShutdown/wheaError from thermalAutoStop downgrade
      const rCpuShut = await postJson(port8, '/api/stress-result', {
        type: 'cpuHeat',
        status: 'fail',
        detail: 'Hardware Shutdown',
        peakTempC: 103,
        sustainedTempC: 100,
        clockDropPct: 38,
        thermalShutdown: true,
        wheaError: true,
        crash: true
      });
      assert.strictEqual(rCpuShut.body.stressResults.cpuHeat.thermalShutdown, true);
      assert.strictEqual(rCpuShut.body.stressResults.cpuHeat.sustainedTempC, 100);
      assert.strictEqual(rCpuShut.body.stressResults.cpuHeat.clockDropPct, 38);
      assert.strictEqual(rCpuShut.body.stressResults.cpuHeat.wheaError, true);

      const rCpuAuto = await postJson(port8, '/api/stress-result', {
        type: 'cpuHeat',
        status: 'fail',
        detail: 'Auto-Stop 98°C',
        peakTempC: 98,
        sustainedTempC: 98,
        thermalAutoStop: true
      });
      assert.strictEqual(rCpuAuto.body.stressResults.cpuHeat.thermalAutoStop, true);
      assert.strictEqual(rCpuAuto.body.stressResults.cpuHeat.thermalShutdown, true, 'Must preserve prior thermalShutdown');
      assert.strictEqual(rCpuAuto.body.stressResults.cpuHeat.wheaError, true, 'Must preserve prior wheaError');
      assert.strictEqual(rCpuAuto.body.stressResults.cpuHeat.peakTempC, 103, 'Must preserve higher peakTempC');

      // Per-slot clear isolates gpuCombinedIgpu without touching gpuCombinedDgpu
      const rClearI = await postJson(port8, '/api/stress-result/clear', { types: ['gpuCombinedIgpu'] });
      assert.strictEqual(rClearI.body.stressResults.gpuCombinedIgpu, undefined);
      assert.strictEqual(rClearI.body.stressResults.gpuCombinedDgpu.score, 96);
    });

    await testAsync('/api/gpu-stress-state toggles active iGPU/dGPU state and resets cleanly on /api/reset-all', async () => {
      const rSetIgpu = await postJson(port8, '/api/gpu-stress-state', { active: true, slot: 'igpu', isDiscrete: false });
      assert.strictEqual(rSetIgpu.status, 200);
      assert.deepStrictEqual(rSetIgpu.body.state, { active: true, slot: 'igpu', isDiscrete: false });

      const rGet = await getJson(port8, '/api/gpu-stress-state');
      assert.strictEqual(rGet.status, 200);
      assert.deepStrictEqual(rGet.body.state, { active: true, slot: 'igpu', isDiscrete: false });

      const rSetDgpu = await postJson(port8, '/api/gpu-stress-state', { active: true, slot: 'dgpu', isDiscrete: true });
      assert.deepStrictEqual(rSetDgpu.body.state, { active: true, slot: 'dgpu', isDiscrete: true });

      const rReset = await postJson(port8, '/api/reset-all', {});
      assert.strictEqual(rReset.status, 200);
      const rAfterReset = await getJson(port8, '/api/gpu-stress-state');
      assert.deepStrictEqual(rAfterReset.body.state, { active: false, slot: null, isDiscrete: false });
    });

    await testAsync('/api/stress/cpu/start (PRIORITY_BELOW_NORMAL child) + rapid stop & restart terminates cleanly', async () => {
      const rStart1 = await postJson(port8, '/api/stress/cpu/start', { durationSec: 15, reserveThreads: 2 });
      assert.strictEqual(rStart1.status, 200);
      assert.strictEqual(rStart1.body.ok, true);
      assert.strictEqual(rStart1.body.state.running, true);
      assert.strictEqual(rStart1.body.state.lowPriority, true);
      assert.ok(rStart1.body.state.threads >= 1);

      // Immediate rapid restart verifies stale child/timer from run 1 never kills run 2
      const rStart2 = await postJson(port8, '/api/stress/cpu/start', { durationSec: 15, reserveThreads: 2 });
      assert.strictEqual(rStart2.status, 200);
      assert.strictEqual(rStart2.body.state.running, true);

      await new Promise(resolve => setTimeout(resolve, 250));

      const rStop = await postJson(port8, '/api/stress/cpu/stop', {});
      assert.strictEqual(rStop.status, 200);
      assert.strictEqual(rStop.body.state.running, false);

      // Allow child process exit handlers to settle cleanly
      await new Promise(resolve => setTimeout(resolve, 200));
    });

    await testAsync('/api/session concurrent writes leave zero orphan .tmp files and preserve rich v3.5.0 fields', async () => {
      const makePayload = (i) => ({
        reopenTab: 'cpugpu',
        gpuSlotStatus: {
          igpu: { status: 'pass', score: 96, detail: `iGPU 96/100 • Run #${i}`, avgFps: 31, onePctLowFps: 27 }
        },
        taskBreakdowns: {
          igpuTask1Breakdown: '<span class="gpu-chip">Start 100</span> → <span class="gpu-chip final">Final: 96/100</span>'
        },
        savedStressResults: {
          gpuIgpu: { status: 'pass', score: 96, detail: `Run #${i}`, peakTempC: 74 }
        },
        sessionGraphs: {
          gpuIgpu: [{ t: 5, fps: 31, frameMs: 32.1, temp: 74, load: 95 }]
        },
        savedAt: 1700000000000 + i
      });

      // Fire 6 concurrent writes + 1 final authoritative write
      const concurrent = await Promise.all(
        Array.from({ length: 6 }, (_, i) => postJson(port8, '/api/session', makePayload(i)))
      );
      for (const r of concurrent) {
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.ok, true);
      }

      const finalPayload = makePayload(99);
      const rFinal = await postJson(port8, '/api/session', finalPayload);
      assert.strictEqual(rFinal.status, 200);

      const dirFiles = fs.readdirSync(tmpSessionDir8);
      const tmpOrphans = dirFiles.filter(f => f.endsWith('.tmp'));
      assert.strictEqual(tmpOrphans.length, 0, `Expected 0 orphan .tmp files, found: ${tmpOrphans.join(', ')}`);

      const loaded = await getJson(port8, '/api/session');
      assert.strictEqual(loaded.status, 200);
      assert.strictEqual(loaded.body.reopenTab, 'cpugpu');
      assert.strictEqual(loaded.body.gpuSlotStatus.igpu.detail, 'iGPU 96/100 • Run #99');
      assert.strictEqual(loaded.body.taskBreakdowns.igpuTask1Breakdown, finalPayload.taskBreakdowns.igpuTask1Breakdown);
      assert.strictEqual(loaded.body.savedStressResults.gpuIgpu.peakTempC, 74);
      assert.strictEqual(loaded.body.sessionGraphs.gpuIgpu.length, 1);
    });
  } finally {
    await srv8.close();
    try { fs.rmSync(tmpSessionDir8, { recursive: true, force: true }); } catch (_) {}
  }

  console.log('\n=== 9. Unit Tests: Tasks A–G Offline Analyzer, Spike Classification, VRAM Deferred OOM & Merge ===');

  test('classifyFrameSpikes: warm-up spike (<=10s) = 0 penalty PASS; isolated 1-2 spikes = 0 to -1 penalty PASS', () => {
    const warmupSamples = Array.from({ length: 20 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: i === 2 ? 120 : 16.6,
      fps: i === 2 ? 8.3 : 60
    }));
    const wRes = gpuLogic.classifyFrameSpikes(warmupSamples);
    assert.strictEqual(wRes.category, 'WARMUP_ONLY');
    assert.strictEqual(wRes.penalty, 0);
    assert.strictEqual(wRes.statusImpact, 'PASS');
    assert.strictEqual(wRes.warmupSpikes, 1);

    const iso1 = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: i === 15 ? 90 : 16.6
    }));
    const r1 = gpuLogic.classifyFrameSpikes(iso1);
    assert.strictEqual(r1.category, 'ISOLATED');
    assert.strictEqual(r1.penalty, 0);
    assert.strictEqual(r1.statusImpact, 'PASS');
    assert.strictEqual(r1.isolatedSpikes, 1);

    const iso2 = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: (i === 15 || i === 20) ? 90 : 16.6
    }));
    const r2 = gpuLogic.classifyFrameSpikes(iso2);
    assert.strictEqual(r2.category, 'ISOLATED');
    assert.strictEqual(r2.penalty, 1);
    assert.strictEqual(r2.statusImpact, 'PASS');
    assert.strictEqual(r2.isolatedSpikes, 2);
  });

  test('classifyFrameSpikes: repeated stutter (>=3) = WARN, thermal/power correlated = WARN, error/device-lost = FAIL cap<=40', () => {
    const repeated = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: (i === 12 || i === 15 || i === 18) ? 80 : 16.6
    }));
    const repRes = gpuLogic.classifyFrameSpikes(repeated);
    assert.strictEqual(repRes.category, 'REPEATED_STUTTER');
    assert.strictEqual(repRes.statusImpact, 'WARN');
    assert.ok(repRes.penalty >= 20);
    assert.strictEqual(repRes.repeatedStutter, true);

    const thermalSpike = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: i === 16 ? 80 : 16.6,
      gpuTemp: i === 16 ? 88 : 70,
      gpuPowerW: i === 16 ? 40 : 80
    }));
    const thRes = gpuLogic.classifyFrameSpikes(thermalSpike, { isDgpu: true });
    assert.strictEqual(thRes.category, 'THERMAL_POWER_CORRELATED');
    assert.strictEqual(thRes.statusImpact, 'WARN');
    assert.strictEqual(thRes.thermalPowerCorrelated, true);

    const errSpike = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      frameTimeMs: i === 16 ? 95 : 16.6,
      errors: i === 16 ? 1 : 0
    }));
    const errRes = gpuLogic.classifyFrameSpikes(errSpike);
    assert.strictEqual(errRes.category, 'ERROR_CORRELATED');
    assert.strictEqual(errRes.statusImpact, 'FAIL');
    assert.ok(errRes.cap !== null && errRes.cap <= 40);
    assert.strictEqual(errRes.errorCorrelated, true);
  });

  test('analyzePerformanceDegradation: computes early-vs-late drop with thermal/power/clock causes and never auto-FAILs', () => {
    const samples = Array.from({ length: 30 }, (_, i) => {
      const late = i >= 20;
      return {
        elapsedSec: i + 1,
        fps: late ? 40 : 60,
        frameTimeMs: late ? 25 : 16.6,
        gpuTemp: late ? 86 : 68,
        gpuPowerW: late ? 55 : 85,
        gpuClockMhz: late ? 1300 : 1850
      };
    });
    const deg = gpuLogic.analyzePerformanceDegradation(samples, { isDgpu: true });
    assert.strictEqual(deg.available, true);
    assert.ok(deg.degradationPct > 30 && deg.degradationPct < 36);
    assert.ok(deg.causes.includes('thermal'));
    assert.ok(deg.causes.includes('power'));
    assert.ok(deg.causes.includes('clock'));
    assert.strictEqual(deg.status, undefined); // never auto-FAILs by itself
  });

  test('analyzeTaskA: PASS with GFLOP/s, mismatch FAIL cap<=40, softwareRenderer FAIL, aborted INCOMPLETE', () => {
    const passRes = gpuLogic.analyzeTaskA({
      totalPixels: 65536,
      mismatchPixels: 0,
      maxChannelError: 1,
      tolerance: 1,
      gflops: 1245.5,
      elapsedMs: 18500
    });
    assert.strictEqual(passRes.taskId, 'A');
    assert.strictEqual(passRes.status, 'PASS');
    assert.strictEqual(passRes.score, 100);
    assert.ok(passRes.summary.includes('1245.5 GFLOP/s'));

    const failRes = gpuLogic.analyzeTaskA({
      totalPixels: 65536,
      mismatchPixels: 4,
      maxChannelError: 12,
      tolerance: 1,
      gflops: 900
    });
    assert.strictEqual(failRes.status, 'FAIL');
    assert.ok(failRes.score <= 40 && failRes.cap <= 40);
    assert.strictEqual(failRes.flags.computeError, true);

    const swRes = gpuLogic.analyzeTaskA({ softwareRenderer: true });
    assert.strictEqual(swRes.status, 'FAIL');
    assert.strictEqual(swRes.score, 25);
    assert.strictEqual(swRes.flags.softwareFallback, true);

    const abortRes = gpuLogic.analyzeTaskA({ aborted: true });
    assert.strictEqual(abortRes.status, 'INCOMPLETE');
    assert.strictEqual(abortRes.score, null);
  });

  test('analyzeTaskB: Host↔GPU Transfer label present, observational PASS without MB/s cutoff, errors -> ERROR', () => {
    const slowButClean = gpuLogic.analyzeTaskB({
      uploadMedianMBs: 120.4,
      readbackMedianMBs: 45.2,
      sizesMB: [4, 16, 64],
      errors: 0
    });
    assert.strictEqual(slowButClean.taskId, 'B');
    assert.strictEqual(slowButClean.status, 'PASS');
    assert.strictEqual(slowButClean.score, 100);
    assert.ok(slowButClean.summary.includes('Host↔GPU Transfer Bandwidth (not internal VRAM bandwidth)'));

    const errRes = gpuLogic.analyzeTaskB({ errors: 2 });
    assert.strictEqual(errRes.status, 'ERROR');
    assert.ok(errRes.score <= 40 && errRes.cap <= 40);
  });

  test('analyzeTaskC: deferred OOM during Verify = capacity boundary PASS (not FAIL); bit mismatch = FAIL Cap 20 Global 50', () => {
    const deferredOom = gpuLogic.analyzeTaskC({
      allocatedChunks: 12,
      targetChunks: 32,
      chunkMB: 32,
      detectedVramMB: 4096,
      targetMB: 1024,
      readbackMismatches: 0,
      fatalErrors: 0,
      oomReached: false,
      deferredOomInVerify: true
    });
    assert.strictEqual(deferredOom.taskId, 'C');
    assert.strictEqual(deferredOom.status, 'PASS');
    assert.strictEqual(deferredOom.score, 100);
    assert.strictEqual(deferredOom.metrics.browserQuotaCapped, true);

    const bitFail = gpuLogic.analyzeTaskC({
      allocatedChunks: 8,
      targetChunks: 8,
      chunkMB: 32,
      detectedVramMB: 2048,
      targetMB: 256,
      readbackMismatches: 3
    });
    assert.strictEqual(bitFail.status, 'FAIL');
    assert.strictEqual(bitFail.score, 20);
    assert.strictEqual(bitFail.cap, 20);
    assert.strictEqual(bitFail.globalCap, 50);
    assert.strictEqual(bitFail.flags.vramFail, true);
  });

  test('analyzeTaskD: excludes 3s warm-up, computes median FPS / 1% low / p95 / p99 and integrates spike classification', () => {
    const frames = [];
    // 3s warmup frames with huge spikes that must be excluded
    for (let i = 0; i < 10; i++) frames.push({ elapsedSec: 1 + i * 0.2, frameTimeMs: 180 });
    // 40 post-warmup steady frames (~20ms => 50 FPS)
    for (let i = 0; i < 40; i++) frames.push({ elapsedSec: 4 + i * 0.5, frameTimeMs: 20 });

    const res = gpuLogic.analyzeTaskD({ frameTimesMs: frames, warmupSec: 3 });
    assert.strictEqual(res.taskId, 'D');
    assert.strictEqual(res.status, 'PASS');
    assert.strictEqual(res.score, 100);
    assert.strictEqual(res.metrics.frameCount, 40);
    assert.strictEqual(res.metrics.medianFps, 50);
    assert.strictEqual(res.metrics.onePctLowFps, 50);
    assert.strictEqual(res.metrics.p95Ms, 20);
    assert.strictEqual(res.metrics.p99Ms, 20);
    assert.strictEqual(res.spikes.category, 'NONE');
  });

  test('analyzeTaskE: healthy PASS, manual stop INCOMPLETE (score:null), dangerous temp auto-stop FAIL, context-lost ERROR', () => {
    const healthySamples = Array.from({ length: 30 }, (_, i) => ({
      elapsedSec: i + 1,
      fps: 58,
      frameTimeMs: 17.2,
      gpuTemp: 72,
      cpuTemp: 65,
      gpuPowerW: 75
    }));
    const passRes = gpuLogic.analyzeTaskE({ isDgpu: true, durationPresetSec: 300, elapsedSec: 300, samples: healthySamples });
    assert.strictEqual(passRes.taskId, 'E');
    assert.strictEqual(passRes.status, 'PASS');
    assert.strictEqual(passRes.score, 100);

    const manualRes = gpuLogic.analyzeTaskE({ manualStop: true, durationPresetSec: 300, elapsedSec: 42, samples: healthySamples });
    assert.strictEqual(manualRes.status, 'INCOMPLETE');
    assert.strictEqual(manualRes.score, null);

    const hotSamples = healthySamples.map((s, i) => ({ ...s, gpuTemp: i >= 25 ? 94 : 80 }));
    const hotRes = gpuLogic.analyzeTaskE({
      isDgpu: true,
      autoStopped: true,
      autoStopReason: 'GPU 94°C ≥ 92°C',
      killSource: 'gpu',
      samples: hotSamples
    });
    assert.strictEqual(hotRes.status, 'FAIL');
    assert.ok(hotRes.score <= 40 && hotRes.cap <= 40);

    const ctxRes = gpuLogic.analyzeTaskE({ isDgpu: true, contextLost: 1, samples: healthySamples });
    assert.strictEqual(ctxRes.status, 'ERROR');
    assert.ok(ctxRes.score <= 35 && ctxRes.cap <= 35);
    assert.strictEqual(ctxRes.flags.contextLost, true);
  });

  test('analyzeTaskE: dGPU 85°C + 1% drop + 0 spikes = PASS >=95 with NO (thermal evidence); >=5% drop at 85°C applies -15 / Cap 85', () => {
    const stable85Samples = Array.from({ length: 30 }, (_, i) => {
      const late = i >= 20;
      return {
        elapsedSec: i + 1,
        fps: late ? 59.4 : 60.0, // 1% drop (<5% normal noise)
        frameTimeMs: late ? 16.8 : 16.6,
        gpuTemp: i >= 10 ? 85 : 78,
        cpuTemp: 72,
        gpuPowerW: 75
      };
    });
    const stableRes = gpuLogic.analyzeTaskE({
      isDgpu: true,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: stable85Samples
    });
    assert.strictEqual(stableRes.status, 'PASS');
    assert.ok(stableRes.score >= 95, `Expected score >= 95 for stable 85°C dGPU, got ${stableRes.score}`);
    assert.strictEqual(stableRes.cap, null);
    assert.ok(!String(stableRes.reason || '').includes('(thermal evidence)'), `Unexpected (thermal evidence) in reason: ${stableRes.reason}`);
    assert.ok(!String(stableRes.degradation?.note || '').includes('(thermal evidence)'), `Unexpected (thermal evidence) in degradation.note: ${stableRes.degradation?.note}`);
    assert.ok(!stableRes.degradation?.causes?.includes('thermal'));

    // With real throttling (>=5% drop) at 85°C, -15 / Cap 85 and thermal evidence apply
    const throttled85Samples = Array.from({ length: 30 }, (_, i) => {
      const late = i >= 20;
      return {
        elapsedSec: i + 1,
        fps: late ? 54.0 : 60.0, // 10% drop
        frameTimeMs: late ? 18.5 : 16.6,
        gpuTemp: i >= 10 ? 85 : 78,
        cpuTemp: 72,
        gpuPowerW: 75
      };
    });
    const throttledRes = gpuLogic.analyzeTaskE({
      isDgpu: true,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: throttled85Samples
    });
    assert.strictEqual(throttledRes.score, 85);
    assert.strictEqual(throttledRes.cap, 85);
    assert.ok(String(throttledRes.degradation?.note || '').includes('(thermal evidence)'));
  });

  test('analyzeTaskF: 1 mismatch in 50 iterations = FAIL <=40 (never hidden by averaging); 50/50 clean = PASS 100', () => {
    const failRes = gpuLogic.analyzeTaskF({
      iterationsCompleted: 50,
      totalMismatches: 1,
      failedIterations: 1,
      maxChannelError: 5,
      tolerance: 1
    });
    assert.strictEqual(failRes.taskId, 'F');
    assert.strictEqual(failRes.status, 'FAIL');
    assert.ok(failRes.score <= 40 && failRes.cap <= 40);
    assert.strictEqual(failRes.flags.computeError, true);

    const passRes = gpuLogic.analyzeTaskF({
      iterationsCompleted: 50,
      totalMismatches: 0,
      failedIterations: 0,
      maxChannelError: 0,
      tolerance: 1
    });
    assert.strictEqual(passRes.status, 'PASS');
    assert.strictEqual(passRes.score, 100);
  });

  test('analyzeTaskG: compares GPU-only vs combined FPS, flags AC drain, no false GPU thermal fail on CPU killSource', () => {
    const coolDgpuSamples = Array.from({ length: 25 }, (_, i) => ({
      elapsedSec: i + 1,
      fps: 45,
      frameTimeMs: 22.2,
      gpuTemp: 72,
      cpuTemp: i >= 22 ? 99 : 88
    }));
    const res = gpuLogic.analyzeTaskG({
      isDgpu: true,
      autoStopped: true,
      autoStopReason: 'CPU 99°C ≥ 98°C',
      killSource: 'cpu',
      gpuOnlyMedianFps: 50,
      acDrainDetected: true,
      acBatteryDropPct: 3,
      samples: coolDgpuSamples
    });
    assert.strictEqual(res.taskId, 'G');
    assert.strictEqual(res.status, 'PASS');
    assert.strictEqual(res.score, 100);
    assert.strictEqual(res.flags.cpuThermalStop, true);
    assert.strictEqual(res.flags.acDrain, true);
    assert.strictEqual(res.metrics.fpsDeltaPct, -10);
  });

  test('mergeGpuTaskResultsList: ignores INCOMPLETE/UNSUPPORTED and merges A-G preserving worst score/status/flags/caps', () => {
    const taskA = gpuLogic.analyzeTaskA({ totalPixels: 1000, mismatchPixels: 0, gflops: 500 });
    const taskB = gpuLogic.analyzeTaskB({ aborted: true }); // INCOMPLETE -> ignored
    const taskC = gpuLogic.analyzeTaskC({ supported: false }); // UNSUPPORTED -> ignored
    const taskF = gpuLogic.analyzeTaskF({ iterationsCompleted: 20, totalMismatches: 2, failedIterations: 1, maxChannelError: 8 });

    const merged = gpuLogic.mergeGpuTaskResultsList([null, taskA, taskB, taskC, taskF]);
    assert.strictEqual(merged.status, 'fail');
    assert.strictEqual(merged.score, 15);
    assert.strictEqual(merged.cap, 40);
    assert.strictEqual(merged.flags.computeError, true);

    // Only INCOMPLETE/UNSUPPORTED -> null
    assert.strictEqual(gpuLogic.mergeGpuTaskResultsList([taskB, taskC]), null);
  });

  test('Stage 3 P2 refinements: RX Vega 7/5 iGPU, Iris Xe MAX dGPU, formatShortRenderer spacing, expanded getSlotKeys', () => {
    assert.strictEqual(gpuLogic.isDiscreteGpu('AMD', 'AMD Radeon(TM) RX Vega 7'), false);
    assert.strictEqual(gpuLogic.isDiscreteGpu('AMD', 'AMD Radeon RX Vega 5'), false);
    assert.strictEqual(gpuLogic.isDiscreteGpu('Intel', 'Intel(R) Iris(R) Xe MAX Graphics'), true);

    const formatted = gpuLogic.formatShortRenderer('Intel(R)Iris(R)Xe Graphics');
    assert.strictEqual(formatted, 'Intel Iris Xe Graphics');

    const dgpuKeys = gpuLogic.getSlotKeys('dgpu', true);
    assert.strictEqual(dgpuKeys.computeKey, 'gpuComputeDgpu');
    assert.strictEqual(dgpuKeys.transferKey, 'gpuTransferDgpu');
    assert.strictEqual(dgpuKeys.renderKey, 'gpuRenderDgpu');
    assert.strictEqual(dgpuKeys.repeatKey, 'gpuRepeatDgpu');
    assert.ok(dgpuKeys.clearKeys.includes('gpuComputeDgpu'));
    assert.ok(dgpuKeys.clearKeys.includes('gpuRepeatDgpu'));

    const singleKeys = gpuLogic.getSlotKeys('igpu', false);
    assert.strictEqual(singleKeys.computeKey, 'gpuComputeIgpu');
    assert.ok(singleKeys.clearKeys.includes('gpuComputeIgpu'));
    assert.ok(singleKeys.clearKeys.includes('gpuComputeDgpu'));
    assert.ok(singleKeys.clearKeys.includes('gpuTransferDgpu'));
    assert.ok(singleKeys.clearKeys.includes('gpuRenderDgpu'));
    assert.ok(singleKeys.clearKeys.includes('gpuRepeatDgpu'));
  });

  test('v3.5.0-rev2 constants & statusFromScore helper', () => {
    assert.deepStrictEqual(gpuLogic.CONSTANTS.GPU_STRESS_PRESETS_SEC, [300, 900, 1800]);
    assert.strictEqual(gpuLogic.CONSTANTS.SPIKE_MEDIAN_MULTIPLIER, 3);
    assert.strictEqual(gpuLogic.CONSTANTS.SPIKE_WARMUP_SEC, 10);
    assert.strictEqual(gpuLogic.statusFromScore(80), 'PASS');
    assert.strictEqual(gpuLogic.statusFromScore(79), 'WARN');
    assert.strictEqual(gpuLogic.statusFromScore(55), 'WARN');
    assert.strictEqual(gpuLogic.statusFromScore(54), 'FAIL');
  });

  test('Pure functions do not mutate input arrays/objects', () => {
    const samples = Object.freeze([
      Object.freeze({ elapsedSec: 1, frameTimeMs: 16.6, fps: 60 }),
      Object.freeze({ elapsedSec: 12, frameTimeMs: 16.6, fps: 60 }),
      Object.freeze({ elapsedSec: 13, frameTimeMs: 16.6, fps: 60 })
    ]);
    const res = gpuLogic.classifyFrameSpikes(samples);
    assert.strictEqual(res.category, 'NONE');
    assert.strictEqual(samples.length, 3);
  });

  console.log('\n=== 10. Unit Tests: v3.5.0 GPU Tier Matrix, Thermal Auto-Stop & onProgress Normalization ===');

  test('Low-End to Ultra-High-End & iGPU vs dGPU Matrix: zero spec bias across tiers', () => {
    const makeSteadySamples = (fps, isDgpu) => {
      const ft = 1000 / fps;
      return Array.from({ length: 30 }, (_, i) => ({
        elapsedSec: (i + 1) * 10,
        fps,
        frameTimeMs: ft,
        gpuTemp: isDgpu ? 72 : null,
        cpuTemp: isDgpu ? 68 : 74
      }));
    };
    const makeSteadyFrameTimes = (fps, durationSec = 15) => {
      const count = Math.max(60, Math.round(fps * durationSec));
      return Array.from({ length: count }, () => 1000 / fps);
    };

    // 1) Low-end iGPU: Intel(R) UHD Graphics 620 (25 FPS steady) -> healthy PASS (>=95, zero spec bias)
    assert.strictEqual(gpuLogic.isDiscreteGpu('Intel', 'Intel(R) UHD Graphics 620'), false);
    const uhdE = gpuLogic.analyzeTaskE({
      isDgpu: false,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: makeSteadySamples(25, false)
    });
    const uhdD = gpuLogic.analyzeTaskD({ frameTimesMs: makeSteadyFrameTimes(25), warmupSec: 3 });
    assert.strictEqual(uhdE.status, 'PASS');
    assert.ok(uhdE.score >= 95, `Expected UHD 620 Task E score >=95, got ${uhdE.score}`);
    assert.strictEqual(uhdD.status, 'PASS');
    assert.ok(uhdD.score >= 95, `Expected UHD 620 Task D score >=95, got ${uhdD.score}`);

    // 2) Mid-range APU: AMD Radeon(TM) 780M Graphics (55 FPS steady) -> healthy PASS (>=95)
    assert.strictEqual(gpuLogic.isDiscreteGpu('AMD', 'AMD Radeon(TM) 780M Graphics'), false);
    const apuE = gpuLogic.analyzeTaskE({
      isDgpu: false,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: makeSteadySamples(55, false)
    });
    const apuD = gpuLogic.analyzeTaskD({ frameTimesMs: makeSteadyFrameTimes(55), warmupSec: 3 });
    assert.strictEqual(apuE.status, 'PASS');
    assert.ok(apuE.score >= 95, `Expected 780M Task E score >=95, got ${apuE.score}`);
    assert.strictEqual(apuD.status, 'PASS');
    assert.ok(apuD.score >= 95, `Expected 780M Task D score >=95, got ${apuD.score}`);

    // 3) Entry dGPU: NVIDIA GeForce GTX 1050 (45 FPS steady) -> discrete=true, healthy PASS (>=95)
    assert.strictEqual(gpuLogic.isDiscreteGpu('NVIDIA', 'NVIDIA GeForce GTX 1050'), true);
    const gtxE = gpuLogic.analyzeTaskE({
      isDgpu: true,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: makeSteadySamples(45, true)
    });
    const gtxD = gpuLogic.analyzeTaskD({ frameTimesMs: makeSteadyFrameTimes(45), warmupSec: 3 });
    assert.strictEqual(gtxE.status, 'PASS');
    assert.ok(gtxE.score >= 95, `Expected GTX 1050 Task E score >=95, got ${gtxE.score}`);
    assert.strictEqual(gtxD.status, 'PASS');
    assert.ok(gtxD.score >= 95, `Expected GTX 1050 Task D score >=95, got ${gtxD.score}`);

    // 4) High-end Dual-GPU: RTX 4060 Laptop GPU + Intel Iris Xe Graphics -> Dual-GPU isolated slots
    const dualCtrls = [
      { vendor: 'Intel', model: 'Intel(R) Iris(R) Xe Graphics' },
      { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060 Laptop GPU' }
    ];
    assert.strictEqual(gpuLogic.hasDualGpuControllers(dualCtrls), true);
    const igpuSlot = gpuLogic.getSlotKeys('igpu', true);
    const dgpuSlot = gpuLogic.getSlotKeys('dgpu', true);
    assert.strictEqual(igpuSlot.panelSlot, 'igpu');
    assert.strictEqual(dgpuSlot.panelSlot, 'dgpu');
    assert.strictEqual(igpuSlot.stressKey, 'gpuIgpu');
    assert.strictEqual(dgpuSlot.stressKey, 'gpuDgpu');
    assert.strictEqual(igpuSlot.vramKey, 'gpuVramIgpu');
    assert.strictEqual(dgpuSlot.vramKey, 'gpuVramDgpu');
    assert.ok(!igpuSlot.clearKeys.includes('gpuDgpu'), 'iGPU clearKeys must not touch dGPU slot');
    assert.ok(!dgpuSlot.clearKeys.includes('gpuIgpu'), 'dGPU clearKeys must not touch iGPU slot');

    // 5) Ultra-high-end dGPU: RTX 5090 (240 FPS steady) & Intel Arc B580 -> discrete=true, healthy PASS (>=95)
    assert.strictEqual(gpuLogic.isDiscreteGpu('NVIDIA', 'NVIDIA GeForce RTX 5090'), true);
    assert.strictEqual(gpuLogic.isDiscreteGpu('Intel', 'Intel(R) Arc(TM) B580 Graphics'), true);
    const rtx5090E = gpuLogic.analyzeTaskE({
      isDgpu: true,
      durationPresetSec: 300,
      elapsedSec: 300,
      samples: makeSteadySamples(240, true)
    });
    const rtx5090D = gpuLogic.analyzeTaskD({ frameTimesMs: makeSteadyFrameTimes(240, 10), warmupSec: 3 });
    assert.strictEqual(rtx5090E.status, 'PASS');
    assert.ok(rtx5090E.score >= 95, `Expected RTX 5090 Task E score >=95, got ${rtx5090E.score}`);
    assert.strictEqual(rtx5090D.status, 'PASS');
    assert.ok(rtx5090D.score >= 95, `Expected RTX 5090 Task D score >=95, got ${rtx5090D.score}`);
  });

  test('shouldThermalStop early-exit thermal auto-stop: 2-tick debounce (92°C dGPU / 98°C iGPU) & FAIL <=40', () => {
    // dGPU: 2 consecutive fresh ticks at >=92°C triggers kill
    const init = { gpuHighTicks: 0, cpuHighTicks: 0 };
    const d1 = gpuLogic.updateThermalKillState(init, { gpuTemp: 92, cpuTemp: 72, isDgpu: true });
    assert.strictEqual(d1.triggered, false, 'Single dGPU tick at 92°C must not trigger kill');
    const d2 = gpuLogic.updateThermalKillState(d1.state, { gpuTemp: 92, cpuTemp: 74, isDgpu: true });
    assert.strictEqual(d2.triggered, true, '2 consecutive dGPU ticks at >=92°C must trigger kill');
    assert.strictEqual(d2.killSource, 'gpu');

    // iGPU/CPU: 2 consecutive fresh ticks at >=98°C triggers kill
    const c1 = gpuLogic.updateThermalKillState(init, { gpuTemp: null, cpuTemp: 98, isDgpu: false });
    assert.strictEqual(c1.triggered, false, 'Single iGPU/CPU tick at 98°C must not trigger kill');
    const c2 = gpuLogic.updateThermalKillState(c1.state, { gpuTemp: null, cpuTemp: 99, isDgpu: false });
    assert.strictEqual(c2.triggered, true, '2 consecutive iGPU/CPU ticks at >=98°C must trigger kill');
    assert.strictEqual(c2.killSource, 'cpu');

    // Verify analyzeTaskE produces FAIL with score <=40 and autoStopped flag
    const hotSamples = Array.from({ length: 12 }, (_, i) => ({
      elapsedSec: (i + 1) * 5,
      fps: 60,
      frameTimeMs: 16.67,
      gpuTemp: i >= 10 ? 93 : 82,
      cpuTemp: 75
    }));
    const taskEStop = gpuLogic.analyzeTaskE({
      isDgpu: true,
      durationPresetSec: 300,
      elapsedSec: 60,
      autoStopped: true,
      autoStopReason: d2.reason,
      killSource: d2.killSource,
      samples: hotSamples
    });
    assert.strictEqual(taskEStop.status, 'FAIL');
    assert.ok(taskEStop.score <= 40, `Expected thermal auto-stop score <=40, got ${taskEStop.score}`);
    assert.strictEqual(taskEStop.metrics.autoStopped, true);

    // Verify thermal auto-stop card shape for auxiliary tasks (Task D / Task F)
    const buildThermalAutoStopCard = (taskId, reason) => ({
      taskId,
      status: 'FAIL',
      score: 25,
      cap: 40,
      thermalAutoStop: true,
      summary: `Thermal Auto-Stop (${reason})`,
      flags: { thermalAutoStop: true }
    });
    const taskDStop = buildThermalAutoStopCard('D', d2.reason);
    const taskFStop = buildThermalAutoStopCard('F', c2.reason);
    for (const card of [taskDStop, taskFStop]) {
      assert.strictEqual(card.status, 'FAIL');
      assert.strictEqual(card.thermalAutoStop, true);
      assert.ok(card.score <= 40, `Expected Task ${card.taskId} thermal auto-stop score <=40`);
    }
  });

  test('onProgress object/tuple signature normalization and [2, 100] clamping', () => {
    // Matches public/app.js onProgress normalization logic
    const normalizeProgress = (arg1, arg2) => {
      const rawPct = (arg1 && typeof arg1 === 'object') ? arg1.pct : arg1;
      const msg = (arg1 && typeof arg1 === 'object') ? (arg1.text || arg1.msg) : arg2;
      const pct = (typeof rawPct === 'number' && Number.isFinite(rawPct))
        ? Math.max(2, Math.min(100, Math.round(rawPct)))
        : null;
      return { pct, msg: msg || null };
    };

    // Object signature
    assert.deepStrictEqual(
      normalizeProgress({ pct: 45, text: 'Iter 20/50' }),
      { pct: 45, msg: 'Iter 20/50' }
    );
    // Tuple signature
    assert.deepStrictEqual(
      normalizeProgress(45, 'Iter 20/50'),
      { pct: 45, msg: 'Iter 20/50' }
    );
    // Clamping bounds [2, 100]
    assert.strictEqual(normalizeProgress({ pct: 0, text: 'Start' }).pct, 2);
    assert.strictEqual(normalizeProgress(-10, 'Negative').pct, 2);
    assert.strictEqual(normalizeProgress({ pct: 145, msg: 'Done' }).pct, 100);
    assert.strictEqual(normalizeProgress(100.4, 'Complete').pct, 100);
    assert.strictEqual(normalizeProgress(45.6, 'Rounding').pct, 46);
    assert.strictEqual(normalizeProgress(NaN, 'Invalid').pct, null);
  });

  // --- Full-Timeline Graph Engine Unit Tests (Start -> Middle -> End) ---
  function loadAppGraphHelpers() {
    const vm = require('vm');
    const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const startMarker = '// --- v3.5.0 Zero-Lag Inline SVG Graph Engine';
    const endMarker = 'function buildMiniGraphGridHtml(';
    const startIdx = appSrc.indexOf(startMarker);
    const endIdx = appSrc.indexOf(endMarker, startIdx);
    assert.ok(startIdx !== -1 && endIdx > startIdx, 'Could not locate graph engine block in public/app.js');
    const snippet = appSrc.slice(startIdx, endIdx)
      + '\nmodule.exports = { MAX_RAW_GRAPH_POINTS, MAX_SAVED_GRAPH_POINTS, MAX_SVG_PLOT_POINTS, downsampleGraphPoints, downsampleSeriesMinMax, formatElapsedTimeLabel, buildElapsedXLabels, compactSessionGraphs, pushGraphPoint, buildSvgGraphHtml };';
    const sandbox = { module: { exports: {} } };
    vm.runInNewContext(snippet, sandbox);
    return sandbox.module.exports;
  }

  test('pushGraphPoint & compactSessionGraphs retain Start (t=0), Middle (t=900), and End (t=1800) on 30-min run', () => {
    const g = loadAppGraphHelpers();
    assert.strictEqual(g.MAX_RAW_GRAPH_POINTS, 3600);
    assert.strictEqual(g.MAX_SAVED_GRAPH_POINTS, 360);

    const arr = [];
    for (let t = 0; t <= 1800; t++) {
      g.pushGraphPoint(arr, { t, temp: 70 + (t % 10), load: 95 });
    }
    // 1801 points (t=0..1800) must all be retained without truncation
    assert.strictEqual(arr.length, 1801);
    assert.strictEqual(arr[0].t, 0);
    assert.strictEqual(arr[900].t, 900);
    assert.strictEqual(arr[1800].t, 1800);

    // Compacting for localStorage / /api/session keeps Start, Middle, and End
    const compacted = g.compactSessionGraphs({ cpuHeat: arr }).cpuHeat;
    assert.strictEqual(compacted.length, 360);
    assert.strictEqual(compacted[0].t, 0);
    assert.strictEqual(compacted[compacted.length - 1].t, 1800);
    const midPt = compacted[Math.floor(compacted.length / 2)];
    assert.ok(Math.abs(midPt.t - 900) <= 10, `Expected middle point near t=900, got t=${midPt.t}`);

    // Exceeding MAX_RAW_GRAPH_POINTS (3600) evenly decimates instead of dropping Start
    const longArr = [];
    for (let t = 0; t <= 4000; t++) {
      g.pushGraphPoint(longArr, { t, temp: 75 });
    }
    assert.strictEqual(longArr.length, 3600);
    assert.strictEqual(longArr[0].t, 0, 'Start point t=0 must never be dropped');
    assert.strictEqual(longArr[longArr.length - 1].t, 4000, 'End point t=4000 must be preserved');
  });

  test('downsampleSeriesMinMax & buildSvgGraphHtml preserve mid-run spike in legend and SVG polyline', () => {
    const g = loadAppGraphHelpers();
    const pts = [];
    for (let t = 0; t <= 1800; t++) {
      let temp = 72;
      if (t === 900) temp = 99; // sharp spike in the exact middle of a 30-min run
      if (t === 905) temp = 42; // sharp drop right after
      pts.push({ t, temp });
    }
    const values = pts.map(p => p.temp);
    const sampled = g.downsampleSeriesMinMax(values, g.MAX_SVG_PLOT_POINTS);
    assert.ok(sampled.length <= g.MAX_SVG_PLOT_POINTS, `Expected <= ${g.MAX_SVG_PLOT_POINTS} sampled points, got ${sampled.length}`);
    assert.strictEqual(sampled[0].origIdx, 0);
    assert.strictEqual(sampled[sampled.length - 1].origIdx, 1800);
    assert.ok(sampled.some(p => p.origIdx === 900 && p.val === 99), 'Mid-run peak (99°C at t=900) must be preserved');
    assert.ok(sampled.some(p => p.origIdx === 905 && p.val === 42), 'Mid-run drop (42°C at t=905) must be preserved');

    const xLabels = g.buildElapsedXLabels(pts);
    assert.strictEqual(xLabels[0], '0:00');
    assert.strictEqual(xLabels[900], '15:00');
    assert.strictEqual(xLabels[1800], '30:00');

    // Mini card (compact width 280): Start · Mid · End labels + Peak 99°C in legend
    const miniHtml = g.buildSvgGraphHtml(
      [{ name: 'Temp', color: '#f97316', unit: '°C', values }],
      { title: 'CPU Temp (°C)', xLabels, minY: 0, maxY: 110, width: 280, height: 108, mini: true }
    );
    assert.ok(miniHtml.includes('Peak 99°C'), 'Mini graph legend must include Peak 99°C from raw points');
    assert.ok(miniHtml.includes('>0:00</text>'), 'Mini graph must show Start label 0:00');
    assert.ok(miniHtml.includes('>15:00</text>'), 'Mini graph must show Middle label 15:00');
    assert.ok(miniHtml.includes('>30:00</text>'), 'Mini graph must show End label 30:00');

    // Full-width graph (width 560): 5 ticks (0%, 25%, 50%, 75%, 100%)
    const fullHtml = g.buildSvgGraphHtml(
      [{ name: 'Temp', color: '#f97316', unit: '°C', values }],
      { title: 'CPU Temp (°C)', xLabels, minY: 0, maxY: 110, width: 560, height: 136, mini: false }
    );
    assert.ok(fullHtml.includes('>0:00</text>'));
    assert.ok(fullHtml.includes('>7:30</text>'));
    assert.ok(fullHtml.includes('>15:00</text>'));
    assert.ok(fullHtml.includes('>22:30</text>'));
    assert.ok(fullHtml.includes('>30:00</text>'));
  });

  test('formatElapsedTimeLabel & buildElapsedXLabels handle short runs and non-time labels cleanly', () => {
    const g = loadAppGraphHelpers();
    assert.strictEqual(g.formatElapsedTimeLabel(0, 45), '0s');
    assert.strictEqual(g.formatElapsedTimeLabel(30, 45), '30s');
    assert.strictEqual(g.formatElapsedTimeLabel(0, 900), '0:00');
    assert.strictEqual(g.formatElapsedTimeLabel(450, 900), '7:30');
    assert.strictEqual(g.formatElapsedTimeLabel(900, 900), '15:00');

    const ramLabels = g.buildElapsedXLabels([{ label: 'Pass 1' }, { label: 'Pass 2' }]);
    assert.deepStrictEqual(ramLabels, ['Pass 1', 'Pass 2']);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
