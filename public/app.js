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

function formatGpuMemory(g) {
  const ded = g.vramMB >= 1024 ? `${(g.vramMB / 1024).toFixed(1)}GB` : g.vramMB ? `${g.vramMB}MB` : '';
  if (g.sharedVramGB) {
    return ded ? `${ded} Dedicated · ~${g.sharedVramGB}GB Shared` : `~${g.sharedVramGB}GB Shared`;
  }
  return ded || 'Shared';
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
  const hasBlockers = Array.isArray(score.blockers) && score.blockers.length > 0;
  arc.style.stroke = (hasBlockers || score.overall < 55)
    ? '#ef4444'
    : score.overall >= 85
      ? '#10b981'
      : score.overall >= 70
        ? '#38bdf8'
        : '#f59e0b';

  document.getElementById('overallScore').textContent = score.overall;
  document.getElementById('overallGrade').textContent = `GRADE ${score.grade}`;

  const badge = document.getElementById('verdictBadge');
  badge.textContent = score.verdict.label;
  badge.className = `verdict-badge ${score.verdict.color}`;
  document.getElementById('verdictTitle').textContent = `Overall Buyer Score: ${score.overall} / 100`;
  document.getElementById('verdictBurmese').textContent = score.verdict.burmese;

  const tipRules = {
    cpu: {
      title: '🧠 CPU & Thermals (18% Weight · Start at 100)',
      lines: [
        'Sustained <80°C (0) • 80–89°C (-5)',
        'Sustained 90–94°C (-15, Max 85) • ≥95°C (-30, Max 65)',
        'Clock drop 10–20% (-10) • 20–35% (-25, Max 70)',
        'Drop >35% or Thermal Shutdown (-50, Max 40 • Overall ≤50)'
      ]
    },
    storage: {
      title: '💿 Storage & SMART (17% Weight · Start at 100)',
      lines: [
        'Health 90–100% (0) • 70–89% (-10, Max 90) • 50–69% (-25, Max 75)',
        'Health 20–49% (-45, Max 50) • <20% (-70, Max 25)',
        'SLC Cache Collapse >70% (-15) • Media Errors >0 (-35, Max 55)',
        'SMART FAIL / I/O Errors (-80, Max 15 • Overall ≤45)'
      ]
    },
    ram: {
      title: '💾 RAM / Memory (15% Weight · Start at 100)',
      lines: [
        '0 Bit Errors & Full Capacity (0) • Single-Channel (-5)',
        'Unrecognized RAM / Degraded BW (-20, Max 75)',
        'Memory Bit Errors ≥1 (-75, Max 20 • Overall ≤45)'
      ]
    },
    gpu: {
      title: '🎮 GPU & Graphics (15% Weight · Start at 100)',
      lines: [
        'Peak <75°C (0) • 75–84°C (-5) • 85–89°C (-15, Max 85) • ≥95°C (-50, Max 40)',
        'Throughput drop 10–20% (-10) • 20–35% (-25, Max 70) • >35% (-45, Max 45)',
        'Artifacts / VRAM / Code 43 (-70, Max 20/25 • Overall ≤50)',
        'Hard Freeze/BSOD (-100, Max 0 • Overall ≤40) • Dual-GPU: min(i,d) / Cap 80'
      ]
    },
    battery: {
      title: '🔋 Battery Health (15% Weight · Start at 100)',
      lines: [
        '≥85% (0) • 70–84% (-10, Max 90) • 50–69% (-25, Max 75)',
        '30–49% (-45, Max 50) • <30% (-70, Max 25) • >600 cycles (-5)',
        'AC Power Drain ≥2% under stress (-15, Max 85)',
        'Swollen Battery (-95, Max 5 • Overall ≤35) • Desktop N/A'
      ]
    },
    interactive: {
      title: '🧪 Interactive Tests (8% Weight · Start at 100)',
      lines: [
        'All Tested PASS (0) • Minor key/mic/cam (-15, Max 85)',
        'Dead KB/touchpad/audio (-30, Max 65) • Major display (-40, Max 55)',
        'Untested / N/A excluded (weights auto-normalize)'
      ]
    },
    physical: {
      title: '🔍 Physical & Cosmetic (7% Weight · Start at 100)',
      lines: [
        'Grade A (0) • Grade B (-10, Max 90) • Grade C (-25, Max 75)',
        'Cracked bezel/loose hinge (-40, Max 55) • Broken hinge (-65, Max 30)',
        'Liquid residue / corrosion (-80, Max 15 • Overall ≤45)'
      ]
    },
    motherboard: {
      title: '🔌 Motherboard & Locks (5% Weight · Start at 100)',
      lines: [
        'Unlocked & Ports OK (0) • 1 dead USB/BT (-15, Max 85)',
        'Multi-USB / Wi-Fi / LAN (-35, Max 60) • Loose charge port (-40, Max 55)',
        'BIOS / Computrace / MDM Lock (-85, Max 10 • Overall ≤40)'
      ]
    }
  };

  const bd = document.getElementById('scoreBreakdown');
  bd.innerHTML = Object.entries(score.breakdown).map(([k, v]) => {
    const rule = tipRules[k] || { title: k.toUpperCase(), lines: [] };
    const wt = v.baseWeight || v.weight || 0;
    const hasScore = v.score !== null && v.score !== undefined;
    const earned = hasScore ? (v.score * wt) / 100 : null;
    const ptsStr = earned !== null ? `${earned.toFixed(1)} / ${wt} pts` : `— / ${wt} pts`;
    const valStr = hasScore ? `${v.score}/100` : (v.status === 'pending' ? 'Pending' : 'N/A');
    const barColor = !hasScore
      ? '#64748b'
      : v.score >= 85
        ? '#10b981'
        : v.score >= 70
          ? '#38bdf8'
          : v.score >= 55
            ? '#f59e0b'
            : '#ef4444';
    const mathLine = hasScore ? `${v.score} × ${wt}% = ${earned.toFixed(2)} pts` : 'Excluded (weights auto-normalize to 100%)';
    return `
    <div class="b-item">
      <div class="b-label">${k} · ${wt}%</div>
      <div class="b-pts-row">
        <span class="b-pts">${ptsStr}</span>
        <span class="b-sub100">${valStr}</span>
      </div>
      <div class="b-bar"><div class="b-bar-fill" style="width:${hasScore ? v.score : 0}%;background:${barColor};"></div></div>
      <div class="b-det">${v.detail}</div>
      <div class="custom-tip">
        <div class="custom-tip-title">${rule.title}</div>
        <ul>${rule.lines.map(l => `<li>${l}</li>`).join('')}</ul>
        <div class="custom-tip-cur"><strong>${mathLine}</strong> — ${v.detail || '-'}</div>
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
    bBat.innerHTML = makePill('🔋 Battery (15%)', score.breakdown.battery, '≥85% = 100 • 70–84% = -10 • 50–69% = -25 • <30% = -70 • Swollen = Overall ≤35');
  }
  const bCpuGpu = document.getElementById('bannerCpuGpu');
  if (bCpuGpu) {
    bCpuGpu.innerHTML =
      makePill('🧠 CPU (18%)', score.breakdown.cpu, '<80°C = 0 • 90–94°C = -15 (Max 85) • ≥95°C = -30 (Max 65) • Shutdown = Overall ≤50') +
      makePill('🎮 GPU (15%)', score.breakdown.gpu, 'Start 100 • Adaptive Stability + Peak Temp • Artifacts/Code 43 = Overall ≤50');
  }
  const bRamDisk = document.getElementById('bannerRamDisk');
  if (bRamDisk) {
    bRamDisk.innerHTML =
      makePill('💾 RAM (15%)', score.breakdown.ram, '0 Errors = 100 • Unrecognized/Slow = -20 (Max 75) • Bit Errors = Overall ≤45') +
      makePill('💿 Storage (17%)', score.breakdown.storage, 'Healthy = 100 • Wear/Media Errors deduct • SMART FAIL = Overall ≤45');
  }
  const bBoard = document.getElementById('bannerBoard');
  if (bBoard) {
    bBoard.innerHTML = makePill('🔌 Motherboard & Locks (5%)', score.breakdown.motherboard, 'Unlocked/OK = 100 • Port Faults deduct • BIOS/MDM Lock = Overall ≤40');
  }
  const bInt = document.getElementById('bannerInteractive');
  if (bInt) {
    bInt.innerHTML = makePill('🧪 Interactive (8%)', score.breakdown.interactive, 'Start 100 • Minor (-15) • KB/Touchpad/Audio (-30) • Display (-40) • N/A excluded');
  }
  renderBuyerSuggestions(currentScan, score);
}

function getSmartBuyerSuggestions(scan, score) {
  const bd = score?.breakdown || {};
  const keys = ['cpu', 'storage', 'ram', 'gpu', 'battery', 'interactive', 'physical', 'motherboard'];
  const checkedCount = keys.filter(k => bd[k] && bd[k].score !== null).length;
  const items = [];

  // Dynamic test-state suggestions
  if (scan && hasDualGpu(scan) && !gpuSlotStatus.dgpu) {
    items.push('<strong>Dual-GPU Detected:</strong> Switch to the Add-on dGPU and run Adaptive GPU Stress to verify it is not dead/Code 43.');
  }
  if (latestGpuTemp === null && (scan?.cpu?.temperature === null || scan?.cpu?.temperature === undefined)) {
    items.push('<strong>Temp Sensor N/A:</strong> Windows did not expose thermal sensors (no-admin mode) — rely on <em>Throughput Stability %</em> and feel exhaust airflow.');
  }
  if (bd.interactive?.status === 'pending') {
    items.push('<strong>Interactive Pending:</strong> Run the Display (dead pixels), Keyboard, Touchpad, Audio, and Webcam checks before paying.');
  }
  if (bd.physical?.status === 'pending') {
    items.push('<strong>Physical Check Pending:</strong> Inspect chassis, hinges, lid, and flag any swollen battery or liquid corrosion on the Physical tab.');
  }

  // Always-relevant "Before Paying" manual buyer reminders (software cannot auto-verify)
  items.push('<strong>BIOS &amp; MDM Lock Check:</strong> Reboot into BIOS/UEFI (F2/F10/Del) to confirm no BIOS password, and check <em>Settings → Accounts → Access work or school</em> for corporate MDM/Autopilot.');
  items.push('<strong>Power &amp; Ports Check:</strong> Wiggle the USB-C/DC charging port while plugged in, test every USB port, and verify hinges open smoothly without creaking.');

  return { checkedCount, totalCount: keys.length, items };
}

function renderBuyerSuggestions(scan, score) {
  const badge = document.getElementById('buyerCoverageBadge');
  const list = document.getElementById('buyerSuggestionList');
  if (!badge || !list) return;
  const { checkedCount, totalCount, items } = getSmartBuyerSuggestions(scan, score);
  badge.textContent = `${checkedCount}/${totalCount} categories checked`;
  list.innerHTML = items.map(html => `<li>${html}</li>`).join('');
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

  const GUIDE_TABLES = {
    cpu: [
      ['Core Speed & Scaling ≥ 65% of expected cores', '-0 (Pass)', 'sc-good', 'Healthy multi-core CPU'],
      ['Multi-Core Scaling 45–64%', '-10', 'sc-warn', 'Mild power-limit or background drag'],
      ['Sustained Temp < 80°C / 80–89°C', '0 / -5', 'sc-good', 'Normal sustained operating temp'],
      ['Sustained Temp 90–94°C / ≥ 95°C', '-15 (Max 85) / -30 (Max 65)', 'sc-warn', 'Hot / thermal throttling — Negotiate'],
      ['Clock Drop 10–20% / 20–35%', '-10 / -25 (Max 70)', 'sc-warn', 'Sustained slowdown under load'],
      ['Drop > 35% or Thermal Shutdown', '-50 (Max 40) · Overall ≤ 50', 'sc-bad', 'Walk Away — Severe cooling failure'],
      ['Missing Cores / Scaling < 45% / Crash', '-70 (Max 20)', 'sc-bad', 'Faulty CPU or severe power defect']
    ],
    storage: [
      ['Drive Health 90–100% & Normal Temp', '-0 (Pass)', 'sc-good', 'Healthy SSD / HDD'],
      ['Drive Health 70–89% / 50–69%', '-10 (Max 90) / -25 (Max 75)', 'sc-warn', 'Normal to moderate wear'],
      ['Drive Health 20–49% / < 20%', '-45 (Max 50) / -70 (Max 25)', 'sc-bad', 'Heavy wear — replace drive soon'],
      ['Quick Speed Sluggish / < 50% Class Floor', '-15 (Max 85) / -35 (Max 60)', 'sc-warn', 'Degraded read/write speed'],
      ['Fake SSD / SLC Cache Collapse (>70% drop)', '-15', 'sc-warn', 'Severe sustained write collapse'],
      ['Media / Uncorrectable Errors (1–10)', '-35 (Max 55)', 'sc-bad', 'Bad sectors / NVMe media errors'],
      ['SMART FAIL / I/O Error / >10 Bad Sectors', '-80 (Max 15) · Overall ≤ 45', 'sc-bad', 'Walk Away — Failing storage']
    ],
    ram: [
      ['0 Bit Errors & Full Usable Capacity', '-0 (Pass)', 'sc-good', 'Healthy RAM (any GB)'],
      ['Single-Channel Mismatch (1 of 2+ slots)', '-5', 'sc-warn', 'Minor bandwidth loss'],
      ['Degraded Bandwidth / Unrecognized RAM', '-20 (Max 75)', 'sc-warn', 'Slow or missing RAM stick'],
      ['Memory Bit Errors (≥ 1 error)', '-75 (Max 20) · Overall ≤ 45', 'sc-bad', 'Walk Away — Faulty unstable RAM']
    ],
    gpu: [
      ['Peak Temp < 75°C / 75–84°C', '0 / -5', 'sc-good', 'Cool & healthy GPU'],
      ['Peak Temp 85–89°C / 90–94°C', '-15 (Max 85) / -30 (Max 65)', 'sc-warn', 'Hot GPU — paste/fan wear'],
      ['Peak ≥ 95°C or Thermal Kill-Switch', '-50 (Max 40)', 'sc-bad', 'Overheating — auto-stopped'],
      ['30s Throughput Drop 10–20% / 20–35% / >35%', '-10 / -25 (Max 70) / -45 (Max 45)', 'sc-warn', 'Sustained throttling under load'],
      ['WebGL Context Lost / TDR Reset', '-50 (Max 35)', 'sc-bad', 'Driver or GPU instability'],
      ['Screen Glitches / VRAM Fail / Dead dGPU', '-70 (Max 20/25) · Overall ≤ 50', 'sc-bad', 'Walk Away — Hardware GPU defect'],
      ['Hard Freeze / BSOD', '-100 (Max 0) · Overall ≤ 40', 'sc-bad', 'Walk Away — Critical GPU failure']
    ],
    battery: [
      ['Battery Health ≥ 85%', '-0 (Pass)', 'sc-good', 'Strong battery life'],
      ['Battery Health 70–84% / 50–69%', '-10 (Max 90) / -25 (Max 75)', 'sc-warn', 'Normal to noticeable aging'],
      ['Battery Health 30–49% / < 30%', '-45 (Max 50) / -70 (Max 25)', 'sc-bad', 'Replace battery soon'],
      ['High Cycles (> 600) / AC Power Drain (≥2%)', '-5 / -15 (Max 85)', 'sc-warn', 'Aging cells / undersized charger'],
      ['Swollen Battery (Flagged)', '-95 (Max 5) · Overall ≤ 35', 'sc-bad', 'Walk Away — Fire/safety hazard']
    ],
    interactive: [
      ['All Tested Peripherals Pass', '-0 (Pass)', 'sc-good', 'Fully working display, KB & I/O'],
      ['Minor Key / Mic / Webcam Fault', '-15 (Max 85)', 'sc-warn', 'Minor wear — light negotiate'],
      ['Dead Keyboard / Touchpad / Audio', '-30 (Max 65)', 'sc-warn', 'Noticeable defect — negotiate'],
      ['Major Display Defect (Lines / Flicker)', '-40 (Max 55)', 'sc-bad', 'Expensive panel defect']
    ],
    physical: [
      ['Grade A (Clean / Tight)', '-0 (Pass)', 'sc-good', 'Minimal cosmetic wear'],
      ['Grade B / Grade C Cosmetic Wear', '-10 (Max 90) / -25 (Max 75)', 'sc-warn', 'Normal to visible wear'],
      ['Cracked Bezel / Loose Hinge', '-40 (Max 55)', 'sc-warn', 'Structural wear — negotiate'],
      ['Broken Hinge / Bent Chassis', '-65 (Max 30)', 'sc-bad', 'Major physical damage'],
      ['Liquid Residue / Corrosion', '-80 (Max 15) · Overall ≤ 45', 'sc-bad', 'Walk Away — Delayed board failure']
    ],
    motherboard: [
      ['Unlocked BIOS/MDM & All Ports OK', '-0 (Pass)', 'sc-good', 'Clean, fully working board'],
      ['1 Dead USB or Bluetooth-Only Fault', '-15 (Max 85)', 'sc-warn', 'Minor port fault'],
      ['Multiple Dead USBs / Dead Wi-Fi or LAN', '-35 (Max 60)', 'sc-warn', 'Board I/O defect — negotiate'],
      ['Charging Port Loose / Intermittent', '-40 (Max 55)', 'sc-warn', 'Power risk — negotiate repair'],
      ['BIOS / Computrace / MDM / Activation Lock', '-85 (Max 10) · Overall ≤ 40', 'sc-bad', 'Walk Away — Locked laptop']
    ]
  };

  function renderGuideTab(cat) {
    const wrap = document.getElementById('guideTabTableWrap');
    if (!wrap) return;
    const rows = GUIDE_TABLES[cat] || [];
    wrap.innerHTML = `
      <table class="guide-table row-guide">
        <thead><tr><th>Condition / Finding</th><th>Deduction &amp; Max Score</th><th>Buyer Meaning</th></tr></thead>
        <tbody>
          ${rows.map(([cond, ded, cls, meaning]) => `<tr><td>${cond}</td><td class="${cls}">${ded}</td><td>${meaning}</td></tr>`).join('')}
        </tbody>
      </table>
    `;
  }

  document.querySelectorAll('#guideTabs .guide-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#guideTabs .guide-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderGuideTab(btn.dataset.guideCat);
    });
  });
  renderGuideTab('cpu');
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
        return kv(`GPU #${i + 1}`, `${g.model} (${formatGpuMemory(g)})`);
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
      ? data.graphics.controllers.map((g, i) => kv(`GPU #${i + 1}`, `${g.model} (${formatGpuMemory(g)})`)).join('')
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
      if (typeof saveSessionState === 'function') saveSessionState();
      if (key === 'fan') {
        const map = { good: 'pass', fair: 'warn', damaged: 'fail' };
        if (map[btn.dataset.val]) {
          reportStressResult('fanNoise', map[btn.dataset.val], `Fan: ${btn.dataset.val}`);
        }
      }
    });
  });
});

// --- v3.1.3 Zero-Lag Inline SVG Graph Engine ---
const MAX_GRAPH_POINTS = 300;
const sessionGraphs = {
  cpuHeat: [],
  gpuIgpu: [],
  gpuDgpu: [],
  gpuCombined: [],
  gpuCombinedIgpu: [],
  gpuCombinedDgpu: [],
  ramDeep: [],
  diskSustained: []
};

function pushGraphPoint(arr, pt) {
  if (!Array.isArray(arr)) return;
  arr.push(pt);
  if (arr.length > MAX_GRAPH_POINTS) {
    arr.splice(0, arr.length - MAX_GRAPH_POINTS);
  }
}

function buildSvgGraphHtml(series, opts = {}) {
  const validSeries = (series || []).filter(s => Array.isArray(s.values) && s.values.some(v => typeof v === 'number' && Number.isFinite(v)));
  if (!validSeries.length) return '';

  const theme = opts.theme === 'light' ? 'light' : 'dark';
  const width = opts.width || 560;
  const height = opts.height || 136;
  const padL = 44;
  const padR = 12;
  const padT = 10;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = [];
  let maxLen = 0;
  for (const s of validSeries) {
    if (s.values.length > maxLen) maxLen = s.values.length;
    for (const v of s.values) {
      if (typeof v === 'number' && Number.isFinite(v)) allVals.push(v);
    }
  }
  let minY = typeof opts.minY === 'number' ? opts.minY : 0;
  let maxY = typeof opts.maxY === 'number'
    ? opts.maxY
    : Math.ceil((Math.max(...allVals, 10) * 1.1) / 10) * 10;
  if (minY === maxY) {
    minY = Math.max(0, minY - 5);
    maxY = maxY + 5;
  }
  const rangeY = Math.max(maxY - minY, 1);

  const gridColor = theme === 'light' ? '#e2e8f0' : 'rgba(148,163,184,0.18)';
  const axisColor = theme === 'light' ? '#64748b' : '#94a3b8';
  const titleColor = theme === 'light' ? '#0f172a' : '#cbd5e1';
  const legendColor = theme === 'light' ? '#334155' : '#cbd5e1';

  const yTicks = [maxY, Math.round((maxY + minY) / 2), minY];
  const gridHtml = yTicks.map((val, idx) => {
    const y = padT + (idx / (yTicks.length - 1)) * plotH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="${idx === yTicks.length - 1 ? '' : '3,3'}" />`
      + `<text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${axisColor}" font-family="system-ui,sans-serif">${val}</text>`;
  }).join('');

  const xLabels = Array.isArray(opts.xLabels) && opts.xLabels.length ? opts.xLabels : [];
  let xAxisHtml = '';
  if (xLabels.length >= 2) {
    const midIdx = Math.floor((xLabels.length - 1) / 2);
    const idxs = xLabels.length === 2 ? [0, 1] : [0, midIdx, xLabels.length - 1];
    xAxisHtml = idxs.map((i, pos) => {
      const x = padL + (i / Math.max(xLabels.length - 1, 1)) * plotW;
      const anchor = pos === 0 ? 'start' : pos === idxs.length - 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${height - 5}" text-anchor="${anchor}" font-size="9.5" fill="${axisColor}" font-family="system-ui,sans-serif">${xLabels[i]}</text>`;
    }).join('');
  } else if (xLabels.length === 1) {
    xAxisHtml = `<text x="${padL}" y="${height - 5}" text-anchor="start" font-size="9.5" fill="${axisColor}" font-family="system-ui,sans-serif">${xLabels[0]}</text>`;
  }

  const linesHtml = validSeries.map(s => {
    const pts = [];
    const n = Math.max(maxLen - 1, 1);
    s.values.forEach((v, i) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return;
      const x = padL + (maxLen === 1 ? plotW / 2 : (i / n) * plotW);
      const y = padT + (1 - (v - minY) / rangeY) * plotH;
      pts.push({ x, y });
    });
    if (!pts.length) return '';
    if (pts.length === 1) {
      return `<circle cx="${pts[0].x.toFixed(1)}" cy="${pts[0].y.toFixed(1)}" r="3.5" fill="${s.color}" />`;
    }
    const poly = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const dots = pts.length <= 12
      ? pts.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" fill="${s.color}" />`).join('')
      : '';
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${poly}" />${dots}`;
  }).join('');

  const legendHtml = validSeries.map(s => {
    const nums = s.values.filter(v => typeof v === 'number' && Number.isFinite(v));
    const latest = nums[nums.length - 1];
    const peak = Math.max(...nums);
    const unit = s.unit || '';
    const statText = nums.length > 1 ? `${latest}${unit} (Peak ${peak}${unit})` : `${latest}${unit}`;
    return `<span class="svg-graph-legend-item" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-size:11px;color:${legendColor};">`
      + `<span class="svg-graph-dot" style="width:8px;height:8px;border-radius:50%;display:inline-block;background:${s.color};"></span>`
      + `<span><strong>${s.name}:</strong> ${statText}</span>`
      + `</span>`;
  }).join('');

  const wrapStyle = theme === 'light'
    ? 'margin:8px 0 12px;padding:10px 12px 8px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;break-inside:avoid;'
    : '';

  const svgBody = `<svg class="svg-graph-svg" viewBox="0 0 ${width} ${height}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      ${gridHtml}
      ${xAxisHtml}
      ${linesHtml}
    </svg>`;

  if (opts.mini) {
    const miniStyle = theme === 'light'
      ? 'padding:6px 8px 5px;border:1px solid #e2e8f0;border-radius:7px;background:#ffffff;break-inside:avoid;'
      : '';
    return `<div class="svg-mini-card" style="${miniStyle}">
      <div class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-bottom:4px;">
        <div class="svg-graph-title" style="font-size:10.5px;font-weight:700;color:${titleColor};">${opts.title || 'Telemetry'}</div>
        <div class="svg-graph-legend" style="display:flex;flex-wrap:wrap;gap:6px;">${legendHtml}</div>
      </div>
      ${svgBody}
    </div>`;
  }

  if (theme === 'light') {
    return `<div style="${wrapStyle}">
      <div class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-bottom:6px;">
        <div class="svg-graph-title" style="font-size:11px;font-weight:700;color:${titleColor};">${opts.title || 'Telemetry'}</div>
        <div class="svg-graph-legend" style="display:flex;flex-wrap:wrap;gap:10px;">${legendHtml}</div>
      </div>
      ${svgBody}
    </div>`;
  }

  return `<details class="svg-graph-details" open>
    <summary class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-bottom:6px;cursor:pointer;list-style:none;">
      <div class="svg-graph-title" style="font-size:11px;font-weight:700;color:${titleColor};">▾ ${opts.title || 'Telemetry'}</div>
      <div class="svg-graph-legend" style="display:flex;flex-wrap:wrap;gap:10px;">${legendHtml}</div>
    </summary>
    ${svgBody}
  </details>`;
}

function buildMiniGraphGridHtml(title, panels, opts = {}) {
  const theme = opts.theme === 'light' ? 'light' : 'dark';
  const fullWidth = Boolean(opts.fullWidth);
  const cards = (panels || []).map(p => buildSvgGraphHtml([p], {
    title: p.title || p.name,
    xLabels: opts.xLabels,
    minY: typeof p.minY === 'number' ? p.minY : 0,
    maxY: typeof p.maxY === 'number' ? p.maxY : undefined,
    width: fullWidth ? 560 : 280,
    height: fullWidth ? 120 : 108,
    theme,
    mini: true
  })).filter(Boolean);
  if (!cards.length) return '';

  const gridStyle = fullWidth
    ? 'display:grid;grid-template-columns:1fr;gap:8px;'
    : 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;';
  const gridCls = fullWidth ? 'svg-graph-grid single-col' : 'svg-graph-grid';

  if (theme === 'light') {
    return `<div style="margin:8px 0 12px;break-inside:avoid;">
      <div style="font-size:11.5px;font-weight:700;color:#0f172a;margin-bottom:6px;">${title}</div>
      <div class="${gridCls}" style="${gridStyle}">${cards.join('')}</div>
    </div>`;
  }

  return `<details class="svg-graph-details" open>
    <summary class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-bottom:6px;cursor:pointer;list-style:none;">
      <div class="svg-graph-title" style="font-size:11px;font-weight:700;color:#cbd5e1;">▾ ${title}</div>
    </summary>
    <div class="${gridCls}" style="${gridStyle}">${cards.join('')}</div>
  </details>`;
}

function getCpuTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.cpuHeat;
  if (!pts || !pts.length) return '';
  return buildMiniGraphGridHtml('CPU Task 2 · Sustained Heat & Load', [
    { title: 'CPU Temp (°C)', name: 'Temp', color: '#f97316', unit: '°C', values: pts.map(p => p.temp), minY: 0, maxY: 110 },
    { title: 'CPU Load (%)', name: 'Load', color: '#38bdf8', unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 }
  ], {
    xLabels: pts.map(p => `${p.t}s`),
    theme
  });
}

function getGpuTaskGraphHtml(slotKey, theme = 'dark', titleOverride = '') {
  const pts = slotKey === 'dgpu' ? sessionGraphs.gpuDgpu : sessionGraphs.gpuIgpu;
  if (!pts || !pts.length) return '';
  const label = titleOverride || (slotKey === 'dgpu' ? 'GPU Task 1 · Add-on dGPU Telemetry' : 'GPU Task 1 · Built-in iGPU Telemetry');
  return buildMiniGraphGridHtml(label, [
    { title: 'FPS', name: 'FPS', color: '#10b981', unit: '', values: pts.map(p => p.fps), minY: 0 },
    { title: 'Frame Time (ms)', name: 'Frame', color: '#c084fc', unit: ' ms', values: pts.map(p => p.frameMs), minY: 0 },
    { title: 'GPU Temp (°C)', name: 'Temp', color: '#f97316', unit: '°C', values: pts.map(p => p.temp), minY: 0, maxY: 110 },
    { title: 'GPU Load (%)', name: 'Load', color: '#38bdf8', unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 }
  ], {
    xLabels: pts.map(p => `${p.t}s`),
    theme
  });
}

function getGpuTask3GraphHtml(slotOrTheme = 'dark', themeArg = 'dark', titleOverride = '') {
  let slotKey = null;
  let theme = 'dark';
  if (slotOrTheme === 'igpu' || slotOrTheme === 'dgpu') {
    slotKey = slotOrTheme;
    theme = themeArg === 'light' ? 'light' : 'dark';
  } else {
    theme = slotOrTheme === 'light' ? 'light' : 'dark';
    if (typeof themeArg === 'string' && themeArg && themeArg !== 'dark' && themeArg !== 'light') {
      titleOverride = themeArg;
    }
  }
  const pts = slotKey === 'dgpu'
    ? sessionGraphs.gpuCombinedDgpu
    : slotKey === 'igpu'
      ? sessionGraphs.gpuCombinedIgpu
      : (sessionGraphs.gpuCombinedDgpu.length ? sessionGraphs.gpuCombinedDgpu : sessionGraphs.gpuCombinedIgpu.length ? sessionGraphs.gpuCombinedIgpu : sessionGraphs.gpuCombined);
  if (!pts || !pts.length) return '';
  const defaultTitle = slotKey === 'dgpu'
    ? 'Add-on dGPU Task 3 · Combined CPU + GPU Telemetry'
    : slotKey === 'igpu'
      ? 'Built-in iGPU Task 3 · Combined CPU + GPU Telemetry'
      : 'GPU Task 3 · Combined CPU + GPU Telemetry';
  return buildMiniGraphGridHtml(titleOverride || defaultTitle, [
    { title: 'FPS', name: 'FPS', color: '#10b981', unit: '', values: pts.map(p => p.fps), minY: 0 },
    { title: 'Frame Time (ms)', name: 'Frame', color: '#c084fc', unit: ' ms', values: pts.map(p => p.frameMs), minY: 0 },
    { title: 'GPU Temp (°C)', name: 'GPU Temp', color: '#f97316', unit: '°C', values: pts.map(p => p.temp), minY: 0, maxY: 110 },
    { title: 'GPU Load (%)', name: 'GPU Load', color: '#38bdf8', unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 },
    { title: 'CPU Temp (°C)', name: 'CPU Temp', color: '#f43f5e', unit: '°C', values: pts.map(p => p.cpuTemp), minY: 0, maxY: 110 },
    { title: 'CPU Load (%)', name: 'CPU Load', color: '#facc15', unit: '%', values: pts.map(p => p.cpuLoad), minY: 0, maxY: 100 }
  ], {
    xLabels: pts.map(p => `${p.t}s`),
    theme
  });
}

function getRamTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.ramDeep;
  if (!pts || !pts.length) return '';
  return buildMiniGraphGridHtml('RAM Task 2 · Deep 5-Pass Bandwidth', [
    { title: 'RAM Bandwidth (MB/s)', name: 'Bandwidth', color: '#a855f7', unit: ' MB/s', values: pts.map(p => p.speed), minY: 0 }
  ], {
    xLabels: pts.map(p => p.label),
    fullWidth: true,
    theme
  });
}

function getDiskTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.diskSustained;
  if (!pts || !pts.length) return '';
  return buildMiniGraphGridHtml('Storage Task 2 · Sustained Write (128MB Chunks)', [
    { title: 'Sustained Write (MB/s)', name: 'Write', color: '#f59e0b', unit: ' MB/s', values: pts.map(p => p.speed), minY: 0 }
  ], {
    xLabels: pts.map(p => p.label),
    fullWidth: true,
    theme
  });
}

function renderGraphInto(elId, html) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!html) {
    el.innerHTML = '';
    el.classList.add('hidden');
  } else {
    el.innerHTML = html;
    el.classList.remove('hidden');
  }
}

function renderAllSavedGraphs() {
  renderGraphInto('cpuTask2Graph', getCpuTask2GraphHtml('dark'));
  renderGraphInto('igpuTask1Graph', getGpuTaskGraphHtml('igpu', 'dark'));
  renderGraphInto('dgpuTask1Graph', getGpuTaskGraphHtml('dgpu', 'dark'));
  renderGraphInto('igpuTask3Graph', getGpuTask3GraphHtml('igpu', 'dark'));
  renderGraphInto('dgpuTask3Graph', getGpuTask3GraphHtml('dgpu', 'dark'));
  renderGraphInto('ramTask2Graph', getRamTask2GraphHtml('dark'));
  renderGraphInto('diskTask2Graph', getDiskTask2GraphHtml('dark'));
}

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
    ? d.graphics.controllers.map(g => `${g.model} (${formatGpuMemory(g)})`).join('<br>')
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
      <div style="font-size:15px;font-weight:700;margin-bottom:4px;">Overall Buyer Score (8-Category Weighted · v3.4.2): ${sc.overall} / 100</div>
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

  <h2>2. Performance & Stress Test Results (10 Core Detail Tasks)</h2>
  <table>
    <tr><th>CPU Task 1 · Core Speed & Scaling</th><td>${sessionResults.cpuBench !== 'Not Run' ? sessionResults.cpuBench : (savedStressResults.cpuBench?.detail || 'Not Run')}</td></tr>
    <tr><th>CPU Task 2 · Sustained Heat Stress</th><td>${sessionResults.cpuHeat !== 'Not Run' ? sessionResults.cpuHeat : (savedStressResults.cpuHeat?.detail || 'Not Run')}</td></tr>
    ${(() => {
      const fmtGpuSlot = (slot, saved, fallback) => {
        if (slot && (typeof slot.score === 'number' || slot.detail)) {
          const sc = typeof slot.score === 'number' ? `<strong>${slot.score}/100</strong>` : '';
          const rend = slot.renderer ? ` • ${slot.renderer}` : '';
          const det = slot.detail ? ` • ${slot.detail}` : '';
          return `${sc}${rend}${det}`.replace(/^ • /, '') || fallback || 'Not Run';
        }
        if (saved?.detail) return `${typeof saved.score === 'number' ? `<strong>${saved.score}/100</strong> • ` : ''}${saved.detail}`;
        return fallback && fallback !== 'Not Run' ? fallback : 'Not Run';
      };
      const igpuStr = fmtGpuSlot(gpuSlotStatus.igpu, savedStressResults.gpuIgpu, sessionResults.gpuIgpu);
      const dgpuStr = fmtGpuSlot(gpuSlotStatus.dgpu, savedStressResults.gpuDgpu, sessionResults.gpuDgpu);
      const igpuVramStr = savedStressResults.gpuVramIgpu?.detail || savedStressResults.gpuVram?.detail || 'Not Run';
      const dgpuVramStr = savedStressResults.gpuVramDgpu?.detail || 'Not Run';
      const acStr = savedStressResults.acDrain?.detail || 'No AC Power Drain Detected';
      return (hasDualGpu(d)
        ? `<tr><th>GPU Task 1 · Built-in iGPU Stress</th><td>${igpuStr}</td></tr><tr><th>GPU Task 1 · Add-on dGPU Stress</th><td>${dgpuStr}</td></tr><tr><th>GPU Task 2 · Built-in iGPU VRAM Check</th><td>${igpuVramStr}</td></tr><tr><th>GPU Task 2 · Add-on dGPU VRAM Check</th><td>${dgpuVramStr}</td></tr>`
        : `<tr><th>GPU Task 1 · GPU Cooling & Stability</th><td>${igpuStr}</td></tr><tr><th>GPU Task 2 · Video Memory (VRAM) Check</th><td>${igpuVramStr}</td></tr>`)
        + `<tr><th>GPU Task 3 · Power & AC Charger Check</th><td>${acStr}</td></tr>`;
    })()}
    <tr><th>RAM Tasks 1 & 2 · Speed & Bit-Error Check</th><td>${sessionResults.ramBench !== 'Not Run' ? sessionResults.ramBench : (savedStressResults.ramBench?.detail || 'Not Run')}</td></tr>
    <tr><th>Storage Task 1 · Quick Speed (64MB)</th><td>${sessionResults.diskBench !== 'Not Run' ? sessionResults.diskBench : (savedStressResults.diskBench?.detail || 'Not Run')}</td></tr>
    <tr><th>Storage Task 2 · Fake SSD / Speed-Drop (1GB)</th><td>${savedStressResults.diskSustained?.detail || 'Not Run'}</td></tr>
    <tr><th>Storage Task 3 · Bad Sector / Surface Scan</th><td>${savedStressResults.diskSurface?.detail || 'Not Run'}</td></tr>
  </table>

  ${(() => {
    const pdfGraphs = [
      getCpuTask2GraphHtml('light'),
      getGpuTaskGraphHtml('igpu', 'light', hasDualGpu(d) ? 'GPU Task 1 · Built-in iGPU Telemetry' : 'GPU Task 1 · GPU Telemetry'),
      getGpuTaskGraphHtml('dgpu', 'light', 'GPU Task 1 · Add-on dGPU Telemetry'),
      getGpuTask3GraphHtml('igpu', 'light', hasDualGpu(d) ? 'GPU Task 3 · Built-in iGPU Combined (CPU + GPU)' : 'GPU Task 3 · Combined (CPU + GPU)'),
      getGpuTask3GraphHtml('dgpu', 'light', 'GPU Task 3 · Add-on dGPU Combined (CPU + GPU)'),
      getRamTask2GraphHtml('light'),
      getDiskTask2GraphHtml('light')
    ].filter(Boolean);
    if (!pdfGraphs.length) return '';
    return `<h2>2B. Recorded Telemetry &amp; Benchmark Graphs</h2>${pdfGraphs.join('')}`;
  })()}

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
      <h2>5. Physical Condition Check (7% Weight · Included in Overall Buyer Score)</h2>
      <div style="margin-bottom:8px;padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <strong>Physical Condition Score:</strong> ${summaryText}
      </div>
      <table>
        <tr><th>Physical Inspection Item</th><th>Condition</th></tr>
        ${physRows}
      </table>
    `;
  })()}

  ${(() => {
    const sug = getSmartBuyerSuggestions(d, sc);
    return `
      <h2>6. Smart Buyer Suggestions (${sug.checkedCount}/${sug.totalCount} Categories Checked)</h2>
      <ul style="margin:6px 0 12px;padding-left:20px;line-height:1.55;color:#1e293b;">
        ${sug.items.map(i => `<li>${i}</li>`).join('')}
      </ul>
    `;
  })()}

  <div class="footer">Generated by FlameLion DeskCheck Portable Inspector v3.4.2 • ${dateStr}</div>
</body>
</html>`;
}

document.getElementById('btnRescan').addEventListener('click', async () => {
  if (!confirm('Clear all saved test results, graphs & scores and re-scan hardware from scratch?')) return;
  try {
    await fetch('/api/reset-all', { method: 'POST' });
  } catch (_) {}
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (_) {}

  // Reset in-memory state
  sessionResults.cpu = null;
  sessionResults.gpu = null;
  sessionResults.ram = null;
  sessionResults.disk = null;
  sessionResults.cpuBench = 'Not Run';
  sessionResults.cpuHeat = 'Not Run';
  sessionResults.ramBench = 'Not Run';
  sessionResults.gpuIgpu = 'Not Run';
  sessionResults.gpuDgpu = 'Not Run';
  sessionResults.diskBench = 'Not Run';
  sessionResults.interactive = {};
  sessionResults.physical = {};
  gpuSlotStatus.igpu = null;
  gpuSlotStatus.dgpu = null;
  Object.keys(savedStressResults).forEach(k => delete savedStressResults[k]);
  ['cpuHeat', 'gpuIgpu', 'gpuDgpu', 'gpuCombined', 'gpuCombinedIgpu', 'gpuCombinedDgpu', 'ramDeep', 'diskSustained'].forEach(k => {
    sessionGraphs[k] = [];
  });
  acStressStartBatPct = null;
  acDrainReported = false;
  const batWarn = document.getElementById('acDrainWarningBat');
  if (batWarn) {
    batWarn.textContent = '';
    batWarn.classList.add('hidden');
  }

  // Clear all task texts, badges, graphs & breakdown strips
  TASK_RESULT_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
  });
  TASK_BADGE_IDS.forEach(id => setTaskBadge(id, 'untested', 'Untested'));
  ['cpuTask2Graph', 'igpuTask1Graph', 'igpuTask3Graph', 'dgpuTask1Graph', 'dgpuTask3Graph', 'ramTask2Graph', 'diskTask2Graph'].forEach(id => {
    renderGraphInto(id, '');
  });
  ['igpuTask1Breakdown', 'igpuTask3Breakdown', 'dgpuTask1Breakdown', 'dgpuTask3Breakdown'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  // Clear Interactive, Physical & Board highlights/checkboxes
  document.querySelectorAll('.pf-btns button.selected, .phys-btns button.selected').forEach(b => {
    b.classList.remove('selected');
  });
  document.querySelectorAll('#physicalFlagsGrid input[data-phys-flag], #boardFlagsGrid input[data-board-flag]').forEach(cb => {
    cb.checked = false;
  });

  if (typeof renderPhysicalScore === 'function') renderPhysicalScore();
  if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();
  if (typeof renderLastTested === 'function') renderLastTested();

  await fetchScan();
});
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
  const out = document.getElementById('cpuTask1Result');
  setTaskBadge('cpuTask1Badge', 'running', 'Running…');
  btn.disabled = true;
  out.textContent = 'Running Single-Core (1s) + Multi-Core (2s) CPU benchmark...';
  try {
    const resp = await fetch('/api/bench/cpu', { method: 'POST' });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);

    const physicalCores = currentScan?.cpu?.physicalCores || (res.threadsUsed >= 4 ? Math.ceil(res.threadsUsed / 2) : res.threadsUsed);
    const scalingPct = res.threadsUsed <= 1
      ? 100
      : Math.min(100, Math.round((res.multiCoreKOps / Math.max(1, res.singleCoreKOps * physicalCores)) * 100));
    const missingCores = Boolean(currentScan?.cpu?.cores && res.threadsUsed < currentScan.cpu.cores);

    let cpuSt = 'pass';
    if (missingCores || (res.threadsUsed >= 2 && scalingPct < 45)) {
      cpuSt = 'fail';
    } else if (res.threadsUsed >= 2 && scalingPct < 65) {
      cpuSt = 'warn';
    }

    const color = cpuSt === 'fail' ? '#fb7185' : cpuSt === 'warn' ? '#fbbf24' : '#34d399';
    const prefix = cpuSt === 'fail' ? '❌ FAIL' : cpuSt === 'warn' ? '⚠️ WARN' : '✅ PASS';
    const reason = missingCores
      ? `Missing logical CPU cores (${res.threadsUsed}/${currentScan.cpu.cores} threads active)`
      : cpuSt === 'fail'
        ? `Multi-core scaling ${scalingPct}% is below 45% (severe throttling / core issue)`
        : cpuSt === 'warn'
          ? `Multi-core scaling ${scalingPct}% is below 65% (mild thermal or power throttling)`
          : `Multi-core scaling ${scalingPct}% meets ≥65% threshold (all ${res.threadsUsed} threads healthy)`;
    const dataLine = `📊 Data: Single-Core ${res.singleCoreKOps.toLocaleString()} kOps/s • Multi-Core (${res.threadsUsed}T) ${res.multiCoreKOps.toLocaleString()} kOps/s • Scaling ${scalingPct}% • Rating: ${res.rating} • Temp: ${res.tempAfterC ? `${res.tempAfterC}°C` : 'N/A'}`;
    const txt = `${prefix} — ${reason} | ${dataLine}`;

    out.innerHTML = `<span style="color:${color};font-weight:700">${prefix} — ${reason}</span><br><span class="muted">${dataLine}</span>`;
    sessionResults.cpuBench = txt;

    if (cpuSt === 'fail') {
      setTaskBadge('cpuTask1Badge', 'fail', '❌ Fail (-70)');
    } else if (cpuSt === 'warn') {
      setTaskBadge('cpuTask1Badge', 'warn', '⚠ Warn (-10)');
    } else {
      setTaskBadge('cpuTask1Badge', 'pass', '✅ Pass (-0)');
    }
    await reportStressResult('cpuBench', cpuSt, `Scaling ${scalingPct}% (${res.threadsUsed}T)`);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — CPU benchmark failed: ${err.message}</span>`;
    setTaskBadge('cpuTask1Badge', 'fail', '❌ Error');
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

async function reportStressResult(type, status, detail, testedAt, extra = {}) {
  savedStressResults[type] = {
    status,
    detail,
    ...extra,
    testedAt: testedAt || Date.now()
  };
  renderLastTested();
  if (typeof saveSessionState === 'function') saveSessionState();
  try {
    const resp = await fetch('/api/stress-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, status, detail, ...extra })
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

function setTaskBadge(id, state, text) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = 'task-badge' + (state && state !== 'untested' ? ` ${state}` : '');
  el.textContent = text || (state === 'pass' ? '✅ Pass' : state === 'warn' ? '⚠ Warn' : state === 'fail' ? '❌ Fail' : state === 'running' ? 'Running…' : 'Untested');
}

document.getElementById('btnClearCpu')?.addEventListener('click', () => {
  clearStressTest(['cpuBench', 'cpuHeat'], () => {
    sessionResults.cpu = null;
    sessionGraphs.cpuHeat = [];
    renderGraphInto('cpuTask2Graph', '');
    ['cpuTask1Result', 'cpuTask2Result'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    setTaskBadge('cpuTask1Badge', 'untested', 'Untested');
    setTaskBadge('cpuTask2Badge', 'untested', 'Untested');
  });
});

function clearSingleGpuPanel(slotKey) {
  const isDgpu = slotKey === 'dgpu';
  const prefix = isDgpu ? 'dgpu' : 'igpu';
  const typesToClear = isDgpu ? ['gpuDgpu', 'gpuVramDgpu'] : ['gpuIgpu', 'gpuStress', 'gpuVramIgpu', 'gpuVram'];
  clearStressTest(typesToClear, () => {
    if (isDgpu) {
      sessionResults.gpuDgpu = null;
      gpuSlotStatus.dgpu = null;
      sessionGraphs.gpuDgpu = [];
      sessionGraphs.gpuCombinedDgpu = [];
    } else {
      sessionResults.gpuIgpu = null;
      gpuSlotStatus.igpu = null;
      sessionGraphs.gpuIgpu = [];
      sessionGraphs.gpuCombinedIgpu = [];
    }
    if (!gpuSlotStatus.igpu && !gpuSlotStatus.dgpu) {
      sessionResults.gpu = null;
      sessionGraphs.gpuCombined = [];
    }
    renderGraphInto(`${prefix}Task1Graph`, '');
    renderGraphInto(`${prefix}Task3Graph`, '');
    [`${prefix}Task1Result`, `${prefix}Task2Result`, `${prefix}Task3Result`].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    [`${prefix}Task1Breakdown`, `${prefix}Task3Breakdown`].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    setTaskBadge(`${prefix}Task1Badge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}Task2Badge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}Task3Badge`, 'untested', 'Untested');
    if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();
  });
}

document.getElementById('btnClearIgpu')?.addEventListener('click', () => clearSingleGpuPanel('igpu'));
document.getElementById('btnClearDgpu')?.addEventListener('click', () => clearSingleGpuPanel('dgpu'));

document.getElementById('btnClearRam')?.addEventListener('click', () => {
  clearStressTest(['ramBench'], () => {
    sessionResults.ram = null;
    sessionGraphs.ramDeep = [];
    renderGraphInto('ramTask2Graph', '');
    ['ramTask1Result', 'ramTask2Result'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    setTaskBadge('ramTask1Badge', 'untested', 'Untested');
    setTaskBadge('ramTask2Badge', 'untested', 'Untested');
  });
});

document.getElementById('btnClearDisk')?.addEventListener('click', () => {
  clearStressTest(['diskBench', 'diskSustained', 'diskSurface'], () => {
    sessionResults.disk = null;
    sessionGraphs.diskSustained = [];
    renderGraphInto('diskTask2Graph', '');
    ['diskTask1Result', 'diskTask2Result', 'diskTask3Result'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    setTaskBadge('diskTask1Badge', 'untested', 'Untested');
    setTaskBadge('diskTask2Badge', 'untested', 'Untested');
    setTaskBadge('diskTask3Badge', 'untested', 'Untested');
  });
});

document.getElementById('btnDiskSustained')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnDiskSustained');
  const out = document.getElementById('diskTask2Result');
  if (btn) btn.disabled = true;
  setTaskBadge('diskTask2Badge', 'running', 'Running…');
  if (out) out.textContent = '🧪 Running Fake SSD / Speed-Drop Check (1GB in 128MB chunks)…';
  try {
    const resp = await fetch('/api/bench/disk-sustained', { method: 'POST' });
    const res = await resp.json();
    if (!resp.ok || !res.ok) {
      if (out) out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Sustained write I/O error: ${res.error || 'Write failed'}</span><br><span class="muted">📊 Data: Target 1024MB (8×128MB) • Status: Write I/O Error</span>`;
      setTaskBadge('diskTask2Badge', 'fail', '❌ Fail (-80)');
      await reportStressResult('diskSustained', 'fail', 'Sustained Write I/O Error');
    } else if (res.slcCacheCollapse) {
      if (out) out.innerHTML = `<span style="color:#fbbf24;font-weight:700">⚠️ WARN — SLC Cache Collapse: speed dropped -${res.dropPct}% (&gt;70% limit)</span><br><span class="muted">📊 Data: Wrote ${res.totalMB}MB (8×128MB) • First 128MB: ${res.firstChunkMBs} MB/s → Last 128MB: ${res.lastChunkMBs} MB/s • Avg: ${res.avgMBs} MB/s • Drop: -${res.dropPct}%</span>`;
      setTaskBadge('diskTask2Badge', 'warn', '⚠ Warn (-15)');
      if (Array.isArray(res.chunkSpeeds) && res.chunkSpeeds.length) {
        sessionGraphs.diskSustained = res.chunkSpeeds.map((v, i) => ({ label: `C${i + 1}`, speed: v }));
        renderGraphInto('diskTask2Graph', getDiskTask2GraphHtml('dark'));
      }
      await reportStressResult('diskSustained', 'warn', res.detail);
    } else {
      if (out) out.innerHTML = `<span style="color:#34d399;font-weight:700">✅ PASS — Sustained write held steady (speed drop -${res.dropPct}% ≤ 70% limit)</span><br><span class="muted">📊 Data: Wrote ${res.totalMB}MB (8×128MB) • First 128MB: ${res.firstChunkMBs} MB/s → Last 128MB: ${res.lastChunkMBs} MB/s • Avg: ${res.avgMBs} MB/s • Drop: -${res.dropPct}%</span>`;
      setTaskBadge('diskTask2Badge', 'pass', '✅ Pass (-0)');
      if (Array.isArray(res.chunkSpeeds) && res.chunkSpeeds.length) {
        sessionGraphs.diskSustained = res.chunkSpeeds.map((v, i) => ({ label: `C${i + 1}`, speed: v }));
        renderGraphInto('diskTask2Graph', getDiskTask2GraphHtml('dark'));
      }
      await reportStressResult('diskSustained', 'pass', res.detail);
    }
  } catch (err) {
    if (out) out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Sustained Write error: ${err.message}</span>`;
    setTaskBadge('diskTask2Badge', 'fail', '❌ Error');
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('btnRamBench').addEventListener('click', async () => {
  const btn = document.getElementById('btnRamBench');
  const out = document.getElementById('ramTask1Result');
  setTaskBadge('ramTask1Badge', 'running', 'Running…');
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
    const ramColor = !res.ok ? '#fb7185' : isSlowBw ? '#fbbf24' : '#34d399';
    const ramReason = !res.ok
      ? `❌ FAIL — 128MB bit-pattern test မှာ Memory Errors တွေ့ရှိပါတယ် (RAM ပျက်နေပါတယ်)`
      : isSlowBw
        ? `⚠️ WARN — 0 Errors, but bandwidth is below ${ddrType || 'RAM'} threshold (${res.bandwidthMBs} < ${minBw} MB/s) • RAM Speed နှေးနေပါတယ်`
        : `✅ PASS — 0 Memory Errors & bandwidth meets ${ddrType || 'RAM'} target (≥ ${minBw} MB/s) • RAM ကောင်းမွန်ပါတယ်`;
    const ramData = `📊 Data: Tested 128MB • Bandwidth: ${res.bandwidthMBs} MB/s (Target ≥ ${minBw} MB/s) • Type: ${ddrType || 'RAM'} • Errors: ${res.ok ? 0 : (res.errors || '≥1')}`;
    out.innerHTML = `<span style="color:${ramColor};font-weight:700">${ramReason}</span><br><span class="muted">${ramData}</span>`;
    sessionResults.ramBench = `${ramReason} | ${ramData}`;
    if (ramSt === 'fail') setTaskBadge('ramTask1Badge', 'fail', '❌ Fail (-20)');
    else if (ramSt === 'warn') setTaskBadge('ramTask1Badge', 'warn', '⚠ Warn (-15)');
    else setTaskBadge('ramTask1Badge', 'pass', '✅ Pass (-0)');
    reportStressResult('ramBench', ramSt, ramDetail);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — RAM test failed: ${err.message}</span>`;
    setTaskBadge('ramTask1Badge', 'fail', '❌ Error');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnDiskBench').addEventListener('click', async () => {
  const btn = document.getElementById('btnDiskBench');
  const out = document.getElementById('diskTask1Result');
  setTaskBadge('diskTask1Badge', 'running', 'Running…');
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
    if (res.readMBs < minRead * 0.5) {
      st = 'fail';
      detail = `${driveLabel} Severely Slow (${res.readMBs} MB/s < ${Math.round(minRead * 0.5)} MB/s)`;
    } else if (res.readMBs < minRead) {
      st = 'warn';
      detail = `${driveLabel} Slow (${res.readMBs} MB/s < ${minRead} MB/s)`;
    }

    const color = st === 'fail' ? '#fb7185' : st === 'warn' ? '#fbbf24' : '#34d399';
    const reasonTxt = st === 'fail'
      ? `❌ FAIL — Read speed is <50% of ${driveLabel} class target (${res.readMBs} < ${Math.round(minRead * 0.5)} MB/s) • Disk အလွန်နှေးနေပါတယ်`
      : st === 'warn'
        ? `⚠️ WARN — Read speed is below ${driveLabel} class target (${res.readMBs} < ${minRead} MB/s) • Disk Speed နှေးနေပါတယ်`
        : `✅ PASS — Meets ${driveLabel} class speed (Read ≥ ${minRead} MB/s) • Disk အဖတ်/အရေး မြန်နှုန်း ကောင်းမွန်ပါတယ်`;
    const diskData = `📊 Data: Drive ${driveLabel} (64MB) • Read: ${res.readMBs} MB/s (OS-cached, Target ≥ ${minRead} MB/s) • Write: ${res.writeMBs} MB/s · Use Task 2 (1GB fsync) for true media speed`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${reasonTxt}</span><br><span class="muted">${diskData}</span>`;
    sessionResults.diskBench = `${reasonTxt} | ${diskData}`;
    if (st === 'fail') setTaskBadge('diskTask1Badge', 'fail', '❌ Fail (-35)');
    else if (st === 'warn') setTaskBadge('diskTask1Badge', 'warn', '⚠ Warn (-15)');
    else setTaskBadge('diskTask1Badge', 'pass', '✅ Pass (-0)');
    reportStressResult('diskBench', st, detail);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Disk benchmark failed: ${err.message}</span>`;
    setTaskBadge('diskTask1Badge', 'fail', '❌ Error');
  } finally {
    btn.disabled = false;
  }
});

async function runSurfaceVerify(sizeMB, btnEl) {
  const out = document.getElementById('diskTask3Result');
  setTaskBadge('diskTask3Badge', 'running', 'Running…');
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
    const color = res.status === 'fail' ? '#fb7185' : res.status === 'warn' ? '#fbbf24' : '#34d399';
    const reasonTxt = res.status === 'fail'
      ? `❌ FAIL — Found ${res.ioErrors} bad block / I/O errors during random read • Disk ဖတ်ရာမှာ Error ရှိနေပါတယ်`
      : res.status === 'warn'
        ? `⚠️ WARN — 0 I/O errors, but slow latency spike detected (Max ${res.maxLatencyMs}ms ≥ 500ms) • Disk ထစ်ငေါ့နေပါတယ်`
        : `✅ PASS — 0 bad blocks & low latency (Max ${res.maxLatencyMs}ms < 500ms) • Disk ဖတ်ရာမှာ ကောင်းမွန်ပါတယ်`;
    const surfData = `📊 Data: Scanned ${sizeMB}MB (1MB random blocks) • I/O Errors: ${res.ioErrors} • Avg Latency: ${res.avgLatencyMs}ms • Max Latency: ${res.maxLatencyMs}ms`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${reasonTxt}</span><br><span class="muted">${surfData}</span>`;
    sessionResults.diskBench = `${reasonTxt} | ${surfData}`;
    if (res.status === 'fail') setTaskBadge('diskTask3Badge', 'fail', '❌ Fail (-80)');
    else if (res.status === 'warn') setTaskBadge('diskTask3Badge', 'warn', '⚠ Warn (-35)');
    else setTaskBadge('diskTask3Badge', 'pass', '✅ Pass (-0)');
    reportStressResult('diskSurface', res.status, res.label);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Surface Verify failed: ${err.message}</span>`;
    setTaskBadge('diskTask3Badge', 'fail', '❌ Error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

document.getElementById('btnSurfaceSample')?.addEventListener('click', (e) => runSurfaceVerify(32, e.currentTarget));
document.getElementById('btnSurfaceHome')?.addEventListener('click', (e) => runSurfaceVerify(256, e.currentTarget));

async function runDeepRam(mode, btnEl) {
  const out = document.getElementById('ramTask2Result');
  setTaskBadge('ramTask2Badge', 'running', 'Running…');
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
    const color = ramSt === 'fail' ? '#fb7185' : ramSt === 'warn' ? '#fbbf24' : '#34d399';
    const reasonTxt = ramSt === 'fail'
      ? `❌ FAIL — Found ${res.errors} Memory Bit Errors across 5-pass verification • RAM ပျက်နေပါတယ် (မဝယ်သင့်ပါ)`
      : ramSt === 'warn'
        ? `⚠️ WARN — 0 Bit Errors, but ${isDrop ? `bandwidth dropped -${res.dropPct}% (>25% limit)` : `avg speed ${res.bandwidthMBs} < ${minBw} MB/s`} • RAM Speed ကျနေပါတယ်`
        : `✅ PASS — 0 Bit Errors & stable bandwidth across all 5 passes • RAM အရည်အသွေး ကောင်းမွန်ပါတယ်`;
    const deepData = `📊 Data: Tested ${res.testedMB}MB × 5-Pass • Avg ${res.bandwidthMBs} MB/s (Start ${res.startBandwidthMBs} → End ${res.endBandwidthMBs} MB/s, Drop -${res.dropPct || 0}%) • Bit Errors: ${res.errors}`;
    out.innerHTML = `<span style="color:${color};font-weight:700">${reasonTxt}</span><br><span class="muted">${deepData}</span>`;
    sessionResults.ramBench = `${reasonTxt} | ${deepData}`;
    if (ramSt === 'fail') setTaskBadge('ramTask2Badge', 'fail', '❌ Fail (-75)');
    else if (ramSt === 'warn') setTaskBadge('ramTask2Badge', 'warn', '⚠ Warn (-35)');
    else setTaskBadge('ramTask2Badge', 'pass', '✅ Pass (-0)');
    if (Array.isArray(res.passSpeeds) && res.passSpeeds.length) {
      sessionGraphs.ramDeep = res.passSpeeds.map((v, i) => ({ label: `Pass ${i + 1}`, speed: v }));
      renderGraphInto('ramTask2Graph', getRamTask2GraphHtml('dark'));
    }
    reportStressResult('ramBench', ramSt, `${res.testedMB}MB×5: ${res.errors} err, ${res.bandwidthMBs} MB/s`);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Deep RAM Stress failed: ${err.message}</span>`;
    setTaskBadge('ramTask2Badge', 'fail', '❌ Error');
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
  if (peakC === null) return { status: 'pass', color: '#34d399', text: `✅ PASS — Completed sustained load with 0 crashes (Temp sensor restricted)` };
  if (peakC < 80) return { status: 'pass', color: '#34d399', text: `✅ PASS — Excellent ${label}: Peak ${peakC}°C stayed below 80°C • ကောင်းမွန်ပါတယ်` };
  if (peakC <= 90) return { status: 'warn', color: '#fbbf24', text: `⚠️ WARN — Warm under load: Peak ${peakC}°C (80–90°C) • ဖုန်ရှင်း/Thermal Paste လဲသင့်` };
  return { status: 'fail', color: '#fb7185', text: `❌ FAIL — Overheating detected: Peak ${peakC}°C exceeded 90°C • အပူလွန်နေပါတယ်` };
}

function finishCpuHeatStress(stoppedManually = false) {
  if (cpuHeatTimer) { clearInterval(cpuHeatTimer); cpuHeatTimer = null; }
  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  const out = document.getElementById('cpuTask2Result');
  if (stopBtn) stopBtn.style.display = 'none';
  if (progBar) progBar.style.width = '100%';
  setTimeout(() => { if (progWrap) progWrap.style.display = 'none'; }, 1200);
  const elapsedSec = Math.min(cpuHeatDurSec, Math.max(1, Math.round((Date.now() - cpuHeatStartMs) / 1000)));
  const v = getThermalVerdict(cpuHeatPeakTemp, 'CPU Cooling');
  const prefix = stoppedManually ? '⏹ Stopped Early • ' : '';
  const dataLine = `📊 Data: ${stoppedManually ? `Ran ${elapsedSec}/${cpuHeatDurSec}s` : `Duration ${cpuHeatDurSec}s`} • Peak Temp: ${cpuHeatPeakTemp !== null ? `${cpuHeatPeakTemp}°C` : 'N/A'} • Current Temp: ${cpuHeatLatestTemp !== null ? `${cpuHeatLatestTemp}°C` : 'N/A'} • Load: ${cpuHeatLatestLoad || 100}%`;
  sessionResults.cpuHeat = `${prefix}${v.text} | ${dataLine}`;
  if (out) out.innerHTML = `<span style="color:${v.color};font-weight:700">${prefix}${v.text}</span><br><span class="muted">${dataLine}</span>`;
  if (v.status === 'fail') setTaskBadge('cpuTask2Badge', 'fail', '❌ Fail (-35)');
  else if (v.status === 'warn') setTaskBadge('cpuTask2Badge', 'warn', '⚠ Warn (-15)');
  else setTaskBadge('cpuTask2Badge', 'pass', '✅ Pass (-0)');
  reportStressResult('cpuHeat', v.status, cpuHeatPeakTemp !== null ? `Peak ${cpuHeatPeakTemp}°C` : 'Load OK (Temp N/A)');
}

async function startHeatStress(durationSec) {
  const out = document.getElementById('cpuTask2Result');
  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  if (cpuHeatTimer) clearInterval(cpuHeatTimer);
  setTaskBadge('cpuTask2Badge', 'running', 'Running…');
  cpuHeatPeakTemp = cpuHeatLatestTemp;
  cpuHeatDurSec = durationSec;
  cpuHeatStartMs = Date.now();
  sessionGraphs.cpuHeat = [];
  renderGraphInto('cpuTask2Graph', '');
  out.textContent = `🔥 Starting ${durationSec}s Multi-Core Heat Stress...`;
  try {
    const resp = await fetch('/api/stress/cpu/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSec, reserveThreads: 0 })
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
      pushGraphPoint(sessionGraphs.cpuHeat, {
        t: elapsed,
        temp: typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null,
        load: typeof cpuHeatLatestLoad === 'number' && cpuHeatLatestLoad > 0 ? cpuHeatLatestLoad : 100
      });
      renderGraphInto('cpuTask2Graph', getCpuTask2GraphHtml('dark'));
      if (elapsed >= durationSec) {
        finishCpuHeatStress(false);
      }
    }, 1000);
  } catch (err) {
    out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — Heat stress failed: ${err.message}</span>`;
    setTaskBadge('cpuTask2Badge', 'fail', '❌ Error');
  }
}

document.getElementById('btnHeat30')?.addEventListener('click', () => startHeatStress(30));
document.getElementById('btnHeat60')?.addEventListener('click', () => startHeatStress(60));
document.getElementById('btnHeat120')?.addEventListener('click', () => startHeatStress(120));
document.getElementById('btnHeatStop')?.addEventListener('click', async () => {
  await fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
  finishCpuHeatStress(true);
});

// --- Universal Adaptive GPU Stress Engine (Zero Model Hardcoding · Spec-Relative) ---
let latestGpuTemp = null;
let peakGpuTemp = null;
let latestGpuLoad = null;
let latestGpuLoadSource = null;
let gpuStartMs = 0;
let gpuBenchDurationSec = 180;
let gpuStressMode = 'gpu'; // 'gpu' | 'combined'
let gpuActiveRenderer = '';
let gpuRunning = false;
let gpuStopRequested = false;
let gpuArtifactsFlagged = false;
let gpuContextLostCount = 0;
let gpuTdrSpikeCount = 0;
let gpuFrameTimesMs = [];
let gpuAutoStoppedReason = null;
let gpuThroughputSamples = []; // { sec, workPerSec, frameMs }

const GPU_RES_STEPS = [
  [512, 256],
  [1024, 512],
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160]
];

function isDiscreteGpuName(name) {
  return /nvidia|geforce|rtx|gtx|quadro|tesla|titan|radeon\s*rx|radeon\s*pro|firepro|arc\s*[a-z]\d|arc\s*pro/i.test(name || '');
}

function hasDualGpu(scan) {
  const ctrls = scan?.graphics?.controllers || [];
  const dgpuList = scan?.graphics?.dgpu || [];
  const hasDgpu = dgpuList.length > 0 || ctrls.some(c => isDiscreteGpuName(c.model));
  const hasIgpu = ctrls.some(c => !isDiscreteGpuName(c.model));
  return hasDgpu && hasIgpu;
}

const gpuSlotStatus = { igpu: null, dgpu: null };

function detectActiveWebGLRenderer() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return 'WebGL Unavailable';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'WebGL GPU';
  } catch (_) {
    return 'WebGL GPU';
  }
}

function formatMmSs(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function updateGpuThermalStrip(gpuTemp, cpuTemp, autoStopped) {
  const strip = document.getElementById('gpuThermalStrip');
  const tempEl = document.getElementById('gpuTileTemp');
  const peakEl = document.getElementById('gpuTileTempPeak');
  if (tempEl) {
    tempEl.textContent = typeof gpuTemp === 'number' ? `${gpuTemp}°C` : 'N/A';
    tempEl.className = 'gpu-tile-val' + (
      typeof gpuTemp !== 'number' ? '' : gpuTemp >= 92 ? ' bad' : gpuTemp >= 85 ? ' warn' : ' good'
    );
  }
  if (peakEl) {
    peakEl.textContent = typeof peakGpuTemp === 'number' ? `Peak ${peakGpuTemp}°C · Kill ≥92°C` : 'Kill-Switch ≥92°C';
  }
  if (!strip) return;
  if (autoStopped) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch Triggered (${autoStopped}) · Auto-Stopped`;
  } else if (typeof gpuTemp === 'number' && gpuTemp >= 92) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch (GPU ${gpuTemp}°C ≥ 92°C) · Auto-Stop`;
  } else if (typeof cpuTemp === 'number' && cpuTemp >= 98) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch (CPU ${cpuTemp}°C ≥ 98°C) · Auto-Stop`;
  } else if (typeof gpuTemp === 'number' && gpuTemp >= 85) {
    strip.className = 'gpu-thermal-strip thermal-amber';
    strip.textContent = `Thermal Warning (GPU ${gpuTemp}°C ≥ 85°C) · Cooling Check Recommended`;
  } else if (typeof gpuTemp === 'number') {
    strip.className = 'gpu-thermal-strip thermal-emerald';
    strip.textContent = `Thermal Guard Active · Safe (${gpuTemp}°C)`;
  } else {
    strip.className = 'gpu-thermal-strip thermal-slate';
    strip.textContent = 'Temp Sensor N/A · Scored via Throughput Stability';
  }
}

function getActiveGpuPanelSlot() {
  if (!gpuActiveRenderer) gpuActiveRenderer = detectActiveWebGLRenderer();
  const dual = hasDualGpu(currentScan);
  if (!dual) return 'igpu';
  return isDiscreteGpuName(gpuActiveRenderer) ? 'dgpu' : 'igpu';
}

function getDetectedGpuModels() {
  const ctrls = currentScan?.graphics?.controllers || [];
  const dgpuCtrl = ctrls.find(c => isDiscreteGpuName(c.model));
  const igpuCtrl = ctrls.find(c => !isDiscreteGpuName(c.model));
  const fallbackActive = gpuActiveRenderer || detectActiveWebGLRenderer() || 'Integrated Graphics';
  const igpuModel = igpuCtrl?.model || (!isDiscreteGpuName(fallbackActive) ? fallbackActive : (ctrls[0]?.model || 'Integrated Graphics'));
  const dgpuModel = dgpuCtrl?.model || (isDiscreteGpuName(fallbackActive) ? fallbackActive : 'Discrete GPU');
  return { igpuModel, dgpuModel };
}

function setPanelControlsDisabled(panelEl, disabled) {
  if (!panelEl) return;
  panelEl.querySelectorAll('.gpu-panel-body button').forEach(btn => {
    btn.disabled = Boolean(disabled);
  });
}

function renderGpuSlotStrip() {
  const rendererPill = document.getElementById('gpuRendererPill');
  const combinedBadge = document.getElementById('gpuCombinedBadge');
  if (!gpuActiveRenderer) gpuActiveRenderer = detectActiveWebGLRenderer();

  const dual = hasDualGpu(currentScan);
  const activeSlot = getActiveGpuPanelSlot();
  const { igpuModel, dgpuModel } = getDetectedGpuModels();

  if (rendererPill) {
    rendererPill.className = 'gpu-renderer-pill ok';
    rendererPill.textContent = `Active Monitor: ${gpuActiveRenderer}`;
  }

  // Update model names in panel headers
  const igpuNameEl = document.getElementById('igpuModelName');
  const dgpuNameEl = document.getElementById('dgpuModelName');
  if (igpuNameEl) igpuNameEl.textContent = dual ? igpuModel : (currentScan?.graphics?.controllers?.[0]?.model || gpuActiveRenderer || igpuModel);
  if (dgpuNameEl) dgpuNameEl.textContent = dgpuModel;

  // Combined GPU Score Pill
  if (combinedBadge) {
    const iScore = typeof gpuSlotStatus.igpu?.score === 'number' ? gpuSlotStatus.igpu.score : null;
    const dScore = typeof gpuSlotStatus.dgpu?.score === 'number' ? gpuSlotStatus.dgpu.score : null;
    const iFailed = gpuSlotStatus.igpu?.status === 'fail' || iScore === 0;
    const dFailed = gpuSlotStatus.dgpu?.status === 'fail' || dScore === 0;
    if (dual && iScore !== null && dScore !== null) {
      const comb = (iFailed || dFailed) && (iScore === 0 || dScore === 0) ? 0 : Math.min(iScore, dScore);
      const cls = (iFailed || dFailed) ? 'fail' : (comb >= 80 ? 'pass' : comb >= 55 ? 'warn' : 'fail');
      combinedBadge.textContent = `GPU Health: ${comb}/100`;
      combinedBadge.className = `gpu-score-pill ${cls}`;
    } else if (dual && iScore !== null && dScore === null) {
      const comb = iFailed && iScore === 0 ? 0 : Math.min(iScore, 80);
      const cls = iFailed ? 'fail' : (comb >= 55 ? 'warn' : 'fail');
      combinedBadge.textContent = `Cap 80 · dGPU Untested (${comb}/100)`;
      combinedBadge.className = `gpu-score-pill ${cls}`;
    } else if (dScore !== null || iScore !== null) {
      const sc = dScore ?? iScore;
      const anyFail = iFailed || dFailed;
      const cls = anyFail ? 'fail' : (sc >= 80 ? 'pass' : sc >= 55 ? 'warn' : 'fail');
      combinedBadge.textContent = `GPU Health: ${sc}/100`;
      combinedBadge.className = `gpu-score-pill ${cls}`;
    } else {
      combinedBadge.textContent = 'GPU Health: Pending';
      combinedBadge.className = 'gpu-score-pill';
    }
  }

  // Update per-panel score pills, Active/Dimmed classes, and Switch buttons
  const panelIgpu = document.getElementById('gpuPanelIgpu');
  const panelDgpu = document.getElementById('gpuPanelDgpu');

  const updatePanel = (panelEl, slotKey, isActive) => {
    if (!panelEl) return;
    panelEl.classList.toggle('active', isActive);
    panelEl.classList.toggle('dimmed', !isActive);

    const scorePill = document.getElementById(`${slotKey}ScorePill`);
    const slotData = gpuSlotStatus[slotKey];
    if (scorePill) {
      if (slotData && typeof slotData.score === 'number') {
        const cls = slotData.status === 'fail' ? 'fail' : (slotData.score >= 80 ? 'pass' : slotData.score >= 55 ? 'warn' : 'fail');
        scorePill.textContent = `${slotData.score}/100`;
        scorePill.className = `gpu-score-pill ${cls}`;
      } else {
        scorePill.textContent = 'Untested';
        scorePill.className = 'gpu-score-pill';
      }
    }

    const switchWrap = document.getElementById(`${slotKey}SwitchWrap`);
    if (switchWrap) {
      if (isActive) {
        switchWrap.innerHTML = `<span class="gpu-active-badge">● Active</span>`;
      } else if (dual) {
        const btnId = slotKey === 'dgpu' ? 'btnSwitchToDgpu' : 'btnSwitchToIgpu';
        switchWrap.innerHTML = `<button type="button" id="${btnId}" class="btn-gpu-switch" title="Switch active GPU and relaunch">⇄ Switch</button>`;
        document.getElementById(btnId)?.addEventListener('click', async () => {
          if (window.flameLionAPI?.switchGpu) {
            try { localStorage.setItem('flamelion_reopen_tab', 'cpugpu'); } catch (_) {}
            if (typeof saveSessionState === 'function') {
              await saveSessionState(true);
            }
            window.flameLionAPI.switchGpu(slotKey);
          } else {
            alert(`To test ${slotKey === 'dgpu' ? 'Add-on dGPU' : 'Built-in iGPU'} in browser mode, switch the browser's GPU preference in Windows Settings → System → Display → Graphics and reload.`);
          }
        });
      } else {
        switchWrap.innerHTML = '';
      }
    }

    // Disable Task 1/2/3 buttons on inactive panel; keep active panel enabled unless a stress test is running
    if (!isActive) {
      setPanelControlsDisabled(panelEl, true);
    } else if (!gpuRunning) {
      setPanelControlsDisabled(panelEl, false);
    }
  };

  if (panelDgpu) {
    panelDgpu.classList.toggle('hidden', !dual);
  }
  updatePanel(panelIgpu, 'igpu', activeSlot === 'igpu');
  if (dual) {
    updatePanel(panelDgpu, 'dgpu', activeSlot === 'dgpu');
  }
}

// Per-GPU Panel Control Listeners (iGPU & dGPU)
let gpuCombinedDurationSec = 60;
let activeRunSlot = 'igpu';

['igpu', 'dgpu'].forEach(slotKey => {
  // Task 1 Duration Pills
  document.querySelectorAll(`#${slotKey}DurationGroup .gpu-pill`).forEach(btn => {
    btn.addEventListener('click', () => {
      if (gpuRunning || getActiveGpuPanelSlot() !== slotKey) return;
      document.querySelectorAll(`#${slotKey}DurationGroup .gpu-pill`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gpuBenchDurationSec = Number(btn.dataset.dur || 180);
      const hud = document.getElementById('gpuPhaseHud');
      if (hud) hud.textContent = `IDLE · 00:00 / ${formatMmSs(gpuBenchDurationSec)}`;
    });
  });

  // Task 1 Artifacts / Glitches Flag Button
  const flagBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuFlagArtifacts' : 'btnIgpuFlagArtifacts');
  flagBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey) return;
    gpuArtifactsFlagged = !gpuArtifactsFlagged;
    flagBtn.classList.toggle('btn-flag-active', gpuArtifactsFlagged);
    flagBtn.textContent = gpuArtifactsFlagged ? '⚠ Glitches Flagged (-70)' : '⚠ Screen Glitches / Lines';
  });

  // Task 1 Start / Stop Button
  const benchBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  benchBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey) return;
    if (gpuRunning) {
      stopGpuBench(false);
      return;
    }
    const activeDurPill = document.querySelector(`#${slotKey}DurationGroup .gpu-pill.active`);
    gpuBenchDurationSec = Number(activeDurPill?.dataset.dur || 180);
    gpuStressMode = 'gpu';
    startGpuBenchForSlot(slotKey);
  });

  // Task 2: Dedicated Video Memory (VRAM) Check
  const vramBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuVramCheck' : 'btnIgpuVramCheck');
  vramBtn?.addEventListener('click', async () => {
    if (getActiveGpuPanelSlot() !== slotKey) return;
    const vramKey = slotKey === 'dgpu' ? 'gpuVramDgpu' : 'gpuVramIgpu';
    const out = document.getElementById(`${slotKey}Task2Result`);
    const badgeId = `${slotKey}Task2Badge`;
    if (vramBtn) vramBtn.disabled = true;
    setTaskBadge(badgeId, 'running', 'Running…');
    if (out) out.textContent = '🧩 Allocating & verifying WebGL2 video memory buffers…';
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) {
        if (out) out.innerHTML = '<span style="color:#fb7185">❌ WebGL unavailable — cannot verify VRAM</span>';
        setTaskBadge(badgeId, 'fail', '❌ Fail (-70)');
        await reportStressResult(vramKey, 'fail', 'WebGL unavailable for VRAM check');
        return;
      }
      const controllers = currentScan?.graphics?.controllers || [];
      const dgpuList = currentScan?.graphics?.dgpu || [];
      let detectedVramMB = 0;
      if (slotKey === 'dgpu') {
        const d0 = dgpuList[0] || controllers.find(c => isDiscreteGpuName(c.model));
        detectedVramMB = d0?.vramMB || 0;
      } else {
        const ig = controllers.find(c => !isDiscreteGpuName(c.model)) || controllers[0];
        detectedVramMB = ig?.vramMB || 0;
      }
      const chunkMB = 32; // 32MB per chunk (8 × 4MB WebGL2 RGBA 1024x1024 textures)
      const texturesPerChunk = 8;
      // Dynamically scale to 25% of detected VRAM, clamped safely to browser limits [64MB, 1024MB]
      const targetMB = Math.max(64, Math.min(1024, Math.round((detectedVramMB * 0.25) / chunkMB) * chunkMB || 64));
      const targetChunks = Math.max(2, Math.floor(targetMB / chunkMB));
      const texData = new Uint8Array(1024 * 1024 * 4);
      texData.fill(0xA5);
      const textures = [];
      let allocatedChunks = 0;
      let oomReached = false;
      let fatalErrors = 0;
      try {
        for (let ch = 0; ch < targetChunks; ch++) {
          let chunkOk = true;
          for (let j = 0; j < texturesPerChunk; j++) {
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, texData);
            const err = gl.getError();
            if (err === gl.OUT_OF_MEMORY) {
              try { gl.deleteTexture(tex); } catch (_) {}
              oomReached = true;
              chunkOk = false;
              break;
            } else if (err !== gl.NO_ERROR) {
              try { gl.deleteTexture(tex); } catch (_) {}
              fatalErrors++;
              chunkOk = false;
              break;
            }
            textures.push(tex);
          }
          if (!chunkOk) break;
          allocatedChunks++;
        }
        gl.finish();
      } finally {
        textures.forEach(t => { try { gl.deleteTexture(t); } catch (_) {} });
      }
      const testedMB = allocatedChunks * chunkMB;
      const totalVramLabel = detectedVramMB > 0 ? `${detectedVramMB}MB` : `${targetMB}MB`;
      const ratioStr = `${testedMB}MB / ${totalVramLabel}`;
      if ((fatalErrors > 0 || oomReached) && allocatedChunks === 0) {
        if (out) out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — VRAM allocation failed on first 32MB chunk (-70, Max 20, Overall ≤50)</span><br><span class="muted">📊 Data: Verified 0MB / ${totalVramLabel} (Target ${targetMB}MB in ${chunkMB}MB chunks) • WebGL Errors: ${fatalErrors + (oomReached ? 1 : 0)}</span>`;
        setTaskBadge(badgeId, 'fail', '❌ Fail (-70)');
        await reportStressResult(vramKey, 'fail', `VRAM Allocation Failure (0MB / ${totalVramLabel})`);
      } else if (fatalErrors > 0 || allocatedChunks < targetChunks / 2) {
        if (out) out.innerHTML = `<span style="color:#fbbf24;font-weight:700">⚠️ WARN — Partial VRAM allocation (${ratioStr}${oomReached ? ', browser OOM limit reached' : ''})</span><br><span class="muted">📊 Data: Verified ${ratioStr} (${allocatedChunks}/${targetChunks} × ${chunkMB}MB chunks) • WebGL Errors: ${fatalErrors}</span>`;
        setTaskBadge(badgeId, 'warn', '⚠ Warn (-15)');
        await reportStressResult(vramKey, 'warn', `Partial VRAM (${ratioStr} verified)`);
      } else {
        if (out) out.innerHTML = `<span style="color:#34d399;font-weight:700">✅ PASS — Verified ${ratioStr} with 0 errors</span><br><span class="muted">📊 Data: Verified ${ratioStr} (${allocatedChunks}/${targetChunks} × ${chunkMB}MB WebGL2 chunks${oomReached ? ', capped safely at browser limit' : ''}) • WebGL Errors: 0</span>`;
        setTaskBadge(badgeId, 'pass', '✅ Pass (-0)');
        await reportStressResult(vramKey, 'pass', `VRAM OK (${ratioStr}, 0 errors)`);
      }
    } catch (err) {
      if (out) out.innerHTML = `<span style="color:#fb7185">❌ VRAM Check Error: ${err.message}</span>`;
      setTaskBadge(badgeId, 'fail', '❌ Fail (-70)');
      await reportStressResult(vramKey, 'fail', `VRAM Error: ${err.message}`);
    } finally {
      if (vramBtn) vramBtn.disabled = getActiveGpuPanelSlot() !== slotKey;
    }
  });

  // Task 3: Combined CPU + GPU Duration Pills
  document.querySelectorAll(`#${slotKey}CombinedDurGroup .gpu-pill`).forEach(btn => {
    btn.addEventListener('click', () => {
      if (gpuRunning || getActiveGpuPanelSlot() !== slotKey) return;
      document.querySelectorAll(`#${slotKey}CombinedDurGroup .gpu-pill`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gpuCombinedDurationSec = Number(btn.dataset.cdur || 60);
    });
  });

  // Task 3: Combined CPU + GPU Start/Stop Button
  const combBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  combBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey) return;
    if (gpuRunning) {
      stopGpuBench(false);
      return;
    }
    const activeDurPill = document.querySelector(`#${slotKey}CombinedDurGroup .gpu-pill.active`);
    gpuCombinedDurationSec = Number(activeDurPill?.dataset.cdur || 60);
    gpuStressMode = 'combined';
    gpuBenchDurationSec = gpuCombinedDurationSec;
    startGpuBenchForSlot(slotKey);
  });
});

function computeAdaptiveGpuScore({ peakTemp, stabilityPct, contextLost, tdrSpikes, autoStopped, artifactsFlagged }) {
  const deductions = [];
  let cap = null;
  const flags = {};

  if (typeof peakTemp === 'number') {
    if (peakTemp >= 95 || autoStopped) {
      deductions.push({ label: `Thermal ≥95°C / Auto-Stop`, points: 50 });
      cap = Math.min(cap ?? 100, 40);
    } else if (peakTemp >= 90) {
      deductions.push({ label: `Peak ${peakTemp}°C (90–94°C)`, points: 30 });
      cap = Math.min(cap ?? 100, 65);
    } else if (peakTemp >= 85) {
      deductions.push({ label: `Peak ${peakTemp}°C (85–89°C)`, points: 15 });
      cap = Math.min(cap ?? 100, 85);
    } else if (peakTemp >= 75) {
      deductions.push({ label: `Peak ${peakTemp}°C (75–84°C)`, points: 5 });
    }
  } else if (autoStopped) {
    deductions.push({ label: 'Thermal Kill-Switch', points: 50 });
    cap = Math.min(cap ?? 100, 40);
  }

  const dropPct = typeof stabilityPct === 'number' ? Math.max(0, 100 - stabilityPct) : 0;
  if (dropPct > 35) {
    deductions.push({ label: `Throughput Drop -${dropPct}%`, points: 45 });
    cap = Math.min(cap ?? 100, 45);
  } else if (tdrSpikes >= 5) {
    deductions.push({ label: `Frame Freeze / TDR Spikes (${tdrSpikes}×)`, points: 45 });
    cap = Math.min(cap ?? 100, 45);
  } else if (dropPct >= 20) {
    deductions.push({ label: `Throughput Drop -${dropPct}%`, points: 25 });
    cap = Math.min(cap ?? 100, 70);
  } else if (dropPct >= 10) {
    deductions.push({ label: `Throughput Drop -${dropPct}%`, points: 10 });
  }

  if (contextLost > 0) {
    deductions.push({ label: 'WebGL Context Lost / TDR', points: 50 });
    cap = Math.min(cap ?? 100, 35);
  }

  if (artifactsFlagged) {
    deductions.push({ label: 'Artifacts Flagged', points: 70 });
    cap = Math.min(cap ?? 100, 20);
    flags.artifacts = true;
  }

  let score = 100;
  for (const d of deductions) score -= d.points;
  if (cap !== null) score = Math.min(score, cap);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const status = score >= 80 ? 'pass' : score >= 55 ? 'warn' : 'fail';
  return { score, status, deductions, cap, flags };
}

function renderGpuBreakdownStrip(result, targetId = 'gpuScoreBreakdown') {
  const el = document.getElementById(targetId);
  if (!el) return;
  el.classList.remove('hidden');
  const chips = [
    `<span class="gpu-chip">Start 100</span>`,
    ...result.deductions.map(d => `<span class="gpu-chip deduct">-${d.points} ${d.label}</span>`),
    ...(result.cap !== null ? [`<span class="gpu-chip cap">Cap ${result.cap}</span>`] : []),
    `<span class="gpu-chip final">Final: ${result.score}/100</span>`
  ];
  el.innerHTML = chips.join(' → ');
}

function setGpuDockLocked(locked, slotKey = activeRunSlot) {
  const prefix = slotKey === 'dgpu' ? 'dgpu' : 'igpu';
  document.querySelectorAll(`#${prefix}DurationGroup .gpu-pill, #${prefix}CombinedDurGroup .gpu-pill`).forEach(b => {
    b.disabled = locked || getActiveGpuPanelSlot() !== prefix;
  });
  const vram = document.getElementById(prefix === 'dgpu' ? 'btnDgpuVramCheck' : 'btnIgpuVramCheck');
  if (vram) vram.disabled = locked || getActiveGpuPanelSlot() !== prefix;
}

function stopGpuBench(completed = false, autoStopReason = null, isThermalKillSwitch = false) {
  if (!gpuRunning && !gpuAnimId) return;
  gpuRunning = false;
  gpuStopRequested = true;
  if (gpuAnimId) {
    cancelAnimationFrame(gpuAnimId);
    gpuAnimId = null;
  }
  const isCombinedRun = gpuStressMode === 'combined';
  if (isCombinedRun) {
    fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
  }
  const panelSlot = activeRunSlot === 'dgpu' ? 'dgpu' : 'igpu';
  setGpuDockLocked(false, panelSlot);

  const benchBtn = document.getElementById(panelSlot === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  const combBtn = document.getElementById(panelSlot === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  const progWrap = document.getElementById(`${panelSlot}ProgWrap`);
  const progBar = document.getElementById(`${panelSlot}ProgBar`);
  const fpsOut = document.getElementById(isCombinedRun ? `${panelSlot}Task3Result` : `${panelSlot}Task1Result`);
  const phaseHud = document.getElementById('gpuPhaseHud');

  if (benchBtn) {
    benchBtn.textContent = '🔥 Start GPU Stress';
    benchBtn.classList.remove('btn-stop-rose');
  }
  if (combBtn) {
    combBtn.textContent = '⚡ Run Combined CPU + GPU';
    combBtn.classList.remove('btn-stop-rose');
  }
  if (progBar) progBar.style.width = '100%';
  setTimeout(() => { if (progWrap) progWrap.style.display = 'none'; }, 1200);
  if (isThermalKillSwitch && autoStopReason) {
    gpuAutoStoppedReason = autoStopReason;
    updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, autoStopReason);
  }
  if (phaseHud) {
    phaseHud.textContent = autoStopReason ? 'AUTO-STOPPED' : (completed ? 'COMPLETED' : 'STOPPED');
  }

  // Compute locked-soak throughput stability % (first 25% vs last 25% of constant-load soak)
  let stabilityPct = 100;
  if (gpuThroughputSamples.length >= 6) {
    const sliceLen = Math.max(2, Math.floor(gpuThroughputSamples.length / 4));
    const baselineArr = gpuThroughputSamples.slice(0, sliceLen);
    const tailArr = gpuThroughputSamples.slice(-sliceLen);
    const baseAvg = baselineArr.reduce((a, b) => a + b.workPerSec, 0) / baselineArr.length;
    const tailAvg = tailArr.reduce((a, b) => a + b.workPerSec, 0) / tailArr.length;
    if (baseAvg > 0) {
      stabilityPct = Math.max(0, Math.min(100, Math.round((tailAvg / baseAvg) * 100)));
    }
  }

  const isDgpu = panelSlot === 'dgpu' || isDiscreteGpuName(gpuActiveRenderer);
  const targetLabel = isDgpu ? 'Add-on dGPU' : 'Built-in iGPU';
  const scored = computeAdaptiveGpuScore({
    peakTemp: isDgpu ? peakGpuTemp : null,
    stabilityPct,
    contextLost: gpuContextLostCount,
    tdrSpikes: gpuTdrSpikeCount,
    autoStopped: Boolean(isThermalKillSwitch),
    artifactsFlagged: gpuArtifactsFlagged
  });

  renderGpuBreakdownStrip(scored, isCombinedRun ? `${panelSlot}Task3Breakdown` : `${panelSlot}Task1Breakdown`);

  let onePctLowFps = null;
  if (gpuFrameTimesMs.length >= 20) {
    const sorted = [...gpuFrameTimesMs].sort((a, b) => a - b);
    const p99Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99));
    const p99Ms = sorted[p99Idx];
    if (p99Ms > 0) onePctLowFps = Math.round(1000 / p99Ms);
  }

  const slotKey = hasDualGpu(currentScan) ? (isDgpu ? 'dgpu' : 'igpu') : 'igpu';
  const prevSlot = gpuSlotStatus[slotKey];
  const effectiveScore = (isCombinedRun && prevSlot && typeof prevSlot.score === 'number')
    ? Math.min(prevSlot.score, scored.score)
    : scored.score;
  const effectiveStatus = effectiveScore >= 80 ? 'pass' : effectiveScore >= 55 ? 'warn' : 'fail';
  const tempStr = (isDgpu && peakGpuTemp !== null) ? ` • Peak ${peakGpuTemp}°C` : '';
  const low1Str = onePctLowFps !== null ? ` • 1% Low ${onePctLowFps} FPS` : '';
  const summaryDetail = `${targetLabel} ${effectiveScore}/100 • Stability ${stabilityPct}%${low1Str}${tempStr}`;
  gpuSlotStatus[slotKey] = {
    status: effectiveStatus,
    score: effectiveScore,
    renderer: gpuActiveRenderer || targetLabel,
    stabilityPct,
    onePctLowFps
  };
  if (slotKey === 'dgpu') sessionResults.gpuDgpu = summaryDetail;
  else sessionResults.gpuIgpu = summaryDetail;

  renderGpuSlotStrip();
  const activeBadgeId = isCombinedRun ? `${panelSlot}Task3Badge` : `${panelSlot}Task1Badge`;
  const avgFps = gpuThroughputSamples.length
    ? Math.round(gpuThroughputSamples.reduce((a, b) => a + (b.fps || (1000 / Math.max(b.frameMs || 33, 1))), 0) / gpuThroughputSamples.length)
    : null;
  const avgFrameMs = gpuThroughputSamples.length
    ? (gpuThroughputSamples.reduce((a, b) => a + (b.frameMs || 0), 0) / gpuThroughputSamples.length).toFixed(1)
    : null;
  const reasonText = scored.deductions.length
    ? scored.deductions.map(d => `${d.label} (-${d.points})`).join(', ')
    : `Stable throughput (${stabilityPct}% ≥ 90%), 0 freezes/TDR${(isDgpu && peakGpuTemp !== null) ? `, Peak ${peakGpuTemp}°C < 75°C` : ''}`;
  const dataParts = [
    gpuActiveRenderer || targetLabel,
    ...(avgFps !== null ? [`Avg ${avgFps} FPS (${avgFrameMs} ms/frame)`] : []),
    ...(onePctLowFps !== null ? [`1% Low ${onePctLowFps} FPS`] : []),
    `Stability ${stabilityPct}%`,
    `GPU Temp: ${peakGpuTemp !== null ? `Peak ${peakGpuTemp}°C` : 'N/A'}`,
    ...(isCombinedRun ? [`CPU Temp: ${cpuHeatLatestTemp !== null ? `${cpuHeatLatestTemp}°C` : 'N/A'}`] : []),
    ...(gpuTdrSpikeCount > 0 ? [`Freezes/TDR: ${gpuTdrSpikeCount}×`] : [])
  ];
  if (fpsOut) {
    const verdictColor = scored.status === 'pass' ? '#34d399' : scored.status === 'warn' ? '#fbbf24' : '#fb7185';
    const verdictPrefix = scored.status === 'pass' ? '✅ PASS' : scored.status === 'warn' ? '⚠️ WARN' : '❌ FAIL';
    fpsOut.innerHTML = `<span style="color:${verdictColor};font-weight:700">${verdictPrefix} — ${scored.score}/100 · Reason: ${reasonText}</span><br><span class="muted">📊 Data: ${dataParts.join(' • ')}</span>`;
  }
  if (scored.status === 'pass') setTaskBadge(activeBadgeId, 'pass', `✅ Pass (${scored.score}/100)`);
  else if (scored.status === 'warn') setTaskBadge(activeBadgeId, 'warn', `⚠ Warn (${scored.score}/100)`);
  else setTaskBadge(activeBadgeId, 'fail', `❌ Fail (${scored.score}/100)`);

  if (isCombinedRun) {
    gpuStressMode = 'gpu';
    const activeDurPill = document.querySelector(`#${panelSlot}DurationGroup .gpu-pill.active`);
    if (activeDurPill) gpuBenchDurationSec = Number(activeDurPill.dataset.dur || 180);
  }

  reportStressResult(isDgpu ? 'gpuDgpu' : 'gpuIgpu', scored.status, summaryDetail, Date.now(), {
    score: scored.score,
    cap: scored.cap,
    deductions: scored.deductions,
    peakTempC: peakGpuTemp,
    flags: scored.flags
  });
}

function startGpuBenchForSlot(slotKey) {
  if (gpuRunning) {
    stopGpuBench(false);
    return;
  }
  activeRunSlot = slotKey === 'dgpu' ? 'dgpu' : 'igpu';
  const isCombined = gpuStressMode === 'combined';
  const benchBtn = document.getElementById(activeRunSlot === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  const combBtn = document.getElementById(activeRunSlot === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  const fpsOut = document.getElementById(isCombined ? `${activeRunSlot}Task3Result` : `${activeRunSlot}Task1Result`);
  setTaskBadge(isCombined ? `${activeRunSlot}Task3Badge` : `${activeRunSlot}Task1Badge`, 'running', 'Running…');
  const progWrap = document.getElementById(`${activeRunSlot}ProgWrap`);
  const progBar = document.getElementById(`${activeRunSlot}ProgBar`);
  const phaseHud = document.getElementById('gpuPhaseHud');
  const scaleHud = document.getElementById('gpuScaleHud');
  const frameTile = document.getElementById('gpuTileFrame');
  const fpsTile = document.getElementById('gpuTileFps');
  const stabTile = document.getElementById('gpuTileStability');
  const breakdownEl = document.getElementById(isCombined ? `${activeRunSlot}Task3Breakdown` : `${activeRunSlot}Task1Breakdown`);

  gpuRunning = true;
  gpuStopRequested = false;
  gpuContextLostCount = 0;
  gpuTdrSpikeCount = 0;
  gpuFrameTimesMs = [];
  gpuAutoStoppedReason = null;
  gpuThroughputSamples = [];
  peakGpuTemp = latestGpuTemp;
  gpuStartMs = performance.now();

  if (breakdownEl) breakdownEl.classList.add('hidden');
  setGpuDockLocked(true, activeRunSlot);
  if (isCombined && combBtn) {
    combBtn.textContent = '■ STOP';
    combBtn.classList.add('btn-stop-rose');
  } else if (benchBtn) {
    benchBtn.textContent = '■ STOP';
    benchBtn.classList.add('btn-stop-rose');
  }
  if (progWrap) progWrap.style.display = 'block';
  if (progBar) progBar.style.width = '2%';

  if (gpuStressMode === 'combined') {
    const logicalCores = currentScan?.cpu?.cores || navigator.hardwareConcurrency || 4;
    const reserveThreads = Math.max(1, Math.min(2, Math.floor(logicalCores * 0.15)));
    fetch('/api/stress/cpu/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSec: gpuBenchDurationSec, reserveThreads })
    }).catch(() => {});
  }

  const canvas = document.getElementById('gpuCanvas');
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' })
    || canvas.getContext('webgl', { antialias: false, powerPreference: 'high-performance' });

  if (!gl) {
    if (fpsOut) fpsOut.textContent = 'WebGL unavailable on this system.';
    stopGpuBench(false);
    return;
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    gpuContextLostCount++;
    stopGpuBench(false, 'WebGL Context Lost / TDR');
  }, { once: true });

  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  gpuActiveRenderer = (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'WebGL GPU';
  const gpuGraphSlot = activeRunSlot;
  const gpuGraphElId = isCombined ? `${activeRunSlot}Task3Graph` : `${activeRunSlot}Task1Graph`;
  if (isCombined) {
    sessionGraphs[gpuGraphSlot === 'dgpu' ? 'gpuCombinedDgpu' : 'gpuCombinedIgpu'] = [];
    sessionGraphs.gpuCombined = [];
  } else {
    sessionGraphs[gpuGraphSlot === 'dgpu' ? 'gpuDgpu' : 'gpuIgpu'] = [];
  }
  renderGraphInto(gpuGraphElId, '');
  renderGpuSlotStrip();

  // Unbounded ALU fragment shader (no recompile needed as uIterations scales 8 -> 4096+)
  const vsSrc = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() { vUv = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }
  `;
  const fsSrc = `
    precision highp float;
    varying vec2 vUv;
    uniform float uTime;
    uniform vec2 uRes;
    uniform int uIterations;

    void main() {
      vec2 uv = vUv;
      uv.x *= uRes.x / max(uRes.y, 1.0);
      vec3 p = vec3(uv * 1.6, sin(uTime * 0.6) * 0.5);
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 8192; i++) {
        if (i >= uIterations) break;
        p = abs(p) / max(dot(p, p), 0.15) - vec3(0.85, 0.92, 0.78);
        float a = uTime * 0.03 + float(i) * 0.015;
        float c = cos(a), s = sin(a);
        p.xy = mat2(c, -s, s, c) * p.xy;
        acc += vec3(p.x * p.y, p.y * p.z, p.z * p.x) * 0.002;
      }
      vec3 col = 0.5 + 0.5 * cos(uTime * 0.8 + acc * 3.0 + vec3(0.0, 1.5, 3.0));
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

  const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uTime = gl.getUniformLocation(prog, 'uTime');
  const uRes = gl.getUniformLocation(prog, 'uRes');
  const uIterations = gl.getUniformLocation(prog, 'uIterations');

  // Optional progressive VRAM texture allocation check
  const vramTextures = [];
  if (document.getElementById('gpuVramCheck')?.checked) {
    try {
      const texData = new Uint8Array(1024 * 1024 * 4);
      for (let i = 0; i < 16; i++) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, texData);
        vramTextures.push(tex);
      }
    } catch (_) {}
  }

  // Cold-start parameters (safe for Intel UHD / Celeron, scales up smoothly for RTX 5090)
  const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 2048;
  const probePixel = new Uint8Array(4);
  let resIdx = 0;
  let iterations = 8;
  let passes = 1;
  let lastScaleMs = performance.now();
  let lastStepDownMs = 0;
  let lastSecMs = performance.now();
  let prevFrameNow = 0;
  let secFrames = 0;
  let secWork = 0;
  let emaFrameMs = 16.7;
  let baselineWork = null;
  let soakLocked = false;

  function renderFrame() {
    if (!gpuRunning || gpuStopRequested) {
      vramTextures.forEach(t => { try { gl.deleteTexture(t); } catch (_) {} });
      return;
    }
    const now = performance.now();
    const rafDeltaMs = prevFrameNow ? (now - prevFrameNow) : 16.7;
    prevFrameNow = now;

    const elapsedSec = (now - gpuStartMs) / 1000;
    if (elapsedSec >= gpuBenchDurationSec) {
      vramTextures.forEach(t => { try { gl.deleteTexture(t); } catch (_) {} });
      stopGpuBench(true);
      return;
    }

    const [rw, rh] = GPU_RES_STEPS[resIdx];
    const w = Math.min(rw, maxRb);
    const h = Math.min(rh, maxRb);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const isTuneTick = (now - lastScaleMs) >= 500;
    const t0 = performance.now();
    gl.viewport(0, 0, w, h);
    gl.uniform1f(uTime, elapsedSec);
    gl.uniform2f(uRes, w, h);
    gl.uniform1i(uIterations, iterations);
    for (let p = 0; p < passes; p++) {
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    if (isTuneTick) {
      // Lightweight 1x1 readPixels forces ANGLE/D3D11 GPU completion so measuredGpuMs is never fake 0.1ms
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probePixel);
    } else {
      gl.flush();
    }
    const measuredGpuMs = performance.now() - t0;
    const effectiveFrameMs = Math.max(measuredGpuMs, rafDeltaMs);
    // Outlier-safe rolling average (0.85/0.15 + 120ms clamp) so a single Windows OS hiccup cannot trick step-down
    // Raw effectiveFrameMs is still recorded untouched for 1% Low FPS and >500ms TDR guard
    emaFrameMs = emaFrameMs * 0.85 + Math.min(effectiveFrameMs, 120) * 0.15;
    const currentFps = 1000 / Math.max(emaFrameMs, 1);

    const isWarmup = elapsedSec < 3;
    // One-way latch: lock soak once >= 15s AND target load (>=22ms) is reached, or at 25s max ramp cap
    if (!soakLocked && ((elapsedSec >= 15 && emaFrameMs >= 22) || elapsedSec >= 25)) {
      soakLocked = true;
    }
    const isLockedSoak = soakLocked;

    // 0-3s Shader/Optimus Warmup Window: exclude from 1% Low FPS, peakFrameTime, and TDR/step-down
    if (!isWarmup) {
      if (gpuFrameTimesMs.length < 60000) gpuFrameTimesMs.push(effectiveFrameMs);
      // True Severe Freeze / Near-TDR Guard (>500ms) — ignores normal Windows ~200-400ms OS hiccups
      if (effectiveFrameMs > 500) {
        gpuTdrSpikeCount++;
        if (isLockedSoak) {
          if (passes > 1) passes--;
          else if (iterations > 8) iterations = Math.max(8, Math.round(iterations * 0.8));
          else if (resIdx > 0) resIdx--;
        } else {
          iterations = Math.max(8, Math.round(iterations * 0.75));
          if (passes > 1) passes--;
        }
        lastScaleMs = now;
      } else if (!isLockedSoak) {
        // Phase 1 (3-25s RAMPING): step down ONLY when rolling average emaFrameMs is high (>55ms)
        if (emaFrameMs > 55) {
          if (now - lastStepDownMs >= 300) {
            if (passes > 1) passes--;
            else if (iterations > 8) iterations = Math.max(8, Math.round(iterations * 0.8));
            else if (resIdx > 0) resIdx--;
            lastStepDownMs = now;
            lastScaleMs = now;
          }
        } else if (isTuneTick) {
          // Closed-loop auto-scale every 500ms toward 25-45 ms/frame (90-100% GPU load)
          if (emaFrameMs < 22) {
            if (iterations < 4096) {
              iterations = Math.min(4096, Math.round(iterations * 1.55) + 8);
            } else if (resIdx < GPU_RES_STEPS.length - 1 && GPU_RES_STEPS[resIdx + 1][0] <= maxRb) {
              resIdx++;
            } else if (passes < 16) {
              passes++;
            }
          } else if (emaFrameMs > 45) {
            if (passes > 1) passes--;
            else if (iterations > 8) iterations = Math.max(8, Math.round(iterations * 0.8));
            else if (resIdx > 0) resIdx--;
          }
          lastScaleMs = now;
        }
      }
    }

    secFrames++;
    secWork += (w * h * iterations * passes) / 1e6;

    const pct = Math.min(100, Math.round((elapsedSec / gpuBenchDurationSec) * 100));
    if (progBar) progBar.style.width = `${pct}%`;

    if (now - lastSecMs >= 1000) {
      const workPerSec = secWork;
      // Only record throughput samples after workload lock
      if (isLockedSoak) {
        gpuThroughputSamples.push({ sec: Math.floor(elapsedSec), workPerSec, frameMs: emaFrameMs, fps: secFrames });
        if (baselineWork === null) {
          baselineWork = workPerSec;
        }
      }
      const curStab = baselineWork && baselineWork > 0
        ? Math.max(0, Math.min(100, Math.round((workPerSec / baselineWork) * 100)))
        : 100;

      const phase = !isLockedSoak ? 'RAMPING' : (curStab < 85 ? 'THROTTLING' : 'SOAK (LOCKED)');
      if (phaseHud) phaseHud.textContent = `${phase} · ${formatMmSs(elapsedSec)} / ${formatMmSs(gpuBenchDurationSec)}`;
      if (scaleHud) scaleHud.textContent = `FBO ${w}×${h} · ALU ${iterations}× · ${passes} pass${passes > 1 ? 'es' : ''}${isLockedSoak ? ' · LOCKED' : ''}`;
      if (frameTile) {
        frameTile.textContent = `${emaFrameMs.toFixed(1)} ms`;
        frameTile.className = 'gpu-tile-val' + (emaFrameMs > 100 ? ' bad' : (emaFrameMs >= 25 && emaFrameMs <= 45) ? ' good' : ' warn');
      }
      if (fpsTile) fpsTile.textContent = `${secFrames} FPS · Target 25–45 ms`;
      if (stabTile) {
        stabTile.textContent = `${curStab}%`;
        stabTile.className = 'gpu-tile-val' + (curStab >= 90 ? ' good' : curStab >= 80 ? ' warn' : ' bad');
      }
      if (fpsOut) {
        const tempNote = latestGpuTemp !== null ? ` • GPU ${latestGpuTemp}°C` : '';
        fpsOut.textContent = `🔥 ${phase} (${pct}%) • ${gpuActiveRenderer} • ${emaFrameMs.toFixed(1)} ms/frame • ALU ${iterations}×${tempNote}`;
      }
      if (elapsedSec >= 5) {
        const pt = {
          t: Math.floor(elapsedSec),
          fps: secFrames,
          frameMs: Math.round(emaFrameMs * 10) / 10,
          temp: typeof latestGpuTemp === 'number' ? latestGpuTemp : null,
          load: typeof latestGpuLoad === 'number' ? latestGpuLoad : null,
          cpuTemp: typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null,
          cpuLoad: typeof cpuHeatLatestLoad === 'number' ? cpuHeatLatestLoad : null
        };
        if (gpuStressMode === 'combined') {
          const combArr = gpuGraphSlot === 'dgpu' ? sessionGraphs.gpuCombinedDgpu : sessionGraphs.gpuCombinedIgpu;
          pushGraphPoint(combArr, pt);
          pushGraphPoint(sessionGraphs.gpuCombined, pt);
          renderGraphInto(`${gpuGraphSlot}Task3Graph`, getGpuTask3GraphHtml(gpuGraphSlot, 'dark'));
        } else {
          const gpuArr = gpuGraphSlot === 'dgpu' ? sessionGraphs.gpuDgpu : sessionGraphs.gpuIgpu;
          pushGraphPoint(gpuArr, pt);
          renderGraphInto(`${gpuGraphSlot}Task1Graph`, getGpuTaskGraphHtml(gpuGraphSlot, 'dark'));
        }
      }
      secFrames = 0;
      secWork = 0;
      lastSecMs = now;
    }

    // Yield between frames so STOP button & UI remain 100% responsive
    gpuAnimId = requestAnimationFrame(() => setTimeout(renderFrame, 0));
  }

  gpuAnimId = requestAnimationFrame(renderFrame);
}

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

// Session Persistence across App Close/Reopen & 1-Click GPU Switch relaunches
const SESSION_STORAGE_KEY = 'flamelion_session_v1';

const TASK_RESULT_IDS = [
  'cpuTask1Result', 'cpuTask2Result',
  'igpuTask1Result', 'igpuTask2Result', 'igpuTask3Result',
  'dgpuTask1Result', 'dgpuTask2Result', 'dgpuTask3Result',
  'ramTask1Result', 'ramTask2Result',
  'diskTask1Result', 'diskTask2Result', 'diskTask3Result'
];

const TASK_BADGE_IDS = [
  'cpuTask1Badge', 'cpuTask2Badge',
  'igpuTask1Badge', 'igpuTask2Badge', 'igpuTask3Badge',
  'dgpuTask1Badge', 'dgpuTask2Badge', 'dgpuTask3Badge',
  'ramTask1Badge', 'ramTask2Badge',
  'diskTask1Badge', 'diskTask2Badge', 'diskTask3Badge'
];

function collectPhysicalFlags() {
  const flags = {};
  document.querySelectorAll('#physicalFlagsGrid input[data-phys-flag]').forEach(cb => {
    flags[cb.dataset.physFlag] = Boolean(cb.checked);
  });
  return flags;
}

function collectBoardResults() {
  const flags = {};
  document.querySelectorAll('#boardFlagsGrid input[data-board-flag]').forEach(cb => {
    flags[cb.dataset.boardFlag] = Boolean(cb.checked);
  });
  return { flags };
}

let _sessionSaveTimer = null;

function buildSessionPayload() {
  const taskTexts = {};
  TASK_RESULT_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el && el.textContent) {
      taskTexts[id] = el.textContent;
    }
  });
  const taskBadges = {};
  TASK_BADGE_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      taskBadges[id] = {
        className: el.className,
        textContent: el.textContent
      };
    }
  });
  return {
    taskTexts,
    taskBadges,
    sessionResults,
    gpuSlotStatus,
    savedStressResults,
    sessionGraphs,
    physicalFlags: collectPhysicalFlags(),
    boardResults: collectBoardResults(),
    savedAt: Date.now()
  };
}

function postSessionToDisk(payload, keepalive = false) {
  return fetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: Boolean(keepalive)
  }).catch(() => {});
}

function saveSessionState(immediate = false) {
  try {
    const payload = buildSessionPayload();
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
    if (immediate) {
      if (_sessionSaveTimer) {
        clearTimeout(_sessionSaveTimer);
        _sessionSaveTimer = null;
      }
      return postSessionToDisk(payload, true);
    }
    if (_sessionSaveTimer) clearTimeout(_sessionSaveTimer);
    _sessionSaveTimer = setTimeout(() => {
      _sessionSaveTimer = null;
      postSessionToDisk(buildSessionPayload(), false);
    }, 250);
  } catch (_) {}
  return Promise.resolve();
}

window.addEventListener('beforeunload', () => {
  saveSessionState(true);
});

async function restoreSessionState() {
  try {
    let parsed = null;
    try {
      const resp = await fetch('/api/session');
      if (resp.ok) {
        const diskData = await resp.json();
        if (diskData && typeof diskData === 'object' && Object.keys(diskData).length > 0) {
          parsed = diskData;
          try { localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(parsed)); } catch (_) {}
        }
      }
    } catch (_) {}

    if (!parsed) {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        parsed = JSON.parse(raw);
      }
    }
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
      gpuSlotStatus.igpu = parsed.gpuSlotStatus.igpu ? { ...parsed.gpuSlotStatus.igpu } : null;
      gpuSlotStatus.dgpu = parsed.gpuSlotStatus.dgpu ? { ...parsed.gpuSlotStatus.dgpu } : null;
    }
    if (parsed.savedStressResults && typeof parsed.savedStressResults === 'object') {
      if (!gpuSlotStatus.igpu && parsed.savedStressResults.gpuIgpu && typeof parsed.savedStressResults.gpuIgpu.score === 'number') {
        gpuSlotStatus.igpu = {
          status: parsed.savedStressResults.gpuIgpu.status,
          score: parsed.savedStressResults.gpuIgpu.score,
          renderer: parsed.savedStressResults.gpuIgpu.detail || 'Built-in iGPU'
        };
      }
      if (!gpuSlotStatus.dgpu && parsed.savedStressResults.gpuDgpu && typeof parsed.savedStressResults.gpuDgpu.score === 'number') {
        gpuSlotStatus.dgpu = {
          status: parsed.savedStressResults.gpuDgpu.status,
          score: parsed.savedStressResults.gpuDgpu.score,
          renderer: parsed.savedStressResults.gpuDgpu.detail || 'Add-on dGPU'
        };
      }
    }
    if (parsed.sessionGraphs && typeof parsed.sessionGraphs === 'object') {
      ['cpuHeat', 'gpuIgpu', 'gpuDgpu', 'gpuCombined', 'gpuCombinedIgpu', 'gpuCombinedDgpu', 'ramDeep', 'diskSustained'].forEach(k => {
        if (Array.isArray(parsed.sessionGraphs[k])) {
          sessionGraphs[k] = parsed.sessionGraphs[k].slice(-MAX_GRAPH_POINTS);
        }
      });
    }
    renderAllSavedGraphs();

    // Restore all 10 task result texts
    if (parsed.taskTexts && typeof parsed.taskTexts === 'object') {
      TASK_RESULT_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (el && typeof parsed.taskTexts[id] === 'string') {
          el.textContent = parsed.taskTexts[id];
        }
      });
    }

    // Restore all 10 task badges
    const hasSavedBadges = parsed.taskBadges && typeof parsed.taskBadges === 'object';
    if (hasSavedBadges) {
      TASK_BADGE_IDS.forEach(id => {
        const el = document.getElementById(id);
        const saved = parsed.taskBadges[id];
        if (el && saved && typeof saved === 'object') {
          if (typeof saved.className === 'string') el.className = saved.className;
          if (typeof saved.textContent === 'string') el.textContent = saved.textContent;
        }
      });
    }

    // Re-apply Interactive button highlights & re-sync to backend
    document.querySelectorAll('.pf-btns').forEach(group => {
      const test = group.dataset.test;
      const status = sessionResults.interactive?.[test];
      if (status) {
        group.querySelectorAll('button').forEach(b => b.classList.remove('selected'));
        const sel = status === 'pass' ? '.btn-pass' : status === 'fail' ? '.btn-fail' : '.btn-na';
        group.querySelector(sel)?.classList.add('selected');
      }
    });
    if (sessionResults.interactive && typeof sessionResults.interactive === 'object') {
      for (const [test, status] of Object.entries(sessionResults.interactive)) {
        if (['pass', 'fail', 'skip'].includes(status)) {
          try {
            const resp = await fetch('/api/interactive-result', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ test, status })
            });
            const res = await resp.json();
            if (res?.score) {
              if (currentScan) currentScan.score = res.score;
              renderScore(res.score);
            }
          } catch (_) {}
        }
      }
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

    // Re-apply Physical flag checkboxes & re-sync to backend
    if (parsed.physicalFlags && typeof parsed.physicalFlags === 'object') {
      let anyPhysFlag = false;
      document.querySelectorAll('#physicalFlagsGrid input[data-phys-flag]').forEach(cb => {
        const k = cb.dataset.physFlag;
        if (typeof parsed.physicalFlags[k] === 'boolean') {
          cb.checked = parsed.physicalFlags[k];
          if (cb.checked) anyPhysFlag = true;
        }
      });
      if (anyPhysFlag) {
        await syncPhysicalFlags(false);
      }
    }

    // Re-apply Board flag checkboxes & re-sync to backend
    const savedBoardFlags = parsed.boardResults?.flags;
    if (savedBoardFlags && typeof savedBoardFlags === 'object') {
      let anyBoardFlag = false;
      document.querySelectorAll('#boardFlagsGrid input[data-board-flag]').forEach(cb => {
        const k = cb.dataset.boardFlag;
        if (typeof savedBoardFlags[k] === 'boolean') {
          cb.checked = savedBoardFlags[k];
          if (cb.checked) anyBoardFlag = true;
        }
      });
      if (anyBoardFlag) {
        await syncBoardFlags(false);
      }
    }

    // Sync restored stress results back to backend so Overall Score includes both iGPU & dGPU
    if (parsed.savedStressResults && typeof parsed.savedStressResults === 'object') {
      for (const [type, item] of Object.entries(parsed.savedStressResults)) {
        if (item && item.status) {
          const ts = item.testedAt || parsed.savedAt || Date.now();
          savedStressResults[type] = { ...item, testedAt: ts };
          await reportStressResult(type, item.status, item.detail || '', ts, {
            score: item.score,
            cap: item.cap,
            deductions: item.deductions,
            peakTempC: item.peakTempC,
            flags: item.flags
          });
        }
      }
      if (!hasSavedBadges) {
        const restoreBadge = (badgeId, item) => {
          if (!item?.status) return;
          setTaskBadge(badgeId, item.status);
        };
        restoreBadge('cpuTask1Badge', savedStressResults.cpuBench);
        restoreBadge('cpuTask2Badge', savedStressResults.cpuHeat);
        restoreBadge('igpuTask1Badge', savedStressResults.gpuIgpu || savedStressResults.gpuStress);
        restoreBadge('dgpuTask1Badge', savedStressResults.gpuDgpu);
        restoreBadge('igpuTask2Badge', savedStressResults.gpuVramIgpu || savedStressResults.gpuVram);
        restoreBadge('dgpuTask2Badge', savedStressResults.gpuVramDgpu);
        restoreBadge('ramTask1Badge', savedStressResults.ramBench);
        restoreBadge('diskTask1Badge', savedStressResults.diskBench);
        restoreBadge('diskTask2Badge', savedStressResults.diskSustained);
        restoreBadge('diskTask3Badge', savedStressResults.diskSurface);
      }
    }
    if (typeof renderLastTested === 'function') renderLastTested();
  } catch (_) {}

  // Auto-reopen CPU & GPU Stress tab after 1-click Dual-GPU relaunch
  try {
    const reopen = localStorage.getItem('flamelion_reopen_tab');
    if (reopen) {
      localStorage.removeItem('flamelion_reopen_tab');
      document.querySelector(`.nav-btn[data-tab="${reopen}"]`)?.click();
    }
  } catch (_) {}
}

// Physical & Motherboard Buyer Flags -> Live 8-Category Overall Score Sync
async function syncPhysicalFlags(shouldSave = true) {
  const payload = { flags: {} };
  document.querySelectorAll('#physicalFlagsGrid input[data-phys-flag]').forEach(cb => {
    const k = cb.dataset.physFlag;
    if (k === 'swollenBattery' || k === 'missingBattery') {
      payload[k] = cb.checked;
    } else {
      payload.flags[k] = cb.checked;
    }
  });
  if (shouldSave && typeof saveSessionState === 'function') saveSessionState();
  try {
    const resp = await fetch('/api/physical-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const res = await resp.json();
    if (res?.score) {
      if (currentScan) currentScan.score = res.score;
      renderScore(res.score);
    }
  } catch (_) {}
}

document.querySelectorAll('#physicalFlagsGrid input[data-phys-flag]').forEach(cb => {
  cb.addEventListener('change', () => syncPhysicalFlags(true));
});

async function syncBoardFlags(shouldSave = true) {
  const flags = {};
  document.querySelectorAll('#boardFlagsGrid input[data-board-flag]').forEach(cb => {
    flags[cb.dataset.boardFlag] = cb.checked;
  });
  if (shouldSave && typeof saveSessionState === 'function') saveSessionState();
  try {
    const resp = await fetch('/api/board-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags })
    });
    const res = await resp.json();
    if (res?.score) {
      if (currentScan) currentScan.score = res.score;
      renderScore(res.score);
    }
  } catch (_) {}
}

document.querySelectorAll('#boardFlagsGrid input[data-board-flag]').forEach(cb => {
  cb.addEventListener('change', () => syncBoardFlags(true));
});

// AC Charger Drain Tracker (detects >=2% battery drop while plugged in under CPU/GPU stress)
let acStressStartBatPct = null;
let acDrainReported = false;

// Socket.IO live telemetry
socket.on('hardware:live', (t) => {
  document.getElementById('liveCpu').textContent = `${t.cpuLoad}%`;
  document.getElementById('liveTemp').textContent = t.cpuTemp ? `${t.cpuTemp}°C` : (t.gpuTemp ? `GPU ${t.gpuTemp}°C` : 'N/A');
  document.getElementById('liveRam').textContent = `${t.memUsedPercent}%`;
  document.getElementById('livePwr').textContent = t.acConnected
    ? (typeof t.batteryChargeRateW === 'number' ? `AC ${t.batteryChargeRateW}W` : 'AC')
    : (t.batteryPercent !== null ? `${t.batteryPercent}%${typeof t.batteryDischargeRateW === 'number' ? ` (${t.batteryDischargeRateW}W)` : ''}` : 'AC');

  const stressActive = Boolean(cpuHeatTimer || gpuRunning);
  if (stressActive && t.acConnected && typeof t.batteryPercent === 'number') {
    if (acStressStartBatPct === null) {
      acStressStartBatPct = t.batteryPercent;
    } else if (!acDrainReported && (acStressStartBatPct - t.batteryPercent) >= 2) {
      acDrainReported = true;
      const drop = acStressStartBatPct - t.batteryPercent;
      const msg = `⚡ AC Power Drain Warning (Undersized / Knockoff Charger) — Battery dropped -${drop}% while plugged in under stress (-15, Max 85)`;
      const batWarn = document.getElementById('acDrainWarningBat');
      if (batWarn) {
        batWarn.textContent = msg;
        batWarn.classList.remove('hidden');
      }
      reportStressResult('acDrain', 'warn', `AC Power Drain (-${drop}% on AC)`);
    }
  } else if (!stressActive) {
    acStressStartBatPct = null;
  }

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
  const activeIsIgpu = Boolean(gpuActiveRenderer) && !isDiscreteGpuName(gpuActiveRenderer);
  if (activeIsIgpu && typeof t.igpuLoad === 'number') {
    latestGpuLoad = t.igpuLoad;
    latestGpuLoadSource = t.igpuLoadSource || 'Win PDH';
  } else {
    if (typeof t.gpuLoad === 'number') latestGpuLoad = t.gpuLoad;
    if (t.gpuLoadSource) latestGpuLoadSource = t.gpuLoadSource;
  }
  if (typeof t.gpuPowerW === 'number') latestGpuPowerW = t.gpuPowerW;

  // Update Adaptive GPU Telemetry Tiles & Thermal Kill-Switch Strip
  const loadTile = document.getElementById('gpuTileLoad');
  const loadSrc = document.getElementById('gpuLoadSrc');
  if (loadTile) {
    loadTile.textContent = typeof latestGpuLoad === 'number' ? `${latestGpuLoad}%` : '--%';
    loadTile.className = 'gpu-tile-val' + (
      typeof latestGpuLoad !== 'number' ? '' : (latestGpuLoad >= 85 && latestGpuLoad <= 99) ? ' good' : ' warn'
    );
  }
  if (loadSrc) loadSrc.textContent = latestGpuLoadSource || '--';

  updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, gpuAutoStoppedReason);

  // Thermal Kill-Switch Auto-Stop (>= 92°C GPU or >= 98°C CPU)
  if (gpuRunning) {
    if (typeof latestGpuTemp === 'number' && latestGpuTemp >= 92) {
      stopGpuBench(false, `GPU ${latestGpuTemp}°C ≥ 92°C`, true);
    } else if (typeof cpuHeatLatestTemp === 'number' && cpuHeatLatestTemp >= 98) {
      stopGpuBench(false, `CPU ${cpuHeatLatestTemp}°C ≥ 98°C`, true);
    }
  }
});

// Initial Hardware Scan + Restore Persisted Session
fetchScan().then(() => restoreSessionState());
