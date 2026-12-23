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
    if (btn.dataset.tab !== 'cpugpu') stopGpuBench();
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

  const tipRules = {
    battery: {
      title: '🔋 Battery Health (20% Weight)',
      lines: [
        '≥ 85% Health → 100 (Excellent)',
        '70% – 84% Health → 80 (Good)',
        '50% – 69% Health → 55 (Aging)',
        '< 50% Health → 25 (Replace)',
        'Desktop / No Battery → N/A (Excluded)'
      ]
    },
    storage: {
      title: '💿 Storage & SMART (20% Weight)',
      lines: [
        'Healthy SMART & Normal Temp → 100',
        'SSD 70–79°C / HDD 50–59°C → 75 / 65',
        'Wear Level 80% – 94% → 55 (Aging)',
        'Wear ≥ 95% / Critical Temp → 25 / 35',
        'Bad SMART / Uncorrected Errors → 15 (Max Score 55)'
      ]
    },
    cpu: {
      title: '🧠 CPU & Thermals (15% Weight)',
      lines: [
        'Peak Temp < 80°C (Normal Scaling) → 100',
        'Peak Temp 80°C – 90°C / Low Scaling → 65',
        'Peak Temp > 90°C → 25 (Overheat • Max Score 55)'
      ]
    },
    ram: {
      title: '💾 RAM / Memory (15% Weight • Dynamic)',
      lines: [
        '0 Bit Errors & Full Capacity (Any GB) → 100',
        'Low Bandwidth / High Drop (>20%) → 70',
        'Slot Mismatch (>20% Missing) → 40',
        'Bit Errors > 0 → 10 (Max Score 49)'
      ]
    },
    gpu: {
      title: '🎮 GPU & Display (10% Weight)',
      lines: [
        'Tier FPS PASS & Temp < 85°C → 100',
        'Warm (85°C – 90°C) or Throttling → 60',
        'Overheat (> 90°C) or Fail → 20 (Max Score 55)'
      ]
    },
    interactive: {
      title: '🧪 Interactive Tests (20% Weight)',
      lines: [
        'Score = Pass ÷ (Pass + Fail) × 100',
        'Items marked N/A are excluded'
      ]
    }
  };

  const bd = document.getElementById('scoreBreakdown');
  bd.innerHTML = Object.entries(score.breakdown).map(([k, v]) => {
    const rule = tipRules[k] || { title: k.toUpperCase(), lines: [] };
    const valStr = v.score !== null ? `${v.score}/100` : (v.status === 'pending' ? 'Pending' : 'N/A');
    return `
    <div class="b-item">
      <div class="b-label">${k}</div>
      <div class="b-val">${valStr}</div>
      <div class="b-det">${v.detail}</div>
      <div class="custom-tip">
        <div class="custom-tip-title">${rule.title}</div>
        <ul>${rule.lines.map(l => `<li>${l}</li>`).join('')}</ul>
        <div class="custom-tip-cur">Current: <strong>${valStr}</strong> — ${v.detail || '-'}</div>
      </div>
    </div>
  `;
  }).join('');

  // Update Per-Tab Score & Ranking Rules Banners
  const makePill = (label, item, rules) => {
    const sc = item?.score;
    const st = item?.status;
    const color = st === 'fail' ? '#ef4444' : st === 'warn' ? '#f59e0b' : st === 'pass' ? '#10b981' : '#94a3b8';
    const valStr = sc !== null && sc !== undefined ? `${sc}/100` : (st === 'pending' ? 'Pending' : 'N/A');
    return `
      <div class="tab-score-pill" style="border-left-color:${color};">
        <div>
          <div><strong>${label}</strong> <span class="muted">(${item?.detail || '-'})</span></div>
          <div class="tsp-rules">${rules}</div>
        </div>
        <div class="tsp-score" style="color:${color};">${valStr}</div>
      </div>
    `;
  };

  const bBat = document.getElementById('bannerBattery');
  if (bBat) {
    bBat.innerHTML = makePill('🔋 Battery Score', score.breakdown.battery, '≥85% = 100 • 70–84% = 80 • 50–69% = 55 • <50% = 25');
  }
  const bCpuGpu = document.getElementById('bannerCpuGpu');
  if (bCpuGpu) {
    bCpuGpu.innerHTML =
      makePill('🧠 CPU Score', score.breakdown.cpu, '<80°C = 100 • 80–90°C = 65 • >90°C = 25 [Max Score 55]') +
      makePill('🎮 GPU Score', score.breakdown.gpu, 'PASS = 100 • WARN/Throttle = 60 • >90°C = 20 [Max Score 55]');
  }
  const bRamDisk = document.getElementById('bannerRamDisk');
  if (bRamDisk) {
    bRamDisk.innerHTML =
      makePill('💾 RAM Score', score.breakdown.ram, 'Healthy (Any GB, 0 Errors) = 100 • Slot Mismatch = 40 • Errors>0 = 10 [Max Score 49]') +
      makePill('💿 Storage Score', score.breakdown.storage, 'Healthy SSD/HDD = 100 • Wear≥80% = 55 • Bad/Errors = 15 [Max Score 55]');
  }
  const bInt = document.getElementById('bannerInteractive');
  if (bInt) {
    bInt.innerHTML = makePill('🧪 Interactive Score', score.breakdown.interactive, 'Pass / (Pass + Fail) × 100 • N/A excluded');
  }
}

// --- Rating Guide Modal ---
(() => {
  const modal = document.getElementById('ratingGuideModal');
  const btnOpen = document.getElementById('btnRatingGuide');
  const btnClose = document.getElementById('btnCloseGuide');
  if (!modal) return;
  btnOpen?.addEventListener('click', () => modal.classList.remove('hidden'));
  btnClose?.addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      modal.classList.add('hidden');
    }
  });
})();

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
        ${kv('Temp', data.cpu.temperature ? `${data.cpu.temperature}°C` : 'N/A (Sensor Restricted)')}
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
        ${kv('BIOS Version', data.motherboard.biosVersion)}
        ${kv('BIOS Date', data.motherboard.biosDate || 'N/A')}
        ${kv('BIOS Serial', data.motherboard.biosSerial || data.system.serial || 'N/A')}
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
        ${typeof data.battery.chargeRateW === 'number' ? kv('Charge Rate', data.battery.chargeRateW + ' W') : ''}
        ${typeof data.battery.dischargeRateW === 'number' ? kv('Discharge Rate', data.battery.dischargeRateW + ' W') : ''}
        ${kv('Power Status', typeof data.battery.powerDrawW === 'number' ? `${data.battery.powerDrawW} W` : (data.battery.acConnected ? 'AC Connected (Full / Idle)' : 'On Battery (Sensor N/A)'))}
        ${data.battery.timeRemaining ? kv('Time Remaining', data.battery.timeRemaining + ' min') : ''}
      </div>
    </div>
  `;

  // CPU & GPU tab
  document.getElementById('cpuInfoList').innerHTML =
    kv('Brand', data.cpu.brand) +
    kv('Cores / Threads', `${data.cpu.physicalCores} / ${data.cpu.cores}`) +
    kv('Base Speed', data.cpu.speedGHz ? `${data.cpu.speedGHz} GHz` : 'N/A') +
    kv('Current Load', `${data.cpu.loadPercent}%`) +
    kv('Temperature', data.cpu.temperature ? `${data.cpu.temperature}°C` : 'N/A (Sensor Restricted)') +
    (typeof data.cpu.powerW === 'number' ? kv('Package Power', `${data.cpu.powerW} W`) : '');

  const dgpuHtml = (data.graphics.dgpu || []).map((g, i) =>
    kv(`dGPU #${i + 1} (NVIDIA)`, `${g.name}${g.vramMB ? ` • ${g.vramMB}MB` : ''}${g.tempC !== null ? ` • ${g.tempC}°C` : ''}${g.utilizationPercent !== null ? ` • ${g.utilizationPercent}%` : ''}${typeof g.powerDrawW === 'number' ? ` • ${g.powerDrawW}W${typeof g.powerLimitW === 'number' ? ` / ${g.powerLimitW}W` : ''}` : ''}`)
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
  if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();

  // RAM & Storage tab
  document.getElementById('ramInfoList').innerHTML =
    kv('Total RAM', `${data.memory.totalGB.toFixed(2)} GB`) +
    kv('Used / Free', `${data.memory.usedGB.toFixed(2)} GB / ${data.memory.freeGB.toFixed(2)} GB`) +
    (data.memory.slots.length
      ? data.memory.slots.map((s, i) => kv(`Slot #${i + 1}`, `${s.sizeGB}GB ${s.type} ${s.clockSpeed}`)).join('')
      : kv('Slots', 'Detected via OS'));

  const nvmeList = data.storage.nvmeHealth || [];
  const diskHealthCardsHtml = nvmeList.length
    ? nvmeList.map(n => {
        const mt = `${n.mediaType || ''} ${n.type || ''} ${n.name || ''}`.toUpperCase();
        const isSSD = mt.includes('SSD') || mt.includes('NVME');
        const tempBad = typeof n.tempC === 'number' && (isSSD ? n.tempC >= 80 : n.tempC >= 60);
        const tempCaution = typeof n.tempC === 'number' && (isSSD ? (n.tempC >= 70 && n.tempC < 80) : (n.tempC >= 50 && n.tempC < 60));
        const wearBad = typeof n.wearPercent === 'number' && n.wearPercent >= 95;
        const wearCaution = typeof n.wearPercent === 'number' && n.wearPercent >= 80 && n.wearPercent < 95;
        const isBad = (n.healthStatus && n.healthStatus.toLowerCase() !== 'healthy') ||
          (typeof n.readErrorsUncorrected === 'number' && n.readErrorsUncorrected > 0) ||
          (typeof n.writeErrorsUncorrected === 'number' && n.writeErrorsUncorrected > 0) ||
          wearBad || tempBad;
        const isCaution = !isBad && (wearCaution || tempCaution);
        const statusLabel = isBad ? 'Bad' : isCaution ? 'Caution' : 'Good';
        const statusColor = isBad ? '#ef4444' : isCaution ? '#f59e0b' : '#10b981';
        const healthRem = typeof n.wearPercent === 'number' ? `${Math.max(0, 100 - n.wearPercent)}%` : 'N/A';
        const wearStr = typeof n.wearPercent === 'number' ? `${n.wearPercent}% (Life: ${healthRem})` : 'N/A';
        const tempStr = typeof n.tempC === 'number' ? `${n.tempC}°C` : 'N/A';
        const hoursStr = typeof n.powerOnHours === 'number' ? `${n.powerOnHours.toLocaleString()} hrs` : 'N/A';
        const errStr = `Read: ${n.readErrorsUncorrected ?? 'N/A'} / Write: ${n.writeErrorsUncorrected ?? 'N/A'}`;
        return `
          <div style="border:1px solid rgba(148,163,184,0.22);border-left:4px solid ${statusColor};border-radius:8px;padding:10px 12px;margin:8px 0;background:rgba(15,23,42,0.45);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
              <strong style="font-size:13px;">💿 ${n.name} <span class="muted" style="font-weight:400;">(${n.mediaType || 'Disk'})</span></strong>
              <span style="background:${statusColor};color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;">${statusLabel} • ${n.healthStatus || 'Unknown'}</span>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:12px;">
              <div><span class="muted">Temp:</span> <strong>${tempStr}</strong></div>
              <div><span class="muted">Wear:</span> <strong>${wearStr}</strong></div>
              <div><span class="muted">Power-On Hours:</span> <strong>${hoursStr}</strong></div>
              <div><span class="muted">Errors (Uncorr):</span> <strong>${errStr}</strong></div>
              <div><span class="muted">Firmware:</span> <strong>${n.firmwareVersion || 'N/A'}</strong></div>
              <div><span class="muted">Serial:</span> <strong>${n.serialNumber || 'N/A'}</strong></div>
            </div>
          </div>
        `;
      }).join('')
    : '';

  document.getElementById('diskInfoList').innerHTML =
    (data.storage.disks.length
      ? data.storage.disks.map(d => kv(d.name, `${d.sizeGB}GB ${d.type} • SMART: ${d.smartStatus}`)).join('')
      : '') +
    diskHealthCardsHtml +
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
        ${kv('BIOS Date', data.motherboard.biosDate || 'N/A')}
        ${kv('BIOS Serial', data.motherboard.biosSerial || data.system.serial || 'N/A')}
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

const sessionResults = {
  cpuBench: 'Not Run',
  cpuHeat: 'Not Run',
  gpuDgpu: 'Not Run',
  gpuIgpu: 'Not Run',
  ramBench: 'Not Run',
  diskBench: 'Not Run',
  interactive: {},
  physical: {}
};

const PHYSICAL_ITEMS = [
  ['hinges', 'Hinges & Lid (ပတ္တာ ချောင်/တင်း/ကွဲ)'],
  ['chassis', 'Body / Chassis & Scratches (ကိုယ်ထည် ကွဲ/ပိန်/ခြစ်ရာ)'],
  ['bezel', 'Screen Glass & Bezel (မှန်ကွဲ/ဘောင်ဟ)'],
  ['ports', 'USB / USB-C / HDMI / Audio Ports (ပေါက်များ ချောင်/ပျက်)'],
  ['charger', 'Charger & Cable (အားသွင်းကြိုး အစစ်/ပေါက်ပြဲ)'],
  ['wear', 'Keyboard & Palmrest Wear (Key ပွန်း/အရောင်ကျွတ်)'],
  ['fan', 'Fan & Cooling Noise (ပန်ကာအသံ — Smooth / Dusty / Grinding)']
];

// 100% SEPARATE Physical Condition Score (does NOT touch Hardware calculateOverallScore)
function calculatePhysicalScore() {
  const scoreMap = { good: 100, fair: 60, damaged: 0 };
  const rated = Object.values(sessionResults.physical).filter(v => v in scoreMap);
  if (rated.length === 0) {
    return { score: null, grade: '-', label: 'Not Checked Yet', color: '#94a3b8', ratedCount: 0 };
  }
  const avg = Math.round(rated.reduce((sum, v) => sum + scoreMap[v], 0) / rated.length);
  let grade = 'F';
  if (avg >= 95) grade = 'A+';
  else if (avg >= 85) grade = 'A';
  else if (avg >= 75) grade = 'B';
  else if (avg >= 60) grade = 'C';
  else if (avg >= 45) grade = 'D';

  let label, color;
  if (avg >= 90) { label = 'Mint / Like New'; color = '#10b981'; }
  else if (avg >= 75) { label = 'Good Used'; color = '#38bdf8'; }
  else if (avg >= 55) { label = 'Fair / Visible Wear'; color = '#f59e0b'; }
  else { label = 'Poor / Physical Damage'; color = '#ef4444'; }

  return { score: avg, grade, label, color, ratedCount: rated.length };
}

function renderPhysicalScore() {
  const ps = calculatePhysicalScore();
  const scoreEl = document.getElementById('physScoreVal');
  const gradeEl = document.getElementById('physGradeVal');
  const verdictEl = document.getElementById('physVerdictVal');
  if (scoreEl) {
    scoreEl.textContent = ps.score !== null ? `${ps.score}/100` : '--';
    scoreEl.style.color = ps.color;
  }
  if (gradeEl) {
    gradeEl.textContent = `GRADE ${ps.grade}`;
    gradeEl.style.color = ps.color;
  }
  if (verdictEl) {
    verdictEl.textContent = ps.score !== null ? `${ps.label} (${ps.ratedCount}/${PHYSICAL_ITEMS.length} rated)` : 'Not Checked Yet';
    verdictEl.style.color = ps.color;
  }
}

document.querySelectorAll('.phys-btns').forEach(group => {
  const key = group.dataset.phys;
  group.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      group.querySelectorAll('button').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      sessionResults.physical[key] = btn.dataset.val;
      renderPhysicalScore();
      if (key === 'fan') {
        const map = { good: 'pass', fair: 'warn', damaged: 'fail' };
        if (map[btn.dataset.val]) {
          reportStressResult('fanNoise', map[btn.dataset.val], `Fan: ${btn.dataset.val}`);
        }
      }
    });
  });
});

function buildPdfReportHtml() {
  const d = currentScan;
  if (!d) return '<h1>No scan data available</h1>';
  const sc = d.score || { overall: '--', grade: '-', verdict: { label: 'N/A', burmese: '' }, breakdown: {} };
  const dateStr = new Date().toLocaleString();
  const badgeColor = sc.overall >= 80 ? '#059669' : sc.overall >= 60 ? '#d97706' : '#dc2626';

  const slotsStr = d.memory.slots?.length
    ? d.memory.slots.map((s, i) => `Slot ${i + 1}: ${s.sizeGB}GB ${s.type} ${s.clockSpeed}`).join(' | ')
    : 'Detected via OS';
  const disksStr = d.storage.disks?.length
    ? d.storage.disks.map(dk => `${dk.name} (${dk.sizeGB}GB ${dk.type}, SMART: ${dk.smartStatus})`).join('<br>')
    : 'Detected via OS';
  const gpusStr = d.graphics.controllers?.length
    ? d.graphics.controllers.map(g => `${g.model}${g.vramMB ? ` (${g.vramMB}MB)` : ''}`).join('<br>')
    : 'Standard Display Adapter';
  const dispStr = d.graphics.displays?.length
    ? d.graphics.displays.map(dp => `${dp.resolution} @ ${dp.refreshRate}`).join(' | ')
    : `${window.screen.width}x${window.screen.height}`;

  const interactiveTests = [
    ['lcd', 'LCD / Dead Pixel'],
    ['sound', 'Sound & Microphone'],
    ['touchpad', 'Touchpad & Mouse'],
    ['touchscreen', 'Touchscreen'],
    ['keyboard', 'Keyboard Matrix'],
    ['webcam', 'Webcam']
  ];
  const interactiveRows = interactiveTests.map(([key, label]) => {
    const st = sessionResults.interactive[key] || 'not_tested';
    const badge = st === 'pass'
      ? '<span style="color:#059669;font-weight:700">PASS</span>'
      : st === 'fail'
        ? '<span style="color:#dc2626;font-weight:700">FAIL</span>'
        : st === 'skip'
          ? '<span style="color:#6b7280;font-weight:700">N/A</span>'
          : '<span style="color:#9ca3af">Not Tested</span>';
    return `<tr><td>${label}</td><td>${badge}</td></tr>`;
  }).join('');

  const breakdownRows = Object.entries(sc.breakdown || {}).map(([k, v]) => `
    <tr>
      <td style="text-transform:uppercase;font-weight:600">${k}</td>
      <td>${v.score !== null ? `${v.score} / 100` : (v.status === 'pending' ? 'Pending' : 'N/A')}</td>
      <td>${v.detail || '-'}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #111827; margin: 0; padding: 24px; background: #ffffff; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #ea580c; padding-bottom: 12px; margin-bottom: 18px; }
  .brand { font-size: 22px; font-weight: 800; color: #ea580c; }
  .sub { font-size: 11px; color: #6b7280; }
  .hero { display: flex; gap: 20px; align-items: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 18px; break-inside: avoid; }
  .score-box { width: 96px; height: 96px; border-radius: 50%; border: 6px solid ${badgeColor}; display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0; }
  .score-num { font-size: 28px; font-weight: 800; color: ${badgeColor}; line-height: 1; }
  .score-grade { font-size: 12px; font-weight: 700; color: #334155; margin-top: 2px; }
  .verdict { display: inline-block; background: ${badgeColor}; color: #fff; padding: 3px 10px; border-radius: 99px; font-weight: 700; font-size: 11px; margin-bottom: 4px; }
  h2 { font-size: 14px; color: #0f172a; border-left: 4px solid #ea580c; padding-left: 8px; margin: 16px 0 8px; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; break-inside: avoid; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; color: #334155; width: 28%; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .footer { margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 10px; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">🦁 FlameLion DeskCheck</div>
      <div class="sub">Hardware Inspection & Diagnostic Report</div>
    </div>
    <div style="text-align:right">
      <div><strong>${d.system.manufacturer} ${d.system.model}</strong></div>
      <div class="sub">Serial: ${d.system.serial} • ${d.system.os} (${d.system.arch})</div>
      <div class="sub">Generated: ${dateStr}</div>
    </div>
  </div>

  <div class="hero">
    <div class="score-box">
      <div class="score-num">${sc.overall}</div>
      <div class="score-grade">GRADE ${sc.grade}</div>
    </div>
    <div>
      <div class="verdict">${sc.verdict.label}</div>
      <div style="font-size:15px;font-weight:700;margin-bottom:4px;">Overall Hardware Score: ${sc.overall} / 100</div>
      <div style="color:#475569">${sc.verdict.burmese || ''}</div>
    </div>
  </div>

  <h2>1. Installed Hardware Specifications</h2>
  <table>
    <tr><th>Processor (CPU)</th><td>${d.cpu.brand} (${d.cpu.physicalCores}P / ${d.cpu.cores}T @ ${d.cpu.speedGHz || 'N/A'} GHz${typeof d.cpu.powerW === 'number' ? ` • ${d.cpu.powerW}W` : ''})</td></tr>
    <tr><th>Memory (RAM)</th><td>${d.memory.totalGB.toFixed(1)} GB Total • ${slotsStr}</td></tr>
    <tr><th>Storage Drives</th><td>${disksStr}${(d.storage.nvmeHealth || []).length ? '<br>' + d.storage.nvmeHealth.map(n => `• ${n.name} [${n.healthStatus || 'Unknown'}]${n.tempC !== null ? ` • ${n.tempC}°C` : ''}${n.wearPercent !== null ? ` • Wear: ${n.wearPercent}%` : ''}${n.powerOnHours !== null ? ` • ${n.powerOnHours}h` : ''} • Err R/W: ${n.readErrorsUncorrected ?? 'N/A'}/${n.writeErrorsUncorrected ?? 'N/A'} • FW: ${n.firmwareVersion || 'N/A'} • S/N: ${n.serialNumber || 'N/A'}`).join('<br>') : ''}</td></tr>
    <tr><th>Graphics (GPU)</th><td>${gpusStr}${(d.graphics.dgpu || []).some(g => typeof g.powerDrawW === 'number') ? '<br>' + d.graphics.dgpu.filter(g => typeof g.powerDrawW === 'number').map(g => `• ${g.name}: ${g.powerDrawW}W${typeof g.powerLimitW === 'number' ? ` / ${g.powerLimitW}W` : ''}`).join('<br>') : ''}</td></tr>
    <tr><th>Display</th><td>${dispStr}</td></tr>
    <tr><th>Battery & Power</th><td>${d.battery.hasBattery ? `Health: ${d.battery.healthPercent ?? 'N/A'}% • Wear: ${d.battery.wearPercent ?? 'N/A'}% • Charge: ${d.battery.percent ?? 'N/A'}% • Cycles: ${d.battery.cycleCount ?? 'N/A'}` : 'No Battery (AC / Desktop)'} • AC: ${d.battery.acConnected ? 'Connected' : 'Unplugged'}${typeof d.battery.powerDrawW === 'number' ? ` • Power: ${d.battery.powerDrawW}W` : ''}${d.battery.voltage ? ` • ${d.battery.voltage}V` : ''}</td></tr>
    <tr><th>Motherboard & BIOS</th><td>${d.motherboard.manufacturer} ${d.motherboard.model} • BIOS: ${d.motherboard.biosVersion} • Date: ${d.motherboard.biosDate || 'N/A'} • BIOS Serial: ${d.motherboard.biosSerial || d.system.serial || 'N/A'}</td></tr>
    <tr><th>Security & BIOS Lock</th><td>BIOS Lock: <strong>${d.security.biosLock}</strong> • BitLocker: ${d.security.bitlocker} • TPM: ${d.security.tpm} • Activation: ${d.security.activation}</td></tr>
  </table>

  <h2>2. Performance & Stress Test Results</h2>
  <table>
    <tr><th>CPU Quick Benchmark</th><td>${sessionResults.cpuBench}</td></tr>
    <tr><th>CPU Heat Stress Test</th><td>${sessionResults.cpuHeat}</td></tr>
    ${hasDualGpu(d)
      ? `<tr><th>GPU Stress (Add-on / dGPU)</th><td>${sessionResults.gpuDgpu}</td></tr><tr><th>GPU Stress (Built-in / iGPU)</th><td>${sessionResults.gpuIgpu}</td></tr>`
      : `<tr><th>GPU Stress (Built-in / iGPU)</th><td>${sessionResults.gpuIgpu}</td></tr>`}
    <tr><th>RAM Stability (128MB)</th><td>${sessionResults.ramBench}</td></tr>
    <tr><th>Storage Speed (64MB)</th><td>${sessionResults.diskBench}</td></tr>
  </table>

  <div class="grid2">
    <div>
      <h2>3. Score Breakdown</h2>
      <table>
        <tr><th>Category</th><th>Score</th><th>Detail</th></tr>
        ${breakdownRows}
      </table>
    </div>
    <div>
      <h2>4. Interactive Hardware Checklist</h2>
      <table>
        <tr><th>Device Test</th><th>Status</th></tr>
        ${interactiveRows}
      </table>
    </div>
  </div>

  ${(() => {
    const ps = calculatePhysicalScore();
    const physRows = PHYSICAL_ITEMS.map(([key, label]) => {
      const val = sessionResults.physical[key] || 'not_checked';
      const badge = val === 'good'
        ? '<span style="color:#059669;font-weight:700">GOOD (100)</span>'
        : val === 'fair'
          ? '<span style="color:#d97706;font-weight:700">FAIR (60)</span>'
          : val === 'damaged'
            ? '<span style="color:#dc2626;font-weight:700">DAMAGED (0)</span>'
            : val === 'na'
              ? '<span style="color:#6b7280;font-weight:700">N/A</span>'
              : '<span style="color:#9ca3af">Not Checked</span>';
      return `<tr><td>${label}</td><td>${badge}</td></tr>`;
    }).join('');
    const summaryText = ps.score !== null
      ? `<strong style="color:${ps.color}">${ps.score} / 100 (Grade ${ps.grade}) — ${ps.label}</strong>`
      : '<span style="color:#6b7280">Not Checked Yet</span>';
    return `
      <h2>5. Physical Condition Check (Separate Score — Independent of Hardware Score)</h2>
      <div style="margin-bottom:8px;padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <strong>Physical Condition Score:</strong> ${summaryText}
      </div>
      <table>
        <tr><th>Physical Inspection Item</th><th>Condition</th></tr>
        ${physRows}
      </table>
    `;
  })()}

  <div class="footer">Generated by FlameLion DeskCheck Portable Inspector • ${dateStr}</div>
</body>
</html>`;
}

document.getElementById('btnRescan').addEventListener('click', fetchScan);
document.getElementById('btnExport').addEventListener('click', async () => {
  const btn = document.getElementById('btnExport');
  if (!currentScan) return;
  const safeModel = (currentScan.system?.model || 'Laptop').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `FlameLion-DeskCheck-${safeModel}.pdf`;
  const html = buildPdfReportHtml();

  if (window.flameLionAPI?.exportPdfReport) {
    btn.disabled = true;
    btn.textContent = '⏳ Saving PDF...';
    try {
      const res = await window.flameLionAPI.exportPdfReport(html, filename);
      if (res?.ok) {
        btn.textContent = '✅ PDF Saved!';
        setTimeout(() => { btn.textContent = '📄 Save PDF Report'; }, 2500);
      } else if (!res?.canceled) {
        alert('PDF export failed: ' + (res?.error || 'Unknown error'));
        btn.textContent = '📄 Save PDF Report';
      } else {
        btn.textContent = '📄 Save PDF Report';
      }
    } finally {
      btn.disabled = false;
    }
  } else {
    // Browser mode fallback: download clean HTML report file directly (no print dialog)
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace('.pdf', '.html');
    a.click();
    URL.revokeObjectURL(url);
  }
});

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
    const lowScaling = res.threadsUsed >= 4 && res.multiCoreKOps < res.singleCoreKOps * 1.5;
    const txt = `Single-Core: ${res.singleCoreKOps.toLocaleString()} kOps/s • Multi-Core (${res.threadsUsed}T): ${res.multiCoreKOps.toLocaleString()} kOps/s • Rating: ${res.rating}` +
      (res.tempAfterC ? ` • Temp: ${res.tempAfterC}°C` : '') +
      (lowScaling ? ' • ⚠️ Low Multi-Core Scaling / Throttling' : '');
    out.textContent = txt;
    sessionResults.cpuBench = txt;
    if (lowScaling && currentScan?.score?.breakdown?.cpu?.status !== 'fail') {
      reportStressResult('cpuHeat', 'warn', 'Low Multi-Core Scaling / Throttling');
    }
  } catch (err) {
    out.textContent = `CPU benchmark failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

const savedStressResults = {};

function formatTestedAt(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString();
  } catch (_) {
    return '';
  }
}

function renderLastTested() {
  const setEl = (id, item, labelPrefix = '') => {
    const el = document.getElementById(id);
    if (!el) return;
    if (item && item.testedAt) {
      el.textContent = `🕒 Last tested${labelPrefix}: ${formatTestedAt(item.testedAt)}${item.detail ? ` (${item.detail})` : ''}`;
    } else {
      el.textContent = '';
    }
  };

  setEl('cpuLastTested', savedStressResults.cpuHeat);
  setEl('ramLastTested', savedStressResults.ramBench);
  setEl('diskLastTested', savedStressResults.diskBench);

  const gpuEl = document.getElementById('gpuLastTested');
  if (gpuEl) {
    const parts = [];
    if (savedStressResults.gpuIgpu?.testedAt) parts.push(`iGPU: ${formatTestedAt(savedStressResults.gpuIgpu.testedAt)}`);
    if (savedStressResults.gpuDgpu?.testedAt) parts.push(`dGPU: ${formatTestedAt(savedStressResults.gpuDgpu.testedAt)}`);
    if (!parts.length && savedStressResults.gpuStress?.testedAt) parts.push(formatTestedAt(savedStressResults.gpuStress.testedAt));
    gpuEl.textContent = parts.length ? `🕒 Last tested — ${parts.join(' • ')}` : '';
  }
}

async function reportStressResult(type, status, detail, testedAt) {
  savedStressResults[type] = {
    status,
    detail,
    testedAt: testedAt || Date.now()
  };
  renderLastTested();
  if (typeof saveSessionState === 'function') saveSessionState();
  try {
    const resp = await fetch('/api/stress-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, status, detail })
    });
    const res = await resp.json();
    if (res?.score) {
      if (currentScan) currentScan.score = res.score;
      renderScore(res.score);
    }
  } catch (_) {}
}

async function clearStressTest(types, uiResetFn) {
  for (const t of types) {
    delete savedStressResults[t];
  }
  if (typeof uiResetFn === 'function') uiResetFn();
  renderLastTested();
  if (typeof saveSessionState === 'function') saveSessionState();
  try {
    const resp = await fetch('/api/stress-result/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ types })
    });
    const res = await resp.json();
    if (res?.score) {
      if (currentScan) currentScan.score = res.score;
      renderScore(res.score);
    }
  } catch (_) {}
}

document.getElementById('btnClearCpu')?.addEventListener('click', () => {
  clearStressTest(['cpuHeat'], () => {
    sessionResults.cpu = null;
    const out = document.getElementById('cpuBenchResult');
    if (out) out.textContent = 'Cleared — Ready to run CPU Quick Bench or Heat Stress';
  });
});

document.getElementById('btnClearGpu')?.addEventListener('click', () => {
  clearStressTest(['gpuStress', 'gpuIgpu', 'gpuDgpu'], () => {
    sessionResults.gpu = null;
    gpuSlotStatus.igpu = null;
    gpuSlotStatus.dgpu = null;
    if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();
    const out = document.getElementById('gpuFpsOut');
    if (out) out.textContent = 'Cleared — Ready to run GPU 3D Stress Test';
  });
});

document.getElementById('btnClearRam')?.addEventListener('click', () => {
  clearStressTest(['ramBench'], () => {
    sessionResults.ram = null;
    const out = document.getElementById('ramBenchResult');
    if (out) out.textContent = 'Cleared — Ready to run RAM Test';
  });
});

document.getElementById('btnClearDisk')?.addEventListener('click', () => {
  clearStressTest(['diskBench'], () => {
    sessionResults.disk = null;
    const out = document.getElementById('diskBenchResult');
    if (out) out.textContent = 'Cleared — Ready to run Storage Speed or Surface Test';
  });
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
    const ddrType = (currentScan?.memory?.slots?.[0]?.type || '').toUpperCase();
    const minBw = ddrType.includes('DDR5') ? 2500 : ddrType.includes('DDR4') ? 1500 : ddrType.includes('DDR3') ? 800 : 800;
    const isSlowBw = res.ok && typeof res.bandwidthMBs === 'number' && res.bandwidthMBs < minBw;
    const ramSt = !res.ok ? 'fail' : isSlowBw ? 'warn' : 'pass';
    const ramDetail = !res.ok
      ? res.status
      : isSlowBw
        ? `Low ${ddrType || 'RAM'} Bandwidth (${res.bandwidthMBs} MB/s < ${minBw} MB/s)`
        : `${res.status} (${res.bandwidthMBs} MB/s)`;
    const ramColor = !res.ok ? '#ef4444' : isSlowBw ? '#f59e0b' : '#10b981';
    const ramHuman = !res.ok
      ? `❌ FAIL — 128MB RAM bit-pattern test မှာ Memory Errors တွေ့ရှိပါတယ် (RAM ပျက်နေပါတယ်)`
      : isSlowBw
        ? `⚠️ WARN — 0 Errors, but ${ddrType || 'RAM'} speed is slow (${res.bandwidthMBs} MB/s < ${minBw} MB/s expected) • RAM Speed ပုံမှန်ထက် နှေးနေပါတယ်`
        : `✅ PASS — Tested 128MB RAM read/write: 0 Memory Errors & ${res.bandwidthMBs} MB/s (≥ ${minBw} MB/s for ${ddrType || 'RAM'}) • RAM Error မရှိဘဲ Speed ပုံမှန်ဖြစ်လို့ ကောင်းမွန်ပါတယ်`;
    out.innerHTML = `<span style="color:${ramColor};font-weight:700">${ramHuman}</span>`;
    sessionResults.ramBench = ramHuman;
    reportStressResult('ramBench', ramSt, ramDetail);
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
    const primaryDisk = currentScan?.storage?.disks?.[0] || {};
    const primaryNvme = currentScan?.storage?.nvmeHealth?.[0] || {};
    const driveDesc = `${primaryDisk.interfaceType || ''} ${primaryDisk.type || ''} ${primaryDisk.name || ''} ${primaryNvme.mediaType || ''} ${primaryNvme.name || ''}`.toUpperCase();
    const isNvme = driveDesc.includes('NVME');
    const isSsd = !isNvme && driveDesc.includes('SSD');
    const driveLabel = isNvme ? 'NVMe SSD' : isSsd ? 'SATA SSD' : 'HDD';
    const minRead = isNvme ? 400 : isSsd ? 150 : 40;

    let st = 'pass';
    let detail = `Read ${res.readMBs} MB/s`;
    if (res.readMBs < minRead) {
      st = 'warn';
      detail = `${driveLabel} Slow (${res.readMBs} MB/s < ${minRead} MB/s)`;
    }

    const color = st === 'warn' ? '#f59e0b' : '#10b981';
    const humanTxt = st === 'warn'
      ? `⚠️ WARN — Tested 64MB ${driveLabel}: Read ${res.readMBs} MB/s (expected ≥ ${minRead} MB/s), Write ${res.writeMBs} MB/s • Disk Speed ပုံမှန်ထက် နှေးနေပါတယ်`
      : `✅ PASS — Tested 64MB ${driveLabel}: Read ${res.readMBs} MB/s, Write ${res.writeMBs} MB/s (≥ ${minRead} MB/s) • Disk အဖတ်/အရေး မြန်နှုန်း ကောင်းမွန်ပါတယ်`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${humanTxt}</span>`;
    sessionResults.diskBench = humanTxt;
    reportStressResult('diskBench', st, detail);
  } catch (err) {
    out.textContent = `Disk benchmark failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

async function runSurfaceVerify(sizeMB, btnEl) {
  const out = document.getElementById('diskBenchResult');
  if (btnEl) btnEl.disabled = true;
  out.textContent = `🔍 Running ${sizeMB}MB Random Surface Verify (1MB blocks)...`;
  try {
    const resp = await fetch('/api/bench/surface', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sizeMB })
    });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    const color = res.status === 'fail' ? '#ef4444' : res.status === 'warn' ? '#f59e0b' : '#10b981';
    const humanTxt = res.status === 'fail'
      ? `❌ FAIL — ${sizeMB}MB Random Read Test: ${res.ioErrors} I/O Errors found • Disk ဖတ်ရာမှာ Error ရှိနေပါတယ်`
      : res.status === 'warn'
        ? `⚠️ WARN — ${sizeMB}MB Random Read Test: 0 Errors, slow latency spike (Max ${res.maxLatencyMs}ms) • Disk ဖတ်ရာမှာ ထစ်ငေါ့နေပါတယ်`
        : `✅ PASS — Tested ${sizeMB}MB random block reads: 0 I/O Errors (Avg ${res.avgLatencyMs}ms, Max ${res.maxLatencyMs}ms < 500ms) • Disk ဖတ်ရာမှာ Error/ထစ်ငေါ့မှု မရှိလို့ ကောင်းမွန်ပါတယ်`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${humanTxt}</span>`;
    sessionResults.diskBench = humanTxt;
    reportStressResult('diskBench', res.status, res.label);
  } catch (err) {
    out.textContent = `Surface Verify failed: ${err.message}`;
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

document.getElementById('btnSurfaceSample')?.addEventListener('click', (e) => runSurfaceVerify(32, e.currentTarget));
document.getElementById('btnSurfaceHome')?.addEventListener('click', (e) => runSurfaceVerify(256, e.currentTarget));

async function runDeepRam(mode, btnEl) {
  const out = document.getElementById('ramBenchResult');
  if (btnEl) btnEl.disabled = true;
  out.textContent = mode === 'home'
    ? '🔬 Running Home Deep RAM Burn-in (55% Free RAM × 5-Pass Bit Patterns)...'
    : '🔥 Running Shop Deep RAM Stress (35% Free RAM × 5-Pass Bit Patterns)...';
  try {
    const resp = await fetch('/api/bench/ram-deep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    const ddrType = (currentScan?.memory?.slots?.[0]?.type || '').toUpperCase();
    const minBw = ddrType.includes('DDR5') ? 2500 : ddrType.includes('DDR4') ? 1500 : ddrType.includes('DDR3') ? 800 : 1000;
    const isDrop = res.dropPct > 25;
    const isSlow = res.ok && res.bandwidthMBs < minBw;
    const ramSt = !res.ok ? 'fail' : (isDrop || isSlow) ? 'warn' : 'pass';
    const color = ramSt === 'fail' ? '#ef4444' : ramSt === 'warn' ? '#f59e0b' : '#10b981';
    const humanTxt = ramSt === 'fail'
      ? `❌ FAIL — ${res.testedMB}MB × 5-Pass: ${res.errors} Memory Bit Errors found • RAM ပျက်နေပါတယ် (မဝယ်သင့်ပါ)`
      : ramSt === 'warn'
        ? `⚠️ WARN — ${res.testedMB}MB × 5-Pass: 0 Errors, Start ${res.startBandwidthMBs} → End ${res.endBandwidthMBs} MB/s (${isDrop ? `Drop -${res.dropPct}%` : `Slow < ${minBw} MB/s`}) • RAM Speed ကျနေပါတယ်`
        : `✅ PASS — Tested ${res.testedMB}MB × 5-Pass Bit Patterns: 0 Memory Errors • Avg ${res.bandwidthMBs} MB/s (Start ${res.startBandwidthMBs} → End ${res.endBandwidthMBs} MB/s) • RAM အရည်အသွေး ကောင်းမွန်ပါတယ်`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${humanTxt}</span>`;
    sessionResults.ramBench = humanTxt;
    reportStressResult('ramBench', ramSt, `${res.testedMB}MB×5: ${res.errors} err, ${res.bandwidthMBs} MB/s`);
  } catch (err) {
    out.textContent = `Deep RAM Stress failed: ${err.message}`;
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

document.getElementById('btnRamDeepShop')?.addEventListener('click', (e) => runDeepRam('shop', e.currentTarget));
document.getElementById('btnRamDeepHome')?.addEventListener('click', (e) => runDeepRam('home', e.currentTarget));
document.getElementById('btnHeat300')?.addEventListener('click', () => startHeatStress(300));

// --- Sustained CPU Heat Stress (30s / 60s) with smooth 1s progress bar & verdict ---
let cpuHeatTimer = null;
let cpuHeatStartMs = 0;
let cpuHeatDurSec = 0;
let cpuHeatPeakTemp = null;
let cpuHeatLatestTemp = null;
let cpuHeatLatestLoad = 0;

function getThermalVerdict(peakC, label = 'Cooling') {
  if (peakC === null) return { status: 'pass', color: '#f59e0b', text: `⚠️ PASS (Load OK) — N/A (Sensor Restricted)` };
  if (peakC < 80) return { status: 'pass', color: '#10b981', text: `✅ PASS — Excellent ${label} (Peak ${peakC}°C < 80°C) • ကောင်းမွန်ပါတယ်` };
  if (peakC <= 90) return { status: 'warn', color: '#f59e0b', text: `⚠️ WARN — Warm (Peak ${peakC}°C) • ဖုန်ရှင်း/Thermal Paste လဲသင့်` };
  return { status: 'fail', color: '#ef4444', text: `❌ FAIL — Overheating! (Peak ${peakC}°C > 90°C) • အပူလွန်နေပါတယ်` };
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
  sessionResults.cpuHeat = `${prefix}${v.text}`;
  if (out) out.innerHTML = `<span style="color:${v.color};font-weight:700">${prefix}${v.text}</span>`;
  reportStressResult('cpuHeat', v.status, cpuHeatPeakTemp !== null ? `Peak ${cpuHeatPeakTemp}°C` : 'Load OK (Temp N/A)');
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
let gpuActiveRenderer = '';

function getGpuTierExpectedFps(rendererName, isIgpu) {
  const name = (rendererName || '').toLowerCase();
  // Detect screen refresh rate (default 60Hz) for VSync-aware cap
  const rawHz = currentScan?.graphics?.displays?.[0]?.refreshRate || '60 Hz';
  const screenHz = parseInt(rawHz, 10) || 60;
  const vsyncCap = Math.round(screenHz * 0.85);

  let tierName = 'Standard GPU';
  let rawExpected = isIgpu ? 15 : 45;

  if (/rtx\s*(40[789]0|50[789]0|30[789]0)|rx\s*(68|69|78|79)\d\d/i.test(name)) {
    tierName = 'Tier 1 (High-End Gaming)';
    rawExpected = 110;
  } else if (/rtx\s*(40[56]0|50[56]0|30[56]0|20[678]0)|rx\s*(66|67|76|77)\d\d/i.test(name)) {
    tierName = 'Tier 2 (Mid-Range Gaming)';
    rawExpected = 75;
  } else if (/gtx\s*16[56]0|rtx\s*2050|mx\s*[45]50|quadro|rtx\s*a\d+|rx\s*(55|56|65)\d\d/i.test(name)) {
    tierName = 'Tier 3 (Entry Gaming / Pro)';
    rawExpected = 45;
  } else if (/iris\s*xe|arc|radeon.*(680m|780m|880m|890m|vega)/i.test(name)) {
    tierName = 'Tier 4 (Modern iGPU)';
    rawExpected = 25;
  } else if (/uhd|hd\s*graphics|intel|integrated/i.test(name) || isIgpu) {
    tierName = 'Tier 5 (Basic iGPU)';
    rawExpected = 12;
  }

  const expectedFps = Math.min(rawExpected, vsyncCap);
  return { tierName, expectedFps, screenHz };
}

function isDiscreteGpuName(name) {
  return /nvidia|rtx|gtx|quadro|radeon\s*rx|arc\s*a\d/i.test(name || '');
}

function hasDualGpu(scan) {
  const ctrls = scan?.graphics?.controllers || [];
  const dgpuList = scan?.graphics?.dgpu || [];
  const hasDgpu = dgpuList.length > 0 || ctrls.some(c => isDiscreteGpuName(c.model));
  const hasIgpu = ctrls.some(c => !isDiscreteGpuName(c.model));
  return hasDgpu && hasIgpu;
}

const gpuSlotStatus = { igpu: null, dgpu: null };

function renderGpuSlotStrip() {
  const el = document.getElementById('gpuSlotStrip');
  if (!el) return;
  const dual = hasDualGpu(currentScan);
  const pill = (title, slot) => {
    const st = slot?.status;
    const color = st === 'fail' ? '#ef4444' : st === 'warn' ? '#f59e0b' : st === 'pass' ? '#10b981' : '#94a3b8';
    const badge = st ? st.toUpperCase() : 'NOT RUN';
    const sub = slot ? `${slot.renderer} • ${slot.avgFps} FPS` : 'Waiting for stress test';
    return `
      <div style="flex:1;min-width:210px;border:1px solid rgba(148,163,184,0.22);border-left:4px solid ${color};border-radius:8px;padding:8px 10px;background:rgba(15,23,42,0.55);font-size:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong>${title}</strong>
          <span style="background:${color};color:#fff;font-size:10px;font-weight:700;padding:2px 7px;border-radius:99px;">${badge}</span>
        </div>
        <div class="muted" style="margin-top:3px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${sub}">${sub}</div>
      </div>
    `;
  };

  if (dual) {
    const canSwitch = Boolean(window.flameLionAPI?.switchGpu);
    const switchBtns = canSwitch
      ? `<div class="row-gap" style="margin-top:8px;">
           <button id="btnSwitchDgpu" class="btn btn-secondary" style="padding:5px 10px;font-size:11.5px;">🚀 Switch to dGPU</button>
           <button id="btnSwitchIgpu" class="btn btn-secondary" style="padding:5px 10px;font-size:11.5px;">🔋 Switch to iGPU</button>
           <span class="muted" style="font-size:11px;">(Auto-relaunches &amp; keeps your test scores)</span>
         </div>`
      : `<div class="muted" style="font-size:11px;margin-top:6px;">💡 Windows 10/11 Tip: To test the other GPU, switch in <strong>Settings → System → Display → Graphics</strong> (Power Saving = iGPU / High Performance = dGPU).</div>`;
    el.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        ${pill('Slot 1: Built-in (iGPU)', gpuSlotStatus.igpu)}
        ${pill('Slot 2: Add-on (dGPU)', gpuSlotStatus.dgpu)}
      </div>
      ${switchBtns}
    `;
    if (canSwitch) {
      document.getElementById('btnSwitchDgpu')?.addEventListener('click', () => {
        saveSessionState();
        window.flameLionAPI.switchGpu('dgpu');
      });
      document.getElementById('btnSwitchIgpu')?.addEventListener('click', () => {
        saveSessionState();
        window.flameLionAPI.switchGpu('igpu');
      });
    }
  } else {
    el.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        ${pill('Built-in GPU (iGPU)', gpuSlotStatus.igpu)}
      </div>
    `;
  }
}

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

      const isDgpu = isDiscreteGpuName(gpuActiveRenderer);
      const isIgpu = !isDgpu;
      const targetLabel = isIgpu ? 'Built-in (iGPU)' : 'Add-on (dGPU)';
      const { tierName, expectedFps, screenHz } = getGpuTierExpectedFps(gpuActiveRenderer, isIgpu);
      const onBattery = currentScan?.battery?.hasBattery && !currentScan?.battery?.acConnected;
      const tempWarn = !isIgpu && peakGpuTemp !== null && peakGpuTemp >= 85 && peakGpuTemp <= 90;
      const tempFail = !isIgpu && peakGpuTemp !== null && peakGpuTemp > 90;
      const fpsOk = avgFps >= expectedFps;

      let verdict;
      if (tempFail) {
        verdict = { status: 'fail', color: '#ef4444', text: `❌ FAIL — GPU Overheating (${peakGpuTemp}°C > 90°C) • အပူလွန်နေပါတယ်` };
      } else if (throttled) {
        verdict = { status: 'warn', color: '#f59e0b', text: `⚠️ WARN — FPS Throttling (-${dropPct}%) • အပူကြောင့် FPS ကျသွားတယ်` };
      } else if (tempWarn) {
        verdict = { status: 'warn', color: '#f59e0b', text: `⚠️ WARN — GPU Warm (${peakGpuTemp}°C) • ဖုန်ရှင်း/Thermal Paste လဲသင့်` };
      } else if (!fpsOk) {
        const batHint = onBattery ? ' (On Battery — Plug in Charger!)' : ' (Check Driver / Power)';
        verdict = { status: 'warn', color: '#f59e0b', text: `⚠️ WARN — Below Expected for ${tierName} (<${expectedFps} FPS @ ${screenHz}Hz)${batHint}` };
      } else {
        verdict = { status: 'pass', color: '#10b981', text: `✅ PASS — ${targetLabel} Healthy & Above Expected (${tierName}) • ကောင်းမွန်ပါတယ်` };
      }
      const tempSummary = (!isIgpu && peakGpuTemp !== null) ? ` • Peak Temp: ${peakGpuTemp}°C` : '';
      const throttleStr = gpuFpsSamples.length >= 10 ? ` • Start ${startAvg} → End ${endAvg} FPS` : '';
      const batNote = onBattery ? ' • ⚡ On Battery' : '';
      const prefix = completed ? `Finished (${gpuBenchDurationSec}s)` : 'Stopped';
      const activeGpuTag = `Active GPU: ${gpuActiveRenderer || 'WebGL GPU'}`;
      const summaryLine = `${prefix} [${activeGpuTag}]: ${verdict.text} | Avg: ${avgFps} FPS (Expected ≥${expectedFps}, Min: ${minFps})${throttleStr}${tempSummary}${batNote}`;
      if (isDgpu) {
        sessionResults.gpuDgpu = summaryLine;
        gpuSlotStatus.dgpu = { status: verdict.status, renderer: gpuActiveRenderer || 'dGPU', avgFps };
      } else {
        sessionResults.gpuIgpu = summaryLine;
        gpuSlotStatus.igpu = { status: verdict.status, renderer: gpuActiveRenderer || 'iGPU', avgFps };
      }
      renderGpuSlotStrip();
      fpsOut.innerHTML = `<span style="color:${verdict.color};font-weight:700">${prefix}: ${verdict.text}</span><br><span class="muted"><strong>${activeGpuTag}</strong> • Avg: ${avgFps} FPS (Expected ≥${expectedFps} @ ${screenHz}Hz, Min: ${minFps})${throttleStr}${tempSummary}${batNote}</span>`;
      reportStressResult(isDgpu ? 'gpuDgpu' : 'gpuIgpu', verdict.status, `${targetLabel} (${gpuActiveRenderer || 'GPU'}) Avg ${avgFps} FPS${tempSummary}`);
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

  // Recreate canvas so WebGL initializes cleanly on the active OS-assigned GPU
  const wrap = document.getElementById('gpuCanvasWrap');
  if (wrap) wrap.innerHTML = '<canvas id="gpuCanvas" width="640" height="260" class="gpu-canvas" style="height:220px;"></canvas>';
  const canvas = document.getElementById('gpuCanvas');
  const gl = canvas.getContext('webgl', { antialias: false })
    || canvas.getContext('experimental-webgl');

  let frames = 0;
  let lastSec = performance.now();

  if (gl) {
    let renderer = 'WebGL (High-Performance)';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer;
    gpuActiveRenderer = renderer;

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
        const pwrStr = typeof latestGpuPowerW === 'number' ? ` • Power: ${latestGpuPowerW}W` : '';
        fpsOut.textContent = `🔥 ${Math.min(gpuBenchDurationSec, Math.floor(elapsedSec))}/${gpuBenchDurationSec}s (${pct}%) • Active GPU: ${gpuActiveRenderer} • FPS: ${frames}${tempStr}${loadStr}${pwrStr}`;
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
      fpsOut.textContent = `🔥 ${Math.min(gpuBenchDurationSec, Math.floor(elapsedSec))}/${gpuBenchDurationSec}s (${pct}%) • FPS: ${frames} (2D)`;
      frames = 0;
      lastSec = now;
    }
    if (elapsedSec >= gpuBenchDurationSec) {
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
  sessionResults.interactive[test] = status;
  if (typeof saveSessionState === 'function') saveSessionState();
  group.querySelectorAll('button').forEach(b => b.classList.remove('selected'));
  const sel = status === 'pass' ? '.btn-pass' : status === 'fail' ? '.btn-fail' : '.btn-na';
  group.querySelector(sel)?.classList.add('selected');
  const res = await fetch('/api/interactive-result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ test, status })
  }).then(r => r.json());
  if (res.score) {
    if (currentScan) currentScan.score = res.score;
    renderScore(res.score);
  }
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

// Stereo Speaker Test — Full Do-Re-Mi-Fa-Sol-La-Ti-Do Scale
const SCALE_NOTES = [
  { name: 'Do', freq: 261.63 },
  { name: 'Re', freq: 293.66 },
  { name: 'Mi', freq: 329.63 },
  { name: 'Fa', freq: 349.23 },
  { name: 'Sol', freq: 392.00 },
  { name: 'La', freq: 440.00 },
  { name: 'Ti', freq: 493.88 },
  { name: 'Do', freq: 523.25 }
];

function playTone(panValue) {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const sideLabel = panValue < 0 ? '◀ Left Speaker' : panValue > 0 ? 'Right Speaker ▶' : 'Stereo';
  const statusEl = document.getElementById('micStatus');
  if (statusEl) statusEl.textContent = `🔊 ${sideLabel}: Playing Do - Re - Mi - Fa - Sol - La - Ti - Do`;

  const now = audioCtx.currentTime;
  const noteDur = 0.24;
  const gap = 0.04;

  SCALE_NOTES.forEach((note, idx) => {
    const start = now + idx * (noteDur + gap);
    const osc = audioCtx.createOscillator();
    const panner = audioCtx.createStereoPanner();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(note.freq, start);
    panner.pan.setValueAtTime(panValue, start);

    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.28, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, start + noteDur);

    osc.connect(panner).connect(gain).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + noteDur + 0.02);
  });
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

let latestGpuPowerW = null;
let latestCpuPowerW = null;

// Session Persistence across 1-Click GPU Switch relaunches
const SESSION_STORAGE_KEY = 'flamelion_session_v1';

function saveSessionState() {
  try {
    const payload = {
      sessionResults,
      gpuSlotStatus,
      savedStressResults,
      savedAt: Date.now()
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch (_) {}
}

async function restoreSessionState() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.sessionResults && typeof parsed.sessionResults === 'object') {
      Object.assign(sessionResults, parsed.sessionResults);
      if (parsed.sessionResults.interactive && typeof parsed.sessionResults.interactive === 'object') {
        sessionResults.interactive = { ...parsed.sessionResults.interactive };
      }
      if (parsed.sessionResults.physical && typeof parsed.sessionResults.physical === 'object') {
        sessionResults.physical = { ...parsed.sessionResults.physical };
      }
    }
    if (parsed.gpuSlotStatus && typeof parsed.gpuSlotStatus === 'object') {
      gpuSlotStatus.igpu = parsed.gpuSlotStatus.igpu || null;
      gpuSlotStatus.dgpu = parsed.gpuSlotStatus.dgpu || null;
    }
    // Re-apply Physical Check button highlights & Physical Score
    document.querySelectorAll('.phys-btns').forEach(group => {
      const key = group.dataset.phys;
      const val = sessionResults.physical?.[key];
      if (val) {
        group.querySelectorAll('button').forEach(b => {
          b.classList.toggle('selected', b.dataset.val === val);
        });
      }
    });
    if (typeof renderPhysicalScore === 'function') renderPhysicalScore();
    if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();

    // Sync restored stress results back to backend so Overall Score includes both iGPU & dGPU
    if (parsed.savedStressResults && typeof parsed.savedStressResults === 'object') {
      for (const [type, item] of Object.entries(parsed.savedStressResults)) {
        if (item && item.status) {
          const ts = item.testedAt || parsed.savedAt || Date.now();
          savedStressResults[type] = { ...item, testedAt: ts };
          await reportStressResult(type, item.status, item.detail || '', ts);
        }
      }
    }
    if (typeof renderLastTested === 'function') renderLastTested();
  } catch (_) {}
}

// Socket.IO live telemetry
socket.on('hardware:live', (t) => {
  document.getElementById('liveCpu').textContent = `${t.cpuLoad}%`;
  document.getElementById('liveTemp').textContent = t.cpuTemp ? `${t.cpuTemp}°C` : (t.gpuTemp ? `GPU ${t.gpuTemp}°C` : 'N/A');
  document.getElementById('liveRam').textContent = `${t.memUsedPercent}%`;
  document.getElementById('livePwr').textContent = t.acConnected
    ? (typeof t.batteryChargeRateW === 'number' ? `AC ${t.batteryChargeRateW}W` : 'AC')
    : (t.batteryPercent !== null ? `${t.batteryPercent}%${typeof t.batteryDischargeRateW === 'number' ? ` (${t.batteryDischargeRateW}W)` : ''}` : 'AC');

  cpuHeatLatestLoad = t.cpuLoad || 0;
  if (typeof t.cpuTemp === 'number') {
    cpuHeatLatestTemp = t.cpuTemp;
    if (cpuHeatTimer && (cpuHeatPeakTemp === null || t.cpuTemp > cpuHeatPeakTemp)) {
      cpuHeatPeakTemp = t.cpuTemp;
    }
  }
  if (typeof t.cpuPowerW === 'number') latestCpuPowerW = t.cpuPowerW;
  if (typeof t.gpuTemp === 'number') {
    latestGpuTemp = t.gpuTemp;
    if (peakGpuTemp === null || t.gpuTemp > peakGpuTemp) peakGpuTemp = t.gpuTemp;
  }
  if (typeof t.gpuLoad === 'number') latestGpuLoad = t.gpuLoad;
  if (typeof t.gpuPowerW === 'number') latestGpuPowerW = t.gpuPowerW;
});

// Initial Hardware Scan + Restore Persisted Session
fetchScan().then(() => restoreSessionState());
