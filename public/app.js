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

// GPU 3D Canvas FPS Benchmark
function stopGpuBench() {
  if (gpuAnimId) {
    cancelAnimationFrame(gpuAnimId);
    gpuAnimId = null;
    const btn = document.getElementById('btnGpuBench');
    if (btn) btn.textContent = '🎮 Start 3D FPS Test';
  }
}

document.getElementById('btnGpuBench').addEventListener('click', () => {
  const btn = document.getElementById('btnGpuBench');
  const fpsOut = document.getElementById('gpuFpsOut');
  if (gpuAnimId) {
    stopGpuBench();
    return;
  }
  btn.textContent = '⏹ Stop 3D Test';
  const canvas = document.getElementById('gpuCanvas');
  const gl = canvas.getContext('webgl', { powerPreference: 'high-performance' })
    || canvas.getContext('experimental-webgl', { powerPreference: 'high-performance' });

  let frames = 0;
  let lastSec = performance.now();

  if (gl) {
    let renderer = 'WebGL (High-Performance)';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer;
    }
    fpsOut.textContent = `FPS: -- • ${renderer}`;

    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, 'attribute vec2 p; uniform float a; void main(){ float c=cos(a),s=sin(a); gl_Position=vec4(p.x*c-p.y*s, p.x*s+p.y*c, 0.0, 1.0); gl_PointSize=3.0; }');
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, 'precision mediump float; uniform float a; void main(){ gl_FragColor=vec4(0.3+0.3*sin(a), 0.7+0.3*cos(a*1.3), 0.95, 1.0); }');
    gl.compileShader(fs);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const pts = new Float32Array(2000 * 2);
    for (let i = 0; i < 2000; i++) {
      const ang = (i / 2000) * Math.PI * 16;
      const rad = 0.1 + (i / 2000) * 0.85;
      pts[i * 2] = Math.cos(ang) * rad;
      pts[i * 2 + 1] = Math.sin(ang) * rad;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, pts, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uAngle = gl.getUniformLocation(prog, 'a');
    let angle = 0;

    function glLoop(now) {
      angle += 0.03;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.02, 0.03, 0.07, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uAngle, angle);
      gl.drawArrays(gl.POINTS, 0, 2000);
      frames++;
      if (now - lastSec >= 1000) {
        fpsOut.textContent = `FPS: ${frames} • ${renderer}`;
        frames = 0;
        lastSec = now;
      }
      gpuAnimId = requestAnimationFrame(glLoop);
    }
    gpuAnimId = requestAnimationFrame(glLoop);
    return;
  }

  // Fallback to 2D Canvas
  const ctx = canvas.getContext('2d');
  let angle = 0;
  const particles = Array.from({ length: 180 }, (_, i) => ({
    a: (i / 180) * Math.PI * 2,
    r: 20 + (i % 60),
    s: 0.02 + (i % 5) * 0.008
  }));

  function loop(now) {
    ctx.fillStyle = 'rgba(5, 8, 17, 0.25)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    angle += 0.04;
    particles.forEach((p, idx) => {
      p.a += p.s;
      const x = canvas.width / 2 + Math.cos(p.a + angle) * p.r * 2.2;
      const y = canvas.height / 2 + Math.sin(p.a * 1.5) * p.r;
      ctx.fillStyle = `hsl(${(idx * 2 + angle * 40) % 360}, 85%, 60%)`;
      ctx.fillRect(x, y, 4, 4);
    });
    frames++;
    if (now - lastSec >= 1000) {
      fpsOut.textContent = `FPS: ${frames} • 2D Canvas`;
      frames = 0;
      lastSec = now;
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
  document.getElementById('liveTemp').textContent = t.cpuTemp ? `${t.cpuTemp}°C` : 'N/A';
  document.getElementById('liveRam').textContent = `${t.memUsedPercent}%`;
  document.getElementById('livePwr').textContent = t.acConnected ? 'AC' : (t.batteryPercent !== null ? `${t.batteryPercent}%` : 'AC');
});

// Initial Hardware Scan
fetchScan();
