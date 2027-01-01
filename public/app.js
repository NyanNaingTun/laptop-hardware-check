const socket = io();
const GpuLogic = window.FlameLionGpuLogic || {};
let currentScan = null;
let gpuAnimId = null;
let camStream = null;
let micStream = null;
let micAnimId = null;
let audioCtx = null;

// --- Navigation ---
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.classList.contains('active')) return;
    const targetTab = btn.dataset.tab;
    if (targetTab !== 'cpugpu' && (gpuRunning || gpuVramRunning || Boolean(gpuAuxTaskRunning))) {
      if (!confirm('A GPU stress/diagnostic test is currently running. Stop it and switch tabs?')) {
        return;
      }
      if (gpuVramRunning) gpuVramAbortRequested = true;
      if (gpuAuxTaskRunning) gpuAuxTaskRunning.abort = true;
      if (gpuRunning) stopGpuBench(false);
    }
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${targetTab}`).classList.add('active');
    if (targetTab !== 'interactive') stopMediaStreams();
  });
});

function stopMediaStreams() {
  if (typeof stopSpeakerMusic === 'function') stopSpeakerMusic();
  if (typeof cleanupMicAll === 'function') cleanupMicAll(true);
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
    document.getElementById('webcamVideo').srcObject = null;
    document.getElementById('camStatus').textContent = 'Stopped';
  }
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
    micStream = null;
    if (micAnimId) {
      cancelAnimationFrame(micAnimId);
      micAnimId = null;
    }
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
        'Scaling <65% (−20) • Sustained 85–94°C (−10) • 95–97°C (−25)',
        '≥98°C Auto-Stop (−60 FAIL) • Thermal Shutdown (Overall ≤50)'
      ]
    },
    storage: {
      title: '💿 Storage & SMART (17% Weight · Start at 100)',
      lines: [
        'SSD wear ≥70% (−15) • ≥90% (−30)',
        'Fake SSD 1GB fsync collapse (−15)',
        'Bad Sector / SMART FAIL (−80 FAIL • Overall ≤45)'
      ]
    },
    ram: {
      title: '💾 RAM / Memory (15% Weight · Start at 100)',
      lines: [
        '0 Bit Errors & Full Capacity (−0 PASS)',
        'Speed / Single-Channel issue (−10 to −15)',
        'Bit Error ≥1 (−80 FAIL • Overall ≤45)'
      ]
    },
    gpu: {
      title: '🎮 GPU & Graphics (15% Weight · Start at 100)',
      lines: [
        'GPU 85–88°C + stable (drop <5%) (−5 PASS)',
        'GPU 85–88°C + throttle (≥5%) or 89–91°C (−15)',
        'Repeated stutter ≥3× / drop (−10 to −20) • ≥92°C dGPU / ≥98°C iGPU Auto-Stop (−60 FAIL)',
        'Compute/VRAM/TDR/Artifacts (−60 to −80 FAIL • Overall ≤50 • Crash ≤40)'
      ]
    },
    battery: {
      title: '🔋 Battery Health (15% Weight · Start at 100)',
      lines: [
        'Wear % deduction (<85%) • AC Drain under stress (−15)',
        'Swollen Battery (−95 FAIL • Overall ≤35) • Desktop N/A'
      ]
    },
    interactive: {
      title: '🧪 Interactive Tests (8% Weight · Start at 100)',
      lines: [
        'All Tested PASS (−0) • Minor key/mic/cam (−15)',
        'Dead KB/touchpad/audio (−30) • Major display (−40)',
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
      makePill('🧠 CPU (18%)', score.breakdown.cpu, '<80°C = 0 • 90–94°C = -15 (Max 85) • 95–97°C = -30 (Max 65) • Kill ≥98°C = -50 (Max 40)') +
      makePill('🎮 GPU (15%)', score.breakdown.gpu, 'Start 100 • Locked-Soak Stability + Kill ≥92°C dGPU / ≥98°C SoC • Code 43 / Artifacts = Overall ≤50');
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
      ['Core Speed & Scaling ≥ 65% of expected cores', [['', '−0 PASS', 'good']], 'Healthy multi-core CPU'],
      ['Multi-Core Scaling < 65%', [['', '−20', 'warn']], 'Power-limit, missing cores, or background drag'],
      ['Sustained Temp < 85°C', [['', '−0 PASS', 'good']], 'Normal sustained operating temp'],
      ['Sustained Temp 85–97°C', [
        ['85–94°C', '−10', 'warn'],
        ['95–97°C', '−25', 'warn']
      ], 'Warm / thermal throttling — Negotiate'],
      ['Thermal Auto-Stop ≥ 98°C (2 ticks / ≥102°C inst)', [['', '−60 FAIL', 'bad']], 'Overheating — auto-stopped for safety'],
      ['Hardware Thermal Shutdown', [['', '−60 FAIL · ≤50', 'bad']], 'Walk Away — Severe cooling failure']
    ],
    storage: [
      ['Drive Health Healthy & Normal Speed', [['', '−0 PASS', 'good']], 'Healthy SSD / HDD'],
      ['SSD Wear ≥ 70%', [
        ['≥ 70% wear', '−15', 'warn'],
        ['≥ 90% wear', '−30', 'warn']
      ], 'Moderate to heavy wear — Negotiate / replace soon'],
      ['Fake SSD / 1GB fsync Cache Collapse (>70% drop)', [['', '−15', 'warn']], 'Severe sustained write collapse'],
      ['Bad Sector / SMART FAIL / I/O Error', [['', '−80 FAIL · ≤45', 'bad']], 'Walk Away — Failing storage']
    ],
    ram: [
      ['0 Bit Errors & Full Usable Capacity', [['', '−0 PASS', 'good']], 'Healthy RAM (any GB)'],
      ['Speed / Single-Channel / Unrecognized RAM', [['', '−10 to −15', 'warn']], 'Minor bandwidth or slot issue'],
      ['Memory Bit Errors (≥ 1 error)', [['', '−80 FAIL · ≤45', 'bad']], 'Walk Away — Faulty unstable RAM']
    ],
    gpu: [
      ['Task 1 · GPU Compute', [
        ['0 mismatches', '100 PASS', 'good'],
        ['≥1 mismatch / SW', '−60 FAIL · ≤50', 'bad']
      ], 'Deterministic shader math & hardware GPU check'],
      ['Task 2 · Memory Transfer', [
        ['Completed', '100 PASS', 'good'],
        ['API / buffer error', '−60 FAIL', 'bad']
      ], 'Observational Host↔GPU transfer (no MB/s cutoff)'],
      ['Task 3 · VRAM Capacity & Integrity', [
        ['Clean / Deferred OOM', '100 PASS', 'good'],
        ['Partial allocation', '−15', 'warn'],
        ['Bit error ≥1', '−80 FAIL · ≤50', 'bad']
      ], 'Deferred OOM = boundary PASS; ≥1 bit mismatch = FAIL'],
      ['Task 4 · Graphics Render', [
        ['0–2 spikes', '100 PASS', 'good'],
        ['≥3 spikes', '−10 to −20', 'warn'],
        ['Auto-Stop', '−60 FAIL', 'bad']
      ], 'Frame pacing smoothness & stutter detection'],
      ['Task 5 · GPU Sustained Stress', [
        ['GPU 85–88°C stable', '−5 PASS', 'good'],
        ['Throttle / 89–91°C', '−15', 'warn'],
        ['Stutter / FPS drop', '−10 to −20', 'warn'],
        ['Auto-Stop (dGPU ≥92°C / iGPU ≥98°C)', '−60 FAIL', 'bad'],
        ['TDR / Artifacts', '−60 to −80 · ≤40/50', 'bad']
      ], 'Sustained FPS (<5% drop) & thermal/stability check'],
      ['Task 6 · Repeated Correctness', [
        ['100% clean', '100 PASS', 'good'],
        ['≥1 mismatch / Auto-Stop', '−60 FAIL · ≤50', 'bad']
      ], 'Multi-seed thermal compute integrity (zero tolerance)'],
      ['Task 7 · CPU + GPU Combined Stress', [
        ['Thermal / stability', 'Same as Task 5', 'muted'],
        ['AC Drain (≥2% / ≥5W)', '−15 Battery', 'warn']
      ], 'Shared cooling & AC charger capacity under full load']
    ],
    battery: [
      ['Battery Health ≥ 85%', [['', '−0 PASS', 'good']], 'Strong battery life'],
      ['Battery Wear % Deduction (< 85%)', [['', 'Wear %', 'muted']], 'Normal to heavy aging based on remaining capacity'],
      ['AC Power Drain Under Stress (≥ 2% or ≥ 5W)', [['', '−15', 'warn']], 'Undersized or weak AC charger'],
      ['Swollen Battery (Flagged)', [['', '−95 FAIL · ≤35', 'bad']], 'Walk Away — Fire/safety hazard']
    ],
    interactive: [
      ['All Tested Peripherals Pass', [['', '−0 PASS', 'good']], 'Fully working display, KB & I/O'],
      ['Minor Key / Mic / Webcam Fault', [['', '−15', 'warn']], 'Minor wear — light negotiate'],
      ['Dead Keyboard / Touchpad / Audio', [['', '−30', 'warn']], 'Noticeable defect — negotiate'],
      ['Major Display Defect (Lines / Flicker)', [['', '−40', 'bad']], 'Expensive panel defect']
    ],
    physical: [
      ['Grade A (Clean / Tight)', [['', '−0 PASS', 'good']], 'Minimal cosmetic wear'],
      ['Grade B / C Cosmetic Wear', [
        ['Grade B', '−10', 'warn'],
        ['Grade C', '−25', 'warn']
      ], 'Normal to visible wear'],
      ['Cracked Bezel / Loose Hinge', [['', '−40', 'warn']], 'Structural wear — negotiate'],
      ['Broken Hinge / Bent Chassis', [['', '−65 FAIL', 'bad']], 'Major physical damage'],
      ['Liquid Residue / Corrosion', [['', '−80 FAIL · ≤45', 'bad']], 'Walk Away — Delayed board failure']
    ],
    motherboard: [
      ['Unlocked BIOS/MDM & All Ports OK', [['', '−0 PASS', 'good']], 'Clean, fully working board'],
      ['1 Dead USB or Bluetooth-Only Fault', [['', '−15', 'warn']], 'Minor port fault'],
      ['Multiple Dead USBs / Dead Wi-Fi or LAN', [['', '−35', 'warn']], 'Board I/O defect — negotiate'],
      ['Charging Port Loose / Intermittent', [['', '−40', 'warn']], 'Power risk — negotiate repair'],
      ['BIOS / Computrace / MDM / Activation Lock', [['', '−85 FAIL · ≤40', 'bad']], 'Walk Away — Locked laptop']
    ]
  };

  function escGuideHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const VALID_TONES = new Set(['good', 'warn', 'bad', 'muted']);

  function renderGuideTab(cat) {
    const wrap = document.getElementById('guideTabTableWrap');
    if (!wrap) return;
    const rows = GUIDE_TABLES[cat] || [];
    wrap.innerHTML = `
      <table class="guide-table row-guide">
        <thead><tr><th>Condition / Finding</th><th>Deduction &amp; Max Score</th><th>What It Checks</th></tr></thead>
        <tbody>
          ${rows.map(([cond, rules, meaning]) => {
            const rulesHtml = (Array.isArray(rules) ? rules : []).map(([label, badge, tone]) => {
              const safeTone = VALID_TONES.has(tone) ? tone : 'muted';
              return `<div class="guide-rule"><span class="gr-cond">${escGuideHtml(label)}</span><span class="g-pill ${safeTone}">${escGuideHtml(badge)}</span></div>`;
            }).join('');
            return `<tr><td>${escGuideHtml(cond)}</td><td class="guide-rules">${rulesHtml}</td><td>${escGuideHtml(meaning)}</td></tr>`;
          }).join('')}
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

const sessionRemarks = {
  interactive: {},
  physical: {},
  board: {}
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let _remarkSaveTimer = null;
function scheduleSessionSave() {
  if (_remarkSaveTimer) clearTimeout(_remarkSaveTimer);
  _remarkSaveTimer = setTimeout(() => {
    _remarkSaveTimer = null;
    if (typeof saveSessionState === 'function') saveSessionState();
  }, 250);
}

document.querySelectorAll('.remark-input[data-remark-group][data-remark-key]').forEach(input => {
  input.addEventListener('input', () => {
    const group = input.dataset.remarkGroup;
    const key = input.dataset.remarkKey;
    if (!group || !key || !sessionRemarks[group]) return;
    const val = input.value.trim();
    if (val) {
      sessionRemarks[group][key] = val;
    } else {
      delete sessionRemarks[group][key];
    }
    scheduleSessionSave();
  });
});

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

// --- v3.5.0 Zero-Lag Inline SVG Graph Engine (High-Contrast Dark UI & Light PDF) ---
const MAX_RAW_GRAPH_POINTS = 3600; // 1 full hour at 1Hz
const MAX_SAVED_GRAPH_POINTS = 360; // Compacted full-timeline budget for localStorage / /api/session
const MAX_SVG_PLOT_POINTS = 240; // Peak-preserving min-max SVG plotting threshold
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

const GRAPH_PALETTE = {
  dark: {
    fps: '#10b981',
    frameMs: '#c084fc',
    gpuTemp: '#f97316',
    gpuLoad: '#38bdf8',
    cpuTemp: '#f43f5e',
    cpuLoad: '#facc15',
    ram: '#a855f7',
    disk: '#f59e0b',
    guideWarn: 'rgba(245,158,11,0.55)',
    guideKill: 'rgba(244,63,94,0.65)',
    bandTarget: 'rgba(16,185,129,0.12)',
    guideTarget: 'rgba(16,185,129,0.45)'
  },
  light: {
    fps: '#059669',
    frameMs: '#7e22ce',
    gpuTemp: '#ea580c',
    gpuLoad: '#0284c7',
    cpuTemp: '#e11d48',
    cpuLoad: '#b45309',
    ram: '#7e22ce',
    disk: '#b45309',
    guideWarn: '#d97706',
    guideKill: '#dc2626',
    bandTarget: 'rgba(5,150,105,0.10)',
    guideTarget: 'rgba(5,150,105,0.55)'
  }
};

function downsampleGraphPoints(arr, maxPoints) {
  if (!Array.isArray(arr) || maxPoints <= 0) return [];
  if (arr.length <= maxPoints) return arr.slice();
  if (maxPoints === 1) return [arr[0]];
  const out = [];
  const lastIdx = arr.length - 1;
  for (let i = 0; i < maxPoints; i++) {
    const idx = i === maxPoints - 1
      ? lastIdx
      : Math.round((i / (maxPoints - 1)) * lastIdx);
    out.push(arr[idx]);
  }
  return out;
}

function downsampleSeriesMinMax(values, maxPoints = MAX_SVG_PLOT_POINTS) {
  if (!Array.isArray(values)) return [];
  const finitePts = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      finitePts.push({ origIdx: i, val: v });
    }
  }
  if (finitePts.length <= maxPoints || maxPoints < 3) return finitePts;

  const out = [finitePts[0]];
  const innerStart = 1;
  const innerEnd = finitePts.length - 1;
  const innerCount = innerEnd - innerStart;
  const bucketCount = Math.max(1, Math.floor((maxPoints - 2) / 2));

  for (let b = 0; b < bucketCount; b++) {
    const start = innerStart + Math.floor((b * innerCount) / bucketCount);
    const end = innerStart + Math.floor(((b + 1) * innerCount) / bucketCount);
    if (start >= end) continue;
    let minPt = finitePts[start];
    let maxPt = finitePts[start];
    for (let j = start + 1; j < end; j++) {
      const p = finitePts[j];
      if (p.val < minPt.val) minPt = p;
      if (p.val > maxPt.val) maxPt = p;
    }
    if (minPt.origIdx === maxPt.origIdx) {
      out.push(minPt);
    } else if (minPt.origIdx < maxPt.origIdx) {
      out.push(minPt, maxPt);
    } else {
      out.push(maxPt, minPt);
    }
  }

  out.push(finitePts[finitePts.length - 1]);
  return out;
}

function formatElapsedTimeLabel(seconds, totalDurationSec = 0) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
  const s = Math.max(0, Math.round(seconds));
  if (totalDurationSec >= 60) {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  return `${s}s`;
}

function buildElapsedXLabels(pts) {
  if (!Array.isArray(pts) || !pts.length) return [];
  let maxT = 0;
  for (let i = 0; i < pts.length; i++) {
    const t = pts[i]?.t;
    if (typeof t === 'number' && Number.isFinite(t) && t > maxT) maxT = t;
  }
  return pts.map(p => (
    typeof p?.t === 'number' && Number.isFinite(p.t)
      ? formatElapsedTimeLabel(p.t, maxT)
      : (p?.label || '')
  ));
}

function compactSessionGraphs(graphs, maxPoints = MAX_SAVED_GRAPH_POINTS) {
  const out = {};
  for (const [k, arr] of Object.entries(graphs || {})) {
    if (!Array.isArray(arr)) {
      out[k] = [];
      continue;
    }
    out[k] = arr.length > maxPoints ? downsampleGraphPoints(arr, maxPoints) : arr.slice();
  }
  return out;
}

function pushGraphPoint(arr, pt) {
  if (!Array.isArray(arr)) return;
  arr.push(pt);
  if (arr.length > MAX_RAW_GRAPH_POINTS) {
    const compacted = downsampleGraphPoints(arr, MAX_RAW_GRAPH_POINTS);
    arr.length = 0;
    for (let i = 0; i < compacted.length; i++) arr.push(compacted[i]);
  }
}

function buildSvgGraphHtml(series, opts = {}) {
  const validSeries = (series || []).filter(s => Array.isArray(s.values) && s.values.some(v => typeof v === 'number' && Number.isFinite(v)));
  if (!validSeries.length) return '';

  const theme = opts.theme === 'light' ? 'light' : 'dark';
  const isMini = Boolean(opts.mini);
  const width = opts.width || 560;
  const height = opts.height || 136;
  const padL = isMini ? 32 : 44;
  const padR = 10;
  const padT = 10;
  const padB = 20;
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
    : Math.ceil((Math.max(...allVals, 10) * 1.15) / 10) * 10;
  if (opts.band && typeof opts.band.yMax === 'number' && maxY < opts.band.yMax + 5) {
    maxY = Math.ceil((opts.band.yMax + 10) / 10) * 10;
  }
  if (minY === maxY) {
    minY = Math.max(0, minY - 5);
    maxY = maxY + 5;
  }
  const rangeY = Math.max(maxY - minY, 1);

  const gridColor = theme === 'light' ? '#e2e8f0' : 'rgba(148,163,184,0.18)';
  const axisColor = theme === 'light' ? '#475569' : '#94a3b8';
  const titleColor = theme === 'light' ? '#0f172a' : '#cbd5e1';
  const legendColor = theme === 'light' ? '#334155' : '#cbd5e1';

  const toY = (val) => padT + (1 - (val - minY) / rangeY) * plotH;

  const yTicks = [maxY, Math.round((maxY + minY) / 2), minY];
  const gridHtml = yTicks.map((val, idx) => {
    const y = padT + (idx / (yTicks.length - 1)) * plotH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="${idx === yTicks.length - 1 ? '' : '3,3'}" />`
      + `<text x="${padL - 5}" y="${(y + 3.2).toFixed(1)}" text-anchor="end" font-size="9" fill="${axisColor}" font-family="system-ui,sans-serif">${val}</text>`;
  }).join('');

  // Optional target band (e.g., 22-45ms Frame Time window)
  let bandHtml = '';
  if (opts.band && typeof opts.band.yMin === 'number' && typeof opts.band.yMax === 'number') {
    const bTop = Math.max(padT, toY(Math.min(maxY, opts.band.yMax)));
    const bBot = Math.min(padT + plotH, toY(Math.max(minY, opts.band.yMin)));
    if (bBot > bTop) {
      bandHtml = `<rect x="${padL}" y="${bTop.toFixed(1)}" width="${plotW.toFixed(1)}" height="${(bBot - bTop).toFixed(1)}" fill="${opts.band.color}" />`;
    }
  }

  // Optional subtle dashed threshold guides (e.g., 85°C / 92°C / 98°C or 22ms / 45ms)
  const guidesHtml = Array.isArray(opts.guides)
    ? opts.guides.map(g => {
        if (typeof g?.y !== 'number' || g.y < minY || g.y > maxY) return '';
        const gy = toY(g.y);
        return `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${width - padR}" y2="${gy.toFixed(1)}" stroke="${g.color}" stroke-width="1" stroke-dasharray="4,3" />`;
      }).join('')
    : '';

  const xLabels = Array.isArray(opts.xLabels) && opts.xLabels.length ? opts.xLabels : [];
  let xAxisHtml = '';
  if (xLabels.length >= 2) {
    const lastIdx = xLabels.length - 1;
    let idxs;
    if (width >= 500 && xLabels.length >= 5) {
      const raw = [0, Math.round(lastIdx * 0.25), Math.round(lastIdx * 0.5), Math.round(lastIdx * 0.75), lastIdx];
      idxs = raw.filter((v, i, a) => i === 0 || v !== a[i - 1]);
    } else if (xLabels.length === 2) {
      idxs = [0, 1];
    } else {
      idxs = [0, Math.floor(lastIdx / 2), lastIdx];
    }
    xAxisHtml = idxs.map((i, pos) => {
      const x = padL + (i / Math.max(lastIdx, 1)) * plotW;
      const anchor = pos === 0 ? 'start' : pos === idxs.length - 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${height - 4}" text-anchor="${anchor}" font-size="9" fill="${axisColor}" font-family="system-ui,sans-serif">${xLabels[i]}</text>`;
    }).join('');
  } else if (xLabels.length === 1) {
    xAxisHtml = `<text x="${padL}" y="${height - 4}" text-anchor="start" font-size="9" fill="${axisColor}" font-family="system-ui,sans-serif">${xLabels[0]}</text>`;
  }

  // Compute legend stats from 100% of raw points BEFORE downsampling for SVG polyline rendering
  const legendHtml = validSeries.map(s => {
    const nums = s.values.filter(v => typeof v === 'number' && Number.isFinite(v));
    const latest = nums[nums.length - 1];
    const peak = Math.max(...nums);
    const minVal = Math.min(...nums);
    const avgVal = Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
    const unit = s.unit || '';
    if (isMini) {
      const compactStat = s.statMode === 'avgMin'
        ? (nums.length > 1 ? `Avg ${avgVal}${unit} · Min ${minVal}${unit}` : `${latest}${unit}`)
        : (nums.length > 1 ? `${latest}${unit} · Peak ${peak}${unit}` : `${latest}${unit}`);
      return `<span class="svg-graph-legend-item" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;font-size:10px;color:${legendColor};">`
        + `<span class="svg-graph-dot" style="width:7px;height:7px;border-radius:50%;display:inline-block;background:${s.color};"></span>`
        + `<span>${compactStat}</span>`
        + `</span>`;
    }
    const statText = nums.length > 1 ? `${latest}${unit} (Peak ${peak}${unit})` : `${latest}${unit}`;
    return `<span class="svg-graph-legend-item" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-size:11px;color:${legendColor};">`
      + `<span class="svg-graph-dot" style="width:8px;height:8px;border-radius:50%;display:inline-block;background:${s.color};"></span>`
      + `<span><strong>${s.name}:</strong> ${statText}</span>`
      + `</span>`;
  }).join('');

  const linesHtml = validSeries.map(s => {
    const n = Math.max(maxLen - 1, 1);
    const sampled = downsampleSeriesMinMax(s.values, MAX_SVG_PLOT_POINTS);
    const pts = sampled.map(p => ({
      x: padL + (maxLen === 1 ? plotW / 2 : (p.origIdx / n) * plotW),
      y: toY(Math.max(minY, Math.min(maxY, p.val)))
    }));
    if (!pts.length) return '';
    if (pts.length === 1) {
      return `<circle cx="${pts[0].x.toFixed(1)}" cy="${pts[0].y.toFixed(1)}" r="3.5" fill="${s.color}" />`;
    }
    const poly = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const dots = pts.length <= 12
      ? pts.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="${s.color}" />`).join('')
      : '';
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${poly}" />${dots}`;
  }).join('');

  const wrapStyle = theme === 'light'
    ? 'margin:8px 0 12px;padding:10px 12px 8px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;break-inside:avoid;'
    : '';

  const svgBody = `<svg class="svg-graph-svg" viewBox="0 0 ${width} ${height}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      ${bandHtml}
      ${gridHtml}
      ${guidesHtml}
      ${xAxisHtml}
      ${linesHtml}
    </svg>`;

  if (isMini) {
    const miniStyle = theme === 'light'
      ? 'padding:6px 8px 5px;border:1px solid #cbd5e1;border-radius:7px;background:#ffffff;break-inside:avoid;'
      : '';
    return `<div class="svg-mini-card" style="${miniStyle}">
      <div class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:3px 6px;margin-bottom:4px;">
        <div class="svg-graph-title" style="font-size:10.5px;font-weight:700;color:${titleColor};">${opts.title || 'Telemetry'}</div>
        <div class="svg-graph-legend" style="display:flex;flex-wrap:wrap;gap:5px;">${legendHtml}</div>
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
  const validPanels = (panels || []).filter(p => Array.isArray(p.values) && p.values.some(v => typeof v === 'number' && Number.isFinite(v)));
  const isPdfThreeCol = theme === 'light' && !fullWidth && validPanels.length >= 5;
  const cardW = fullWidth ? 560 : (isPdfThreeCol ? 220 : 280);
  const cardH = fullWidth ? 120 : (isPdfThreeCol ? 98 : 108);

  const cards = validPanels.map(p => buildSvgGraphHtml([p], {
    title: p.title || p.name,
    xLabels: opts.xLabels,
    minY: typeof p.minY === 'number' ? p.minY : 0,
    maxY: typeof p.maxY === 'number' ? p.maxY : undefined,
    guides: p.guides,
    band: p.band,
    width: cardW,
    height: cardH,
    theme,
    mini: true
  })).filter(Boolean);
  if (!cards.length) return '';

  const gridCls = fullWidth ? 'svg-graph-grid single-col' : 'svg-graph-grid';

  if (theme === 'light') {
    const lightGridStyle = fullWidth
      ? 'display:grid;grid-template-columns:1fr;gap:8px;'
      : isPdfThreeCol
        ? 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;'
        : 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;';
    return `<div style="margin:8px 0 12px;break-inside:avoid;">
      <div style="font-size:11.5px;font-weight:700;color:#0f172a;margin-bottom:6px;">${title}</div>
      <div class="${gridCls}" style="${lightGridStyle}">${cards.join('')}</div>
    </div>`;
  }

  return `<details class="svg-graph-details" open>
    <summary class="svg-graph-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-bottom:6px;cursor:pointer;list-style:none;">
      <div class="svg-graph-title" style="font-size:11px;font-weight:700;color:#cbd5e1;">▾ ${title}</div>
    </summary>
    <div class="${gridCls}">${cards.join('')}</div>
  </details>`;
}

function getCpuTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.cpuHeat;
  if (!pts || !pts.length) return '';
  const pal = GRAPH_PALETTE[theme === 'light' ? 'light' : 'dark'];
  return buildMiniGraphGridHtml('CPU Task 2 · Sustained Heat & Load', [
    {
      title: 'CPU Temp (°C)', name: 'Temp', color: pal.gpuTemp, unit: '°C',
      values: pts.map(p => p.temp), minY: 0, maxY: 110,
      guides: [
        { y: 85, color: pal.guideWarn },
        { y: GpuLogic.CPU_KILL_TEMP_C || 98, color: pal.guideKill }
      ]
    },
    { title: 'CPU Load (%)', name: 'Load', color: pal.gpuLoad, unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 }
  ], {
    xLabels: buildElapsedXLabels(pts),
    theme
  });
}

function getGpuTaskGraphHtml(slotKey, theme = 'dark', titleOverride = '') {
  const pts = slotKey === 'dgpu' ? sessionGraphs.gpuDgpu : sessionGraphs.gpuIgpu;
  if (!pts || !pts.length) return '';
  const pal = GRAPH_PALETTE[theme === 'light' ? 'light' : 'dark'];
  const dual = hasDualGpu(currentScan);
  const isDiscreteSlot = slotKey === 'dgpu' || (!dual && isSingleGpuDiscrete());
  const defaultTitle = isDiscreteSlot
    ? (dual ? 'GPU Task 5 · Add-on dGPU Telemetry' : 'GPU Task 5 · Discrete GPU Telemetry')
    : 'GPU Task 5 · Built-in iGPU Telemetry';
  const tempTitle = isDiscreteSlot ? 'dGPU Temp (°C)' : 'SoC / CPU Die Temp (°C)';
  const killTemp = isDiscreteSlot ? (GpuLogic.GPU_KILL_TEMP_C || 92) : (GpuLogic.CPU_KILL_TEMP_C || 98);
  const hasGpuPow = isDiscreteSlot && pts.filter(p => typeof p.gpuPowerW === 'number' && Number.isFinite(p.gpuPowerW)).length >= 2;
  const hasCpuPow = pts.some(p => typeof p.cpuPowerW === 'number' && Number.isFinite(p.cpuPowerW));
  const hasBatPow = pts.some(p => typeof p.batteryDischargeW === 'number' && Number.isFinite(p.batteryDischargeW));
  const panels = [
    { title: 'FPS', name: 'FPS', color: pal.fps, unit: '', statMode: 'avgMin', values: pts.map(p => p.fps), minY: 0 },
    {
      title: 'Frame Time (ms)', name: 'Frame', color: pal.frameMs, unit: ' ms',
      values: pts.map(p => p.frameMs), minY: 0
    },
    {
      title: tempTitle, name: 'Temp', color: pal.gpuTemp, unit: '°C',
      values: pts.map(p => p.temp), minY: 0, maxY: 110,
      guides: [
        { y: 85, color: pal.guideWarn },
        { y: killTemp, color: pal.guideKill }
      ]
    },
    { title: isDiscreteSlot ? 'dGPU Load (%)' : 'iGPU Load (%)', name: 'Load', color: pal.gpuLoad, unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 }
  ];
  if (hasGpuPow || hasCpuPow || hasBatPow) {
    const powerTitle = hasGpuPow ? 'GPU Power (W)' : (hasCpuPow ? 'CPU Power (W)' : 'Battery Discharge (W)');
    const powerVals = pts.map(p => (hasGpuPow ? p.gpuPowerW : (hasCpuPow ? p.cpuPowerW : p.batteryDischargeW)));
    panels.push({
      title: powerTitle, name: 'Power', color: theme === 'light' ? '#0f766e' : '#2dd4bf', unit: ' W',
      values: powerVals, minY: 0
    });
  }
  return buildMiniGraphGridHtml(titleOverride || defaultTitle, panels, {
    xLabels: buildElapsedXLabels(pts),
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

  const pal = GRAPH_PALETTE[theme === 'light' ? 'light' : 'dark'];
  const dual = hasDualGpu(currentScan);
  const isDiscreteSlot = slotKey === 'dgpu' || (slotKey === 'igpu' && !dual && isSingleGpuDiscrete());
  const defaultTitle = isDiscreteSlot
    ? (dual ? 'Add-on dGPU Task 7 · Combined CPU + GPU Telemetry' : 'Discrete GPU Task 7 · Combined CPU + GPU Telemetry')
    : 'Built-in iGPU Task 7 · Combined CPU + GPU Telemetry';
  const tempTitle = isDiscreteSlot ? 'dGPU Temp (°C)' : 'SoC / CPU Die Temp (°C)';
  const killTemp = isDiscreteSlot ? (GpuLogic.GPU_KILL_TEMP_C || 92) : (GpuLogic.CPU_KILL_TEMP_C || 98);

  const panels = [
    { title: 'FPS', name: 'FPS', color: pal.fps, unit: '', statMode: 'avgMin', values: pts.map(p => p.fps), minY: 0 },
    {
      title: 'Frame Time (ms)', name: 'Frame', color: pal.frameMs, unit: ' ms',
      values: pts.map(p => p.frameMs), minY: 0
    },
    {
      title: tempTitle, name: 'Temp', color: pal.gpuTemp, unit: '°C',
      values: pts.map(p => (isDiscreteSlot ? p.temp : (typeof p.temp === 'number' ? p.temp : p.cpuTemp))),
      minY: 0, maxY: 110,
      guides: [
        { y: 85, color: pal.guideWarn },
        { y: killTemp, color: pal.guideKill }
      ]
    },
    { title: isDiscreteSlot ? 'dGPU Load (%)' : 'iGPU Load (%)', name: 'GPU Load', color: pal.gpuLoad, unit: '%', values: pts.map(p => p.load), minY: 0, maxY: 100 }
  ];

  // For iGPU Task G, SoC / CPU Die Temp IS CPU Temp — omit duplicate CPU Temp chart
  if (isDiscreteSlot) {
    panels.push({
      title: 'CPU Temp (°C)', name: 'CPU Temp', color: pal.cpuTemp, unit: '°C',
      values: pts.map(p => p.cpuTemp), minY: 0, maxY: 110,
      guides: [
        { y: 85, color: pal.guideWarn },
        { y: GpuLogic.CPU_KILL_TEMP_C || 98, color: pal.guideKill }
      ]
    });
  }

  panels.push({
    title: 'CPU Load (%)', name: 'CPU Load', color: pal.cpuLoad, unit: '%',
    values: pts.map(p => p.cpuLoad), minY: 0, maxY: 100
  });

  const hasGpuPow = isDiscreteSlot && pts.filter(p => typeof p.gpuPowerW === 'number' && Number.isFinite(p.gpuPowerW)).length >= 2;
  const hasCpuPow = pts.some(p => typeof p.cpuPowerW === 'number' && Number.isFinite(p.cpuPowerW));
  const hasBatPow = pts.some(p => typeof p.batteryDischargeW === 'number' && Number.isFinite(p.batteryDischargeW));
  if (hasGpuPow || hasCpuPow || hasBatPow) {
    const powerTitle = hasBatPow ? 'Battery Discharge (W)' : (hasGpuPow ? 'GPU Power (W)' : 'CPU Power (W)');
    const powerVals = pts.map(p => (hasBatPow ? p.batteryDischargeW : (hasGpuPow ? p.gpuPowerW : p.cpuPowerW)));
    panels.push({
      title: powerTitle, name: 'Power', color: theme === 'light' ? '#0f766e' : '#2dd4bf', unit: ' W',
      values: powerVals, minY: 0
    });
  }

  return buildMiniGraphGridHtml(titleOverride || defaultTitle, panels, {
    xLabels: buildElapsedXLabels(pts),
    theme
  });
}

function getRamTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.ramDeep;
  if (!pts || !pts.length) return '';
  const pal = GRAPH_PALETTE[theme === 'light' ? 'light' : 'dark'];
  return buildMiniGraphGridHtml('RAM Task 2 · Deep 5-Pass Bandwidth', [
    { title: 'RAM Bandwidth (MB/s)', name: 'Bandwidth', color: pal.ram, unit: ' MB/s', values: pts.map(p => p.speed), minY: 0 }
  ], {
    xLabels: pts.map(p => p.label),
    fullWidth: true,
    theme
  });
}

function getDiskTask2GraphHtml(theme = 'dark') {
  const pts = sessionGraphs.diskSustained;
  if (!pts || !pts.length) return '';
  const pal = GRAPH_PALETTE[theme === 'light' ? 'light' : 'dark'];
  return buildMiniGraphGridHtml('Storage Task 2 · Sustained Write (128MB Chunks)', [
    { title: 'Sustained Write (MB/s)', name: 'Write', color: pal.disk, unit: ' MB/s', values: pts.map(p => p.speed), minY: 0 }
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
  const sc = d.score || { overall: '--', grade: '-', verdict: { label: 'N/A', burmese: '' }, breakdown: {}, blockers: [] };
  const dateStr = new Date().toLocaleString();
  const hasBlockers = Array.isArray(sc.blockers) && sc.blockers.length > 0;
  const badgeColor = (hasBlockers || typeof sc.overall !== 'number' || sc.overall < 55)
    ? '#dc2626'
    : sc.overall >= 85
      ? '#059669'
      : sc.overall >= 70
        ? '#0284c7'
        : '#d97706';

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

  const sanitizeDropText = (txt) => {
    if (typeof txt !== 'string') return txt;
    return txt
      .replace(/Drop\s+--(\d+(?:\.\d+)?)%/gi, 'Gain +$1%')
      .replace(/Drop\s+-(\d+(?:\.\d+)?)%/gi, 'Drop $1%');
  };

  const renderStatusBadge = (status, scoreVal) => {
    const st = String(status || 'not_run').toLowerCase();
    let label = 'NOT RUN';
    let bg = '#f1f5f9';
    let fg = '#64748b';
    if (st === 'pass' || st === 'ok' || st === 'good') {
      label = 'PASS'; bg = '#dcfce7'; fg = '#15803d';
    } else if (st === 'warn' || st === 'warning' || st === 'fair') {
      label = 'WARN'; bg = '#fef3c7'; fg = '#b45309';
    } else if (st === 'fail' || st === 'error' || st === 'damaged') {
      label = 'FAIL'; bg = '#fee2e2'; fg = '#b91c1c';
    } else if (st === 'info' || st === 'skip' || st === 'na') {
      label = st === 'info' ? 'INFO' : 'N/A'; bg = '#e2e8f0'; fg = '#475569';
    }
    const scorePart = typeof scoreVal === 'number' && Number.isFinite(scoreVal)
      ? `<div class="task-score-num">${Math.round(scoreVal)}/100</div>`
      : '';
    return `<span class="st-badge" style="background:${bg};color:${fg}">${label}</span>${scorePart}`;
  };

  const inferStatusFromText = (txt, saved) => {
    if (saved?.status) return saved.status;
    if (!txt || txt === 'Not Run') return 'not_run';
    if (/❌|FAIL/i.test(txt)) return 'fail';
    if (/⚠️|WARN/i.test(txt)) return 'warn';
    if (/✅|PASS/i.test(txt)) return 'pass';
    return 'info';
  };

  const renderTaskRow = (taskName, status, scoreVal, reasonHtml) => `
    <tr>
      <td class="col-task">${taskName}</td>
      <td class="col-score">${renderStatusBadge(status, scoreVal)}</td>
      <td class="col-reason">${reasonHtml || 'Not Run'}</td>
    </tr>`;

  const renderTaskTable = (rowsHtml) => `
    <table class="task-table">
      <thead>
        <tr>
          <th class="col-task">Task</th>
          <th class="col-score">Score</th>
          <th class="col-reason">Reason &amp; Data</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;

  const dual = hasDualGpu(d);
  const singleDiscrete = !dual && isSingleGpuDiscrete();

  // 8-Category Score Breakdown rows + bold Overall Buyer Score total row
  const breakdownRows = Object.entries(sc.breakdown || {}).map(([k, v]) => `
    <tr>
      <td style="text-transform:uppercase;font-weight:600">${k}</td>
      <td style="text-align:center;font-weight:700">${v.score !== null ? `${v.score} / 100` : (v.status === 'pending' ? 'Pending' : 'N/A')}</td>
      <td>${v.detail || '-'}</td>
    </tr>
  `).join('');
  const overallTotalRow = `
    <tr class="total-row">
      <td><strong>OVERALL BUYER SCORE</strong></td>
      <td style="text-align:center"><strong>${sc.overall} / 100 (Grade ${sc.grade})</strong></td>
      <td><strong>${sc.verdict.label}</strong>${sc.verdict.burmese ? ` • ${sc.verdict.burmese}` : ''}</td>
    </tr>`;

  // CPU & Thermals
  const cpuT1Detail = sanitizeDropText(sessionResults.cpuBench !== 'Not Run' ? sessionResults.cpuBench : (savedStressResults.cpuBench?.detail || 'Not Run'));
  const cpuT1Status = inferStatusFromText(cpuT1Detail, savedStressResults.cpuBench);
  const cpuT1Score = typeof savedStressResults.cpuBench?.score === 'number' ? savedStressResults.cpuBench.score : null;

  const cpuT2Detail = sanitizeDropText(sessionResults.cpuHeat !== 'Not Run' ? sessionResults.cpuHeat : (savedStressResults.cpuHeat?.detail || 'Not Run'));
  const cpuT2Status = inferStatusFromText(cpuT2Detail, savedStressResults.cpuHeat);
  const cpuT2Score = typeof savedStressResults.cpuHeat?.score === 'number' ? savedStressResults.cpuHeat.score : null;
  const cpuT2Graph = getCpuTask2GraphHtml('light');

  // Memory (RAM)
  const ramDetail = sanitizeDropText(sessionResults.ramBench !== 'Not Run' ? sessionResults.ramBench : (savedStressResults.ramBench?.detail || 'Not Run'));
  const ramStatus = inferStatusFromText(ramDetail, savedStressResults.ramBench);
  const ramScore = typeof savedStressResults.ramBench?.score === 'number' ? savedStressResults.ramBench.score : null;
  const ramGraph = getRamTask2GraphHtml('light');

  // Storage & SMART
  const diskT1Detail = sessionResults.diskBench !== 'Not Run' ? sessionResults.diskBench : (savedStressResults.diskBench?.detail || 'Not Run');
  const diskT1Status = inferStatusFromText(diskT1Detail, savedStressResults.diskBench);
  const diskT1Score = typeof savedStressResults.diskBench?.score === 'number' ? savedStressResults.diskBench.score : null;

  const diskT2Detail = savedStressResults.diskSustained?.detail || 'Not Run';
  const diskT2Status = inferStatusFromText(diskT2Detail, savedStressResults.diskSustained);
  const diskT2Score = typeof savedStressResults.diskSustained?.score === 'number' ? savedStressResults.diskSustained.score : null;
  const diskT2Graph = getDiskTask2GraphHtml('light');

  const diskT3Detail = savedStressResults.diskSurface?.detail || 'Not Run';
  const diskT3Status = inferStatusFromText(diskT3Detail, savedStressResults.diskSurface);
  const diskT3Score = typeof savedStressResults.diskSurface?.score === 'number' ? savedStressResults.diskSurface.score : null;

  // Battery & Power
  const batHealthStatus = !d.battery?.hasBattery
    ? 'info'
    : (typeof d.battery.healthPercent === 'number'
      ? (d.battery.healthPercent >= 80 ? 'pass' : d.battery.healthPercent >= 60 ? 'warn' : 'fail')
      : 'info');
  const batHealthScore = typeof sc.breakdown?.battery?.score === 'number' ? sc.breakdown.battery.score : null;
  const batHealthDetail = d.battery?.hasBattery
    ? `Health: ${d.battery.healthPercent ?? 'N/A'}% • Wear: ${d.battery.wearPercent ?? 'N/A'}% • Charge: ${d.battery.percent ?? 'N/A'}% • Cycles: ${d.battery.cycleCount ?? 'N/A'}`
    : 'No Battery Detected (Desktop / AC-Only System)';

  const acDrainSaved = savedStressResults.acDrain || null;
  const batAcStatus = acDrainSaved
    ? (acDrainSaved.status || 'warn')
    : (d.battery?.hasBattery ? (d.battery.acConnected ? 'pass' : 'info') : 'info');
  const batAcDetail = acDrainSaved?.detail
    ? `<span style="color:#d97706;font-weight:700">${acDrainSaved.detail}</span>`
    : (d.battery?.hasBattery
      ? (d.battery.acConnected
        ? 'AC Connected • AC Held Charge under load'
        : 'Running on Battery (Unplugged)')
      : 'Desktop AC Power');

  // GPU & Video Memory (Ordered Task 1 -> Task 7, 1 row per task per GPU)
  const buildGpuSlotSection = (slotKey, slotHeading) => {
    const slot = gpuSlotStatus[slotKey] || null;
    const isDgpu = slotKey === 'dgpu';

    const getAuxTaskRow = (taskLabel, taskId, savedKey) => {
      const card = slot?.tasks?.[taskId] || null;
      const saved = savedStressResults[savedKey] || null;
      if (card) {
        return renderTaskRow(taskLabel, card.status || 'info', card.score, card.summary || card.detail || 'Completed');
      }
      if (saved) {
        return renderTaskRow(taskLabel, saved.status || 'info', saved.score, saved.detail || 'Completed');
      }
      return renderTaskRow(taskLabel, 'not_run', null, 'Not Run');
    };

    // Task 3: VRAM Capacity & Integrity
    const vramSaved = isDgpu
      ? savedStressResults.gpuVramDgpu
      : (savedStressResults.gpuVramIgpu || savedStressResults.gpuVram);
    const vramCard = slot?.tasks?.C || null;
    const vramStatus = vramCard?.status || vramSaved?.status || (vramSaved?.detail ? inferStatusFromText(vramSaved.detail, vramSaved) : 'not_run');
    const vramScore = typeof vramCard?.score === 'number' ? vramCard.score : (typeof vramSaved?.score === 'number' ? vramSaved.score : null);
    const vramDetail = vramCard?.summary || vramSaved?.detail || 'Not Run';

    // Task 5: GPU Sustained Stress
    const t5Saved = isDgpu ? savedStressResults.gpuDgpu : savedStressResults.gpuIgpu;
    const t5Fallback = isDgpu ? sessionResults.gpuDgpu : sessionResults.gpuIgpu;
    const t5Src = slot?.task1 || (!slot?.task3 ? slot : null) || t5Saved;
    let t5Status = 'not_run';
    let t5Score = null;
    let t5Detail = 'Not Run';
    if (t5Src && (typeof t5Src.score === 'number' || t5Src.detail || t5Src.status)) {
      t5Status = t5Src.status || inferStatusFromText(t5Src.detail, t5Src);
      t5Score = typeof t5Src.score === 'number' ? t5Src.score : null;
      const parts = [];
      if (slot?.renderer) parts.push(GpuLogic.formatShortRenderer ? GpuLogic.formatShortRenderer(slot.renderer) : slot.renderer);
      if (t5Src.detail) {
        parts.push(t5Src.detail);
      } else {
        if (typeof t5Src.avgFps === 'number') parts.push(`Avg ${t5Src.avgFps} FPS${t5Src.avgFrameMs ? ` (${t5Src.avgFrameMs} ms)` : ''}`);
        if (typeof t5Src.onePctLowFps === 'number') parts.push(`1% Low ${t5Src.onePctLowFps} FPS`);
        if (typeof t5Src.stabilityPct === 'number') parts.push(`Stability ${t5Src.stabilityPct}%`);
        if (typeof t5Src.peakTempC === 'number') parts.push(`Peak ${t5Src.peakTempC}°C`);
      }
      t5Detail = parts.join(' • ') || (t5Fallback !== 'Not Run' ? t5Fallback : 'Completed');
    } else if (t5Fallback && t5Fallback !== 'Not Run') {
      t5Status = inferStatusFromText(t5Fallback, null);
      t5Detail = t5Fallback;
    }

    // Task 7: CPU + GPU Combined Stress
    const t7Src = slot?.task3 || (isDgpu ? savedStressResults.gpuCombinedDgpu : savedStressResults.gpuCombinedIgpu);
    const t7Graphs = isDgpu ? sessionGraphs.gpuCombinedDgpu : sessionGraphs.gpuCombinedIgpu;
    let t7Status = 'not_run';
    let t7Score = null;
    let t7Detail = 'Not Run';
    if (t7Src && (typeof t7Src.score === 'number' || t7Src.detail || t7Src.status)) {
      t7Status = t7Src.status || inferStatusFromText(t7Src.detail, t7Src);
      t7Score = typeof t7Src.score === 'number' ? t7Src.score : null;
      t7Detail = t7Src.detail || 'Completed';
    } else if (t7Graphs && t7Graphs.length > 0) {
      t7Status = 'info';
      t7Detail = 'Telemetry recorded';
    }

    const rows = [
      getAuxTaskRow('Task 1 · GPU Compute', 'A', isDgpu ? 'gpuComputeDgpu' : 'gpuComputeIgpu'),
      getAuxTaskRow('Task 2 · Memory Transfer (Host↔GPU)', 'B', isDgpu ? 'gpuTransferDgpu' : 'gpuTransferIgpu'),
      renderTaskRow('Task 3 · VRAM Capacity & Integrity', vramStatus, vramScore, vramDetail),
      getAuxTaskRow('Task 4 · Graphics Render', 'D', isDgpu ? 'gpuRenderDgpu' : 'gpuRenderIgpu'),
      renderTaskRow('Task 5 · GPU Sustained Stress', t5Status, t5Score, t5Detail),
      getAuxTaskRow('Task 6 · Repeated Correctness', 'F', isDgpu ? 'gpuRepeatDgpu' : 'gpuRepeatIgpu'),
      renderTaskRow('Task 7 · CPU + GPU Combined Stress', t7Status, t7Score, t7Detail)
    ].join('');

    const t5GraphTitle = isDgpu
      ? 'GPU Task 5 · Add-on dGPU Telemetry'
      : (dual ? 'GPU Task 5 · Built-in iGPU Telemetry' : (singleDiscrete ? 'GPU Task 5 · Discrete GPU Telemetry' : 'GPU Task 5 · GPU Telemetry'));
    const t7GraphTitle = isDgpu
      ? 'GPU Task 7 · Add-on dGPU Combined (CPU + GPU)'
      : (dual ? 'GPU Task 7 · Built-in iGPU Combined (CPU + GPU)' : (singleDiscrete ? 'GPU Task 7 · Discrete GPU Combined (CPU + GPU)' : 'GPU Task 7 · Combined (CPU + GPU)'));

    const graphsHtml = [
      getGpuTaskGraphHtml(slotKey, 'light', t5GraphTitle),
      getGpuTask3GraphHtml(slotKey, 'light', t7GraphTitle)
    ].filter(Boolean).join('');

    return `
      <h3>${slotHeading}</h3>
      ${renderTaskTable(rows)}
      ${graphsHtml ? `<div class="inline-graphs">${graphsHtml}</div>` : ''}
    `;
  };

  const hasDgpuData = dual
    || Boolean(gpuSlotStatus.dgpu)
    || Boolean(savedStressResults.gpuDgpu)
    || Boolean(savedStressResults.gpuVramDgpu)
    || Boolean(savedStressResults.gpuCombinedDgpu)
    || Boolean(savedStressResults.gpuComputeDgpu)
    || Boolean(savedStressResults.gpuTransferDgpu)
    || Boolean(savedStressResults.gpuRenderDgpu)
    || Boolean(savedStressResults.gpuRepeatDgpu)
    || sessionGraphs.gpuDgpu.length > 0
    || sessionGraphs.gpuCombinedDgpu.length > 0;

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
    const remark = (sessionRemarks.interactive && sessionRemarks.interactive[key]) || '';
    const remarkHtml = remark ? escapeHtml(remark) : '<span style="color:#9ca3af">—</span>';
    return `<tr><td>${label}</td><td>${badge}</td><td>${remarkHtml}</td></tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 14mm 12mm; }
  body { font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #111827; margin: 0; padding: 18px; background: #ffffff; font-size: 11.5px; line-height: 1.4; }
  .page-1 { page-break-after: always; break-after: page; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #ea580c; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 21px; font-weight: 800; color: #ea580c; }
  .sub { font-size: 10.5px; color: #6b7280; }
  .hero { display: flex; gap: 18px; align-items: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; margin-bottom: 14px; break-inside: avoid; }
  .score-box { width: 88px; height: 88px; border-radius: 50%; border: 6px solid ${badgeColor}; display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0; }
  .score-num { font-size: 26px; font-weight: 800; color: ${badgeColor}; line-height: 1; }
  .score-grade { font-size: 11px; font-weight: 700; color: #334155; margin-top: 2px; }
  .verdict { display: inline-block; background: ${badgeColor}; color: #fff; padding: 3px 10px; border-radius: 99px; font-weight: 700; font-size: 10.5px; margin-bottom: 4px; }
  h2 { font-size: 13.5px; color: #0f172a; border-left: 4px solid #ea580c; padding-left: 8px; margin: 14px 0 8px; break-after: avoid; }
  h3 { font-size: 12px; color: #334155; margin: 10px 0 6px; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  tr { break-inside: avoid; }
  th, td { border: 1px solid #e2e8f0; padding: 5px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; color: #334155; }
  .spec-table th { width: 24%; }
  .task-table th.col-task, .task-table td.col-task { width: 27%; font-weight: 600; color: #1e293b; }
  .task-table th.col-score, .task-table td.col-score { width: 14%; text-align: center; white-space: nowrap; }
  .task-table th.col-reason, .task-table td.col-reason { width: 59%; }
  .st-badge { display: inline-block; padding: 2px 7px; border-radius: 99px; font-size: 10px; font-weight: 800; letter-spacing: 0.3px; }
  .task-score-num { font-size: 10.5px; font-weight: 700; color: #0f172a; margin-top: 2px; }
  .total-row td { background: #fff7ed; border-top: 2px solid #ea580c; color: #0f172a; font-size: 12px; }
  .inline-graphs { margin: 4px 0 12px; break-inside: avoid; }
  .appendix { page-break-before: auto; margin-top: 16px; }
  .p-rules { padding: 3px 8px; }
  .p-rule { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 0; }
  .p-rule + .p-rule { border-top: 1px dashed #e2e8f0; }
  .pr-cond { color: #334155; font-size: 10.5px; }
  .p-pill { font-family: ui-monospace, monospace; font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 999px; white-space: nowrap; flex-shrink: 0; border: 1px solid transparent; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .p-pill.good { background: #ecfdf5; color: #059669; border-color: #a7f3d0; }
  .p-pill.warn { background: #fffbeb; color: #d97706; border-color: #fde68a; }
  .p-pill.bad { background: #fef2f2; color: #dc2626; border-color: #fecaca; }
  .p-pill.muted { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
  .footer { margin-top: 18px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 10px; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="page-1">
    <div class="header">
      <div>
        <div class="brand">🦁 FlameLion DeskCheck</div>
        <div class="sub">Hardware Inspection &amp; Diagnostic Report</div>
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
        <div style="font-size:14.5px;font-weight:700;margin-bottom:4px;">Overall Buyer Score (8-Category Weighted · v3.5.4): ${sc.overall} / 100</div>
        <div style="color:#475569">${sc.verdict.burmese || ''}</div>
      </div>
    </div>

    <h2>1. Installed Hardware Specifications</h2>
    <table class="spec-table">
      <tr><th>Processor (CPU)</th><td>${d.cpu.brand} (${d.cpu.physicalCores}P / ${d.cpu.cores}T @ ${d.cpu.speedGHz || 'N/A'} GHz${typeof d.cpu.powerW === 'number' ? ` • ${d.cpu.powerW}W` : ''})</td></tr>
      <tr><th>Memory (RAM)</th><td>${d.memory.totalGB.toFixed(1)} GB Total • ${slotsStr}</td></tr>
      <tr><th>Storage Drives</th><td>${disksStr}${(d.storage.nvmeHealth || []).length ? '<br>' + d.storage.nvmeHealth.map(n => `• ${n.name} [${n.healthStatus || 'Unknown'}]${n.tempC !== null ? ` • ${n.tempC}°C` : ''}${n.wearPercent !== null ? ` • Wear: ${n.wearPercent}%` : ''}${n.powerOnHours !== null ? ` • ${n.powerOnHours}h` : ''} • Err R/W: ${n.readErrorsUncorrected ?? 'N/A'}/${n.writeErrorsUncorrected ?? 'N/A'} • FW: ${n.firmwareVersion || 'N/A'} • S/N: ${n.serialNumber || 'N/A'}`).join('<br>') : ''}</td></tr>
      <tr><th>Graphics (GPU)</th><td>${gpusStr}${(d.graphics.dgpu || []).some(g => typeof g.powerDrawW === 'number') ? '<br>' + d.graphics.dgpu.filter(g => typeof g.powerDrawW === 'number').map(g => `• ${g.name}: ${g.powerDrawW}W${typeof g.powerLimitW === 'number' ? ` / ${g.powerLimitW}W` : ''}`).join('<br>') : ''}</td></tr>
      <tr><th>Display</th><td>${dispStr}</td></tr>
      <tr><th>Battery &amp; Power</th><td>${d.battery.hasBattery ? `Health: ${d.battery.healthPercent ?? 'N/A'}% • Wear: ${d.battery.wearPercent ?? 'N/A'}% • Charge: ${d.battery.percent ?? 'N/A'}% • Cycles: ${d.battery.cycleCount ?? 'N/A'}` : 'No Battery (AC / Desktop)'} • AC: ${d.battery.acConnected ? 'Connected' : 'Unplugged'}${typeof d.battery.powerDrawW === 'number' ? ` • Power: ${d.battery.powerDrawW}W` : ''}${d.battery.voltage ? ` • ${d.battery.voltage}V` : ''}</td></tr>
      <tr><th>Motherboard &amp; BIOS</th><td>${d.motherboard.manufacturer} ${d.motherboard.model} • BIOS: ${d.motherboard.biosVersion} • Date: ${d.motherboard.biosDate || 'N/A'} • BIOS Serial: ${d.motherboard.biosSerial || d.system.serial || 'N/A'}</td></tr>
      <tr><th>Security &amp; BIOS Lock</th><td>BIOS Lock: <strong>${d.security.biosLock}</strong> • BitLocker: ${d.security.bitlocker} • TPM: ${d.security.tpm} • Activation: ${d.security.activation}</td></tr>
      ${(() => {
        const boardRemarkLabels = [
          ['biosOrMdmLock', 'BIOS / MDM / Activation Lock'],
          ['looseChargingPort', 'Charging Port Loose / Intermittent'],
          ['multipleDeadPortsOrWifi', 'Multiple Dead USBs / Wi-Fi / LAN'],
          ['singleDeadUsbOrBt', '1 Dead USB or BT-Only Fault']
        ];
        const items = boardRemarkLabels
          .map(([k, lbl]) => {
            const val = (sessionRemarks.board && sessionRemarks.board[k]) || '';
            return val ? `<strong>${lbl}:</strong> ${escapeHtml(val)}` : null;
          })
          .filter(Boolean);
        return items.length ? `<tr><th>Board &amp; Lock Remarks</th><td>${items.join('<br>')}</td></tr>` : '';
      })()}
    </table>

    <h2>2. 8-Category Score Breakdown</h2>
    <table>
      <thead>
        <tr><th style="width:22%">Category</th><th style="width:18%;text-align:center">Score</th><th style="width:60%">Detail</th></tr>
      </thead>
      <tbody>
        ${breakdownRows}
        ${overallTotalRow}
      </tbody>
    </table>
  </div>

  <h2>3. Hardware Diagnostic Tasks</h2>

  <h3>CPU &amp; Thermals</h3>
  ${renderTaskTable(
    renderTaskRow('Task 1 · Core Speed & Scaling', cpuT1Status, cpuT1Score, cpuT1Detail) +
    renderTaskRow('Task 2 · Sustained Heat Stress', cpuT2Status, cpuT2Score, cpuT2Detail)
  )}
  ${cpuT2Graph ? `<div class="inline-graphs">${cpuT2Graph}</div>` : ''}

  <h3>Memory (RAM)</h3>
  ${renderTaskTable(
    renderTaskRow('Tasks 1 & 2 · Speed & Bit-Error Check', ramStatus, ramScore, ramDetail)
  )}
  ${ramGraph ? `<div class="inline-graphs">${ramGraph}</div>` : ''}

  <h3>Storage &amp; SMART</h3>
  ${renderTaskTable(
    renderTaskRow('Task 1 · Quick Speed (64MB)', diskT1Status, diskT1Score, diskT1Detail) +
    renderTaskRow('Task 2 · Fake SSD / Speed-Drop (1GB)', diskT2Status, diskT2Score, diskT2Detail) +
    renderTaskRow('Task 3 · Bad Sector / Surface Scan', diskT3Status, diskT3Score, diskT3Detail)
  )}
  ${diskT2Graph ? `<div class="inline-graphs">${diskT2Graph}</div>` : ''}

  <h3>Battery &amp; Power</h3>
  ${renderTaskTable(
    renderTaskRow('Battery Health & Wear', batHealthStatus, batHealthScore, batHealthDetail) +
    renderTaskRow('AC Power & Under-Load Drain', batAcStatus, null, batAcDetail)
  )}

  <h2>4. GPU &amp; Video Memory Diagnostics (Tasks 1–7)</h2>
  ${buildGpuSlotSection('igpu', dual ? 'Built-in iGPU (Tasks 1–7)' : (singleDiscrete ? 'Discrete GPU (Tasks 1–7)' : 'Built-in iGPU (Tasks 1–7)'))}
  ${hasDgpuData ? buildGpuSlotSection('dgpu', 'Add-on dGPU (Tasks 1–7)') : ''}

  <h2>5. Interactive Hardware Checklist</h2>
  <table>
    <thead><tr><th style="width:36%">Device Test</th><th style="width:20%">Status</th><th style="width:44%">Remark</th></tr></thead>
    <tbody>${interactiveRows}</tbody>
  </table>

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
      const remark = (sessionRemarks.physical && sessionRemarks.physical[key]) || '';
      const remarkHtml = remark ? escapeHtml(remark) : '<span style="color:#9ca3af">—</span>';
      return `<tr><td>${label}</td><td>${badge}</td><td>${remarkHtml}</td></tr>`;
    }).join('');
    const physFlagLabels = [
      ['swollenBattery', 'Swollen Battery (Fire Hazard)'],
      ['liquidCorrosion', 'Liquid Residue / Corrosion'],
      ['brokenHingeOrBentChassis', 'Broken Hinge / Bent Chassis'],
      ['crackedBezelOrLooseHinge', 'Cracked Bezel / Loose Hinge']
    ];
    const physFlagRemarks = physFlagLabels
      .map(([k, lbl]) => {
        const val = (sessionRemarks.physical && sessionRemarks.physical[k]) || '';
        return val ? `<li><strong>${lbl}:</strong> ${escapeHtml(val)}</li>` : null;
      })
      .filter(Boolean);
    const physFlagRemarksHtml = physFlagRemarks.length
      ? `<div style="margin-top:6px;padding:6px 10px;background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;"><strong>Physical Flag Remarks:</strong><ul style="margin:4px 0 0;padding-left:18px;">${physFlagRemarks.join('')}</ul></div>`
      : '';
    const summaryText = ps.score !== null
      ? `<strong style="color:${ps.color}">${ps.score} / 100 (Grade ${ps.grade}) — ${ps.label}</strong>`
      : '<span style="color:#6b7280">Not Checked Yet</span>';
    return `
      <h2>6. Physical Condition Check (7% Weight · Included in Overall Buyer Score)</h2>
      <div style="margin-bottom:8px;padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <strong>Physical Condition Score:</strong> ${summaryText}
      </div>
      <table>
        <thead><tr><th style="width:36%">Physical Inspection Item</th><th style="width:20%">Condition</th><th style="width:44%">Remark</th></tr></thead>
        <tbody>${physRows}</tbody>
      </table>
      ${physFlagRemarksHtml}
    `;
  })()}

  ${(() => {
    const sug = getSmartBuyerSuggestions(d, sc);
    return `
      <h2>7. Smart Buyer Suggestions (${sug.checkedCount}/${sug.totalCount} Categories Checked)</h2>
      <ul style="margin:6px 0 12px;padding-left:20px;line-height:1.5;color:#1e293b;">
        ${sug.items.map(i => `<li>${i}</li>`).join('')}
      </ul>
    `;
  })()}

  <div class="appendix">
    <h2>Appendix: Scoring Rules &amp; Deal-Breaker Thresholds (Start 100 − Deductions)</h2>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 10px;padding:8px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;line-height:1.45;">
      <div style="width:100%;"><strong>Score Status:</strong> <span style="color:#059669;font-weight:700;">80–100 → PASS</span> · <span style="color:#d97706;font-weight:700;">55–79 → WARN</span> · <span style="color:#dc2626;font-weight:700;">0–54 (&lt; 55) → FAIL (Overall Verdict: Walk Away / Avoid)</span></div>
      <div style="width:100%;"><strong>Overall Buyer Verdicts:</strong> 85–100 Strong Buy · 70–84 Buy / Light Negotiate · 55–69 Negotiate Price Down · &lt;55 or Deal-Breaker → Walk Away / Avoid</div>
      <div style="width:100%;"><strong>8-Category Weights:</strong> Core 80% (CPU 18%, Storage 17%, RAM 15%, GPU 15%, Battery 15%) · Secondary 20% (Interactive 8%, Physical 7%, Motherboard 5%) · N/A auto-normalized.</div>
    </div>
    <table>
      <thead>
        <tr><th style="width:22%">Category</th><th style="width:14%">Weight</th><th style="width:64%">Start-at-100 Deduction Rules</th></tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>CPU (Tasks 1–2)</strong></td>
          <td>18%</td>
          <td class="p-rules">
            <div class="p-rule"><span class="pr-cond">Scaling &lt;65%</span><span class="p-pill warn">−20</span></div>
            <div class="p-rule"><span class="pr-cond">Sustained 85–94°C</span><span class="p-pill warn">−10</span></div>
            <div class="p-rule"><span class="pr-cond">Sustained 95–97°C</span><span class="p-pill warn">−25</span></div>
            <div class="p-rule"><span class="pr-cond">≥98°C Auto-Stop</span><span class="p-pill bad">−60 (FAIL)</span></div>
          </td>
        </tr>
        <tr>
          <td><strong>Storage (Tasks 1–3)</strong></td>
          <td>17%</td>
          <td class="p-rules">
            <div class="p-rule"><span class="pr-cond">SSD wear ≥70%</span><span class="p-pill warn">−15</span></div>
            <div class="p-rule"><span class="pr-cond">SSD wear ≥90%</span><span class="p-pill warn">−30</span></div>
            <div class="p-rule"><span class="pr-cond">Fake SSD 1GB fsync collapse</span><span class="p-pill warn">−15</span></div>
            <div class="p-rule"><span class="pr-cond">Bad Sector / SMART FAIL</span><span class="p-pill bad">−80 (FAIL)</span></div>
          </td>
        </tr>
        <tr>
          <td><strong>RAM (Tasks 1–2)</strong></td>
          <td>15%</td>
          <td class="p-rules">
            <div class="p-rule"><span class="pr-cond">Speed / channel issue</span><span class="p-pill warn">−10 to −15</span></div>
            <div class="p-rule"><span class="pr-cond">Bit Error ≥1</span><span class="p-pill bad">−80 (FAIL)</span></div>
          </td>
        </tr>
        <tr>
          <td><strong>GPU (Tasks 1–7)</strong></td>
          <td>15%</td>
          <td class="p-rules">
            <div class="p-rule"><span class="pr-cond">GPU 85–88°C + stable (drop &lt;5%)</span><span class="p-pill good">−5 (PASS)</span></div>
            <div class="p-rule"><span class="pr-cond">GPU 85–88°C + throttle (≥5%) or 89–91°C</span><span class="p-pill warn">−15</span></div>
            <div class="p-rule"><span class="pr-cond">Repeated stutter ≥3× / FPS drop</span><span class="p-pill warn">−10 to −20</span></div>
            <div class="p-rule"><span class="pr-cond">≥92°C dGPU / ≥98°C iGPU Auto-Stop</span><span class="p-pill bad">−60 (FAIL)</span></div>
            <div class="p-rule"><span class="pr-cond">Compute / VRAM / TDR / Artifacts</span><span class="p-pill bad">−60 to −80 (FAIL)</span></div>
          </td>
        </tr>
        <tr>
          <td><strong>Battery &amp; Power</strong></td>
          <td>15%</td>
          <td class="p-rules">
            <div class="p-rule"><span class="pr-cond">Health &lt;85%</span><span class="p-pill muted">Wear % deduction</span></div>
            <div class="p-rule"><span class="pr-cond">AC Drain under stress (≥2% / ≥5W)</span><span class="p-pill warn">−15</span></div>
          </td>
        </tr>
      </tbody>
    </table>
    <div style="margin-top:8px;padding:7px 10px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-size:10.5px;color:#991b1b;line-height:1.4;">
      <strong>Deal-Breaker Safety Caps:</strong> Swollen Battery (≤35), BIOS/MDM Lock or GPU Crash (≤40), Failing SMART / RAM Bit Errors / Liquid Corrosion (≤45), Dead dGPU / VRAM Fail / Compute Error / Artifacts / CPU Thermal Shutdown (≤50) → automatically <strong>Walk Away / Avoid</strong>.
    </div>
  </div>

  <div class="footer">Generated by FlameLion DeskCheck Portable Inspector v3.5.4 • ${dateStr}</div>
</body>
</html>`;
}

document.getElementById('btnRescan').addEventListener('click', async () => {
  if (!confirm('Clear all saved test results, graphs & scores and re-scan hardware from scratch?')) return;
  stopMediaStreams();
  if (typeof closeTouchFullscreen === 'function') closeTouchFullscreen();
  if (typeof resetTouchFsGrid === 'function') resetTouchFsGrid();
  if (gpuVramRunning) gpuVramAbortRequested = true;
  if (gpuAuxTaskRunning) gpuAuxTaskRunning.abort = true;
  if (_sessionSaveTimer) { clearTimeout(_sessionSaveTimer); _sessionSaveTimer = null; }
  if (gpuProgHideTimer) { clearTimeout(gpuProgHideTimer); gpuProgHideTimer = null; }
  if (gpuRunning) {
    stopGpuBench(false, null, false, null, true);
  }
  if (cpuHeatTimer) {
    fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
    clearInterval(cpuHeatTimer);
    cpuHeatTimer = null;
    setCpuHeatLocked(false);
  }
  try {
    await fetch('/api/reset-all', { method: 'POST' });
  } catch (_) {}
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem('flamelion_reopen_tab');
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
  if (_remarkSaveTimer) { clearTimeout(_remarkSaveTimer); _remarkSaveTimer = null; }
  sessionRemarks.interactive = {};
  sessionRemarks.physical = {};
  sessionRemarks.board = {};
  document.querySelectorAll('.remark-input[data-remark-group][data-remark-key]').forEach(el => {
    el.value = '';
  });
  gpuSlotStatus.igpu = null;
  gpuSlotStatus.dgpu = null;
  Object.keys(savedStressResults).forEach(k => delete savedStressResults[k]);
  ['cpuHeat', 'gpuIgpu', 'gpuDgpu', 'gpuCombined', 'gpuCombinedIgpu', 'gpuCombinedDgpu', 'ramDeep', 'diskSustained'].forEach(k => {
    sessionGraphs[k] = [];
  });
  acStressStartBatPct = null;
  acDischargeTicks = 0;
  acDrainReported = false;
  gpuAutoStoppedReason = null;
  peakGpuTemp = null;
  peakSocTemp = null;
  gpuActiveThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
  cpuHeatThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
  if (typeof resetGpuArtifactsFlag === 'function') {
    resetGpuArtifactsFlag('igpu');
    resetGpuArtifactsFlag('dgpu');
  }
  const batWarn = document.getElementById('acDrainWarningBat');
  if (batWarn) {
    batWarn.textContent = '';
    batWarn.classList.add('hidden');
  }
  const phaseHud = document.getElementById('gpuPhaseHud');
  if (phaseHud) phaseHud.textContent = `IDLE · 00:00 / ${formatMmSs(gpuBenchDurationSec)}`;
  const scaleHud = document.getElementById('gpuScaleHud');
  if (scaleHud) scaleHud.textContent = 'FBO 1280×720 · ALU 8× · 1 pass';
  if (typeof updateGpuThermalStrip === 'function') {
    updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, null);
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
    if (el) {
      el.innerHTML = '';
      el.classList.add('hidden');
    }
  });
  [
    'igpuProgWrap', 'dgpuProgWrap', 'igpuTask3ProgWrap', 'dgpuTask3ProgWrap', 'cpuProgWrap',
    'igpuTaskAProgWrap', 'igpuTaskBProgWrap', 'igpuTaskDProgWrap', 'igpuTaskFProgWrap',
    'dgpuTaskAProgWrap', 'dgpuTaskBProgWrap', 'dgpuTaskDProgWrap', 'dgpuTaskFProgWrap'
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  setEl('cpuLastTested', savedStressResults.cpuHeat || savedStressResults.cpuBench);
  setEl('ramLastTested', savedStressResults.ramBench);
  setEl('diskLastTested', savedStressResults.diskBench);

  const gpuEl = document.getElementById('gpuLastTested');
  if (gpuEl) {
    const dual = hasDualGpu(currentScan);
    const singleDiscrete = !dual && typeof isSingleGpuDiscrete === 'function' && isSingleGpuDiscrete();
    const parts = [];
    const igpuTs = Math.max(
      savedStressResults.gpuIgpu?.testedAt || 0,
      savedStressResults.gpuCombinedIgpu?.testedAt || 0,
      savedStressResults.gpuVramIgpu?.testedAt || 0,
      savedStressResults.gpuComputeIgpu?.testedAt || 0,
      savedStressResults.gpuTransferIgpu?.testedAt || 0,
      savedStressResults.gpuRenderIgpu?.testedAt || 0,
      savedStressResults.gpuRepeatIgpu?.testedAt || 0
    );
    const dgpuTs = Math.max(
      savedStressResults.gpuDgpu?.testedAt || 0,
      savedStressResults.gpuCombinedDgpu?.testedAt || 0,
      savedStressResults.gpuVramDgpu?.testedAt || 0,
      savedStressResults.gpuComputeDgpu?.testedAt || 0,
      savedStressResults.gpuTransferDgpu?.testedAt || 0,
      savedStressResults.gpuRenderDgpu?.testedAt || 0,
      savedStressResults.gpuRepeatDgpu?.testedAt || 0
    );
    if (igpuTs > 0) parts.push(`${dual ? 'iGPU' : (singleDiscrete ? 'dGPU' : 'GPU')}: ${formatTestedAt(igpuTs)}`);
    if (dual && dgpuTs > 0) parts.push(`dGPU: ${formatTestedAt(dgpuTs)}`);
    if (!parts.length && savedStressResults.gpuStress?.testedAt) parts.push(formatTestedAt(savedStressResults.gpuStress.testedAt));
    gpuEl.textContent = parts.length ? `🕒 Last tested — ${parts.join(' • ')}` : '';
  }
}

async function reportStressResult(type, status, detail, testedAt, extra = {}, shouldSave = true) {
  savedStressResults[type] = {
    status,
    detail,
    ...extra,
    testedAt: testedAt || Date.now()
  };
  renderLastTested();
  if (shouldSave && typeof saveSessionState === 'function') saveSessionState();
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
  if (cpuHeatTimer) return;
  const clearTypes = ['cpuBench', 'cpuHeat'];
  if (!savedStressResults.gpuCombinedIgpu && !savedStressResults.gpuCombinedDgpu) {
    clearTypes.push('acDrain');
  }
  clearStressTest(clearTypes, () => {
    sessionResults.cpu = null;
    sessionResults.cpuBench = 'Not Run';
    sessionResults.cpuHeat = 'Not Run';
    cpuHeatPeakTemp = null;
    cpuHeatTempSamples = [];
    cpuHeatThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
    if (!savedStressResults.gpuCombinedIgpu && !savedStressResults.gpuCombinedDgpu) {
      acStressStartBatPct = null;
      acDischargeTicks = 0;
      acDrainReported = false;
      const batWarn = document.getElementById('acDrainWarningBat');
      if (batWarn) {
        batWarn.textContent = '';
        batWarn.classList.add('hidden');
      }
    }
    sessionGraphs.cpuHeat = [];
    renderGraphInto('cpuTask2Graph', '');
    ['cpuTask1Result', 'cpuTask2Result'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    setTaskBadge('cpuTask1Badge', 'untested', 'Untested');
    setTaskBadge('cpuTask2Badge', 'untested', 'Untested');
  });
});

function clearSingleGpuPanel(slotKey) {
  if (gpuRunning || gpuVramRunning) return;
  const dual = hasDualGpu(currentScan);
  const keys = GpuLogic.getSlotKeys(slotKey, dual);
  const prefix = keys.uiPrefix;
  const otherSlot = keys.panelSlot === 'dgpu' ? 'igpu' : 'dgpu';
  const otherHasCombined = Boolean(gpuSlotStatus[otherSlot]?.task3 || savedStressResults[otherSlot === 'dgpu' ? 'gpuCombinedDgpu' : 'gpuCombinedIgpu']);
  const typesToClear = [...keys.clearKeys];
  if ((!dual || !otherHasCombined) && !typesToClear.includes('acDrain')) {
    typesToClear.push('acDrain');
  }
  const clearingAcDrain = typesToClear.includes('acDrain');

  clearStressTest(typesToClear, () => {
    if (keys.panelSlot === 'dgpu') {
      sessionResults.gpuDgpu = 'Not Run';
      gpuSlotStatus.dgpu = null;
      sessionGraphs.gpuDgpu = [];
      sessionGraphs.gpuCombinedDgpu = [];
    } else {
      sessionResults.gpuIgpu = 'Not Run';
      gpuSlotStatus.igpu = null;
      sessionGraphs.gpuIgpu = [];
      sessionGraphs.gpuCombinedIgpu = [];
      if (!dual) {
        sessionResults.gpuDgpu = 'Not Run';
        gpuSlotStatus.dgpu = null;
        sessionGraphs.gpuDgpu = [];
        sessionGraphs.gpuCombinedDgpu = [];
      }
    }
    if (!gpuSlotStatus.igpu && !gpuSlotStatus.dgpu) {
      sessionResults.gpu = null;
      sessionGraphs.gpuCombined = [];
    }
    if (typeof resetGpuArtifactsFlag === 'function') {
      resetGpuArtifactsFlag(keys.panelSlot);
      if (!dual) resetGpuArtifactsFlag('dgpu');
    }
    gpuAutoStoppedReason = null;
    if (keys.panelSlot === 'dgpu' || !dual) peakGpuTemp = null;
    if (keys.panelSlot === 'igpu' || !dual) peakSocTemp = null;
    gpuActiveThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };

    if (clearingAcDrain) {
      acStressStartBatPct = null;
      acDischargeTicks = 0;
      acDrainReported = false;
      const batWarn = document.getElementById('acDrainWarningBat');
      if (batWarn) {
        batWarn.textContent = '';
        batWarn.classList.add('hidden');
      }
    }

    const phaseHud = document.getElementById('gpuPhaseHud');
    if (phaseHud) phaseHud.textContent = `IDLE · 00:00 / ${formatMmSs(gpuBenchDurationSec)}`;
    if (typeof updateGpuThermalStrip === 'function') {
      updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, null);
    }

    renderGraphInto(`${prefix}Task1Graph`, '');
    renderGraphInto(`${prefix}Task3Graph`, '');
    [
      `${prefix}Task1Result`, `${prefix}Task2Result`, `${prefix}Task3Result`,
      `${prefix}TaskAResult`, `${prefix}TaskBResult`, `${prefix}TaskDResult`, `${prefix}TaskFResult`
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    [`${prefix}Task1Breakdown`, `${prefix}Task3Breakdown`].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '';
        el.classList.add('hidden');
      }
    });
    [
      `${prefix}ProgWrap`, `${prefix}Task3ProgWrap`,
      `${prefix}TaskAProgWrap`, `${prefix}TaskBProgWrap`, `${prefix}TaskDProgWrap`, `${prefix}TaskFProgWrap`
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    setTaskBadge(`${prefix}Task1Badge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}Task2Badge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}Task3Badge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}TaskABadge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}TaskBBadge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}TaskDBadge`, 'untested', 'Untested');
    setTaskBadge(`${prefix}TaskFBadge`, 'untested', 'Untested');
    if (typeof renderGpuSlotStrip === 'function') renderGpuSlotStrip();
  });
}

document.getElementById('btnClearIgpu')?.addEventListener('click', () => clearSingleGpuPanel('igpu'));
document.getElementById('btnClearDgpu')?.addEventListener('click', () => clearSingleGpuPanel('dgpu'));

document.getElementById('btnClearRam')?.addEventListener('click', () => {
  clearStressTest(['ramBench'], () => {
    sessionResults.ram = null;
    sessionResults.ramBench = 'Not Run';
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
    sessionResults.diskBench = 'Not Run';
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
    const dropVal = Number(res.dropPct || 0);
    const deltaLabel = dropVal < 0 ? `Gain +${Math.abs(dropVal)}%` : `Drop ${dropVal}%`;
    const deepData = `📊 Data: Tested ${res.testedMB}MB × 5-Pass • Avg ${res.bandwidthMBs} MB/s (Start ${res.startBandwidthMBs} → End ${res.endBandwidthMBs} MB/s, ${deltaLabel}) • Bit Errors: ${res.errors}`;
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

// --- Sustained CPU Heat Stress (30s / 60s / 120s / 5m) with kill-switch & sustained temp ---
let cpuHeatTimer = null;
let cpuProgHideTimer = null;
let cpuHeatStartMs = 0;
let cpuHeatDurSec = 0;
let cpuHeatPeakTemp = null;
let cpuHeatLatestTemp = null;
let cpuHeatLatestLoad = 0;
let cpuHeatTempSamples = [];
let cpuHeatThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };

function getThermalVerdict(peakC, label = 'Cooling', autoStopped = false) {
  if (autoStopped || (typeof peakC === 'number' && peakC >= (GpuLogic.CPU_KILL_TEMP_C || 98))) {
    const tStr = typeof peakC === 'number' ? `${peakC}°C` : '≥98°C';
    return {
      status: 'fail',
      color: '#fb7185',
      badge: '❌ Fail (-50)',
      text: `❌ FAIL — Thermal Kill-Switch triggered (${tStr} ≥ 98°C) • အပူလွန်၍ အလိုအလျောက်ရပ်ထားပါသည်`
    };
  }
  if (peakC === null) {
    return {
      status: 'pass',
      color: '#34d399',
      badge: '✅ Pass (-0)',
      text: `✅ PASS — Completed sustained load with 0 crashes (Temp sensor restricted)`
    };
  }
  if (peakC >= 95) {
    return {
      status: 'warn',
      color: '#fbbf24',
      badge: '⚠ Warn (-30)',
      text: `⚠️ WARN — Severe heat / thermal throttling: Sustained ${peakC}°C (95–97°C) • အပူလွန်နေပါတယ်`
    };
  }
  if (peakC >= 90) {
    return {
      status: 'warn',
      color: '#fbbf24',
      badge: '⚠ Warn (-15)',
      text: `⚠️ WARN — Hot under load: Sustained ${peakC}°C (90–94°C) • ဖုန်ရှင်း/Thermal Paste လဲသင့်`
    };
  }
  if (peakC >= 80) {
    return {
      status: 'pass',
      color: '#34d399',
      badge: '✅ Pass (-5)',
      text: `✅ PASS — Warm / Normal sustained ${label}: Sustained ${peakC}°C (80–89°C)`
    };
  }
  return {
    status: 'pass',
    color: '#34d399',
    badge: '✅ Pass (-0)',
    text: `✅ PASS — Excellent ${label}: Sustained ${peakC}°C stayed below 80°C • ကောင်းမွန်ပါတယ်`
  };
}

function setCpuHeatLocked(locked) {
  ['btnHeat30', 'btnHeat60', 'btnHeat120', 'btnHeat300', 'btnClearCpu'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(locked);
  });
  // Mutual exclusion with GPU Task G Combined Stress
  const activeSlot = typeof getActiveGpuPanelSlot === 'function' ? getActiveGpuPanelSlot() : 'igpu';
  ['igpu', 'dgpu'].forEach(sk => {
    const combBtn = document.getElementById(sk === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
    if (combBtn) {
      combBtn.disabled = Boolean(locked) || gpuRunning || gpuVramRunning || Boolean(gpuAuxTaskRunning) || activeSlot !== sk;
    }
  });
}

function finishCpuHeatStress(stoppedManually = false, autoStopped = false, autoStopReason = null) {
  if (cpuHeatTimer) { clearInterval(cpuHeatTimer); cpuHeatTimer = null; }
  if (cpuProgHideTimer) { clearTimeout(cpuProgHideTimer); cpuProgHideTimer = null; }
  setCpuHeatLocked(false);
  if (!gpuRunning && !gpuAuxTaskRunning) {
    try { window.flameLionAPI?.setStressActive?.(false); } catch (_) {}
  }

  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  const out = document.getElementById('cpuTask2Result');
  if (stopBtn) stopBtn.style.display = 'none';
  if (progBar) progBar.style.width = '100%';
  cpuProgHideTimer = setTimeout(() => {
    cpuProgHideTimer = null;
    if (progWrap) progWrap.style.display = 'none';
  }, 1200);

  const elapsedSec = Math.min(cpuHeatDurSec, Math.max(1, Math.round((Date.now() - cpuHeatStartMs) / 1000)));
  const safeCpuLoad = typeof cpuHeatLatestLoad === 'number' ? cpuHeatLatestLoad : 0;

  // Manual early stop before 15s (without thermal auto-stop) -> Incomplete, do NOT post fake PASS
  if (stoppedManually && !autoStopped && elapsedSec < 15) {
    const incData = `📊 Data: Stopped at ${elapsedSec}/${cpuHeatDurSec}s • Peak Temp: ${cpuHeatPeakTemp !== null ? `${cpuHeatPeakTemp}°C` : 'N/A'} • Load: ${safeCpuLoad}%`;
    if (out) out.innerHTML = `<span style="color:#94a3b8;font-weight:700">⏹ Stopped Early (Incomplete — run ≥15s)</span><br><span class="muted">${incData}</span>`;
    setTaskBadge('cpuTask2Badge', 'idle', '⏹ Incomplete');
    return;
  }

  let sustainedTempC = cpuHeatPeakTemp;
  if (cpuHeatTempSamples.length > 0) {
    const tailCount = Math.max(1, Math.ceil(cpuHeatTempSamples.length * 0.3));
    const tail = cpuHeatTempSamples.slice(-tailCount);
    sustainedTempC = Math.round(tail.reduce((a, b) => a + b, 0) / tail.length);
  }
  const evalTemp = autoStopped
    ? Math.max(typeof cpuHeatPeakTemp === 'number' ? cpuHeatPeakTemp : 98, typeof sustainedTempC === 'number' ? sustainedTempC : 98)
    : (typeof sustainedTempC === 'number' ? sustainedTempC : cpuHeatPeakTemp);

  const v = getThermalVerdict(evalTemp, 'CPU Cooling', autoStopped);
  const prefix = autoStopped
    ? `🛑 Auto-Stopped (${autoStopReason || '≥98°C'}) • `
    : (stoppedManually ? '⏹ Stopped Early • ' : '');
  const dataLine = `📊 Data: ${stoppedManually || autoStopped ? `Ran ${elapsedSec}/${cpuHeatDurSec}s` : `Duration ${cpuHeatDurSec}s`} • Peak Temp: ${cpuHeatPeakTemp !== null ? `${cpuHeatPeakTemp}°C` : 'N/A'} • Sustained (Last 30%): ${sustainedTempC !== null ? `${sustainedTempC}°C` : 'N/A'} • Load: ${safeCpuLoad}%`;
  sessionResults.cpuHeat = `${prefix}${v.text} | ${dataLine}`;
  if (out) out.innerHTML = `<span style="color:${v.color};font-weight:700">${prefix}${v.text}</span><br><span class="muted">${dataLine}</span>`;
  setTaskBadge('cpuTask2Badge', v.status, v.badge);

  const detailStr = autoStopped
    ? `Kill-Switch (${autoStopReason || `Peak ${cpuHeatPeakTemp ?? '≥98'}°C`})`
    : (cpuHeatPeakTemp !== null ? `Peak ${cpuHeatPeakTemp}°C • Sustained ${sustainedTempC ?? cpuHeatPeakTemp}°C` : 'Load OK (Temp N/A)');
  reportStressResult('cpuHeat', v.status, detailStr, Date.now(), {
    ...(typeof cpuHeatPeakTemp === 'number' ? { peakTempC: cpuHeatPeakTemp } : {}),
    ...(typeof sustainedTempC === 'number' ? { sustainedTempC } : {}),
    ...(autoStopped ? { thermalAutoStop: true } : {})
  });
}

function confirmBatterySafeForStress(taskLabel = 'Stress Test') {
  if (!currentScan?.battery?.hasBattery) return true;
  const acConnected = (latestAcConnected !== null && latestAcConnected !== undefined)
    ? latestAcConnected
    : currentScan?.battery?.acConnected;
  const battPct = (typeof latestBatteryPct === 'number' && Number.isFinite(latestBatteryPct))
    ? latestBatteryPct
    : (typeof currentScan?.battery?.percent === 'number' ? currentScan.battery.percent : null);
  const isUnplugged = acConnected === false;
  const isLowBattery = battPct !== null && battPct < 20;
  if (!isUnplugged && !isLowBattery) return true;

  const reasons = [];
  if (isUnplugged) reasons.push('AC charger is unplugged (running on battery)');
  if (isLowBattery) reasons.push(`battery charge is low (${Math.round(battPct)}% < 20%)`);
  return window.confirm(
    `⚠️ Battery Warning before starting ${taskLabel}:\n\n` +
    `• ${reasons.join('\n• ')}\n\n` +
    `Running heavy stress tests on battery or low charge (<20%) causes power throttling and risks sudden shutoff.\n\n` +
    `Plug in your AC adapter for accurate results, or click OK to continue anyway.`
  );
}

async function startHeatStress(durationSec) {
  if (gpuRunning && gpuStressMode === 'combined') {
    alert('GPU Task 7 (Combined CPU + GPU) is already running. Stop it before starting CPU Task 2.');
    return;
  }
  if (!confirmBatterySafeForStress(`CPU Task 2 (${durationSec}s Heat Stress)`)) return;
  const out = document.getElementById('cpuTask2Result');
  const stopBtn = document.getElementById('btnHeatStop');
  const progWrap = document.getElementById('cpuProgWrap');
  const progBar = document.getElementById('cpuProgBar');
  if (cpuHeatTimer) { clearInterval(cpuHeatTimer); cpuHeatTimer = null; }
  if (cpuProgHideTimer) { clearTimeout(cpuProgHideTimer); cpuProgHideTimer = null; }
  setTaskBadge('cpuTask2Badge', 'running', 'Running…');
  setCpuHeatLocked(true);
  cpuHeatPeakTemp = typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null;
  cpuHeatTempSamples = [];
  cpuHeatThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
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
    try { window.flameLionAPI?.setStressActive?.(true); } catch (_) {}
    if (stopBtn) stopBtn.style.display = 'inline-block';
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
      if (typeof cpuHeatLatestTemp === 'number' && Number.isFinite(cpuHeatLatestTemp)) {
        cpuHeatTempSamples.push(cpuHeatLatestTemp);
        if (cpuHeatPeakTemp === null || cpuHeatLatestTemp > cpuHeatPeakTemp) {
          cpuHeatPeakTemp = cpuHeatLatestTemp;
        }
      }
      const safeLoad = typeof cpuHeatLatestLoad === 'number' ? cpuHeatLatestLoad : 0;
      const tempStr = cpuHeatLatestTemp !== null
        ? `Temp: ${cpuHeatLatestTemp}°C (Peak: ${cpuHeatPeakTemp ?? cpuHeatLatestTemp}°C)`
        : 'Reading Temp...';
      out.innerHTML = `<span style="color:#10b981;font-weight:700">${spin[tick % spin.length]} ACTIVE</span> • ${elapsed}/${durationSec}s (${pct}%) • Load: ${safeLoad}% (${threads}T) • ${tempStr}`;
      pushGraphPoint(sessionGraphs.cpuHeat, {
        t: elapsed,
        temp: typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null,
        load: safeLoad
      });
      renderGraphInto('cpuTask2Graph', getCpuTask2GraphHtml('dark'));
      if (elapsed >= durationSec) {
        finishCpuHeatStress(false);
      }
    }, 1000);
  } catch (err) {
    setCpuHeatLocked(false);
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

// --- Full-Load GPU Stress & 7-Task Diagnostic Engine (v3.5.0-rev2 · Tasks A–G Deterministic Post-Run) ---
let latestGpuTemp = null;
let peakGpuTemp = null;
let peakSocTemp = null;
let latestGpuLoad = null;
let latestGpuLoadSource = null;
let latestGpuPowerW = null;
let latestCpuPowerW = null;
let latestBatteryDischargeW = null;
let latestBatteryChargeW = null;
let latestBatteryPowerW = null;
let latestBatteryPct = null;
let latestAcConnected = true;
let lastTelemetrySeq = null;
let lastBatterySeq = null;
let gpuStartMs = 0;
let gpuBenchDurationSec = 300;
let gpuStressMode = 'gpu'; // 'gpu' | 'combined'
let gpuActiveRenderer = '';
let gpuRunning = false;
let gpuVramRunning = false;
let gpuVramAbortRequested = false;
let gpuAuxTaskRunning = null; // { slotKey, taskId, abort: false } | null
let isSwitchingGpu = false;
let gpuStopRequested = false;
let gpuRunToken = 0;
let gpuPumpTimerId = null;
let gpuProgHideTimer = null;
let gpuActiveCleanup = null;
let gpuActiveIsDgpu = false;
let gpuActiveIsSoftware = false;
let gpuActiveThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
const gpuArtifactsFlagged = { igpu: false, dgpu: false };
let gpuContextLostCount = 0;
let gpuTdrSpikeCount = 0;
let gpuFrameTimesMs = [];
let gpuRunSamples = [];
let gpuAutoStoppedReason = null;

function isDiscreteGpuName(vendorOrModel, model = '') {
  return Boolean(GpuLogic.isDiscreteGpu ? GpuLogic.isDiscreteGpu(vendorOrModel, model) : false);
}

function hasDualGpu(scan) {
  return Boolean(
    GpuLogic.hasDualGpuControllers
      ? GpuLogic.hasDualGpuControllers(scan?.graphics?.controllers || [], scan?.graphics?.dgpu || [])
      : false
  );
}

function isSingleGpuDiscrete() {
  if (hasDualGpu(currentScan)) return false;
  if (gpuActiveRenderer && GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(gpuActiveRenderer)) {
    return false;
  }
  const dgpuList = currentScan?.graphics?.dgpu || [];
  if (dgpuList.length > 0) return true;
  const ctrls = currentScan?.graphics?.controllers || [];
  if (ctrls.some(c => c && isDiscreteGpuName(c.vendor, c.model))) return true;
  return Boolean(gpuActiveRenderer && isDiscreteGpuName(gpuActiveRenderer));
}

function isActiveGpuDiscrete() {
  if (!gpuActiveRenderer) gpuActiveRenderer = detectActiveWebGLRenderer();
  if (GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(gpuActiveRenderer)) return false;
  if (hasDualGpu(currentScan)) {
    return getActiveGpuPanelSlot() === 'dgpu';
  }
  return isSingleGpuDiscrete();
}

function notifyGpuStressState(active, slot = null, isDiscrete = false) {
  return fetch('/api/gpu-stress-state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: Boolean(active), slot, isDiscrete: Boolean(isDiscrete) })
  }).catch(() => {});
}

function resetGpuArtifactsFlag(slotKey) {
  const key = slotKey === 'dgpu' ? 'dgpu' : 'igpu';
  gpuArtifactsFlagged[key] = false;
  const btn = document.getElementById(key === 'dgpu' ? 'btnDgpuFlagArtifacts' : 'btnIgpuFlagArtifacts');
  if (btn) {
    btn.classList.remove('btn-flag-active');
    btn.textContent = '⚠ Screen Glitches / Lines';
  }
}

const gpuSlotStatus = { igpu: null, dgpu: null };

function detectActiveWebGLRenderer() {
  let gl = null;
  try {
    const c = document.createElement('canvas');
    gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return 'WebGL Unavailable';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'WebGL GPU';
  } catch (_) {
    return 'WebGL GPU';
  } finally {
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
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
  const tempLabelEl = document.getElementById('gpuTileTempLabel');
  const tempEl = document.getElementById('gpuTileTemp');
  const peakEl = document.getElementById('gpuTileTempPeak');
  const monitorIsDgpu = gpuRunning ? gpuActiveIsDgpu : isActiveGpuDiscrete();
  const displayTemp = monitorIsDgpu ? gpuTemp : cpuTemp;
  const displayPeak = monitorIsDgpu ? peakGpuTemp : peakSocTemp;
  const killTemp = monitorIsDgpu ? (GpuLogic.GPU_KILL_TEMP_C || 92) : (GpuLogic.CPU_KILL_TEMP_C || 98);
  const warnTemp = monitorIsDgpu ? 85 : 90;

  if (tempLabelEl) {
    tempLabelEl.textContent = monitorIsDgpu ? 'GPU Temp' : 'CPU / SoC Die Temp';
  }
  if (tempEl) {
    tempEl.textContent = typeof displayTemp === 'number' ? `${displayTemp}°C` : 'N/A';
    tempEl.className = 'gpu-tile-val' + (
      typeof displayTemp !== 'number' ? '' : displayTemp >= killTemp ? ' bad' : displayTemp >= warnTemp ? ' warn' : ' good'
    );
  }
  if (peakEl) {
    peakEl.textContent = typeof displayPeak === 'number'
      ? `Peak ${displayPeak}°C · Kill ≥${killTemp}°C`
      : `Kill-Switch ≥${killTemp}°C`;
  }
  if (!strip) return;
  if (autoStopped) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch Triggered (${autoStopped}) · Auto-Stopped`;
  } else if (monitorIsDgpu && typeof gpuTemp === 'number' && gpuTemp >= killTemp) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch (GPU ${gpuTemp}°C ≥ ${killTemp}°C) · Auto-Stop`;
  } else if (typeof cpuTemp === 'number' && cpuTemp >= (GpuLogic.CPU_KILL_TEMP_C || 98)) {
    strip.className = 'gpu-thermal-strip thermal-rose';
    strip.textContent = `Thermal Kill-Switch (${monitorIsDgpu ? 'CPU' : 'SoC'} ${cpuTemp}°C ≥ 98°C) · Auto-Stop`;
  } else if (typeof displayTemp === 'number' && displayTemp >= warnTemp) {
    strip.className = 'gpu-thermal-strip thermal-amber';
    strip.textContent = `Thermal Warning (${monitorIsDgpu ? 'GPU' : 'SoC'} ${displayTemp}°C ≥ ${warnTemp}°C) · Cooling Check Recommended`;
  } else if (typeof displayTemp === 'number') {
    strip.className = 'gpu-thermal-strip thermal-emerald';
    strip.textContent = `Thermal Guard Active · ${monitorIsDgpu ? 'GPU' : 'SoC / CPU Die'} Safe (${displayTemp}°C)`;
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
  const dgpuList = currentScan?.graphics?.dgpu || [];
  const hwCtrls = ctrls.filter(c => c && !(GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(`${c.vendor || ''} ${c.model || ''}`)));
  const dgpuCtrl = hwCtrls.find(c => isDiscreteGpuName(c.vendor, c.model));
  const igpuCtrl = hwCtrls.find(c => !isDiscreteGpuName(c.vendor, c.model));
  const fallbackActive = gpuActiveRenderer || detectActiveWebGLRenderer() || 'Integrated Graphics';
  const shortFallback = GpuLogic.formatShortRenderer ? GpuLogic.formatShortRenderer(fallbackActive) : fallbackActive;
  const igpuModel = igpuCtrl?.model || (!isDiscreteGpuName(fallbackActive) ? shortFallback : (ctrls[0]?.model || 'Integrated Graphics'));
  const dgpuModel = dgpuCtrl?.model || dgpuList[0]?.name || (isDiscreteGpuName(fallbackActive) ? shortFallback : 'Discrete GPU');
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
  const singleDiscrete = !dual && isSingleGpuDiscrete();
  const activeSlot = getActiveGpuPanelSlot();
  const activeIsDiscrete = isActiveGpuDiscrete();
  const isSw = Boolean(GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(gpuActiveRenderer));
  const shortRend = GpuLogic.formatShortRenderer ? GpuLogic.formatShortRenderer(gpuActiveRenderer) : gpuActiveRenderer;
  const { igpuModel, dgpuModel } = getDetectedGpuModels();

  if (rendererPill) {
    rendererPill.title = gpuActiveRenderer;
    if (isSw) {
      rendererPill.className = 'gpu-renderer-pill fail';
      rendererPill.textContent = `Monitoring: ⚠ Software Rasterizer Fallback · ${shortRend}`;
    } else {
      rendererPill.className = 'gpu-renderer-pill ok';
      const monBadge = activeIsDiscrete ? '🚀 dGPU' : '🔋 iGPU';
      rendererPill.textContent = `Monitoring: ${monBadge} · ${shortRend}`;
    }
  }

  // Dynamic Panel 1 title & clear button for Single-dGPU vs Single-iGPU vs Dual-GPU
  const igpuPanelLabel = document.getElementById('igpuPanelLabel');
  const btnClearIgpu = document.getElementById('btnClearIgpu');
  if (igpuPanelLabel) {
    igpuPanelLabel.textContent = (!dual && singleDiscrete) ? '🚀 Discrete GPU' : '🔋 Built-in iGPU';
  }
  if (btnClearIgpu) {
    btnClearIgpu.textContent = dual ? '🧹 Clear iGPU' : '🧹 Clear GPU';
    btnClearIgpu.title = dual ? 'Clear Built-in iGPU saved results' : 'Clear GPU saved results';
  }

  const igpuNameEl = document.getElementById('igpuModelName');
  const dgpuNameEl = document.getElementById('dgpuModelName');
  if (igpuNameEl) {
    igpuNameEl.textContent = dual
      ? igpuModel
      : (singleDiscrete ? dgpuModel : (currentScan?.graphics?.controllers?.[0]?.model || shortRend || igpuModel));
  }
  if (dgpuNameEl) dgpuNameEl.textContent = dgpuModel;

  // Dual-GPU Cap 80 subtle hint when dGPU is untested
  const dgpuCapHint = document.getElementById('dgpuCapHint');
  if (dgpuCapHint) {
    dgpuCapHint.classList.toggle('hidden', !(dual && !gpuSlotStatus.dgpu));
  }

  // Merge all Tasks A-G (including Task C VRAM) per slot so any failure reflects in slot & header pills
  const getMergedSlotSummary = (slotKey) => {
    const slotData = gpuSlotStatus[slotKey];
    const items = [];
    if (slotData?.tasks && typeof slotData.tasks === 'object') {
      Object.values(slotData.tasks).forEach(card => { if (card) items.push(card); });
    }
    if (slotData?.task1 && !slotData?.tasks?.E) items.push(slotData.task1);
    if (slotData?.task3 && !slotData?.tasks?.G) items.push(slotData.task3);
    if (slotData && !slotData.task1 && !slotData.task3 && !slotData.tasks && typeof slotData.score === 'number') {
      items.push(slotData);
    }
    const keys = GpuLogic.getSlotKeys ? GpuLogic.getSlotKeys(slotKey, dual) : null;
    if (keys) {
      const savedKeys = [keys.computeKey, keys.transferKey, keys.vramKey, keys.renderKey, keys.stressKey, keys.repeatKey, keys.combinedKey];
      for (const sk of savedKeys) {
        if (sk && savedStressResults[sk]) {
          items.push(savedStressResults[sk]);
        }
      }
    }
    if (!items.length) return null;
    return GpuLogic.mergeGpuTaskResultsList ? GpuLogic.mergeGpuTaskResultsList(items) : items[0];
  };

  const mergedIgpu = getMergedSlotSummary('igpu');
  const mergedDgpu = dual ? getMergedSlotSummary('dgpu') : null;

  // Combined GPU Score Pill
  if (combinedBadge) {
    const iScore = typeof mergedIgpu?.score === 'number' ? mergedIgpu.score : null;
    const dScore = typeof mergedDgpu?.score === 'number' ? mergedDgpu.score : null;
    const iFailed = mergedIgpu?.status === 'fail' || iScore === 0;
    const dFailed = mergedDgpu?.status === 'fail' || dScore === 0;
    if (dual && iScore !== null && dScore !== null) {
      const comb = (iFailed || dFailed) && (iScore === 0 || dScore === 0) ? 0 : Math.min(iScore, dScore);
      const cls = (iFailed || dFailed) ? 'fail' : (comb >= 80 ? 'pass' : comb >= 55 ? 'warn' : 'fail');
      combinedBadge.textContent = `GPU Health: ${comb}/100`;
      combinedBadge.className = `gpu-score-pill ${cls}`;
    } else if (dual && iScore !== null && dScore === null) {
      const comb = iFailed && iScore === 0 ? 0 : Math.min(iScore, 80);
      const cls = iFailed ? 'fail' : (comb >= 55 ? 'warn' : 'fail');
      combinedBadge.textContent = `Cap 80 · Test dGPU to lift (${comb}/100)`;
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

  const panelIgpu = document.getElementById('gpuPanelIgpu');
  const panelDgpu = document.getElementById('gpuPanelDgpu');

  const updatePanel = (panelEl, slotKey, isActive) => {
    if (!panelEl) return;
    panelEl.classList.toggle('active', isActive);
    panelEl.classList.toggle('dimmed', !isActive);

    const scorePill = document.getElementById(`${slotKey}ScorePill`);
    const slotMerged = slotKey === 'dgpu' ? mergedDgpu : mergedIgpu;
    if (scorePill) {
      if (slotMerged && typeof slotMerged.score === 'number') {
        const cls = slotMerged.status === 'fail' ? 'fail' : (slotMerged.score >= 80 ? 'pass' : slotMerged.score >= 55 ? 'warn' : 'fail');
        scorePill.textContent = `${slotMerged.score}/100`;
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
        switchWrap.innerHTML = `<button type="button" id="${btnId}" class="btn-gpu-switch" title="Save session, switch active GPU, and relaunch">⇄ Switch &amp; Relaunch</button>`;
        const swBtn = document.getElementById(btnId);
        if (swBtn) {
          swBtn.disabled = Boolean(gpuRunning || gpuVramRunning || gpuAuxTaskRunning);
          swBtn.addEventListener('click', async () => {
            if (gpuRunning || gpuVramRunning || gpuAuxTaskRunning || isSwitchingGpu) return;
            if (window.flameLionAPI?.switchGpu) {
              isSwitchingGpu = true;
              swBtn.disabled = true;
              swBtn.textContent = '⏳ Switching…';
              try {
                if (typeof saveSessionState === 'function') {
                  await saveSessionState(true, { keepalive: false, reopenTab: 'cpugpu' });
                }
                const res = await window.flameLionAPI.switchGpu(slotKey);
                if (res && res.ok === false) {
                  throw new Error(res.error || 'GPU switch failed');
                }
              } catch (err) {
                isSwitchingGpu = false;
                swBtn.disabled = false;
                swBtn.textContent = '⇄ Switch & Relaunch';
                alert('GPU switch failed: ' + (err?.message || 'Unknown error'));
              }
            } else {
              alert(`To test ${slotKey === 'dgpu' ? 'Add-on dGPU' : 'Built-in iGPU'} in browser mode, open Windows Settings → System → Display → Graphics, set your browser to ${slotKey === 'dgpu' ? 'High Performance' : 'Power Saving'}, and reload.`);
            }
          });
        }
      } else {
        switchWrap.innerHTML = '';
      }
    }

    if (!isActive) {
      setPanelControlsDisabled(panelEl, true);
    } else if (!gpuRunning && !gpuVramRunning && !gpuAuxTaskRunning) {
      setPanelControlsDisabled(panelEl, false);
      if (cpuHeatTimer) {
        const combBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
        if (combBtn) combBtn.disabled = true;
      }
    }
  };

  if (panelDgpu) {
    panelDgpu.classList.toggle('hidden', !dual);
  }
  updatePanel(panelIgpu, 'igpu', activeSlot === 'igpu');
  if (dual) {
    updatePanel(panelDgpu, 'dgpu', activeSlot === 'dgpu');
  }
  updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, gpuAutoStoppedReason);
}

// Per-GPU Panel Control Listeners (iGPU & dGPU)
let gpuCombinedDurationSec = 300;
let activeRunSlot = 'igpu';

// High-entropy deterministic 32-bit avalanche pattern for True Task 2 VRAM Check (0% DCC/CCS compressible)
function vramPatternHash(chunkIdx, texIdx, x, y) {
  let h = (Math.imul(chunkIdx + 1, 0x9E3779B1) ^ Math.imul(texIdx + 1, 0x85EBCA6B) ^ ((y << 10) | x)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return (h ^ (h >>> 16)) >>> 0;
}

function fillVramStagingBuffer(buf, chunkIdx, texIdx, inverted) {
  const invMask = inverted ? 0xFF : 0x00;
  const baseSeed = (Math.imul(chunkIdx + 1, 0x9E3779B1) ^ Math.imul(texIdx + 1, 0x85EBCA6B)) | 0;
  let idx = 0;
  for (let y = 0; y < 1024; y++) {
    const yBits = y << 10;
    for (let x = 0; x < 1024; x++) {
      let h = (baseSeed ^ (yBits | x)) | 0;
      h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
      h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
      h = (h ^ (h >>> 16)) >>> 0;
      buf[idx++] = (h & 0xFF) ^ invMask;
      buf[idx++] = ((h >>> 8) & 0xFF) ^ invMask;
      buf[idx++] = ((h >>> 16) & 0xFF) ^ invMask;
      buf[idx++] = 0xFF;
    }
  }
}

function compileAndLinkShader(gl, vsSrc, fsSrc) {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs) || 'Vertex shader compile error';
    try { gl.deleteShader(vs); } catch (_) {}
    throw new Error(`VS: ${log}`);
  }
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs) || 'Fragment shader compile error';
    try { gl.deleteShader(vs); gl.deleteShader(fs); } catch (_) {}
    throw new Error(`FS: ${log}`);
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Shader program link error';
    try { gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteProgram(prog); } catch (_) {}
    throw new Error(`Link: ${log}`);
  }
  return { prog, vs, fs };
}

const gpuSlotDurations = { igpu: 300, dgpu: 300 };
const gpuCombinedDurations = { igpu: 300, dgpu: 300 };

function renderTaskCardSafe(card) {
  if (window.FlameLionGpuTasks && typeof window.FlameLionGpuTasks.renderResultCardHtml === 'function') {
    return window.FlameLionGpuTasks.renderResultCardHtml(card);
  }
  const st = String(card?.status || 'INCOMPLETE').toUpperCase();
  const color = st === 'PASS' ? '#34d399' : st === 'WARN' ? '#fbbf24' : (st === 'FAIL' || st === 'ERROR') ? '#fb7185' : '#94a3b8';
  const sc = typeof card?.score === 'number' ? ` (${card.score}/100)` : '';
  return `<span style="color:${color};font-weight:700">${st}${sc} — ${card?.summary || ''}</span>${card?.reason ? `<br><span class="muted">${card.reason}</span>` : ''}`;
}

function setCardTaskBadge(badgeId, card) {
  const st = String(card?.status || 'INCOMPLETE').toUpperCase();
  const sc = typeof card?.score === 'number' ? ` (${card.score})` : '';
  if (st === 'PASS') setTaskBadge(badgeId, 'pass', `✅ Pass${sc}`);
  else if (st === 'WARN') setTaskBadge(badgeId, 'warn', `⚠ Warn${sc}`);
  else if (st === 'FAIL' || st === 'ERROR') setTaskBadge(badgeId, 'fail', `❌ ${st === 'ERROR' ? 'Error' : 'Fail'}${sc}`);
  else if (st === 'UNSUPPORTED') setTaskBadge(badgeId, 'idle', '⊘ Unsupported');
  else setTaskBadge(badgeId, 'idle', '⏹ Incomplete');
}

function ensureSlotStatusObj(slotKey) {
  if (!gpuSlotStatus[slotKey] || typeof gpuSlotStatus[slotKey] !== 'object') {
    gpuSlotStatus[slotKey] = { tasks: {} };
  }
  if (!gpuSlotStatus[slotKey].tasks || typeof gpuSlotStatus[slotKey].tasks !== 'object') {
    gpuSlotStatus[slotKey].tasks = {};
  }
  return gpuSlotStatus[slotKey];
}

['igpu', 'dgpu'].forEach(slotKey => {
  // Task E Duration Pills (5m / 15m / 30m)
  document.querySelectorAll(`#${slotKey}DurationGroup .gpu-pill`).forEach(btn => {
    btn.addEventListener('click', () => {
      if (gpuRunning || gpuVramRunning || gpuAuxTaskRunning || getActiveGpuPanelSlot() !== slotKey) return;
      document.querySelectorAll(`#${slotKey}DurationGroup .gpu-pill`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const dur = Number(btn.dataset.dur || 300);
      gpuSlotDurations[slotKey] = dur;
      gpuBenchDurationSec = dur;
      const hud = document.getElementById('gpuPhaseHud');
      if (hud) hud.textContent = `IDLE · 00:00 / ${formatMmSs(gpuBenchDurationSec)}`;
    });
  });

  // Task E Artifacts / Glitches Flag Button (per-slot isolated)
  const flagBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuFlagArtifacts' : 'btnIgpuFlagArtifacts');
  flagBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey) return;
    gpuArtifactsFlagged[slotKey] = !gpuArtifactsFlagged[slotKey];
    flagBtn.classList.toggle('btn-flag-active', gpuArtifactsFlagged[slotKey]);
    flagBtn.textContent = gpuArtifactsFlagged[slotKey] ? '⚠ Glitches Flagged (-70)' : '⚠ Screen Glitches / Lines';
  });

  // Task E Start / Stop Button (only stops its own mode!)
  const benchBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  benchBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey || gpuVramRunning || gpuAuxTaskRunning) return;
    if (gpuRunning) {
      if (gpuStressMode === 'gpu' && activeRunSlot === slotKey) {
        stopGpuBench(false);
      }
      return;
    }
    if (!confirmBatterySafeForStress(`GPU Task 5 (${slotKey === 'dgpu' ? 'dGPU' : 'iGPU'} Stress)`)) return;
    const activeDurPill = document.querySelector(`#${slotKey}DurationGroup .gpu-pill.active`);
    const dur = Number(activeDurPill?.dataset.dur || gpuSlotDurations[slotKey] || 300);
    gpuSlotDurations[slotKey] = dur;
    gpuBenchDurationSec = dur;
    gpuStressMode = 'gpu';
    startGpuBenchForSlot(slotKey, 'gpu');
  });

  // Task C: VRAM Capacity & Integrity — Allocate vs Verify Separation, Abortable, Deferred OOM Safe
  const vramBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuVramCheck' : 'btnIgpuVramCheck');
  vramBtn?.addEventListener('click', async () => {
    if (getActiveGpuPanelSlot() !== slotKey || gpuRunning || gpuAuxTaskRunning) return;
    if (gpuVramRunning) {
      gpuVramAbortRequested = true;
      return;
    }
    const dual = hasDualGpu(currentScan);
    const keys = GpuLogic.getSlotKeys(slotKey, dual);
    const vramKey = keys.vramKey;
    const out = document.getElementById(`${slotKey}Task2Result`);
    const badgeId = `${slotKey}Task2Badge`;
    const targetIsDiscrete = slotKey === 'dgpu' || (!dual && isSingleGpuDiscrete());
    const origVramLabel = vramBtn.textContent;

    gpuVramRunning = true;
    gpuVramAbortRequested = false;
    vramBtn.textContent = '■ STOP';
    setGpuDockLocked(true, slotKey, 'vram');
    setTaskBadge(badgeId, 'running', 'Running…');
    if (out) out.textContent = '🧩 Step 1/3 · Preparing non-compressible VRAM verification pipeline…';

    let gl = null;
    let c = null;
    let onVramContextLost = null;
    let verifyTex = null;
    let verifyFbo = null;
    let verifyQuadBuf = null;
    let verifyShader = null;
    const chunks = [];

    try {
      c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctxOpts = {
        antialias: false,
        alpha: false,
        depth: false,
        stencil: false,
        powerPreference: targetIsDiscrete ? 'high-performance' : 'low-power'
      };
      let isWebGL2 = true;
      gl = c.getContext('webgl2', ctxOpts);
      if (!gl) {
        isWebGL2 = false;
        gl = c.getContext('webgl', ctxOpts) || c.getContext('experimental-webgl', ctxOpts);
      }
      if (!gl) {
        const card = GpuLogic.analyzeTaskC ? GpuLogic.analyzeTaskC({ supported: false }) : { taskId: 'C', status: 'UNSUPPORTED', score: null, summary: 'WebGL unavailable for VRAM check' };
        if (out) out.innerHTML = renderTaskCardSafe(card);
        setCardTaskBadge(badgeId, card);
        return;
      }

      let contextLost = false;
      onVramContextLost = (e) => {
        e.preventDefault();
        contextLost = true;
      };
      c.addEventListener('webglcontextlost', onVramContextLost);

      // Software Rasterizer Guard
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const vramRenderer = (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '';
      const softwareRenderer = Boolean(GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(vramRenderer));
      if (softwareRenderer) {
        const card = GpuLogic.analyzeTaskC({ supported: true, aborted: false, softwareRenderer: true });
        if (out) out.innerHTML = renderTaskCardSafe(card);
        setCardTaskBadge(badgeId, card);
        ensureSlotStatusObj(slotKey).tasks.C = card;
        renderGpuSlotStrip();
        await reportStressResult(vramKey, 'fail', card.summary, Date.now(), {
          score: card.score,
          cap: card.cap ?? 25,
          deductions: card.deductions,
          flags: card.flags
        });
        return;
      }

      // Dynamic sizing (Golden Rule: 25% of dGPU VRAM [64..1024MB] or 5% of iGPU sharedVramGB [64..512MB])
      const controllers = currentScan?.graphics?.controllers || [];
      const dgpuList = currentScan?.graphics?.dgpu || [];
      const chunkMB = 32;
      const texturesPerChunk = 8;
      let detectedVramMB = 0;
      let targetMB = 64;
      if (targetIsDiscrete) {
        const d0 = dgpuList[0] || controllers.find(ctrl => isDiscreteGpuName(ctrl.vendor, ctrl.model));
        detectedVramMB = Number(d0?.vramMB || 0);
        if (detectedVramMB > 128) {
          targetMB = Math.max(64, Math.min(1024, Math.round((detectedVramMB * 0.25) / chunkMB) * chunkMB || 64));
        }
      } else {
        const ig = controllers.find(ctrl => ctrl && !isDiscreteGpuName(ctrl.vendor, ctrl.model)) || controllers[0];
        const sharedVramGB = Number(ig?.sharedVramGB || 0);
        const igVramMB = Number(ig?.vramMB || 0);
        if (sharedVramGB > 0) {
          detectedVramMB = Math.round(sharedVramGB * 1024);
          targetMB = Math.max(64, Math.min(512, Math.round((detectedVramMB * 0.05) / chunkMB) * chunkMB || 64));
        } else if (igVramMB > 128) {
          detectedVramMB = igVramMB;
          targetMB = Math.max(64, Math.min(512, Math.round((igVramMB * 0.25) / chunkMB) * chunkMB || 64));
        }
      }
      const targetChunks = Math.max(2, Math.floor(targetMB / chunkMB));

      gl.disable(gl.BLEND);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

      const internalFmt = isWebGL2 ? gl.RGBA8 : gl.RGBA;

      verifyTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, verifyTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      verifyFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, verifyFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, verifyTex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Verification FBO incomplete');
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);

      const verifyVs = isWebGL2
        ? `#version 300 es
           in vec2 aPos;
           void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`
        : `attribute vec2 aPos;
           void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
      const verifyFs = isWebGL2
        ? `#version 300 es
           precision highp float;
           uniform sampler2D uTex;
           out vec4 fragColor;
           void main() {
             ivec2 p = ivec2(floor(gl_FragCoord.xy));
             int qx = p.x >= 32 ? 1 : 0;
             int qy = p.y >= 32 ? 1 : 0;
             int lx = p.x - qx * 32;
             int ly = p.y - qy * 32;
             int srcX = qx * 512 + lx * 16;
             int srcY = qy * 512 + ly * 16;
             fragColor = texelFetch(uTex, ivec2(srcX, srcY), 0);
           }`
        : `precision highp float;
           uniform sampler2D uTex;
           void main() {
             vec2 p = floor(gl_FragCoord.xy);
             float qx = step(32.0, p.x);
             float qy = step(32.0, p.y);
             float lx = p.x - qx * 32.0;
             float ly = p.y - qy * 32.0;
             float srcX = qx * 512.0 + lx * 16.0;
             float srcY = qy * 512.0 + ly * 16.0;
             gl_FragColor = texture2D(uTex, vec2((srcX + 0.5) / 1024.0, (srcY + 0.5) / 1024.0));
           }`;
      verifyShader = compileAndLinkShader(gl, verifyVs, verifyFs);
      gl.useProgram(verifyShader.prog);
      verifyQuadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, verifyQuadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const posLoc = gl.getAttribLocation(verifyShader.prog, 'aPos');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      const uVerifyTex = gl.getUniformLocation(verifyShader.prog, 'uTex');
      gl.uniform1i(uVerifyTex, 0);

      while (gl.getError() !== gl.NO_ERROR) {}

      const stagingBuf = new Uint8Array(1024 * 1024 * 4);
      const readBuf = new Uint8Array(64 * 64 * 4);
      const yieldTick = () => new Promise(resolve => setTimeout(resolve, 0));

      let allocatedChunks = 0;
      let oomReached = false;
      let deferredOomInVerify = false;
      let fatalErrors = 0;
      let readbackMismatches = 0;

      // STEP 1 (Allocate Phase): Async simultaneous upload with partial-chunk OOM rollback & error drain
      for (let ch = 0; ch < targetChunks; ch++) {
        if (out) out.textContent = `🧩 Step 1/3 · Uploading high-entropy VRAM chunk ${ch + 1}/${targetChunks} (${(ch + 1) * chunkMB}/${targetMB} MB)…`;
        await yieldTick();
        if (gpuVramAbortRequested) break;
        if (contextLost || gl.isContextLost()) {
          contextLost = true;
          break;
        }
        const chunkTextures = [];
        let chunkOk = true;
        for (let j = 0; j < texturesPerChunk; j++) {
          if (j > 0) {
            await yieldTick();
            if (gpuVramAbortRequested) { chunkOk = false; break; }
            if (contextLost || gl.isContextLost()) { contextLost = true; chunkOk = false; break; }
          }
          fillVramStagingBuffer(stagingBuf, ch, j, false);
          const tex = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, 1024, 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, stagingBuf);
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
          chunkTextures.push({ tex, chunkIdx: ch, texIdx: j });
        }
        if (!chunkOk) {
          chunkTextures.forEach(item => { try { gl.deleteTexture(item.tex); } catch (_) {} });
          while (gl.getError() !== gl.NO_ERROR) {}
          break;
        }
        chunks.push(chunkTextures);
        allocatedChunks++;
      }

      const verifyTextureReadback = (item, inverted) => {
        if (contextLost || gl.isContextLost()) {
          contextLost = true;
          return 'lost';
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, verifyFbo);
        gl.viewport(0, 0, 64, 64);
        gl.useProgram(verifyShader.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, item.tex);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        if (gl.isContextLost()) {
          contextLost = true;
          return 'lost';
        }
        const err = gl.getError();
        if (err === gl.OUT_OF_MEMORY) {
          deferredOomInVerify = true;
          oomReached = true;
          while (gl.getError() !== gl.NO_ERROR) {}
          return 'oom';
        } else if (err !== gl.NO_ERROR) {
          fatalErrors++;
          return 'err';
        }

        const invMask = inverted ? 0xFF : 0x00;
        let off = 0;
        for (let py = 0; py < 64; py++) {
          const qy = py >= 32 ? 1 : 0;
          const srcY = qy * 512 + (py - qy * 32) * 16;
          for (let px = 0; px < 64; px++) {
            const qx = px >= 32 ? 1 : 0;
            const srcX = qx * 512 + (px - qx * 32) * 16;
            const h = vramPatternHash(item.chunkIdx, item.texIdx, srcX, srcY);
            const expR = (h & 0xFF) ^ invMask;
            const expG = ((h >>> 8) & 0xFF) ^ invMask;
            const expB = ((h >>> 16) & 0xFF) ^ invMask;
            if (readBuf[off] !== expR || readBuf[off + 1] !== expG || readBuf[off + 2] !== expB || readBuf[off + 3] !== 0xFF) {
              readbackMismatches++;
            }
            off += 4;
          }
        }
        return 'ok';
      };

      // STEP 2 (Verify Phase): Residency draw + FBO readPixels byte verification
      if (!gpuVramAbortRequested && !contextLost && allocatedChunks > 0) {
        let hitDeferredOom = false;
        for (let ch = 0; ch < chunks.length; ch++) {
          if (out) out.textContent = `🧩 Step 2/3 · Verifying bit-exact FBO readback (${ch + 1}/${chunks.length} chunks)…`;
          await yieldTick();
          if (gpuVramAbortRequested) break;
          if (contextLost || gl.isContextLost()) { contextLost = true; break; }
          for (const item of chunks[ch]) {
            await yieldTick();
            if (gpuVramAbortRequested) break;
            const st = verifyTextureReadback(item, false);
            if (st === 'oom') { hitDeferredOom = true; break; }
            if (contextLost || readbackMismatches > 100) break;
          }
          if (hitDeferredOom || gpuVramAbortRequested || contextLost || readbackMismatches > 100) break;
        }
      }

      // STEP 3 (Inverted-Bit Verify): Overwrite up to 4 representative chunks; stop cleanly on OOM
      if (!gpuVramAbortRequested && !contextLost && !deferredOomInVerify && allocatedChunks > 0 && readbackMismatches === 0) {
        const repSet = new Set([
          0,
          Math.floor((allocatedChunks - 1) / 3),
          Math.floor(((allocatedChunks - 1) * 2) / 3),
          allocatedChunks - 1
        ]);
        const repIndices = Array.from(repSet).filter(idx => idx >= 0 && idx < chunks.length);
        let hitStep3Oom = false;
        for (let r = 0; r < repIndices.length; r++) {
          const chIdx = repIndices[r];
          if (out) out.textContent = `🧩 Step 3/3 · Verifying inverted bit-flip pass (${r + 1}/${repIndices.length} chunks)…`;
          await yieldTick();
          if (gpuVramAbortRequested) break;
          if (contextLost || gl.isContextLost()) { contextLost = true; break; }
          for (const item of chunks[chIdx]) {
            await yieldTick();
            if (gpuVramAbortRequested) break;
            if (contextLost || gl.isContextLost()) { contextLost = true; break; }
            fillVramStagingBuffer(stagingBuf, item.chunkIdx, item.texIdx, true);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, item.tex);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1024, gl.RGBA, gl.UNSIGNED_BYTE, stagingBuf);
            const err = gl.getError();
            gl.bindTexture(gl.TEXTURE_2D, null);
            if (err === gl.OUT_OF_MEMORY) {
              deferredOomInVerify = true;
              oomReached = true;
              while (gl.getError() !== gl.NO_ERROR) {}
              hitStep3Oom = true;
              break;
            } else if (err !== gl.NO_ERROR) {
              fatalErrors++;
              continue;
            }
            const st = verifyTextureReadback(item, true);
            if (st === 'oom') { hitStep3Oom = true; break; }
            if (contextLost || readbackMismatches > 100) break;
          }
          if (hitStep3Oom || gpuVramAbortRequested || contextLost || readbackMismatches > 100) break;
        }
      }

      const card = GpuLogic.analyzeTaskC({
        supported: true,
        aborted: gpuVramAbortRequested,
        softwareRenderer: false,
        allocatedChunks,
        targetChunks,
        chunkMB,
        detectedVramMB,
        targetMB,
        readbackMismatches,
        fatalErrors,
        oomReached,
        deferredOomInVerify,
        contextLost
      });

      if (out) out.innerHTML = renderTaskCardSafe(card);
      setCardTaskBadge(badgeId, card);

      // Do NOT post result when aborted (INCOMPLETE)
      if (!gpuVramAbortRequested && card.status !== 'INCOMPLETE' && card.status !== 'UNSUPPORTED') {
        ensureSlotStatusObj(slotKey).tasks.C = card;
        renderGpuSlotStrip();
        const normStatus = (card.status === 'ERROR' || card.status === 'FAIL') ? 'fail' : card.status === 'WARN' ? 'warn' : 'pass';
        await reportStressResult(vramKey, normStatus, card.summary, Date.now(), {
          ...(typeof card.score === 'number' ? { score: card.score } : {}),
          ...(typeof card.cap === 'number' ? { cap: card.cap } : {}),
          ...(Array.isArray(card.deductions) ? { deductions: card.deductions } : {}),
          ...(card.flags && Object.keys(card.flags).length ? { flags: card.flags } : {})
        });
      }
    } catch (err) {
      if (!gpuVramAbortRequested) {
        if (out) out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — VRAM Check Error: ${err.message}</span>`;
        setTaskBadge(badgeId, 'fail', '❌ Fail (-70)');
        await reportStressResult(vramKey, 'fail', `VRAM Error: ${err.message}`, Date.now(), { cap: 20, flags: { vramFail: true } });
      }
    } finally {
      try {
        chunks.forEach(arr => arr.forEach(item => { try { gl?.deleteTexture(item.tex); } catch (_) {} }));
        if (verifyTex) gl?.deleteTexture(verifyTex);
        if (verifyFbo) gl?.deleteFramebuffer(verifyFbo);
        if (verifyQuadBuf) gl?.deleteBuffer(verifyQuadBuf);
        if (verifyShader) {
          gl?.deleteProgram(verifyShader.prog);
          gl?.deleteShader(verifyShader.vs);
          gl?.deleteShader(verifyShader.fs);
        }
        if (c && onVramContextLost) c.removeEventListener('webglcontextlost', onVramContextLost);
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch (_) {}
      gpuVramRunning = false;
      gpuVramAbortRequested = false;
      vramBtn.textContent = origVramLabel;
      setGpuDockLocked(false, slotKey, 'vram');
    }
  });

  // Tasks A, B, D, F — Single-Concern GPU Diagnostic Runners (via window.FlameLionGpuTasks)
  const auxTaskSpecs = [
    { taskId: 'A', btnId: slotKey === 'dgpu' ? 'btnDgpuTaskA' : 'btnIgpuTaskA', keyProp: 'computeKey', mode: 'taskA', run: (opts) => window.FlameLionGpuTasks?.runTaskACompute?.(opts) },
    { taskId: 'B', btnId: slotKey === 'dgpu' ? 'btnDgpuTaskB' : 'btnIgpuTaskB', keyProp: 'transferKey', mode: 'taskB', run: (opts) => window.FlameLionGpuTasks?.runTaskBTransfer?.(opts) },
    { taskId: 'D', btnId: slotKey === 'dgpu' ? 'btnDgpuTaskD' : 'btnIgpuTaskD', keyProp: 'renderKey', mode: 'taskD', run: (opts) => window.FlameLionGpuTasks?.runTaskDRender?.(opts) },
    { taskId: 'F', btnId: slotKey === 'dgpu' ? 'btnDgpuTaskF' : 'btnIgpuTaskF', keyProp: 'repeatKey', mode: 'taskF', run: (opts) => window.FlameLionGpuTasks?.runTaskFRepeated?.(opts) }
  ];

  auxTaskSpecs.forEach(spec => {
    const btn = document.getElementById(spec.btnId);
    btn?.addEventListener('click', async () => {
      if (getActiveGpuPanelSlot() !== slotKey || gpuRunning || gpuVramRunning) return;
      if (gpuAuxTaskRunning) {
        if (gpuAuxTaskRunning.slotKey === slotKey && gpuAuxTaskRunning.taskId === spec.taskId) {
          gpuAuxTaskRunning.abort = true;
        }
        return;
      }
      if (!window.FlameLionGpuTasks) {
        alert('GPU task runner module (gpu-tasks.js) is not loaded.');
        return;
      }
      const dual = hasDualGpu(currentScan);
      const keys = GpuLogic.getSlotKeys(slotKey, dual);
      const isDgpu = slotKey === 'dgpu' || (!dual && isSingleGpuDiscrete());
      const out = document.getElementById(`${slotKey}Task${spec.taskId}Result`);
      const badgeId = `${slotKey}Task${spec.taskId}Badge`;
      const progWrap = document.getElementById(`${slotKey}Task${spec.taskId}ProgWrap`);
      const progBar = document.getElementById(`${slotKey}Task${spec.taskId}ProgBar`);
      const origLabel = btn.textContent;

      gpuAuxTaskRunning = {
        slotKey,
        taskId: spec.taskId,
        isDgpu,
        abort: false,
        thermalState: { gpuHighTicks: 0, cpuHighTicks: 0 },
        thermalStop: null
      };
      btn.textContent = '■ STOP';
      setGpuDockLocked(true, slotKey, spec.mode);
      setTaskBadge(badgeId, 'running', 'Running…');
      if (progWrap) progWrap.style.display = 'block';
      if (progBar) progBar.style.width = '2%';
      if (out) out.textContent = `⏳ Running Task ${spec.taskId}…`;

      notifyGpuStressState(true, slotKey, isDgpu);
      try { window.flameLionAPI?.setStressActive?.(true); } catch (_) {}

      try {
        const card = await spec.run({
          isDgpu,
          shouldAbort: () => Boolean(!gpuAuxTaskRunning || gpuAuxTaskRunning.abort),
          shouldThermalStop: () => (gpuAuxTaskRunning && gpuAuxTaskRunning.thermalStop) || false,
          onProgress: (arg1, arg2) => {
            const pct = (arg1 && typeof arg1 === 'object') ? arg1.pct : arg1;
            const msg = (arg1 && typeof arg1 === 'object') ? (arg1.text || arg1.msg) : arg2;
            if (progBar && typeof pct === 'number' && Number.isFinite(pct)) {
              progBar.style.width = `${Math.max(2, Math.min(100, Math.round(pct)))}%`;
            }
            if (out && msg) out.textContent = msg;
          },
          getTemps: () => ({ gpuTemp: latestGpuTemp, cpuTemp: cpuHeatLatestTemp })
        });
        if (card) {
          if (out) out.innerHTML = renderTaskCardSafe(card);
          setCardTaskBadge(badgeId, card);
          const st = String(card.status || '').toUpperCase();
          if (st === 'PASS' || st === 'WARN' || st === 'FAIL' || st === 'ERROR') {
            ensureSlotStatusObj(slotKey).tasks[spec.taskId] = card;
            renderGpuSlotStrip();
            const normStatus = (st === 'ERROR' || st === 'FAIL') ? 'fail' : st === 'WARN' ? 'warn' : 'pass';
            const backendKey = keys[spec.keyProp];
            if (backendKey) {
              await reportStressResult(backendKey, normStatus, card.summary, Date.now(), {
                ...(typeof card.score === 'number' ? { score: card.score } : {}),
                ...(typeof card.cap === 'number' ? { cap: card.cap } : {}),
                ...(Array.isArray(card.deductions) ? { deductions: card.deductions } : {}),
                ...(card.flags && Object.keys(card.flags).length ? { flags: card.flags } : {})
              });
            }
          }
        }
      } catch (err) {
        if (out) out.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ ERROR — Task ${spec.taskId} failed: ${err?.message || err}</span>`;
        setTaskBadge(badgeId, 'fail', '❌ Error');
      } finally {
        gpuAuxTaskRunning = null;
        btn.textContent = origLabel;
        if (progWrap) setTimeout(() => { if (!gpuAuxTaskRunning) progWrap.style.display = 'none'; }, 1000);
        setGpuDockLocked(false, slotKey, spec.mode);
        if (!gpuRunning) {
          notifyGpuStressState(false, null, false);
          if (!cpuHeatTimer) {
            try { window.flameLionAPI?.setStressActive?.(false); } catch (_) {}
          }
        }
      }
    });
  });

  // Task G: Combined CPU + GPU Duration Pills (5m / 15m / 30m)
  document.querySelectorAll(`#${slotKey}CombinedDurGroup .gpu-pill`).forEach(btn => {
    btn.addEventListener('click', () => {
      if (gpuRunning || gpuVramRunning || gpuAuxTaskRunning || getActiveGpuPanelSlot() !== slotKey) return;
      document.querySelectorAll(`#${slotKey}CombinedDurGroup .gpu-pill`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const dur = Number(btn.dataset.cdur || 300);
      gpuCombinedDurations[slotKey] = dur;
      gpuCombinedDurationSec = dur;
    });
  });

  // Task G: Combined CPU + GPU Start/Stop Button (only stops its own mode!)
  const combBtn = document.getElementById(slotKey === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  combBtn?.addEventListener('click', () => {
    if (getActiveGpuPanelSlot() !== slotKey || gpuVramRunning || gpuAuxTaskRunning) return;
    if (gpuRunning) {
      if (gpuStressMode === 'combined' && activeRunSlot === slotKey) {
        stopGpuBench(false);
      }
      return;
    }
    if (cpuHeatTimer) {
      alert('CPU Task 2 is currently running. Stop it before starting Combined CPU + GPU stress.');
      return;
    }
    if (!confirmBatterySafeForStress(`GPU Task 7 (${slotKey === 'dgpu' ? 'dGPU' : 'iGPU'} Combined CPU + GPU Stress)`)) return;
    const activeDurPill = document.querySelector(`#${slotKey}CombinedDurGroup .gpu-pill.active`);
    const dur = Number(activeDurPill?.dataset.cdur || gpuCombinedDurations[slotKey] || 300);
    gpuCombinedDurations[slotKey] = dur;
    gpuCombinedDurationSec = dur;
    gpuStressMode = 'combined';
    gpuBenchDurationSec = gpuCombinedDurationSec;
    startGpuBenchForSlot(slotKey, 'combined');
  });
});

function renderGpuBreakdownStrip(result, targetId = 'gpuScoreBreakdown') {
  const el = document.getElementById(targetId);
  if (!el) return;
  el.classList.remove('hidden');
  const chips = [
    `<span class="gpu-chip">Start 100</span>`,
    ...(result.deductions || []).map(d => `<span class="gpu-chip deduct">-${d.points} ${d.label}</span>`),
    ...(result.cap !== null && result.cap !== undefined ? [`<span class="gpu-chip cap">Cap ${result.cap}</span>`] : []),
    `<span class="gpu-chip final">Final: ${result.score}/100</span>`
  ];
  el.innerHTML = chips.join(' → ');
}

function setGpuDockLocked(locked, slotKey = activeRunSlot, mode = gpuStressMode) {
  const prefix = slotKey === 'dgpu' ? 'dgpu' : 'igpu';
  const capPrefix = prefix === 'dgpu' ? 'Dgpu' : 'Igpu';
  const isActivePanel = getActiveGpuPanelSlot() === prefix;
  document.querySelectorAll(`#${prefix}DurationGroup .gpu-pill, #${prefix}CombinedDurGroup .gpu-pill`).forEach(b => {
    b.disabled = Boolean(locked) || !isActivePanel;
  });

  const btnMap = {
    taskA: document.getElementById(`btn${capPrefix}TaskA`),
    taskB: document.getElementById(`btn${capPrefix}TaskB`),
    vram: document.getElementById(`btn${capPrefix}VramCheck`),
    taskD: document.getElementById(`btn${capPrefix}TaskD`),
    gpu: document.getElementById(`btn${capPrefix}Bench`),
    taskF: document.getElementById(`btn${capPrefix}TaskF`),
    combined: document.getElementById(`btn${capPrefix}CombinedStress`)
  };

  if (locked) {
    Object.entries(btnMap).forEach(([k, btn]) => {
      if (btn) btn.disabled = (k !== mode);
    });
  } else {
    Object.entries(btnMap).forEach(([k, btn]) => {
      if (!btn) return;
      btn.disabled = !isActivePanel || (k === 'combined' && Boolean(cpuHeatTimer));
    });
  }

  // Lock Clear & Switch buttons during any active GPU operation
  ['btnClearIgpu', 'btnClearDgpu', 'btnSwitchToDgpu', 'btnSwitchToIgpu'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(locked);
  });

  // Mutual exclusion between GPU Task G Combined Stress and CPU Task 2
  if (mode === 'combined' || !locked) {
    ['btnHeat30', 'btnHeat60', 'btnHeat120', 'btnHeat300', 'btnClearCpu'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = Boolean((locked && mode === 'combined') || cpuHeatTimer);
    });
  }
}

function getGpuProgressElements(panelSlot, isCombined) {
  return {
    progWrap: document.getElementById(isCombined ? `${panelSlot}Task3ProgWrap` : `${panelSlot}ProgWrap`),
    progBar: document.getElementById(isCombined ? `${panelSlot}Task3ProgBar` : `${panelSlot}ProgBar`)
  };
}

function stopGpuBench(completedNaturally = false, autoStopReason = null, isThermalKillSwitch = false, killSource = null, abortSilent = false) {
  if (!gpuRunning && !gpuAnimId && !gpuPumpTimerId) return;
  gpuRunToken++;
  gpuRunning = false;
  gpuStopRequested = true;
  if (gpuAnimId) {
    cancelAnimationFrame(gpuAnimId);
    gpuAnimId = null;
  }
  if (gpuPumpTimerId) {
    clearTimeout(gpuPumpTimerId);
    gpuPumpTimerId = null;
  }
  if (gpuProgHideTimer) {
    clearTimeout(gpuProgHideTimer);
    gpuProgHideTimer = null;
  }
  if (abortSilent && typeof _sessionSaveTimer !== 'undefined' && _sessionSaveTimer) {
    clearTimeout(_sessionSaveTimer);
    _sessionSaveTimer = null;
  }
  if (typeof gpuActiveCleanup === 'function') {
    const fn = gpuActiveCleanup;
    gpuActiveCleanup = null;
    try { fn(); } catch (_) {}
  }

  const isCombinedRun = gpuStressMode === 'combined';
  if (isCombinedRun) {
    fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
  }
  notifyGpuStressState(false, null, false);
  if (!cpuHeatTimer && !gpuAuxTaskRunning) {
    try { window.flameLionAPI?.setStressActive?.(false); } catch (_) {}
  }

  const panelSlot = activeRunSlot === 'dgpu' ? 'dgpu' : 'igpu';
  const dual = hasDualGpu(currentScan);
  const keys = GpuLogic.getSlotKeys(panelSlot, dual);
  const isDgpu = gpuActiveIsDgpu;
  setGpuDockLocked(false, panelSlot, isCombinedRun ? 'combined' : 'gpu');

  const benchBtn = document.getElementById(panelSlot === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  const combBtn = document.getElementById(panelSlot === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  const { progWrap, progBar } = getGpuProgressElements(panelSlot, isCombinedRun);
  const fpsOut = document.getElementById(isCombinedRun ? `${panelSlot}Task3Result` : `${panelSlot}Task1Result`);
  const activeBadgeId = isCombinedRun ? `${panelSlot}Task3Badge` : `${panelSlot}Task1Badge`;
  const phaseHud = document.getElementById('gpuPhaseHud');

  if (benchBtn) {
    benchBtn.textContent = '🔥 Start GPU Stress';
    benchBtn.classList.remove('btn-stop-rose');
  }
  if (combBtn) {
    combBtn.textContent = '⚡ Run Combined CPU + GPU';
    combBtn.classList.remove('btn-stop-rose');
  }

  const restoreTaskMode = () => {
    if (isCombinedRun) {
      gpuStressMode = 'gpu';
      const activeDurPill = document.querySelector(`#${panelSlot}DurationGroup .gpu-pill.active`);
      if (activeDurPill) gpuBenchDurationSec = Number(activeDurPill.dataset.dur || gpuSlotDurations[panelSlot] || 300);
    }
  };

  if (abortSilent) {
    gpuFrameTimesMs = [];
    gpuRunSamples = [];
    if (progWrap) progWrap.style.display = 'none';
    if (phaseHud) phaseHud.textContent = `IDLE · 00:00 / ${formatMmSs(gpuBenchDurationSec)}`;
    restoreTaskMode();
    return;
  }

  if (progBar) progBar.style.width = completedNaturally ? '100%' : progBar.style.width;
  gpuProgHideTimer = setTimeout(() => {
    gpuProgHideTimer = null;
    if (progWrap) progWrap.style.display = 'none';
  }, 1200);

  if (isThermalKillSwitch && autoStopReason) {
    gpuAutoStoppedReason = autoStopReason;
    updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, autoStopReason);
  }
  if (phaseHud) {
    phaseHud.textContent = autoStopReason ? 'AUTO-STOPPED' : (completedNaturally ? 'COMPLETED' : 'STOPPED');
  }

  const elapsedSec = Math.max(0, (performance.now() - gpuStartMs) / 1000);
  const samplesCopy = gpuRunSamples.slice();
  gpuFrameTimesMs = [];
  gpuRunSamples = [];

  const slotArtifacts = Boolean(gpuArtifactsFlagged[panelSlot]);
  const manualStop = !completedNaturally && !isThermalKillSwitch && gpuContextLostCount === 0 && !autoStopReason;

  const analyzeInput = {
    supported: true,
    manualStop,
    autoStopped: Boolean(isThermalKillSwitch),
    autoStopReason: autoStopReason || null,
    killSource: killSource || null,
    contextLost: gpuContextLostCount,
    softwareRenderer: gpuActiveIsSoftware,
    artifactsFlagged: slotArtifacts,
    isDgpu,
    durationPresetSec: gpuBenchDurationSec,
    elapsedSec,
    samples: samplesCopy
  };

  const card = isCombinedRun
    ? GpuLogic.analyzeTaskG({
        ...analyzeInput,
        gpuOnlyMedianFps: gpuSlotStatus[panelSlot]?.task1?.medianFps
          ?? gpuSlotStatus[panelSlot]?.tasks?.E?.metrics?.medianFps
          ?? null,
        acDrainDetected: acDrainReported,
        acDrainDetail: savedStressResults.acDrain?.detail || null,
        acBatteryDropPct: (typeof acStressStartBatPct === 'number' && typeof latestBatteryPct === 'number')
          ? Math.max(0, acStressStartBatPct - latestBatteryPct)
          : 0,
        maxBatteryDischargeOnAcW: samplesCopy.reduce((m, s) => (
          s.acConnected && typeof s.batteryDischargeW === 'number'
            ? (m === null ? s.batteryDischargeW : Math.max(m, s.batteryDischargeW))
            : m
        ), null)
      })
    : GpuLogic.analyzeTaskE(analyzeInput);

  // Route CPU thermal kill-switch on dGPU Task G to cpuHeat without overwriting a worse CPU fault
  if (card.flags?.cpuThermalStop && isDgpu) {
    const existingCpu = savedStressResults.cpuHeat;
    const cpuHasWorse = Boolean(existingCpu?.thermalShutdown || existingCpu?.wheaError || existingCpu?.crash);
    if (!cpuHasWorse) {
      const cpuPeak = typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null;
      reportStressResult('cpuHeat', 'fail', `CPU Thermal Kill-Switch (${autoStopReason || '≥98°C'})`, Date.now(), {
        ...(cpuPeak !== null ? { peakTempC: cpuPeak, sustainedTempC: cpuPeak } : {}),
        thermalAutoStop: true,
        killSource: 'cpu'
      });
    }
  }

  // Render Unified Result Card
  if (fpsOut) {
    let html = renderTaskCardSafe(card);
    if (card.flags?.cpuThermalStop && isDgpu) {
      html += `<div class="muted" style="margin-top:4px;color:#fbbf24;">⚠ Stopped early by CPU ≥98°C Kill-Switch (routed to CPU score; dGPU remained safe)</div>`;
    }
    fpsOut.innerHTML = html;
  }
  setCardTaskBadge(activeBadgeId, card);

  // INCOMPLETE / UNSUPPORTED: do NOT post a fake PASS and do NOT overwrite prior completed results
  const cardStatus = String(card.status || 'INCOMPLETE').toUpperCase();
  if (cardStatus === 'INCOMPLETE' || cardStatus === 'UNSUPPORTED') {
    restoreTaskMode();
    renderGpuSlotStrip();
    return;
  }

  renderGpuBreakdownStrip(card, isCombinedRun ? `${panelSlot}Task3Breakdown` : `${panelSlot}Task1Breakdown`);

  const normStatus = (cardStatus === 'ERROR' || cardStatus === 'FAIL') ? 'fail' : cardStatus === 'WARN' ? 'warn' : 'pass';
  const slotPeakTemp = isDgpu
    ? (card.metrics?.peakGpuTemp ?? peakGpuTemp)
    : (card.metrics?.peakCpuTemp ?? peakSocTemp);
  const medianFps = card.metrics?.medianFps ?? null;
  const onePctLowFps = card.metrics?.onePctLowFps ?? null;
  const avgFrameMs = card.metrics?.medianFrameTimeMs ?? null;
  const targetLabel = isDgpu ? (dual ? 'Add-on dGPU' : 'Discrete GPU') : 'Built-in iGPU';

  const prevSlot = gpuSlotStatus[keys.panelSlot] || {};
  const prevTasks = (prevSlot.tasks && typeof prevSlot.tasks === 'object') ? { ...prevSlot.tasks } : {};
  prevTasks[isCombinedRun ? 'G' : 'E'] = card;

  const taskObj = {
    status: normStatus,
    score: card.score,
    cap: card.cap,
    deductions: card.deductions,
    flags: card.flags,
    peakTempC: slotPeakTemp,
    medianFps,
    avgFps: medianFps,
    avgFrameMs,
    onePctLowFps,
    detail: card.summary,
    testedAt: Date.now()
  };

  const nextTask1 = isCombinedRun ? (prevSlot.task1 || null) : taskObj;
  const nextTask3 = isCombinedRun ? taskObj : (prevSlot.task3 || null);
  const merged = GpuLogic.mergeGpuTaskResultsList(Object.values(prevTasks)) || taskObj;

  gpuSlotStatus[keys.panelSlot] = {
    status: merged.status,
    score: merged.score,
    cap: merged.cap,
    deductions: merged.deductions,
    flags: merged.flags,
    renderer: gpuActiveRenderer || targetLabel,
    peakTempC: merged.peakTempC,
    medianFps: medianFps ?? prevSlot.medianFps ?? null,
    avgFps: medianFps ?? prevSlot.avgFps ?? null,
    avgFrameMs: avgFrameMs ?? prevSlot.avgFrameMs ?? null,
    onePctLowFps: onePctLowFps ?? prevSlot.onePctLowFps ?? null,
    detail: merged.detail || card.summary,
    task1: nextTask1,
    task3: nextTask3,
    tasks: prevTasks
  };

  sessionResults[keys.sessionResultKey] = card.summary;
  renderGpuSlotStrip();
  restoreTaskMode();

  const reportKey = isCombinedRun ? keys.combinedKey : keys.stressKey;
  reportStressResult(reportKey, normStatus, card.summary, Date.now(), {
    score: card.score,
    cap: card.cap,
    deductions: card.deductions,
    peakTempC: slotPeakTemp,
    flags: card.flags
  });
}

function startGpuBenchForSlot(slotKey, mode = 'gpu') {
  if (gpuRunning) {
    stopGpuBench(false);
    return;
  }
  if (gpuVramRunning || gpuAuxTaskRunning) return;

  const runToken = ++gpuRunToken;
  activeRunSlot = slotKey === 'dgpu' ? 'dgpu' : 'igpu';
  gpuStressMode = mode === 'combined' ? 'combined' : 'gpu';
  const dual = hasDualGpu(currentScan);
  const keys = GpuLogic.getSlotKeys(activeRunSlot, dual);
  const isCombined = gpuStressMode === 'combined';
  const benchBtn = document.getElementById(activeRunSlot === 'dgpu' ? 'btnDgpuBench' : 'btnIgpuBench');
  const combBtn = document.getElementById(activeRunSlot === 'dgpu' ? 'btnDgpuCombinedStress' : 'btnIgpuCombinedStress');
  const fpsOut = document.getElementById(isCombined ? `${activeRunSlot}Task3Result` : `${activeRunSlot}Task1Result`);
  const activeBadgeId = isCombined ? `${activeRunSlot}Task3Badge` : `${activeRunSlot}Task1Badge`;
  const { progWrap, progBar } = getGpuProgressElements(activeRunSlot, isCombined);
  const phaseHud = document.getElementById('gpuPhaseHud');
  const scaleHud = document.getElementById('gpuScaleHud');
  const frameTile = document.getElementById('gpuTileFrame');
  const fpsTile = document.getElementById('gpuTileFps');
  const stabTile = document.getElementById('gpuTileStability');
  const breakdownEl = document.getElementById(isCombined ? `${activeRunSlot}Task3Breakdown` : `${activeRunSlot}Task1Breakdown`);

  if (gpuProgHideTimer) {
    clearTimeout(gpuProgHideTimer);
    gpuProgHideTimer = null;
  }

  const abortGpuInit = (errMsg, cleanupFn = null) => {
    if (typeof cleanupFn === 'function') {
      try { cleanupFn(); } catch (_) {}
    }
    gpuRunning = false;
    gpuStopRequested = false;
    gpuActiveCleanup = null;
    if (isCombined) {
      fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
      gpuStressMode = 'gpu';
    }
    notifyGpuStressState(false, null, false);
    if (!cpuHeatTimer && !gpuAuxTaskRunning) {
      try { window.flameLionAPI?.setStressActive?.(false); } catch (_) {}
    }
    setGpuDockLocked(false, activeRunSlot, isCombined ? 'combined' : 'gpu');
    if (benchBtn) {
      benchBtn.textContent = '🔥 Start GPU Stress';
      benchBtn.classList.remove('btn-stop-rose');
    }
    if (combBtn) {
      combBtn.textContent = '⚡ Run Combined CPU + GPU';
      combBtn.classList.remove('btn-stop-rose');
    }
    if (progWrap) progWrap.style.display = 'none';
    if (fpsOut) fpsOut.innerHTML = `<span style="color:#fb7185;font-weight:700">❌ FAIL — ${errMsg}</span>`;
    setTaskBadge(activeBadgeId, 'fail', '❌ Fail (Init)');
  };

  setTaskBadge(activeBadgeId, 'running', 'Running…');
  gpuRunning = true;
  gpuStopRequested = false;
  gpuContextLostCount = 0;
  gpuTdrSpikeCount = 0;
  gpuFrameTimesMs = [];
  gpuRunSamples = [];
  gpuAutoStoppedReason = null;
  peakGpuTemp = null;
  peakSocTemp = null;
  gpuActiveThermalState = { gpuHighTicks: 0, cpuHighTicks: 0 };
  gpuStartMs = performance.now();

  if (breakdownEl) {
    breakdownEl.innerHTML = '';
    breakdownEl.classList.add('hidden');
  }
  setGpuDockLocked(true, activeRunSlot, isCombined ? 'combined' : 'gpu');
  if (isCombined && combBtn) {
    combBtn.textContent = '■ STOP';
    combBtn.classList.add('btn-stop-rose');
  } else if (benchBtn) {
    benchBtn.textContent = '■ STOP';
    benchBtn.classList.add('btn-stop-rose');
  }
  if (progWrap) progWrap.style.display = 'block';
  if (progBar) progBar.style.width = '2%';

  let canvas = document.getElementById('gpuCanvas');
  if (!canvas) {
    abortGpuInit('GPU preview canvas element missing.');
    return;
  }
  if (canvas.width !== 640) canvas.width = 640;
  if (canvas.height !== 360) canvas.height = 360;

  const expectedDiscrete = activeRunSlot === 'dgpu' || (!dual && isSingleGpuDiscrete());
  const ctxOpts = {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: false,
    powerPreference: expectedDiscrete ? 'high-performance' : 'low-power'
  };

  let gl = canvas.getContext('webgl2', ctxOpts);
  let isWebGL2 = Boolean(gl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext);
  if (!gl) {
    isWebGL2 = false;
    gl = canvas.getContext('webgl', ctxOpts) || canvas.getContext('experimental-webgl', ctxOpts);
  }
  if (gl && gl.isContextLost()) {
    const freshCanvas = document.createElement('canvas');
    freshCanvas.id = 'gpuCanvas';
    freshCanvas.width = 640;
    freshCanvas.height = 360;
    freshCanvas.className = canvas.className;
    canvas.replaceWith(freshCanvas);
    canvas = freshCanvas;
    gl = canvas.getContext('webgl2', ctxOpts);
    isWebGL2 = Boolean(gl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext);
    if (!gl) {
      isWebGL2 = false;
      gl = canvas.getContext('webgl', ctxOpts) || canvas.getContext('experimental-webgl', ctxOpts);
    }
  }

  if (!gl) {
    abortGpuInit('WebGL unavailable on this system (cannot run 3D GPU stress).');
    return;
  }

  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  gpuActiveRenderer = (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'WebGL GPU';
  gpuActiveIsSoftware = Boolean(GpuLogic.isSoftwareRenderer && GpuLogic.isSoftwareRenderer(gpuActiveRenderer));
  gpuActiveIsDgpu = gpuActiveIsSoftware
    ? false
    : (activeRunSlot === 'dgpu' || (!dual && isSingleGpuDiscrete()) || isDiscreteGpuName(gpuActiveRenderer));

  notifyGpuStressState(true, activeRunSlot, gpuActiveIsDgpu);
  try { window.flameLionAPI?.setStressActive?.(true); } catch (_) {}

  if (isCombined) {
    const logicalCores = currentScan?.cpu?.cores || navigator.hardwareConcurrency || 4;
    const reserveThreads = Math.max(1, Math.min(2, Math.floor(logicalCores * 0.15)));
    fetch('/api/stress/cpu/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSec: gpuBenchDurationSec, reserveThreads })
    }).catch(() => {});
  }

  const gpuGraphElId = isCombined ? `${activeRunSlot}Task3Graph` : `${activeRunSlot}Task1Graph`;
  if (isCombined) {
    sessionGraphs[keys.graphTask3Key] = [];
    sessionGraphs.gpuCombined = [];
  } else {
    sessionGraphs[keys.graphTask1Key] = [];
  }
  renderGraphInto(gpuGraphElId, '');
  renderGpuSlotStrip();

  const commonVsSrc = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;
  const stressFsSrc = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    varying vec2 vUv;
    uniform float uTime;
    uniform vec2 uRes;
    uniform int uIterations;
    uniform sampler2D uPrevTex;

    void main() {
      vec2 uv = vUv * 2.0 - 1.0;
      uv.x *= uRes.x / max(uRes.y, 1.0);
      vec4 prev = texture2D(uPrevTex, vUv);
      vec3 p = vec3(uv * 1.6, sin(uTime * 0.6) * 0.5);
      p += (prev.rgb - 0.5) * 0.08;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 1024; i++) {
        if (i >= uIterations) break;
        p = abs(p) / max(dot(p, p), 0.15) - vec3(0.85, 0.92, 0.78);
        float a = uTime * 0.03 + float(i) * 0.015 + p.z * 0.35;
        float c = cos(a), s = sin(a);
        p.xy = mat2(c, -s, s, c) * p.xy;
        acc += vec3(p.x * p.y, p.y * p.z, p.z * p.x) * 0.002;
      }
      vec3 col = 0.5 + 0.5 * cos(uTime * 0.8 + acc * 3.0 + vec3(0.0, 1.5, 3.0));
      gl_FragColor = vec4(col, 1.0);
    }
  `;
  const blitFsSrc = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    void main() {
      gl_FragColor = texture2D(uTex, vUv);
    }
  `;

  let stressShader = null;
  let blitShader = null;
  let quadBuf = null;
  const fbos = [null, null];
  const texs = [null, null];
  const inFlight = [];
  const pendingTimerQueries = [];

  const onContextLost = (e) => {
    e.preventDefault();
    if (runToken !== gpuRunToken || !gpuRunning) return;
    gpuContextLostCount++;
    stopGpuBench(false, 'WebGL Context Lost / TDR', false, null);
  };
  canvas.addEventListener('webglcontextlost', onContextLost);

  const cleanupResources = () => {
    try { canvas.removeEventListener('webglcontextlost', onContextLost); } catch (_) {}
    while (inFlight.length > 0) {
      const item = inFlight.shift();
      try { if (isWebGL2 && item?.sync) gl.deleteSync(item.sync); } catch (_) {}
    }
    while (pendingTimerQueries.length > 0) {
      const q = pendingTimerQueries.shift();
      try { if (isWebGL2 && q) gl.deleteQuery(q); } catch (_) {}
    }
    for (let k = 0; k < 2; k++) {
      try { if (fbos[k]) gl.deleteFramebuffer(fbos[k]); } catch (_) {}
      try { if (texs[k]) gl.deleteTexture(texs[k]); } catch (_) {}
      fbos[k] = null;
      texs[k] = null;
    }
    try { if (quadBuf) gl.deleteBuffer(quadBuf); } catch (_) {}
    try {
      if (stressShader) {
        gl.deleteProgram(stressShader.prog);
        gl.deleteShader(stressShader.vs);
        gl.deleteShader(stressShader.fs);
      }
      if (blitShader) {
        gl.deleteProgram(blitShader.prog);
        gl.deleteShader(blitShader.vs);
        gl.deleteShader(blitShader.fs);
      }
    } catch (_) {}
  };

  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
  const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 2048;
  const fboW = Math.min(GpuLogic.GPU_FBO_WIDTH || 1280, maxTex, maxRb);
  const fboH = Math.min(GpuLogic.GPU_FBO_HEIGHT || 720, maxTex, maxRb);
  const internalFmt = isWebGL2 ? gl.RGBA8 : gl.RGBA;

  try {
    stressShader = compileAndLinkShader(gl, commonVsSrc, stressFsSrc);
    blitShader = compileAndLinkShader(gl, commonVsSrc, blitFsSrc);

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
    quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const seedBytes = new Uint8Array(fboW * fboH * 4);
    for (let i = 0; i < seedBytes.length; i += 4) {
      const p = i >>> 2;
      seedBytes[i] = (p * 37 + 64) & 0xFF;
      seedBytes[i + 1] = (p * 73 + 128) & 0xFF;
      seedBytes[i + 2] = (p * 113 + 192) & 0xFF;
      seedBytes[i + 3] = 255;
    }

    gl.disable(gl.BLEND);
    for (let k = 0; k < 2; k++) {
      texs[k] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texs[k]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, fboW, fboH, 0, gl.RGBA, gl.UNSIGNED_BYTE, k === 0 ? seedBytes : null);

      fbos[k] = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[k]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texs[k], 0);
      const fbStatus = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (fbStatus !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(`Offscreen FBO #${k} incomplete (0x${fbStatus.toString(16)})`);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  } catch (err) {
    abortGpuInit(`GPU shader/FBO initialization failed: ${err.message}`, cleanupResources);
    return;
  }

  gpuActiveCleanup = cleanupResources;

  const stressPosLoc = gl.getAttribLocation(stressShader.prog, 'aPos');
  const uTime = gl.getUniformLocation(stressShader.prog, 'uTime');
  const uRes = gl.getUniformLocation(stressShader.prog, 'uRes');
  const uIterations = gl.getUniformLocation(stressShader.prog, 'uIterations');
  const uPrevTex = gl.getUniformLocation(stressShader.prog, 'uPrevTex');

  const blitPosLoc = gl.getAttribLocation(blitShader.prog, 'aPos');
  const uBlitTex = gl.getUniformLocation(blitShader.prog, 'uTex');

  // Validate EXT_disjoint_timer_query_webgl2 and clear sticky GPU_DISJOINT_EXT once at init
  let timerExt = null;
  if (isWebGL2) {
    try {
      const rawExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (rawExt && typeof gl.getQuery === 'function') {
        const counterBits = gl.getQuery(rawExt.TIME_ELAPSED_EXT, rawExt.QUERY_COUNTER_BITS_EXT);
        if (typeof counterBits === 'number' && counterBits > 0) {
          gl.getParameter(rawExt.GPU_DISJOINT_EXT); // clear sticky idle P-state disjoint flag
          timerExt = rawExt;
        }
      }
    } catch (_) {
      timerExt = null;
    }
  }

  // Fixed full-load workload (NO realtime scaler / NO soak-lock controller!)
  const iterations = gpuActiveIsDgpu ? 256 : 128;
  const passes = gpuActiveIsDgpu ? 2 : 1;
  let lastSecMs = performance.now();
  let secFrames = 0;
  let secFrameMsSum = 0;
  let secFrameMsCount = 0;
  let secErrors = 0;
  let writeIdx = 1;
  let lastFinalTexIdx = null;
  let completedFrameSeq = 0;
  let lastBlittedSeq = -1;
  const shortRend = GpuLogic.formatShortRenderer ? GpuLogic.formatShortRenderer(gpuActiveRenderer) : gpuActiveRenderer;
  const tdrThresholdMs = GpuLogic.GPU_TDR_FRAME_MS || 500;

  function updateLiveStatsIfDue(now, elapsedSec) {
    const pct = Math.min(100, Math.round((elapsedSec / gpuBenchDurationSec) * 100));
    if (progBar) progBar.style.width = `${pct}%`;

    const dtSec = (now - lastSecMs) / 1000;
    if (dtSec < 1.0) return;

    const fpsVal = Math.round((secFrames / dtSec) * 10) / 10;
    const avgFrameMs = secFrameMsCount > 0
      ? Math.round((secFrameMsSum / secFrameMsCount) * 10) / 10
      : (fpsVal > 0 ? Math.round((1000 / fpsVal) * 10) / 10 : 0);

    const activeTemp = gpuActiveIsDgpu ? latestGpuTemp : cpuHeatLatestTemp;

    // Record full 1s telemetry sample for offline post-run analyzer (analyzeTaskE / analyzeTaskG)
    gpuRunSamples.push({
      timestamp: Date.now(),
      elapsedSec: Math.round(elapsedSec * 10) / 10,
      fps: fpsVal,
      frameTimeMs: avgFrameMs,
      gpuTemp: typeof latestGpuTemp === 'number' ? latestGpuTemp : null,
      cpuTemp: typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null,
      gpuClockMhz: null,
      gpuLoad: typeof latestGpuLoad === 'number' ? latestGpuLoad : null,
      cpuLoad: typeof cpuHeatLatestLoad === 'number' ? cpuHeatLatestLoad : null,
      gpuPowerW: (gpuActiveIsDgpu && typeof latestGpuPowerW === 'number') ? latestGpuPowerW : null,
      cpuPowerW: typeof latestCpuPowerW === 'number' ? latestCpuPowerW : null,
      batteryDischargeW: typeof latestBatteryDischargeW === 'number' ? latestBatteryDischargeW : null,
      batteryChargeW: typeof latestBatteryChargeW === 'number' ? latestBatteryChargeW : null,
      batteryPowerW: typeof latestBatteryPowerW === 'number' ? latestBatteryPowerW : null,
      acConnected: Boolean(latestAcConnected),
      batteryPct: typeof latestBatteryPct === 'number' ? latestBatteryPct : null,
      errors: secErrors,
      contextLost: gpuContextLostCount > 0
    });

    const phaseLabel = isCombined ? 'FULL LOAD (CPU+GPU)' : 'FULL LOAD';
    if (phaseHud) phaseHud.textContent = `${phaseLabel} · ${formatMmSs(elapsedSec)} / ${formatMmSs(gpuBenchDurationSec)}`;
    if (scaleHud) scaleHud.textContent = `Fixed FBO ${fboW}×${fboH} · ALU ${iterations}× · ${passes} pass${passes > 1 ? 'es' : ''}`;
    if (frameTile) {
      frameTile.textContent = `${avgFrameMs.toFixed(1)} ms`;
      frameTile.className = 'gpu-tile-val' + (avgFrameMs > 100 ? ' bad' : ' good');
    }
    if (fpsTile) fpsTile.textContent = `${Math.round(fpsVal)} FPS · Fixed Full Load`;
    if (stabTile) {
      stabTile.textContent = `${gpuRunSamples.length}s`;
      stabTile.className = 'gpu-tile-val';
    }
    if (fpsOut) {
      const tempNote = typeof activeTemp === 'number'
        ? ` • ${gpuActiveIsDgpu ? 'dGPU' : 'SoC'} ${activeTemp}°C`
        : '';
      fpsOut.textContent = `🔥 ${phaseLabel} (${pct}%) • ${shortRend} • ${Math.round(fpsVal)} FPS (${avgFrameMs.toFixed(1)} ms)${tempNote}`;
    }

    if (elapsedSec >= 1) {
      const pt = {
        t: Math.floor(elapsedSec),
        fps: Math.round(fpsVal),
        frameMs: avgFrameMs,
        temp: typeof activeTemp === 'number' ? activeTemp : null,
        load: typeof latestGpuLoad === 'number' ? latestGpuLoad : null,
        cpuTemp: typeof cpuHeatLatestTemp === 'number' ? cpuHeatLatestTemp : null,
        cpuLoad: typeof cpuHeatLatestLoad === 'number' ? cpuHeatLatestLoad : null,
        gpuPowerW: (gpuActiveIsDgpu && typeof latestGpuPowerW === 'number') ? latestGpuPowerW : null,
        cpuPowerW: typeof latestCpuPowerW === 'number' ? latestCpuPowerW : null,
        batteryDischargeW: typeof latestBatteryDischargeW === 'number' ? latestBatteryDischargeW : null
      };
      if (isCombined) {
        pushGraphPoint(sessionGraphs[keys.graphTask3Key], pt);
        pushGraphPoint(sessionGraphs.gpuCombined, pt);
        renderGraphInto(`${activeRunSlot}Task3Graph`, getGpuTask3GraphHtml(activeRunSlot, 'dark'));
      } else {
        pushGraphPoint(sessionGraphs[keys.graphTask1Key], pt);
        renderGraphInto(`${activeRunSlot}Task1Graph`, getGpuTaskGraphHtml(activeRunSlot, 'dark'));
      }
    }

    secFrames = 0;
    secFrameMsSum = 0;
    secFrameMsCount = 0;
    secErrors = 0;
    lastSecMs = now;
  }

  function blitLatestToCanvas() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(blitShader.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(blitPosLoc);
    gl.vertexAttribPointer(blitPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texs[lastFinalTexIdx]);
    gl.uniform1i(uBlitTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  function drawOffscreenPasses(timeSec) {
    gl.useProgram(stressShader.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(stressPosLoc);
    gl.vertexAttribPointer(stressPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, fboW, fboH);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(uPrevTex, 0);
    gl.uniform2f(uRes, fboW, fboH);
    gl.uniform1f(uTime, timeSec);
    gl.uniform1i(uIterations, iterations);
    for (let p = 0; p < passes; p++) {
      const readIdx = 1 - writeIdx;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[writeIdx]);
      gl.bindTexture(gl.TEXTURE_2D, texs[readIdx]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      lastFinalTexIdx = writeIdx;
      writeIdx = readIdx;
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  if (isWebGL2) {
    // WebGL2 Decoupled Double-Buffered gl.fenceSync Compute Pump + Deduplicated Direct rAF Blit
    const maxInFlight = 2;
    let hasValidTimer = false;
    let prevCompletedAt = 0;

    function pump() {
      if (runToken !== gpuRunToken || !gpuRunning || gpuStopRequested) return;
      if (gl.isContextLost()) {
        gpuContextLostCount++;
        stopGpuBench(false, 'WebGL Context Lost / TDR', false, null);
        return;
      }

      const now = performance.now();
      const elapsedSec = (now - gpuStartMs) / 1000;
      if (elapsedSec >= gpuBenchDurationSec) {
        stopGpuBench(true);
        return;
      }

      // 1. Drain ALL ready timer queries into drainedTimerMs[] (no overwrite or double-count!)
      const drainedTimerMs = [];
      if (timerExt && pendingTimerQueries.length > 0) {
        if (gl.getQueryParameter(pendingTimerQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
          const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
          if (disjoint) {
            while (pendingTimerQueries.length > 0) {
              try { gl.deleteQuery(pendingTimerQueries.shift()); } catch (_) {}
            }
          } else {
            while (pendingTimerQueries.length > 0 && gl.getQueryParameter(pendingTimerQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
              const q = pendingTimerQueries.shift();
              const timerNs = gl.getQueryParameter(q, gl.QUERY_RESULT);
              try { gl.deleteQuery(q); } catch (_) {}
              if (typeof timerNs === 'number' && Number.isFinite(timerNs) && timerNs > 0) {
                hasValidTimer = true;
                drainedTimerMs.push(timerNs / 1e6);
              }
            }
          }
        }
      }

      let timerSpikeThisTick = false;
      for (const qMs of drainedTimerMs) {
        secFrameMsSum += qMs;
        secFrameMsCount++;
        if (gpuFrameTimesMs.length < 60000) gpuFrameTimesMs.push(qMs);
        if (qMs > tdrThresholdMs) {
          gpuTdrSpikeCount++;
          timerSpikeThisTick = true;
        }
      }

      // 2. Non-blocking harvest of all completed syncs
      let harvestedCount = 0;
      let firstDone = null;
      while (inFlight.length > 0) {
        const status = gl.clientWaitSync(inFlight[0].sync, 0, 0);
        if (status === gl.WAIT_FAILED) {
          gpuContextLostCount++;
          stopGpuBench(false, 'WebGL Sync Failed / TDR', false, null);
          return;
        }
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
          const done = inFlight.shift();
          try { gl.deleteSync(done.sync); } catch (_) {}
          if (!firstDone) firstDone = done;
          harvestedCount++;
          completedFrameSeq++;
          secFrames++;
        } else {
          break;
        }
      }

      if (harvestedCount > 0) {
        const completedNow = performance.now();
        const wallFrameMs = prevCompletedAt
          ? (completedNow - prevCompletedAt) / harvestedCount
          : (completedNow - firstDone.submittedAt) / harvestedCount;
        prevCompletedAt = completedNow;

        if (!hasValidTimer) {
          secFrameMsSum += wallFrameMs * harvestedCount;
          secFrameMsCount += harvestedCount;
          for (let k = 0; k < harvestedCount; k++) {
            if (gpuFrameTimesMs.length < 60000) gpuFrameTimesMs.push(wallFrameMs);
          }
        }
        if (wallFrameMs > tdrThresholdMs && !timerSpikeThisTick) {
          gpuTdrSpikeCount++;
          if (hasValidTimer && gpuFrameTimesMs.length < 60000) {
            gpuFrameTimesMs.push(wallFrameMs);
          }
        }
      }

      // 3. Immediate refill while inFlight < maxInFlight
      while (inFlight.length < maxInFlight) {
        const subNow = performance.now();
        const subElapsed = (subNow - gpuStartMs) / 1000;
        let q = null;
        if (timerExt && pendingTimerQueries.length < 4) {
          q = gl.createQuery();
          if (q) gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
        }
        drawOffscreenPasses(subElapsed);
        if (q && timerExt) {
          gl.endQuery(timerExt.TIME_ELAPSED_EXT);
          pendingTimerQueries.push(q);
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        if (!sync) {
          gpuContextLostCount++;
          stopGpuBench(false, 'WebGL Fence Allocation Failed', false, null);
          return;
        }
        inFlight.push({ sync, submittedAt: subNow });
      }

      updateLiveStatsIfDue(now, elapsedSec);
      gpuPumpTimerId = setTimeout(pump, 4);
    }

    function renderBlit() {
      if (runToken !== gpuRunToken || !gpuRunning || gpuStopRequested) return;
      if (!gl.isContextLost() && lastFinalTexIdx !== null && completedFrameSeq !== lastBlittedSeq) {
        blitLatestToCanvas();
        lastBlittedSeq = completedFrameSeq;
      }
      gpuAnimId = requestAnimationFrame(renderBlit);
    }

    pump();
    gpuAnimId = requestAnimationFrame(renderBlit);
  } else {
    // WebGL1 Fallback: Fixed 1280x720 gl.RGBA Ping-Pong FBO + Direct rAF + gl.flush() (ZERO readPixels stalls!)
    let prevFrameNow = 0;

    function renderWebGL1Frame() {
      if (runToken !== gpuRunToken || !gpuRunning || gpuStopRequested) return;
      if (gl.isContextLost()) {
        gpuContextLostCount++;
        stopGpuBench(false, 'WebGL Context Lost / TDR', false, null);
        return;
      }

      const now = performance.now();
      const rafDeltaMs = prevFrameNow ? (now - prevFrameNow) : 16.7;
      prevFrameNow = now;
      const elapsedSec = (now - gpuStartMs) / 1000;
      if (elapsedSec >= gpuBenchDurationSec) {
        stopGpuBench(true);
        return;
      }

      drawOffscreenPasses(elapsedSec);
      if (lastFinalTexIdx !== null) {
        blitLatestToCanvas();
      }
      gl.flush();

      secFrames++;
      secFrameMsSum += rafDeltaMs;
      secFrameMsCount++;
      if (gpuFrameTimesMs.length < 60000) gpuFrameTimesMs.push(rafDeltaMs);
      if (rafDeltaMs > tdrThresholdMs) {
        gpuTdrSpikeCount++;
      }

      updateLiveStatsIfDue(now, elapsedSec);
      gpuAnimId = requestAnimationFrame(renderWebGL1Frame);
    }

    gpuAnimId = requestAnimationFrame(renderWebGL1Frame);
  }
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

// Stereo Speaker Test — 1m Music Track with L/R/Stereo Panner & Volume
let speakerAudio = null;
let speakerSourceNode = null;
let speakerPannerNode = null;
let speakerPanValue = 0;
let speakerDurationSec = 62;

function formatAudioTime(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function updateSpeakerTimeReadout(currentSec, totalSec) {
  const el = document.getElementById('speakerTime');
  if (el) el.textContent = `${formatAudioTime(currentSec)} / ${formatAudioTime(totalSec || speakerDurationSec)}`;
}

function ensureSpeakerAudio() {
  if (speakerAudio) return speakerAudio;
  speakerAudio = new Audio('/audio/speaker-test.ogg');
  speakerAudio.preload = 'metadata';
  const volSlider = document.getElementById('speakerVolSlider');
  speakerAudio.volume = volSlider ? (Number(volSlider.value) / 100) : 0.8;

  speakerAudio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(speakerAudio.duration) && speakerAudio.duration > 0) {
      speakerDurationSec = speakerAudio.duration;
    }
    updateSpeakerTimeReadout(speakerAudio.currentTime, speakerDurationSec);
  });

  speakerAudio.addEventListener('timeupdate', () => {
    updateSpeakerTimeReadout(speakerAudio.currentTime, speakerDurationSec);
  });

  speakerAudio.addEventListener('ended', () => {
    const btn = document.getElementById('btnSpeakerMusic');
    if (btn) btn.textContent = '🎵 Play Music (1m)';
    updateSpeakerTimeReadout(0, speakerDurationSec);
  });

  // Route through Web Audio StereoPannerNode when available; fall back cleanly to direct <audio>
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      audioCtx = audioCtx || new AudioCtx();
      if (typeof audioCtx.createMediaElementSource === 'function' && typeof audioCtx.createStereoPanner === 'function') {
        speakerSourceNode = audioCtx.createMediaElementSource(speakerAudio);
        speakerPannerNode = audioCtx.createStereoPanner();
        speakerPannerNode.pan.value = speakerPanValue;
        speakerSourceNode.connect(speakerPannerNode).connect(audioCtx.destination);
      }
    }
  } catch (_) {
    speakerSourceNode = null;
    speakerPannerNode = null;
  }

  return speakerAudio;
}

function stopSpeakerMusic() {
  if (speakerAudio) {
    speakerAudio.pause();
    speakerAudio.currentTime = 0;
  }
  const btn = document.getElementById('btnSpeakerMusic');
  if (btn) btn.textContent = '🎵 Play Music (1m)';
  updateSpeakerTimeReadout(0, speakerDurationSec);
}

const btnSpeakerMusic = document.getElementById('btnSpeakerMusic');
if (btnSpeakerMusic) {
  btnSpeakerMusic.addEventListener('click', async () => {
    const audio = ensureSpeakerAudio();
    if (!audio.paused) {
      stopSpeakerMusic();
      return;
    }
    try {
      if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      if (speakerPannerNode) {
        speakerPannerNode.pan.value = speakerPanValue;
      }
      await audio.play();
      btnSpeakerMusic.textContent = '⏹ Stop Music';
    } catch (err) {
      const statusEl = document.getElementById('micStatus');
      if (statusEl) statusEl.textContent = 'Speaker playback error: ' + err.message;
    }
  });
}

document.querySelectorAll('.pan-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.pan-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    speakerPanValue = Number(pill.dataset.pan) || 0;
    if (speakerPannerNode) {
      speakerPannerNode.pan.value = speakerPanValue;
    }
  });
});

const speakerVolSlider = document.getElementById('speakerVolSlider');
const speakerVolVal = document.getElementById('speakerVolVal');
if (speakerVolSlider) {
  speakerVolSlider.addEventListener('input', () => {
    const pct = Math.max(0, Math.min(100, Number(speakerVolSlider.value) || 0));
    if (speakerVolVal) speakerVolVal.textContent = `${pct}%`;
    if (speakerAudio) speakerAudio.volume = pct / 100;
  });
}

// Microphone Test — 15s Record & Instant Playback
let micRecorder = null;
let micChunks = [];
let micCountdownTimer = null;
let micCountdownSec = 0;
let micRecordUrl = null;
let micPlayAudio = null;
let micDiscardOnStop = false;

function stopMicTracksAndMeter() {
  if (micCountdownTimer) {
    clearInterval(micCountdownTimer);
    micCountdownTimer = null;
  }
  if (micAnimId) {
    cancelAnimationFrame(micAnimId);
    micAnimId = null;
  }
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
    micStream = null;
  }
  const micBar = document.getElementById('micLevel');
  if (micBar) micBar.style.width = '0%';
}

function stopMicPlayback(resetStatus) {
  if (micPlayAudio) {
    micPlayAudio.pause();
    micPlayAudio.currentTime = 0;
    micPlayAudio = null;
  }
  const playBtn = document.getElementById('btnMicPlay');
  if (playBtn) playBtn.textContent = '▶ Play Recording';
  if (resetStatus) {
    const statusEl = document.getElementById('micStatus');
    if (statusEl) statusEl.textContent = micRecordUrl ? 'Recording ready — click ▶ Play Recording' : 'Mic idle';
  }
}

function revokeMicRecordUrl() {
  if (micRecordUrl) {
    URL.revokeObjectURL(micRecordUrl);
    micRecordUrl = null;
  }
  const playBtn = document.getElementById('btnMicPlay');
  if (playBtn) {
    playBtn.disabled = true;
    playBtn.textContent = '▶ Play Recording';
  }
}

function cleanupMicAll(revokeUrl) {
  stopMicPlayback(false);
  if (micRecorder && micRecorder.state !== 'inactive') {
    micDiscardOnStop = true;
    try { micRecorder.stop(); } catch (_) {}
  }
  micRecorder = null;
  stopMicTracksAndMeter();
  const recBtn = document.getElementById('btnMicTest');
  if (recBtn) recBtn.textContent = '🎤 Record 15s';
  if (revokeUrl) {
    revokeMicRecordUrl();
    const statusEl = document.getElementById('micStatus');
    if (statusEl) statusEl.textContent = 'Mic idle';
  }
}

function stopMicRecording() {
  if (micRecorder && micRecorder.state !== 'inactive') {
    try {
      micRecorder.stop();
    } catch (_) {
      stopMicTracksAndMeter();
    }
  } else {
    stopMicTracksAndMeter();
    const recBtn = document.getElementById('btnMicTest');
    if (recBtn) recBtn.textContent = '🎤 Record 15s';
  }
}

const btnMicTest = document.getElementById('btnMicTest');
const btnMicPlay = document.getElementById('btnMicPlay');

if (btnMicTest) {
  btnMicTest.addEventListener('click', async () => {
    if (micRecorder && micRecorder.state === 'recording') {
      stopMicRecording();
      return;
    }

    const statusEl = document.getElementById('micStatus');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (statusEl) statusEl.textContent = 'Mic unavailable: browser does not support getUserMedia';
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      if (statusEl) statusEl.textContent = 'Mic recording unavailable: MediaRecorder is not supported in this browser';
      return;
    }

    stopMicPlayback(false);
    revokeMicRecordUrl();
    micChunks = [];
    micDiscardOnStop = false;

    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioCtx = audioCtx || new AudioCtx();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        const src = audioCtx.createMediaStreamSource(micStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const micBar = document.getElementById('micLevel');
        let lastMicDraw = 0;
        const tick = (ts) => {
          if (!micStream) {
            micAnimId = null;
            return;
          }
          if (!lastMicDraw || (ts - lastMicDraw) >= 50) {
            lastMicDraw = ts || performance.now();
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            const avg = sum / data.length;
            if (micBar) micBar.style.width = `${Math.min(100, avg * 2.2)}%`;
          }
          micAnimId = requestAnimationFrame(tick);
        };
        micAnimId = requestAnimationFrame(tick);
      }

      micRecorder = new MediaRecorder(micStream);
      micRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) micChunks.push(e.data);
      };
      micRecorder.onstop = () => {
        const mimeType = (micRecorder && micRecorder.mimeType) || 'audio/webm';
        micRecorder = null;
        stopMicTracksAndMeter();
        btnMicTest.textContent = '🎤 Record 15s';

        if (micDiscardOnStop) {
          micDiscardOnStop = false;
          micChunks = [];
          return;
        }
        if (micChunks.length > 0) {
          const blob = new Blob(micChunks, { type: mimeType });
          micChunks = [];
          micRecordUrl = URL.createObjectURL(blob);
          if (btnMicPlay) {
            btnMicPlay.disabled = false;
            btnMicPlay.textContent = '▶ Play Recording';
          }
          if (statusEl) statusEl.textContent = 'Recording ready — click ▶ Play Recording';
        } else {
          if (statusEl) statusEl.textContent = 'No audio captured — try recording again';
        }
      };

      micRecorder.start();
      micCountdownSec = 15;
      btnMicTest.textContent = `⏹ Stop (${micCountdownSec}s)`;
      if (statusEl) statusEl.textContent = 'Recording microphone... speak clearly';

      micCountdownTimer = setInterval(() => {
        micCountdownSec -= 1;
        if (micCountdownSec <= 0) {
          stopMicRecording();
        } else {
          btnMicTest.textContent = `⏹ Stop (${micCountdownSec}s)`;
        }
      }, 1000);
    } catch (err) {
      stopMicTracksAndMeter();
      btnMicTest.textContent = '🎤 Record 15s';
      const msg = err && err.name === 'NotAllowedError'
        ? 'Mic permission denied — allow microphone access in browser'
        : err && err.name === 'NotFoundError'
          ? 'No microphone detected on this device'
          : `Mic unavailable: ${err.message || err}`;
      if (statusEl) statusEl.textContent = msg;
    }
  });
}

if (btnMicPlay) {
  btnMicPlay.addEventListener('click', async () => {
    if (micPlayAudio) {
      stopMicPlayback(true);
      return;
    }
    if (!micRecordUrl) return;
    const statusEl = document.getElementById('micStatus');
    try {
      micPlayAudio = new Audio(micRecordUrl);
      btnMicPlay.textContent = '⏹ Stop Playback';
      if (statusEl) statusEl.textContent = 'Playing back recording...';
      micPlayAudio.addEventListener('ended', () => {
        micPlayAudio = null;
        btnMicPlay.textContent = '▶ Play Recording';
        if (statusEl) statusEl.textContent = 'Playback finished — click ▶ Play Recording to replay';
      });
      micPlayAudio.addEventListener('error', () => {
        micPlayAudio = null;
        btnMicPlay.textContent = '▶ Play Recording';
        if (statusEl) statusEl.textContent = 'Playback failed — try recording again';
      });
      await micPlayAudio.play();
    } catch (err) {
      micPlayAudio = null;
      btnMicPlay.textContent = '▶ Play Recording';
      if (statusEl) statusEl.textContent = 'Playback error: ' + err.message;
    }
  });
}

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

// Touchscreen Test (Fullscreen Edge-to-Edge 12x8 = 96-cell Grid)
const TOUCH_FS_TOTAL = 96;
const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
const touchDetectEl = document.getElementById('touchDetect');
if (touchDetectEl) {
  touchDetectEl.textContent = hasTouch
    ? `Touchscreen Detected (Max Touch Points: ${navigator.maxTouchPoints}) — Drag across all 96 zones including corners & edges:`
    : 'No Touchscreen Detected (You can still test with mouse/stylus drag or mark N/A):';
}

const touchFsOverlay = document.getElementById('touchFullscreenOverlay');
const touchFsGrid = document.getElementById('touchFsGrid');
const touchFsCounter = document.getElementById('touchFsCounter');
const touchSummaryEl = document.getElementById('touchSummary');
const btnTouchFullscreen = document.getElementById('btnTouchFullscreen');
const btnTouchFsReset = document.getElementById('btnTouchFsReset');
const btnTouchFsPass = document.getElementById('btnTouchFsPass');
const btnTouchFsFail = document.getElementById('btnTouchFsFail');
const btnTouchFsClose = document.getElementById('btnTouchFsClose');

let touchFsCount = 0;

function updateTouchFsProgress() {
  const pct = Math.round((touchFsCount / TOUCH_FS_TOTAL) * 100);
  if (touchFsCounter) {
    if (touchFsCount >= TOUCH_FS_TOTAL) {
      touchFsCounter.textContent = '✅ 100% Full Screen Touched!';
      touchFsCounter.classList.add('complete');
    } else {
      touchFsCounter.textContent = `${touchFsCount} / ${TOUCH_FS_TOTAL} (${pct}%)`;
      touchFsCounter.classList.remove('complete');
    }
  }
  if (touchSummaryEl) {
    touchSummaryEl.textContent = touchFsCount === 0
      ? 'Tap button to test entire screen edge-to-edge'
      : `${touchFsCount} / ${TOUCH_FS_TOTAL} zones touched (${pct}%)`;
  }
}

function buildTouchFsGrid() {
  if (!touchFsGrid || touchFsGrid.childElementCount >= TOUCH_FS_TOTAL) return;
  touchFsGrid.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (let i = 0; i < TOUCH_FS_TOTAL; i++) {
    const cell = document.createElement('div');
    cell.className = 'touch-fs-cell';
    frag.appendChild(cell);
  }
  touchFsGrid.appendChild(frag);
}

function markTouchCellAt(clientX, clientY) {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el || !el.classList.contains('touch-fs-cell') || el.classList.contains('touched')) return;
  el.classList.add('touched');
  touchFsCount++;
  updateTouchFsProgress();
}

function resetTouchFsGrid() {
  if (touchFsGrid) {
    touchFsGrid.querySelectorAll('.touch-fs-cell.touched').forEach(c => c.classList.remove('touched'));
  }
  touchFsCount = 0;
  updateTouchFsProgress();
}

function closeTouchFullscreen() {
  if (touchFsOverlay && !touchFsOverlay.classList.contains('hidden')) {
    touchFsOverlay.classList.add('hidden');
  }
  if (document.fullscreenElement === touchFsOverlay && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

function finishTouchFullscreen(status) {
  const group = document.querySelector('.pf-btns[data-test="touchscreen"]');
  if (group) setInteractive('touchscreen', status, group);
  closeTouchFullscreen();
}

if (btnTouchFullscreen && touchFsOverlay) {
  btnTouchFullscreen.addEventListener('click', () => {
    buildTouchFsGrid();
    updateTouchFsProgress();
    touchFsOverlay.classList.remove('hidden');
    touchFsOverlay.requestFullscreen?.().catch(() => {});
  });
}

if (touchFsOverlay) {
  const handleTouchEvent = (e) => {
    if (e.target && e.target.closest('.touch-fs-hud')) return;
    e.preventDefault();
    for (let i = 0; i < e.touches.length; i++) {
      const t = e.touches[i];
      markTouchCellAt(t.clientX, t.clientY);
    }
  };
  touchFsOverlay.addEventListener('touchstart', handleTouchEvent, { passive: false });
  touchFsOverlay.addEventListener('touchmove', handleTouchEvent, { passive: false });

  touchFsOverlay.addEventListener('pointerdown', (e) => {
    if (e.target && e.target.closest('.touch-fs-hud')) return;
    markTouchCellAt(e.clientX, e.clientY);
  });
  touchFsOverlay.addEventListener('pointermove', (e) => {
    if (e.target && e.target.closest('.touch-fs-hud')) return;
    if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
      markTouchCellAt(e.clientX, e.clientY);
    }
  });
}

btnTouchFsReset?.addEventListener('click', resetTouchFsGrid);
btnTouchFsPass?.addEventListener('click', () => finishTouchFullscreen('pass'));
btnTouchFsFail?.addEventListener('click', () => finishTouchFullscreen('fail'));
btnTouchFsClose?.addEventListener('click', closeTouchFullscreen);

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && touchFsOverlay && !touchFsOverlay.classList.contains('hidden')) {
    touchFsOverlay.classList.add('hidden');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && touchFsOverlay && !touchFsOverlay.classList.contains('hidden')) {
    closeTouchFullscreen();
  }
});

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

// Session Persistence across App Close/Reopen & 1-Click GPU Switch relaunches
const SESSION_STORAGE_KEY = 'flamelion_session_v1';

const TASK_RESULT_IDS = [
  'cpuTask1Result', 'cpuTask2Result',
  'igpuTask1Result', 'igpuTask2Result', 'igpuTask3Result',
  'igpuTaskAResult', 'igpuTaskBResult', 'igpuTaskDResult', 'igpuTaskFResult',
  'dgpuTask1Result', 'dgpuTask2Result', 'dgpuTask3Result',
  'dgpuTaskAResult', 'dgpuTaskBResult', 'dgpuTaskDResult', 'dgpuTaskFResult',
  'ramTask1Result', 'ramTask2Result',
  'diskTask1Result', 'diskTask2Result', 'diskTask3Result'
];

const TASK_BADGE_IDS = [
  'cpuTask1Badge', 'cpuTask2Badge',
  'igpuTask1Badge', 'igpuTask2Badge', 'igpuTask3Badge',
  'igpuTaskABadge', 'igpuTaskBBadge', 'igpuTaskDBadge', 'igpuTaskFBadge',
  'dgpuTask1Badge', 'dgpuTask2Badge', 'dgpuTask3Badge',
  'dgpuTaskABadge', 'dgpuTaskBBadge', 'dgpuTaskDBadge', 'dgpuTaskFBadge',
  'ramTask1Badge', 'ramTask2Badge',
  'diskTask1Badge', 'diskTask2Badge', 'diskTask3Badge'
];

const TASK_BREAKDOWN_IDS = [
  'igpuTask1Breakdown', 'igpuTask3Breakdown',
  'dgpuTask1Breakdown', 'dgpuTask3Breakdown'
];

function sanitizeSavedHtml(html) {
  if (typeof html !== 'string' || !html) return '';
  const ALLOWED_TAGS = new Set(['DIV', 'SPAN', 'BR', 'STRONG', 'EM', 'B', 'I', 'SMALL', 'CODE']);
  const ALLOWED_STYLE_PROPS = new Set([
    'color', 'font-weight', 'background', 'background-color',
    'border', 'border-color', 'border-radius', 'padding', 'margin', 'margin-top', 'margin-bottom'
  ]);
  const tpl = document.createElement('template');
  tpl.innerHTML = html;

  const cleanNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.nodeValue || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.tagName.toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'SVG' || tag === 'OBJECT' || tag === 'EMBED') {
      return null;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      for (const child of Array.from(node.childNodes)) {
        const cleaned = cleanNode(child);
        if (cleaned) frag.appendChild(cleaned);
      }
      return frag;
    }
    const el = document.createElement(tag.toLowerCase());
    if (node.hasAttribute('class')) {
      const cls = String(node.getAttribute('class') || '').replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
      if (cls) el.setAttribute('class', cls);
    }
    if (node.hasAttribute('style')) {
      const rawStyle = String(node.getAttribute('style') || '');
      if (!/javascript:|expression\s*\(|url\s*\(/i.test(rawStyle)) {
        const safeDecls = [];
        for (const decl of rawStyle.split(';')) {
          const idx = decl.indexOf(':');
          if (idx <= 0) continue;
          const prop = decl.slice(0, idx).trim().toLowerCase();
          const val = decl.slice(idx + 1).trim();
          if (ALLOWED_STYLE_PROPS.has(prop) && val && !/[<>()]/.test(val)) {
            safeDecls.push(`${prop}:${val}`);
          }
        }
        if (safeDecls.length) el.setAttribute('style', safeDecls.join(';'));
      }
    }
    for (const child of Array.from(node.childNodes)) {
      const cleaned = cleanNode(child);
      if (cleaned) el.appendChild(cleaned);
    }
    return el;
  };

  const out = document.createElement('div');
  for (const child of Array.from(tpl.content.childNodes)) {
    const cleaned = cleanNode(child);
    if (cleaned) out.appendChild(cleaned);
  }
  return out.innerHTML;
}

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
let sessionRestored = false;

function buildSessionPayload(opts = {}) {
  const taskTexts = {};
  const taskHtml = {};
  TASK_RESULT_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el && el.textContent) {
      taskTexts[id] = el.textContent;
      taskHtml[id] = el.innerHTML;
    }
  });
  const taskBreakdowns = {};
  TASK_BREAKDOWN_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('hidden') && el.innerHTML) {
      taskBreakdowns[id] = el.innerHTML;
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
    taskHtml,
    taskBreakdowns,
    taskBadges,
    sessionResults,
    sessionRemarks,
    gpuSlotStatus,
    savedStressResults,
    sessionGraphs: compactSessionGraphs(sessionGraphs, MAX_SAVED_GRAPH_POINTS),
    physicalFlags: collectPhysicalFlags(),
    boardResults: collectBoardResults(),
    ...(opts.reopenTab ? { reopenTab: opts.reopenTab } : {}),
    savedAt: Date.now()
  };
}

function trimPayloadForBeacon(payload, maxBytes = 56000) {
  const utf8Len = (s) => new TextEncoder().encode(s).length;
  let json = JSON.stringify(payload);
  if (utf8Len(json) <= maxBytes) return payload;

  const trimmed = { ...payload, sessionGraphs: compactSessionGraphs(payload.sessionGraphs, 40) };
  json = JSON.stringify(trimmed);
  if (utf8Len(json) <= maxBytes) return trimmed;

  // Step 2: empty graphs
  for (const k of Object.keys(trimmed.sessionGraphs)) {
    trimmed.sessionGraphs[k] = [];
  }
  json = JSON.stringify(trimmed);
  if (utf8Len(json) <= maxBytes) return trimmed;

  // Step 3: drop taskHtml & taskBreakdowns if still over 56 KiB UTF-8
  trimmed.taskHtml = {};
  trimmed.taskBreakdowns = {};
  return trimmed;
}

function postSessionToDisk(payload, keepalive = false) {
  return fetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: Boolean(keepalive)
  }).catch(() => {});
}

function saveSessionState(immediate = false, opts = {}) {
  try {
    const payload = buildSessionPayload(opts);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
    if (immediate) {
      if (_sessionSaveTimer) {
        clearTimeout(_sessionSaveTimer);
        _sessionSaveTimer = null;
      }
      const useKeepalive = Boolean(opts.keepalive);
      const finalPayload = opts.trimForBeacon ? trimPayloadForBeacon(payload) : payload;
      return postSessionToDisk(finalPayload, useKeepalive);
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
  if (!sessionRestored || isSwitchingGpu) return;
  saveSessionState(true, { keepalive: true, trimForBeacon: true });
});

async function restoreSessionState() {
  let parsed = null;
  try {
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
    if (parsed.sessionRemarks && typeof parsed.sessionRemarks === 'object') {
      ['interactive', 'physical', 'board'].forEach(group => {
        const savedGroup = parsed.sessionRemarks[group];
        sessionRemarks[group] = (savedGroup && typeof savedGroup === 'object') ? { ...savedGroup } : {};
      });
      document.querySelectorAll('.remark-input[data-remark-group][data-remark-key]').forEach(input => {
        const group = input.dataset.remarkGroup;
        const key = input.dataset.remarkKey;
        const val = sessionRemarks[group]?.[key];
        input.value = typeof val === 'string' ? val : '';
      });
    }
    if (parsed.gpuSlotStatus && typeof parsed.gpuSlotStatus === 'object') {
      gpuSlotStatus.igpu = parsed.gpuSlotStatus.igpu ? { ...parsed.gpuSlotStatus.igpu } : null;
      gpuSlotStatus.dgpu = parsed.gpuSlotStatus.dgpu ? { ...parsed.gpuSlotStatus.dgpu } : null;
      // Single-GPU migration: guard on currentScan != null so failed fetchScan() never wipes dgpu
      if (currentScan && !hasDualGpu(currentScan) && !gpuSlotStatus.igpu && gpuSlotStatus.dgpu) {
        gpuSlotStatus.igpu = { ...gpuSlotStatus.dgpu };
        gpuSlotStatus.dgpu = null;
      }
    }
    if (parsed.savedStressResults && typeof parsed.savedStressResults === 'object') {
      const ssr = parsed.savedStressResults;
      const mergedIgpu = GpuLogic.mergeGpuTaskResults ? GpuLogic.mergeGpuTaskResults(ssr.gpuIgpu, ssr.gpuCombinedIgpu) : (ssr.gpuIgpu || ssr.gpuCombinedIgpu);
      const mergedDgpu = GpuLogic.mergeGpuTaskResults ? GpuLogic.mergeGpuTaskResults(ssr.gpuDgpu, ssr.gpuCombinedDgpu) : (ssr.gpuDgpu || ssr.gpuCombinedDgpu);
      if (!gpuSlotStatus.igpu && mergedIgpu) {
        gpuSlotStatus.igpu = {
          ...mergedIgpu,
          renderer: mergedIgpu.detail || 'Built-in iGPU',
          task1: ssr.gpuIgpu || null,
          task3: ssr.gpuCombinedIgpu || null
        };
      }
      if (!gpuSlotStatus.dgpu && mergedDgpu) {
        if (hasDualGpu(currentScan)) {
          gpuSlotStatus.dgpu = {
            ...mergedDgpu,
            renderer: mergedDgpu.detail || 'Add-on dGPU',
            task1: ssr.gpuDgpu || null,
            task3: ssr.gpuCombinedDgpu || null
          };
        } else if (!gpuSlotStatus.igpu) {
          gpuSlotStatus.igpu = {
            ...mergedDgpu,
            renderer: mergedDgpu.detail || 'Discrete GPU',
            task1: ssr.gpuDgpu || null,
            task3: ssr.gpuCombinedDgpu || null
          };
        }
      }
    }
    if (parsed.sessionGraphs && typeof parsed.sessionGraphs === 'object') {
      ['cpuHeat', 'gpuIgpu', 'gpuDgpu', 'gpuCombined', 'gpuCombinedIgpu', 'gpuCombinedDgpu', 'ramDeep', 'diskSustained'].forEach(k => {
        if (Array.isArray(parsed.sessionGraphs[k])) {
          const savedArr = parsed.sessionGraphs[k];
          sessionGraphs[k] = savedArr.length > MAX_RAW_GRAPH_POINTS
            ? downsampleGraphPoints(savedArr, MAX_RAW_GRAPH_POINTS)
            : savedArr.slice();
        }
      });
    }
    renderAllSavedGraphs();

    // Restore rich task HTML safely (fallback to plain taskTexts)
    TASK_RESULT_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (parsed.taskHtml && typeof parsed.taskHtml[id] === 'string' && parsed.taskHtml[id]) {
        el.innerHTML = sanitizeSavedHtml(parsed.taskHtml[id]);
      } else if (parsed.taskTexts && typeof parsed.taskTexts[id] === 'string') {
        el.textContent = parsed.taskTexts[id];
      }
    });

    // Restore GPU score breakdown chips safely
    if (parsed.taskBreakdowns && typeof parsed.taskBreakdowns === 'object') {
      TASK_BREAKDOWN_IDS.forEach(id => {
        const el = document.getElementById(id);
        const savedHtml = parsed.taskBreakdowns[id];
        if (el && typeof savedHtml === 'string' && savedHtml) {
          el.innerHTML = sanitizeSavedHtml(savedHtml);
          el.classList.remove('hidden');
        }
      });
    }

    // Restore all task badges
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

    // Sync restored stress results back to backend (shouldSave = false to avoid mid-loop disk truncation!)
    if (parsed.savedStressResults && typeof parsed.savedStressResults === 'object') {
      for (const [type, item] of Object.entries(parsed.savedStressResults)) {
        if (item && item.status) {
          const ts = item.testedAt || parsed.savedAt || Date.now();
          savedStressResults[type] = { ...item, testedAt: ts };
          const extra = {};
          if (typeof item.score === 'number') extra.score = item.score;
          if (typeof item.cap === 'number') extra.cap = item.cap;
          if (Array.isArray(item.deductions)) extra.deductions = item.deductions;
          if (typeof item.peakTempC === 'number') extra.peakTempC = item.peakTempC;
          if (typeof item.sustainedTempC === 'number') extra.sustainedTempC = item.sustainedTempC;
          if (typeof item.clockDropPct === 'number') extra.clockDropPct = item.clockDropPct;
          if (item.thermalAutoStop) extra.thermalAutoStop = true;
          if (item.thermalShutdown) extra.thermalShutdown = true;
          if (item.crash) extra.crash = true;
          if (item.wheaError) extra.wheaError = true;
          if (item.flags && typeof item.flags === 'object') extra.flags = item.flags;
          await reportStressResult(type, item.status, item.detail || '', ts, extra, false);
        }
      }
      if (savedStressResults.acDrain) {
        acDrainReported = true;
        const batWarn = document.getElementById('acDrainWarningBat');
        if (batWarn) {
          batWarn.textContent = `⚡ ${savedStressResults.acDrain.detail || 'AC Power Drain Detected (-15, Max 85)'}`;
          batWarn.classList.remove('hidden');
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
        restoreBadge('igpuTask3Badge', savedStressResults.gpuCombinedIgpu);
        restoreBadge('dgpuTask3Badge', savedStressResults.gpuCombinedDgpu);
        restoreBadge('ramTask1Badge', savedStressResults.ramBench);
        restoreBadge('diskTask1Badge', savedStressResults.diskBench);
        restoreBadge('diskTask2Badge', savedStressResults.diskSustained);
        restoreBadge('diskTask3Badge', savedStressResults.diskSurface);
      }
    }
    if (typeof renderLastTested === 'function') renderLastTested();
  } catch (_) {
  } finally {
    sessionRestored = true;
  }

  // Auto-reopen target tab after 1-click Dual-GPU relaunch (persisted in session.json, port-independent!)
  try {
    let reopen = (parsed && typeof parsed.reopenTab === 'string') ? parsed.reopenTab : null;
    if (!reopen) {
      reopen = localStorage.getItem('flamelion_reopen_tab');
    }
    if (reopen && /^[a-z]+$/.test(reopen)) {
      try { localStorage.removeItem('flamelion_reopen_tab'); } catch (_) {}
      document.querySelector(`.nav-btn[data-tab="${reopen}"]`)?.click();
      if (parsed && parsed.reopenTab) {
        saveSessionState(false); // Clear one-shot reopenTab flag on disk cleanly
      }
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

// AC Charger Drain Tracker (detects >=2% continuous drop OR >=5W sustained discharge for 3 ticks while plugged in)
let acStressStartBatPct = null;
let acDischargeTicks = 0;
let acDrainReported = false;

function triggerAcDrainWarning(detailStr, bannerMsg) {
  if (acDrainReported) return;
  acDrainReported = true;
  const batWarn = document.getElementById('acDrainWarningBat');
  if (batWarn) {
    batWarn.textContent = bannerMsg;
    batWarn.classList.remove('hidden');
  }
  reportStressResult('acDrain', 'warn', detailStr);
}

// Re-sync active GPU stress state on Socket.IO reconnect
socket.on('connect', () => {
  if (gpuRunning) {
    notifyGpuStressState(true, activeRunSlot, gpuActiveIsDgpu);
  } else if (gpuAuxTaskRunning) {
    const dual = hasDualGpu(currentScan);
    const isDgpu = gpuAuxTaskRunning.slotKey === 'dgpu' || (!dual && isSingleGpuDiscrete());
    notifyGpuStressState(true, gpuAuxTaskRunning.slotKey, isDgpu);
  }
});

// Socket.IO live telemetry
socket.on('hardware:live', (t) => {
  document.getElementById('liveCpu').textContent = `${t.cpuLoad}%`;
  document.getElementById('liveTemp').textContent = typeof t.cpuTemp === 'number' ? `${t.cpuTemp}°C` : (typeof t.gpuTemp === 'number' ? `GPU ${t.gpuTemp}°C` : 'N/A');
  document.getElementById('liveRam').textContent = `${t.memUsedPercent}%`;
  document.getElementById('livePwr').textContent = t.acConnected
    ? (typeof t.batteryChargeRateW === 'number' ? `AC ${t.batteryChargeRateW}W` : 'AC')
    : (t.batteryPercent !== null ? `${t.batteryPercent}%${typeof t.batteryDischargeRateW === 'number' ? ` (${t.batteryDischargeRateW}W)` : ''}` : 'AC');

  // Fresh sequence gating (prevents stale PS snapshots from double-tripping 2-tick thermal / 3-tick AC drain debounces)
  const isFreshTelemetry = (t.telemetrySeq == null || t.telemetrySeq !== lastTelemetrySeq);
  if (t.telemetrySeq != null) lastTelemetrySeq = t.telemetrySeq;
  const isFreshBattery = (t.batterySeq == null || t.batterySeq !== lastBatterySeq);
  if (t.batterySeq != null) lastBatterySeq = t.batterySeq;

  // Track power & battery globals (explicit null clearing — never hold stale values!)
  latestAcConnected = Boolean(t.acConnected);
  latestBatteryPct = typeof t.batteryPercent === 'number' ? t.batteryPercent : null;
  latestBatteryDischargeW = typeof t.batteryDischargeRateW === 'number' ? t.batteryDischargeRateW : null;
  latestBatteryChargeW = typeof t.batteryChargeRateW === 'number' ? t.batteryChargeRateW : null;
  latestBatteryPowerW = latestBatteryDischargeW !== null
    ? -latestBatteryDischargeW
    : (latestBatteryChargeW !== null ? latestBatteryChargeW : null);

  const stressActive = Boolean(cpuHeatTimer || gpuRunning);
  if (stressActive && t.acConnected) {
    if (isFreshBattery) {
      if (typeof t.batteryPercent === 'number') {
        if (acStressStartBatPct === null) {
          acStressStartBatPct = t.batteryPercent;
        } else if (!acDrainReported && (acStressStartBatPct - t.batteryPercent) >= (GpuLogic.AC_DRAIN_DROP_PCT || 2)) {
          const drop = acStressStartBatPct - t.batteryPercent;
          triggerAcDrainWarning(
            `AC Power Drain (-${drop}% on AC)`,
            `⚡ AC Power Drain Warning (Undersized / Knockoff Charger) — Battery dropped -${drop}% while plugged in under stress (-15, Max 85)`
          );
        }
      }
      if (!t.isCharging && t.isDischarging !== false && typeof t.batteryDischargeRateW === 'number' && t.batteryDischargeRateW >= (GpuLogic.AC_DRAIN_DISCHARGE_W || 5)) {
        acDischargeTicks++;
        if (!acDrainReported && acDischargeTicks >= (GpuLogic.AC_DRAIN_DEBOUNCE_TICKS || 3)) {
          const rateW = Math.round(t.batteryDischargeRateW * 10) / 10;
          triggerAcDrainWarning(
            `AC Power Drain (-${rateW}W discharging on AC)`,
            `⚡ AC Power Drain Warning (Undersized / Knockoff Charger) — Battery discharging at ${rateW}W while plugged into AC (-15, Max 85)`
          );
        }
      } else {
        acDischargeTicks = 0;
      }
    }
  } else {
    acStressStartBatPct = null;
    acDischargeTicks = 0;
  }

  cpuHeatLatestLoad = typeof t.cpuLoad === 'number' ? t.cpuLoad : 0;
  if (typeof t.cpuTemp === 'number') {
    cpuHeatLatestTemp = t.cpuTemp;
    if (cpuHeatTimer && (cpuHeatPeakTemp === null || t.cpuTemp > cpuHeatPeakTemp)) {
      cpuHeatPeakTemp = t.cpuTemp;
    }
    if (gpuRunning && !gpuActiveIsDgpu && (peakSocTemp === null || t.cpuTemp > peakSocTemp)) {
      peakSocTemp = t.cpuTemp;
    }
  } else if (t.cpuTemp === null) {
    cpuHeatLatestTemp = null;
  }

  if (typeof t.cpuPowerW === 'number') latestCpuPowerW = t.cpuPowerW;
  else if (t.cpuPowerW === null) latestCpuPowerW = null;

  if (typeof t.gpuTemp === 'number') {
    latestGpuTemp = t.gpuTemp;
    if (gpuRunning && gpuActiveIsDgpu && (peakGpuTemp === null || t.gpuTemp > peakGpuTemp)) {
      peakGpuTemp = t.gpuTemp;
    }
  } else if (t.gpuTemp === null) {
    latestGpuTemp = null;
  }

  const monitorIsDgpu = gpuRunning ? gpuActiveIsDgpu : isActiveGpuDiscrete();
  const dual = hasDualGpu(currentScan);
  if (!monitorIsDgpu) {
    if (typeof t.igpuLoad === 'number') {
      latestGpuLoad = t.igpuLoad;
      latestGpuLoadSource = t.igpuLoadSource || 'Win PDH';
    } else if (!dual && typeof t.gpuLoad === 'number') {
      latestGpuLoad = t.gpuLoad;
      latestGpuLoadSource = t.gpuLoadSource || latestGpuLoadSource;
    } else {
      latestGpuLoad = null;
      latestGpuLoadSource = t.igpuLoadSource || '--';
    }
  } else {
    latestGpuLoad = typeof t.gpuLoad === 'number' ? t.gpuLoad : null;
    if (t.gpuLoadSource) latestGpuLoadSource = t.gpuLoadSource;
  }

  if (typeof t.gpuPowerW === 'number') latestGpuPowerW = t.gpuPowerW;
  else if (t.gpuPowerW === null) latestGpuPowerW = null;

  // Update GPU Load tile
  const loadTile = document.getElementById('gpuTileLoad');
  const loadSrc = document.getElementById('gpuLoadSrc');
  if (loadTile) {
    loadTile.textContent = typeof latestGpuLoad === 'number' ? `${latestGpuLoad}%` : '--%';
    loadTile.className = 'gpu-tile-val' + (
      typeof latestGpuLoad !== 'number' ? '' : (latestGpuLoad >= 85) ? ' good' : ' warn'
    );
  }
  if (loadSrc) loadSrc.textContent = latestGpuLoadSource || '--';

  // Update Power Telemetry tile (#gpuTilePower / #gpuTilePowerSub) — never guessed, N/A when unavailable
  const powerTile = document.getElementById('gpuTilePower');
  const powerSub = document.getElementById('gpuTilePowerSub');
  if (powerTile) {
    const pParts = [];
    if (typeof latestGpuPowerW === 'number') pParts.push(`GPU ${Math.round(latestGpuPowerW)}W`);
    if (typeof latestCpuPowerW === 'number') pParts.push(`CPU ${Math.round(latestCpuPowerW)}W`);
    if (typeof latestBatteryDischargeW === 'number' && latestBatteryDischargeW > 0) {
      pParts.push(`Bat -${Math.round(latestBatteryDischargeW)}W`);
    } else if (typeof latestBatteryChargeW === 'number' && latestBatteryChargeW > 0) {
      pParts.push(`Bat +${Math.round(latestBatteryChargeW)}W`);
    }
    powerTile.textContent = pParts.length ? pParts.join(' · ') : 'N/A';
  }
  if (powerSub) {
    powerSub.textContent = latestAcConnected
      ? (latestBatteryPct !== null ? `AC Connected · ${latestBatteryPct}%` : 'AC Connected')
      : (latestBatteryPct !== null ? `On Battery · ${latestBatteryPct}%` : 'On Battery');
  }

  updateGpuThermalStrip(latestGpuTemp, cpuHeatLatestTemp, gpuAutoStoppedReason);

  // Debounced Thermal Kill-Switch State Machine — ONLY advance on fresh telemetry ticks using live t.gpuTemp / t.cpuTemp
  if (isFreshTelemetry && gpuRunning && GpuLogic.updateThermalKillState) {
    const ks = GpuLogic.updateThermalKillState(gpuActiveThermalState, {
      gpuTemp: (gpuActiveIsDgpu && typeof t.gpuTemp === 'number') ? t.gpuTemp : null,
      cpuTemp: typeof t.cpuTemp === 'number' ? t.cpuTemp : null,
      isDgpu: gpuActiveIsDgpu
    });
    gpuActiveThermalState = ks.state;
    if (ks.triggered) {
      stopGpuBench(false, ks.reason, true, ks.killSource);
    }
  }

  if (isFreshTelemetry && gpuAuxTaskRunning && (gpuAuxTaskRunning.taskId === 'D' || gpuAuxTaskRunning.taskId === 'F') && !gpuAuxTaskRunning.thermalStop && GpuLogic.updateThermalKillState) {
    const auxKs = GpuLogic.updateThermalKillState(gpuAuxTaskRunning.thermalState, {
      gpuTemp: (gpuAuxTaskRunning.isDgpu && typeof t.gpuTemp === 'number') ? t.gpuTemp : null,
      cpuTemp: typeof t.cpuTemp === 'number' ? t.cpuTemp : null,
      isDgpu: gpuAuxTaskRunning.isDgpu
    });
    gpuAuxTaskRunning.thermalState = auxKs.state;
    if (auxKs.triggered) {
      gpuAuxTaskRunning.thermalStop = {
        triggered: true,
        reason: auxKs.reason || 'Thermal Kill-Switch triggered',
        killSource: auxKs.killSource || (gpuAuxTaskRunning.isDgpu ? 'dGPU' : 'CPU')
      };
    }
  }

  if (isFreshTelemetry && cpuHeatTimer && GpuLogic.updateThermalKillState) {
    const cpuKs = GpuLogic.updateThermalKillState(cpuHeatThermalState, {
      gpuTemp: null,
      cpuTemp: typeof t.cpuTemp === 'number' ? t.cpuTemp : null,
      isDgpu: false
    });
    cpuHeatThermalState = cpuKs.state;
    if (cpuKs.triggered) {
      fetch('/api/stress/cpu/stop', { method: 'POST' }).catch(() => {});
      finishCpuHeatStress(false, true, cpuKs.reason);
    }
  }
});

// Initial Hardware Scan + Restore Persisted Session
fetchScan().then(() => restoreSessionState());
