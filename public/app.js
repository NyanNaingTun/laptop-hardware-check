const socket = io();
let currentScan = null;
let gpuAnimId = null;
let camStream = null;
let micStream = null;
let micAnimId = null;
let audioCtx = null;

// --- Navigation ---
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab !== 'interactive') stopMediaStreams();
    if (btn.dataset.tab !== 'cpu-gpu') stopGpuBench();
  });
});

function stopMediaStreams() {
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
    document.getElementById('webcamVideo').srcObject = null;
    document.getElementById('camStatus').textContent = 'Stopped';
  }
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
    micStream = null;
    if (micAnimId) cancelAnimationFrame(micAnimId);
    document.getElementById('micLevel').style.width = '0%';
    document.getElementById('micStatus').textContent = 'Mic stopped';
  }
}

function kv(label, value) {
  return `<div class="kv"><span>${label}</span><span>${value ?? 'N/A'}</span></div>`;
}

// --- Render Score ---
function renderScore(score) {
  if (!score) return;
  const arc = document.getElementById('scoreArc');
  const circumference = 326.7;
  const offset = circumference - (score.overall / 100) * circumference;
  arc.style.strokeDashoffset = offset;
  arc.style.stroke = score.overall >= 80 ? '#10b981' : score.overall >= 60 ? '#f59e0b' : '#ef4444';

  document.getElementById('overallScore').textContent = score.overall;
  document.getElementById('overallGrade').textContent = `GRADE ${score.grade}`;

  const badge = document.getElementById('verdictBadge');
  badge.textContent = score.verdict.label;
  badge.className = `verdict-badge ${score.verdict.color}`;
  document.getElementById('verdictTitle').textContent = `Overall Hardware Score: ${score.overall} / 100`;
  document.getElementById('verdictBurmese').textContent = score.verdict.burmese;

  const bd = document.getElementById('scoreBreakdown');
  bd.innerHTML = Object.entries(score.breakdown).map(([k, v]) => `
    <div class="b-item">
      <div class="b-label">${k}</div>
      <div class="b-val">${v.score !== null ? `${v.score}/100` : (v.status === 'pending' ? 'Pending' : 'N/A')}</div>
      <div class="b-det">${v.detail}</div>
    </div>
  `).join('');
}

// --- Render Full Scan ---
function renderScan(data) {
  currentScan = data;
  document.getElementById('deviceTitle').textContent = `${data.system.manufacturer} ${data.system.model}`;
  document.getElementById('deviceSub').textContent = `${data.system.os} (${data.system.arch}) • Serial: ${data.system.serial}`;

  renderScore(data.score);

  // Overview quick cards (Full Installed Specs)
  const ramSlotsHtml = data.memory.slots.length
    ? data.memory.slots.map((s, i) => kv(`Slot #${i + 1}`, `${s.sizeGB}GB ${s.type} ${s.clockSpeed}`)).join('')
    : kv('Slots', 'Detected via OS');

  const storageCardsHtml = data.storage.disks.length
    ? data.storage.disks.map((d, i) => kv(`Drive #${i + 1}`, `${d.name} • ${d.sizeGB}GB ${d.type} (${d.interfaceType}) • SMART: ${d.smartStatus}`)).join('')
    : kv('Drives', 'Detected via OS');

  const gpuCardsHtml = data.graphics.controllers.length
    ? data.graphics.controllers.map((g, i) => {
        const vram = g.vramMB >= 1024 ? `${(g.vramMB / 1024).toFixed(1)} GB` : g.vramMB ? `${g.vramMB} MB` : 'Shared';
        return kv(`GPU #${i + 1}`, `${g.model} (${vram})`);
      }).join('')
    : kv('GPU', 'Standard Display Adapter');

  const mainDisp = data.graphics.displays.find(d => d.main) || data.graphics.displays[0];
  const dispText = mainDisp
    ? `${mainDisp.resolution} @ ${mainDisp.refreshRate}`
    : `${window.screen.width}x${window.screen.height}`;

  const biosLockVal = data.security.biosLock || 'Unknown';
  const biosLockColor = biosLockVal.startsWith('LOCKED') ? '#f43f5e' : biosLockVal.startsWith('Unlocked') ? '#10b981' : '#f59e0b';

  document.getElementById('overviewCards').innerHTML = `
    <div class="card">
      <h3>🧠 Processor (CPU)</h3>
      <div class="kv-list">
        ${kv('Model', data.cpu.brand)}
        ${kv('Cores / Threads', `${data.cpu.physicalCores}P / ${data.cpu.cores}T`)}
        ${kv('Base Speed', data.cpu.speedGHz ? `${data.cpu.speedGHz} GHz` : 'N/A')}
        ${kv('Temp', data.cpu.temperature ? `${data.cpu.temperature}°C` : 'Sensor N/A')}
      </div>
    </div>
    <div class="card">
      <h3>💾 Memory (RAM)</h3>
      <div class="kv-list">
        ${kv('Total RAM', `${data.memory.totalGB.toFixed(1)} GB`)}
        ${kv('Used / Free', `${data.memory.usedGB.toFixed(1)} GB / ${data.memory.freeGB.toFixed(1)} GB`)}
        ${ramSlotsHtml}
      </div>
    </div>
    <div class="card">
      <h3>💿 Storage Drives</h3>
      <div class="kv-list">
        ${storageCardsHtml}
      </div>
    </div>
    <div class="card">
      <h3>🎮 GPU & Display</h3>
      <div class="kv-list">
        ${gpuCardsHtml}
        ${kv('Display', dispText)}
      </div>
    </div>
    <div class="card">
      <h3>🔋 Battery & Power</h3>
      <div class="kv-list">
        ${kv('Health / Wear', data.battery.hasBattery ? (data.battery.healthPercent !== null ? `${data.battery.healthPercent}% Health (${data.battery.wearPercent}% Wear)` : 'Unknown (Sensor N/A)') : 'No Battery (AC/Desktop)')}
        ${kv('Charge / Cycles', data.battery.hasBattery ? `${data.battery.percent ?? 'N/A'}% • Cycles: ${data.battery.cycleCount ?? 'N/A'}` : 'N/A')}
        ${kv('AC Adapter', data.battery.acConnected ? 'Connected (Plugged In)' : 'Unplugged (On Battery)')}
      </div>
    </div>
    <div class="card">
      <h3>🖥️ Motherboard & Lock</h3>
      <div class="kv-list">
        ${kv('Board', `${data.motherboard.manufacturer} ${data.motherboard.model}`.trim())}
        ${kv('BIOS Version', `${data.motherboard.biosVersion} (${data.motherboard.biosDate})`)}
        ${kv('BIOS Lock', `<span style="color:${biosLockColor};font-weight:600">${biosLockVal}</span>`)}
      </div>
    </div>
  `;

  // Battery & Power tab
  document.getElementById('batteryContent').innerHTML = `
    <div class="card">
      <h3>🔋 Battery Health</h3>
      <div class="kv-list">
        ${kv('Battery Present', data.battery.hasBattery ? 'Yes' : 'No (Desktop / VM)')}
        ${kv('Current Charge', data.battery.percent !== null ? data.battery.percent + '%' : 'N/A')}
        ${kv('Health Remaining', data.battery.healthPercent !== null ? data.battery.healthPercent + '%' : 'N/A')}
        ${kv('Wear Level', data.battery.wearPercent !== null ? data.battery.wearPercent + '%' : 'N/A')}
        ${kv('Cycle Count', data.battery.cycleCount ?? 'N/A')}
        ${kv('Design / Max Cap', data.battery.designedCapacity ? `${data.battery.designedCapacity} / ${data.battery.maxCapacity}` : 'N/A')}
      </div>
    </div>
    <div class="card">
      <h3>⚡ Power Source / Charger</h3>
      <div class="kv-list">
        ${kv('AC Power Connected', data.battery.acConnected ? 'YES (Plugged In)' : 'NO (On Battery)')}
        ${kv('Charging Status', data.battery.isCharging ? 'Charging' : 'Not Charging')}
        ${kv('Voltage', data.battery.voltage ? data.battery.voltage + ' V' : 'N/A')}
        ${kv('Time Remaining', data.battery.timeRemaining ? data.battery.timeRemaining + ' min' : 'N/A')}
      </div>
    </div>
  `;

  // CPU & GPU tab
  document.getElementById('cpuInfoList').innerHTML =
    kv('Brand', data.cpu.brand) +
    kv('Cores / Threads', `${data.cpu.physicalCores} / ${data.cpu.cores}`) +
    kv('Base Speed', data.cpu.speedGHz ? `${data.cpu.speedGHz} GHz` : 'N/A') +
    kv('Current Load', `${data.cpu.loadPercent}%`) +
    kv('Temperature', data.cpu.temperature ? `${data.cpu.temperature}°C` : 'Sensor N/A');

  const dgpuHtml = (data.graphics.dgpu || []).map((g, i) =>
    kv(`dGPU #${i + 1} (NVIDIA)`, `${g.name}${g.vramMB ? ` • ${g.vramMB}MB` : ''}${g.tempC !== null ? ` • ${g.tempC}°C` : ''}${g.utilizationPercent !== null ? ` • ${g.utilizationPercent}%` : ''}`)
  ).join('');
  const displaysHtml = (data.graphics.displays || []).length
    ? data.graphics.displays.map((d, i) => kv(`Display #${i + 1}`, `${d.resolution} @ ${d.refreshRate}${d.main ? ' (Main)' : ''}`)).join('')
    : kv('Screen', `${window.screen.width}x${window.screen.height} @ ${window.devicePixelRatio}x`);

  document.getElementById('gpuInfoList').innerHTML =
    (data.graphics.controllers.length
      ? data.graphics.controllers.map((g, i) => kv(`GPU #${i + 1}`, `${g.model} ${g.vramMB ? `(${g.vramMB}MB)` : ''}`)).join('')
      : kv('GPU', 'Standard Graphics Adapter')) +
    dgpuHtml +
    displaysHtml;

  // RAM & Storage tab
  document.getElementById('ramInfoList').innerHTML =
    kv('Total RAM', `${data.memory.totalGB.toFixed(2)} GB`) +
    kv('Used / Free', `${data.memory.usedGB.toFixed(2)} GB / ${data.memory.freeGB.toFixed(2)} GB`) +
    (data.memory.slots.length
      ? data.memory.slots.map((s, i) => kv(`Slot #${i + 1}`, `${s.sizeGB}GB ${s.type} ${s.clockSpeed}`)).join('')
      : kv('Slots', 'Detected via OS'));

  const nvmeHtml = (data.storage.nvmeHealth || []).map(n =>
    kv(`NVMe ${n.name}`, `${n.wearPercent !== null ? `Wear: ${n.wearPercent}%` : 'Wear: N/A'}${n.tempC !== null ? ` • ${n.tempC}°C` : ''}`)
  ).join('');

  document.getElementById('diskInfoList').innerHTML =
    (data.storage.disks.length
      ? data.storage.disks.map(d => kv(d.name, `${d.sizeGB}GB ${d.type} • SMART: ${d.smartStatus}`)).join('')
      : '') +
    nvmeHtml +
    data.storage.partitions.map(p => kv(`Mount ${p.mount}`, `${p.sizeGB}GB (${p.usedPercent}% used)`)).join('');

  // Board, Ports & Security tab
  document.getElementById('boardContent').innerHTML = `
    <div class="card">
      <h3>🖥️ Motherboard & BIOS</h3>
      <div class="kv-list">
        ${kv('Manufacturer', data.motherboard.manufacturer)}
        ${kv('Model', data.motherboard.model)}
        ${kv('Serial', data.motherboard.serial)}
        ${kv('BIOS Vendor', data.motherboard.biosVendor)}
        ${kv('BIOS Version', data.motherboard.biosVersion)}
        ${kv('BIOS Date', data.motherboard.biosDate)}
      </div>
    </div>
    <div class="card">
      <h3>🔒 Security & Lock Check</h3>
      <div class="kv-list">
        ${kv('OS Platform', data.security.platform)}
        ${kv('Privilege Mode', data.security.adminStatus || (data.security.isAdmin ? 'Administrator' : 'Standard User'))}
        ${kv('Activation', data.security.activation)}
        ${kv('BitLocker', data.security.bitlocker)}
        ${kv('TPM 2.0', data.security.tpm)}
        ${kv('BIOS Lock', (() => {
          const v = data.security.biosLock || 'Unknown';
          const isLocked = v.startsWith('LOCKED');
          const isUnlocked = v.startsWith('Unlocked');
          const color = isLocked ? '#f43f5e' : isUnlocked ? '#10b981' : '#f59e0b';
          const weight = isLocked || isUnlocked ? '700' : '500';
          return `<span style="color:${color};font-weight:${weight}">${v}</span>`;
        })())}
        ${kv('MDM / Work Lock', data.security.mdmLock)}
      </div>
    </div>
    <div class="card">
      <h3>🌐 Network Interfaces</h3>
      <div class="kv-list">
        ${data.network.length ? data.network.map(n => kv(`${n.iface} (${n.type})`, `${n.ip4} • ${n.operstate}`)).join('') : kv('Network', 'No active adapters')}
      </div>
    </div>
    <div class="card">
      <h3>🔌 Connected USB Devices (${data.usb.length})</h3>
      <div class="kv-list">
        ${data.usb.length ? data.usb.map(u => kv(u.name, u.vendor || u.type)).join('') : kv('USB', 'No external USB devices')}
      </div>
    </div>
  `;
}

async function fetchScan() {
  document.getElementById('btnRescan').disabled = true;
  document.getElementById('btnRescan').textContent = '⏳ Scanning...';
  try {
    const res = await fetch('/api/scan');
    const data = await res.json();
    renderScan(data);
  } catch (e) {
    document.getElementById('deviceTitle').textContent = 'Scan failed: ' + e.message;
  } finally {
    document.getElementById('btnRescan').disabled = false;
    document.getElementById('btnRescan').textContent = '🔄 Re-Scan Hardware';
  }
}

document.getElementById('btnRescan').addEventListener('click', fetchScan);
document.getElementById('btnExport').addEventListener('click', () => window.print());

// --- Benchmarks ---
document.getElementById('btnCpuStress').addEventListener('click', async () => {
  const btn = document.getElementById('btnCpuStress');
  const out = document.getElementById('cpuBenchResult');
  btn.disabled = true;
  out.textContent = 'Running Single-Core (1s) + Multi-Core (2s) CPU benchmark...';
  try {
    const resp = await fetch('/api/bench/cpu', { method: 'POST' });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    out.textContent = `Single-Core: ${res.singleCoreKOps.toLocaleString()} kOps/s • Multi-Core (${res.threadsUsed}T): ${res.multiCoreKOps.toLocaleString()} kOps/s • Rating: ${res.rating}` + (res.tempAfterC ? ` • Temp: ${res.tempAfterC}°C` : '');
  } catch (err) {
    out.textContent = `CPU benchmark failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnRamBench').addEventListener('click', async () => {
  const btn = document.getElementById('btnRamBench');
  const out = document.getElementById('ramBenchResult');
  btn.disabled = true;
  out.textContent = 'Testing 128MB RAM read/write pattern...';
  try {
    const resp = await fetch('/api/bench/ram', { method: 'POST' });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    out.textContent = `${res.status} • Bandwidth: ~${res.bandwidthMBs} MB/s (${res.elapsedMs}ms)`;
  } catch (err) {
    out.textContent = `RAM test failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnDiskBench').addEventListener('click', async () => {
  const btn = document.getElementById('btnDiskBench');
  const out = document.getElementById('diskBenchResult');
  btn.disabled = true;
  out.textContent = 'Writing & reading 64MB test file...';
  try {
    const resp = await fetch('/api/bench/disk', { method: 'POST' });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    out.textContent = `Read: ${res.readMBs} MB/s • Write: ${res.writeMBs} MB/s • ${res.rating}`;
  } catch (err) {
    out.textContent = `Disk benchmark failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

// --- Sustained CPU Heat Stress (30s / 60s) with smooth 1s progress bar & verdict ---
let cpuHeatTimer = null;
let cpuHeatStartMs = 0;
let cpuHeatDurSec = 0;
let cpuHeatPeakTemp = null;
let cpuHeatLatestTemp = null;
let cpuHeatLatestLoad = 0;

function getThermalVerdict(peakC, label = 'Cooling') {
  if (peakC === null) return { color: '#f59e0b', text: `⚠️ PASS (Load OK) — Temp sensor N/A` };
  if (peakC < 80) return { color: '#10b981', text: `✅ PASS — Excellent ${label} (Peak ${peakC}°C < 80°C) • ကောင်းမွန်ပါတယ်` };
  if (peakC <= 90) return { color: '#f59e0b', text: `⚠️ WARN — Warm (Peak ${peakC}°C) • ဖုန်ရှင်း/Thermal Paste လဲသင့်` };
  return { color: '#ef4444', text: `❌ FAIL — Overheating! (Peak ${peakC}°C > 90°C) • အပူလွန်နေပါတယ်` };
}

function finishCpuHeatStress(stoppedManually = false) {
  if (cpuHeatTimer) { clearInterval(cpuHeatTimer); cpuHeatTimer = null; }
  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  const out = document.getElementById('cpuBenchResult');
  if (stopBtn) stopBtn.style.display = 'none';
  if (progBar) progBar.style.width = '100%';
  setTimeout(() => { if (progWrap) progWrap.style.display = 'none'; }, 1200);
  const v = getThermalVerdict(cpuHeatPeakTemp, 'CPU Cooling');
  const prefix = stoppedManually ? '⏹ Stopped Early • ' : `Finished (${cpuHeatDurSec}s) • `;
  if (out) out.innerHTML = `<span style="color:${v.color};font-weight:700">${prefix}${v.text}</span>`;
}

async function startHeatStress(durationSec) {
  const out = document.getElementById('cpuBenchResult');
  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  if (cpuHeatTimer) clearInterval(cpuHeatTimer);
  cpuHeatPeakTemp = cpuHeatLatestTemp;
  cpuHeatDurSec = durationSec;
  cpuHeatStartMs = Date.now();
  out.textContent = `🔥 Starting ${durationSec}s Multi-Core Heat Stress...`;
  try {
    const resp = await fetch('/api/stress/cpu/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSec })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    stopBtn.style.display = 'inline-block';
    if (progWrap) progWrap.style.display = 'block';
    if (progBar) progBar.style.width = '2%';

    const threads = data.state.threads;
    const spin = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let tick = 0;
    cpuHeatTimer = setInterval(() => {
      tick++;
      const elapsed = Math.min(durationSec, Math.floor((Date.now() - cpuHeatStartMs) / 1000));
      const pct = Math.min(100, Math.round((elapsed / durationSec) * 100));
      if (progBar) progBar.style.width = `${pct}%`;
      const tempStr = cpuHeatLatestTemp !== null
        ? `Temp: ${cpuHeatLatestTemp}°C (Peak: ${cpuHeatPeakTemp ?? cpuHeatLatestTemp}°C)`
        : 'Reading Temp...';
      out.innerHTML = `<span style="color:#10b981;font-weight:700">${spin[tick % spin.length]} ACTIVE</span> • ${elapsed}/${durationSec}s (${pct}%) • Load: ${cpuHeatLatestLoad || 100}% (${threads}T) • ${tempStr}`;
      if (elapsed >= durationSec) {
        finishCpuHeatStress(false);
      }
    }, 1000);
  } catch (err) {
    out.textContent = `Heat stress failed: ${err.message}`;
  }
}

document.getElementById('btnHeat30')?.addEventListener('click', () => startHeatStress(30));
document.getElementById('btnHeat60')?.addEventListener('click', () => startHeatStress(60));
document.getElementById('btnHeat120')?.addEventListener('click', () => startHeatStress(120));
document.getElementById('btnHeatStop')?.addEventListener('click', async () => {
  await fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
  finishCpuHeatStress(true);
});

// --- FurMark-Style 3D WebGL GPU Stress Test (30s/60s/120s + Throttling Check) ---
let latestGpuTemp = null;
let peakGpuTemp = null;
let latestGpuLoad = null;
let gpuStartMs = 0;
let gpuFpsSamples = [];
let gpuBenchDurationSec = 60;

function stopGpuBench(completed = false) {
  if (gpuAnimId) {
    cancelAnimationFrame(gpuAnimId);
    gpuAnimId = null;
    const btn = document.getElementById('btnGpuBench');
    const progWrap = document.getElementById('gpuProgWrap');
    const progBar = document.getElementById('gpuProgBar');
    const fpsOut = document.getElementById('gpuFpsOut');
    if (btn) btn.textContent = '🔥 Start GPU Stress';
    if (progBar) progBar.style.width = '100%';
    setTimeout(() => { if (progWrap) progWrap.style.display = 'none'; }, 1200);

    if (gpuFpsSamples.length > 0 && fpsOut) {
      const avgFps = Math.round(gpuFpsSamples.reduce((a, b) => a + b, 0) / gpuFpsSamples.length);
      const minFps = Math.min(...gpuFpsSamples);
      const n = Math.min(5, Math.max(1, Math.floor(gpuFpsSamples.length / 3)));
      const startAvg = Math.round(gpuFpsSamples.slice(0, n).reduce((a, b) => a + b, 0) / n);
      const endAvg = Math.round(gpuFpsSamples.slice(-n).reduce((a, b) => a + b, 0) / n);
      const dropPct = startAvg > 0 ? Math.round(((startAvg - endAvg) / startAvg) * 100) : 0;
      const throttled = gpuFpsSamples.length >= 10 && dropPct > 20;

      const tempOk = peakGpuTemp === null || peakGpuTemp < 85;
      const fpsOk = avgFps >= 30;
      let verdict;
      if (!tempOk) {
        verdict = { color: '#ef4444', text: '❌ FAIL — GPU Overheating (>85°C) • အပူလွန်နေပါတယ်' };
      } else if (throttled) {
        verdict = { color: '#f59e0b', text: `⚠️ WARN — FPS Throttling (-${dropPct}%) • အပူကြောင့် FPS ကျသွားတယ်` };
      } else if (!fpsOk) {
        verdict = { color: '#f59e0b', text: '⚠️ WARN — Low 3D FPS (Integrated / Weak GPU)' };
      } else {
        verdict = { color: '#10b981', text: '✅ PASS — GPU Healthy & Stable (No Throttling) • ကောင်းမွန်ပါတယ်' };
      }
      const tempSummary = peakGpuTemp !== null ? ` • Peak Temp: ${peakGpuTemp}°C` : '';
      const throttleStr = gpuFpsSamples.length >= 10 ? ` • Start ${startAvg} → End ${endAvg} FPS` : '';
      const prefix = completed ? `Finished (${gpuBenchDurationSec}s)` : 'Stopped';
      fpsOut.innerHTML = `<span style="color:${verdict.color};font-weight:700">${prefix}: ${verdict.text}</span><br><span class="muted">Avg: ${avgFps} FPS (Min: ${minFps})${throttleStr}${tempSummary}</span>`;
    }
  }
}

document.getElementById('btnGpuBench').addEventListener('click', () => {
  const btn = document.getElementById('btnGpuBench');
  const fpsOut = document.getElementById('gpuFpsOut');
  const progWrap = document.getElementById('gpuProgWrap');
  const progBar = document.getElementById('gpuProgBar');
  if (gpuAnimId) {
    stopGpuBench(false);
    return;
  }
  gpuBenchDurationSec = Number(document.getElementById('gpuDuration')?.value || 60);
  peakGpuTemp = latestGpuTemp;
  gpuFpsSamples = [];
  gpuStartMs = performance.now();
  btn.textContent = '⏹ Stop GPU Stress';
  if (progWrap) progWrap.style.display = 'block';
  if (progBar) progBar.style.width = '2%';

  const canvas = document.getElementById('gpuCanvas');
  const gl = canvas.getContext('webgl', { powerPreference: 'high-performance', antialias: false })
    || canvas.getContext('experimental-webgl', { powerPreference: 'high-performance' });

  let frames = 0;
  let lastSec = performance.now();

  if (gl) {
    let renderer = 'WebGL (High-Performance)';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer;

    const vsSrc = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const fsSrc = `
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec2 uRes;
      uniform float uSteps;

      mat2 rot(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
      }

      float map(vec3 p) {
        p.xz *= rot(uTime * 0.7);
        p.xy *= rot(uTime * 0.45);
        vec2 q = vec2(length(p.xz) - 1.15, p.y);
        float fur = 0.09 * sin(p.x * 18.0 + uTime * 3.0) * sin(p.y * 18.0) * sin(p.z * 18.0);
        return length(q) - 0.48 + fur;
      }

      void main() {
        vec2 uv = vUv;
        uv.x *= uRes.x / uRes.y;
        vec3 ro = vec3(0.0, 0.0, -2.7);
        vec3 rd = normalize(vec3(uv, 1.35));

        float t = 0.0;
        float glow = 0.0;
        bool hit = false;
        for (int i = 0; i < 96; i++) {
          if (float(i) >= uSteps) break;
          vec3 p = ro + rd * t;
          float d = map(p);
          glow += 0.018 / (abs(d) + 0.03);
          if (d < 0.004) { hit = true; break; }
          if (t > 6.5) break;
          t += d * 0.65;
        }

        float bg = 0.5 + 0.5 * sin(length(uv) * 10.0 - uTime * 4.0 + atan(uv.y, uv.x) * 4.0);
        vec3 col = mix(vec3(0.04, 0.05, 0.14), vec3(0.18, 0.06, 0.25), bg);

        if (hit) {
          float shade = 1.0 - t / 6.5;
          vec3 fire = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.88, 0.2), clamp(shade * 1.4, 0.0, 1.0));
          col = fire * (0.45 + 0.8 * shade);
        }
        col += vec3(0.95, 0.42, 0.1) * glow * 0.12;
        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const quad = new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uSteps = gl.getUniformLocation(prog, 'uSteps');

    function glLoop(now) {
      const elapsedSec = (now - gpuStartMs) / 1000;
      const pct = Math.min(100, Math.round((elapsedSec / gpuBenchDurationSec) * 100));
      if (progBar) progBar.style.width = `${pct}%`;

      const intensity = Number(document.getElementById('gpuIntensity')?.value || 2);
      const steps = intensity === 1 ? 36 : intensity === 2 ? 68 : 96;
      const passes = intensity === 3 ? 3 : intensity === 2 ? 2 : 1;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(uTime, elapsedSec);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uSteps, steps);
      for (let p = 0; p < passes; p++) {
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      frames++;
      if (now - lastSec >= 1000) {
        gpuFpsSamples.push(frames);
        const tempStr = latestGpuTemp !== null ? ` • Temp: ${latestGpuTemp}°C (Peak: ${peakGpuTemp ?? latestGpuTemp}°C)` : '';
        const loadStr = latestGpuLoad !== null ? ` • Load: ${latestGpuLoad}%` : '';
        fpsOut.textContent = `🔥 ${Math.min(gpuBenchDurationSec, Math.floor(elapsedSec))}/${gpuBenchDurationSec}s (${pct}%) • FPS: ${frames}${tempStr}${loadStr}`;
        frames = 0;
        lastSec = now;
      }
      if (elapsedSec >= gpuBenchDurationSec) {
        stopGpuBench(true);
        return;
      }
      gpuAnimId = requestAnimationFrame(glLoop);
    }
    gpuAnimId = requestAnimationFrame(glLoop);
    return;
  }

  // Fallback to 2D Canvas
  const ctx = canvas.getContext('2d');
  let angle = 0;
  function loop(now) {
    const elapsedSec = (now - gpuStartMs) / 1000;
    const pct = Math.min(100, Math.round((elapsedSec / gpuBenchDurationSec) * 100));
    if (progBar) progBar.style.width = `${pct}%`;
    ctx.fillStyle = 'rgba(5, 8, 17, 0.25)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    angle += 0.05;
    for (let i = 0; i < 120; i++) {
      const x = canvas.width / 2 + Math.cos(angle + i * 0.2) * (40 + i * 1.4);
      const y = canvas.height / 2 + Math.sin(angle * 1.3 + i * 0.15) * (30 + i * 0.6);
      ctx.fillStyle = `hsl(${(i * 3 + angle * 40) % 360}, 90%, 60%)`;
      ctx.fillRect(x, y, 5, 5);
    }
    frames++;
    if (now - lastSec >= 1000) {
      gpuFpsSamples.push(frames);
      fpsOut.textContent = `🔥 ${Math.min(GPU_BENCH_DURATION_SEC, Math.floor(elapsedSec))}/${GPU_BENCH_DURATION_SEC}s (${pct}%) • FPS: ${frames} (2D)`;
      frames = 0;
      lastSec = now;
    }
    if (elapsedSec >= GPU_BENCH_DURATION_SEC) {
      stopGpuBench(true);
      return;
    }
    gpuAnimId = requestAnimationFrame(loop);
  }
  gpuAnimId = requestAnimationFrame(loop);
});

// --- Interactive Tests ---
// Pass/Fail/N/A buttons
document.querySelectorAll('.pf-btns').forEach(group => {
  const test = group.dataset.test;
  group.querySelector('.btn-pass')?.addEventListener('click', () => setInteractive(test, 'pass', group));
  group.querySelector('.btn-fail')?.addEventListener('click', () => setInteractive(test, 'fail', group));
  group.querySelector('.btn-na')?.addEventListener('click', () => setInteractive(test, 'skip', group));
});

async function setInteractive(test, status, group) {
  group.querySelectorAll('button').forEach(b => b.classList.remove('selected'));
  const sel = status === 'pass' ? '.btn-pass' : status === 'fail' ? '.btn-fail' : '.btn-na';
  group.querySelector(sel)?.classList.add('selected');
  const res = await fetch('/api/interactive-result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ test, status })
  }).then(r => r.json());
  if (res.score) renderScore(res.score);
}

// LCD Fullscreen Test
const lcdColors = ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000', '#808080'];
let lcdIdx = 0;
const lcdOverlay = document.getElementById('lcdOverlay');
document.getElementById('btnLcdTest').addEventListener('click', () => {
  lcdIdx = 0;
  lcdOverlay.style.background = lcdColors[0];
  lcdOverlay.classList.remove('hidden');
  lcdOverlay.requestFullscreen?.().catch(() => {});
});
lcdOverlay.addEventListener('click', () => {
  lcdIdx = (lcdIdx + 1) % lcdColors.length;
  lcdOverlay.style.background = lcdColors[lcdIdx];
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !lcdOverlay.classList.contains('hidden')) {
    lcdOverlay.classList.add('hidden');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
});

// Stereo Speaker Test
function playTone(panValue) {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  const osc = audioCtx.createOscillator();
  const panner = audioCtx.createStereoPanner();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = panValue < 0 ? 440 : 587;
  panner.pan.value = panValue;
  gain.gain.value = 0.2;
  osc.connect(panner).connect(gain).connect(audioCtx.destination);
  osc.start();
  setTimeout(() => osc.stop(), 600);
}
document.getElementById('btnToneL').addEventListener('click', () => playTone(-1));
document.getElementById('btnToneR').addEventListener('click', () => playTone(1));

// Mic Test
document.getElementById('btnMicTest').addEventListener('click', async () => {
  if (micStream) return stopMediaStreams();
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(micStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    document.getElementById('micStatus').textContent = 'Mic active — speak to see level';
    const tick = () => {
      analyser.getByteFrequencyData(data);
      const avg = data.reduce((a, b) => a + b, 0) / data.length;
      document.getElementById('micLevel').style.width = `${Math.min(100, avg * 2.2)}%`;
      micAnimId = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    document.getElementById('micStatus').textContent = 'Mic unavailable: ' + err.message;
  }
});

// Touchpad Test
const tpZone = document.getElementById('touchpadZone');
const tpLog = document.getElementById('touchpadLog');
tpZone.addEventListener('mousemove', (e) => { tpLog.textContent = `Cursor: X=${e.offsetX}, Y=${e.offsetY}`; });
tpZone.addEventListener('mousedown', (e) => {
  const btn = ['Left Click', 'Middle Click', 'Right Click'][e.button] || 'Click';
  tpLog.textContent = `${btn} detected at (${e.offsetX}, ${e.offsetY})`;
});
tpZone.addEventListener('contextmenu', (e) => e.preventDefault());
tpZone.addEventListener('wheel', (e) => {
  e.preventDefault();
  tpLog.textContent = `Scroll detected: deltaY=${Math.round(e.deltaY)}`;
});

// Touchscreen Test
const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
document.getElementById('touchDetect').textContent = hasTouch
  ? `Touchscreen Detected (Max Touch Points: ${navigator.maxTouchPoints}) — Tap all cells:`
  : 'No Touchscreen Detected (Click cells to test pointer):';
const touchGrid = document.getElementById('touchGrid');
for (let i = 0; i < 15; i++) {
  const cell = document.createElement('div');
  cell.className = 'touch-cell';
  const hit = () => cell.classList.add('hit');
  cell.addEventListener('touchstart', hit, { passive: true });
  cell.addEventListener('mousedown', hit);
  touchGrid.appendChild(cell);
}

// Keyboard Matrix Test
const testedKeys = new Set();
document.addEventListener('keydown', (e) => {
  if (document.activeElement.tagName === 'INPUT') return;
  testedKeys.add(e.code);
  const disp = document.getElementById('kbDisplay');
  disp.innerHTML = Array.from(testedKeys).slice(-14).map(k => `<span class="key-chip">${k}</span>`).join('');
  document.getElementById('kbCount').textContent = `Unique keys tested: ${testedKeys.size}`;
});

// Webcam Test
document.getElementById('btnCamStart').addEventListener('click', async () => {
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: true });
    const vid = document.getElementById('webcamVideo');
    vid.srcObject = camStream;
    document.getElementById('camStatus').textContent = 'Camera Active';
  } catch (err) {
    document.getElementById('camStatus').textContent = 'Camera unavailable: ' + err.message;
  }
});
document.getElementById('btnCamStop').addEventListener('click', stopMediaStreams);

// Socket.IO live telemetry
socket.on('hardware:live', (t) => {
  document.getElementById('liveCpu').textContent = `${t.cpuLoad}%`;
  document.getElementById('liveTemp').textContent = t.cpuTemp ? `${t.cpuTemp}°C` : (t.gpuTemp ? `GPU ${t.gpuTemp}°C` : 'N/A');
  document.getElementById('liveRam').textContent = `${t.memUsedPercent}%`;
  document.getElementById('livePwr').textContent = t.acConnected ? 'AC' : (t.batteryPercent !== null ? `${t.batteryPercent}%` : 'AC');

  cpuHeatLatestLoad = t.cpuLoad || 0;
  if (typeof t.cpuTemp === 'number') {
    cpuHeatLatestTemp = t.cpuTemp;
    if (cpuHeatTimer && (cpuHeatPeakTemp === null || t.cpuTemp > cpuHeatPeakTemp)) {
      cpuHeatPeakTemp = t.cpuTemp;
    }
  }
  if (typeof t.gpuTemp === 'number') {
    latestGpuTemp = t.gpuTemp;
    if (peakGpuTemp === null || t.gpuTemp > peakGpuTemp) peakGpuTemp = t.gpuTemp;
  }
  if (typeof t.gpuLoad === 'number') latestGpuLoad = t.gpuLoad;
});

// Initial Hardware Scan
fetchScan();
