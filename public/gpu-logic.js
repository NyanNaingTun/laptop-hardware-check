'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof define === 'function' && define.amd) {
    define(function () { return api; });
  }
  if (root && typeof root === 'object') {
    root.FlameLionGpuLogic = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  const CONSTANTS = Object.freeze({
    GPU_KILL_TEMP_C: 92,
    GPU_INSTANT_KILL_TEMP_C: 95,
    CPU_KILL_TEMP_C: 98,
    CPU_INSTANT_KILL_TEMP_C: 102,
    THERMAL_DEBOUNCE_TICKS: 2,
    GPU_TDR_FRAME_MS: 500,
    GPU_TARGET_MIN_MS: 22,
    GPU_TARGET_MAX_MS: 45,
    GPU_TARGET_IDEAL_MS: 33,
    GPU_STEPDOWN_EMA_MS: 55,
    GPU_EMA_CLAMP_MS: 120,
    GPU_EMA_DT_CLAMP_MS: 80,
    GPU_EMA_TAU_MS: 400,
    GPU_WARMUP_SEC: 3,
    GPU_SOAK_MIN_SEC: 15,
    GPU_SOAK_MAX_RAMP_SEC: 25,
    GPU_MIN_SOAK_SAMPLES: 6,
    GPU_MIN_1PCT_FRAMES: 20,
    GPU_FBO_WIDTH: 1280,
    GPU_FBO_HEIGHT: 720,
    GPU_MIN_ITERATIONS: 4,
    GPU_MAX_ITERATIONS: 1024,
    GPU_MIN_PASSES: 1,
    GPU_MAX_PASSES: 256,
    GPU_MAX_WORK: 262144,
    AC_DRAIN_DROP_PCT: 2,
    AC_DRAIN_DISCHARGE_W: 5,
    AC_DRAIN_DEBOUNCE_TICKS: 3,
    GPU_STRESS_PRESETS_SEC: Object.freeze([300, 900, 1800]),
    SPIKE_MEDIAN_MULTIPLIER: 3,
    SPIKE_WARMUP_SEC: 10,
    SCORE_PASS_MIN: 80,
    SCORE_WARN_MIN: 55,
    CORRECTNESS_FAIL_CAP: 40
  });

  const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|softpipe|lavapipe|microsoft\s+basic\s+render|basic\s+display\s+adapter|standard\s+vga|software\s+(?:rasterizer|renderer)|\bwarp\b|mesa\s+offscreen|gdi\s+generic/i;
  const BASIC_DISPLAY_ADAPTER_RE = /microsoft\s+basic\s+display\s+adapter|standard\s+vga\s+graphics/i;
  const RYZEN_APU_VEGA_RE = /\bradeon\s+(?:rx\s+)?vega\s+(?:3|5|6|7|8|9|10|11)\b/i;
  const NVIDIA_DISCRETE_RE = /\bnvidia\b|\bgeforce\b|\brtx\b|\bgtx\b|\bquadro\b|\btesla\b|\btitan\b/i;
  const AMD_DISCRETE_RE = /\bradeon\s*(?:rx|pro|vii)\b|\bfirepro\b|\bradeon\s*r[579]\s*m\d{3}\w*|\bradeon\s*hd\s*[678]\d{3}m\b|\bradeon\s*(?:5(?:20|30|35|40|50)x?|6[1-3]0|625)\b/i;
  const INTEL_ARC_DISCRETE_RE = /\barc\s+(?:pro\b|[a-z]\d{2,3}\w*)|\biris\s+xe\s+max\b/i;

  function combineGpuName(vendorOrModel, model) {
    if (vendorOrModel && typeof vendorOrModel === 'object') {
      return `${vendorOrModel.vendor || ''} ${vendorOrModel.model || ''}`.trim();
    }
    return `${vendorOrModel || ''} ${model || ''}`.trim();
  }

  function normalizeTrademarks(str) {
    return String(str || '')
      .replace(/\((?:r|tm|c)\)|[®™©]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSoftwareRenderer(renderer) {
    if (typeof renderer !== 'string' || !renderer.trim()) return false;
    return SOFTWARE_RENDERER_RE.test(normalizeTrademarks(renderer));
  }

  function isBasicDisplayAdapter(vendorOrModel, model = '') {
    const raw = combineGpuName(vendorOrModel, model);
    if (!raw) return false;
    return BASIC_DISPLAY_ADAPTER_RE.test(normalizeTrademarks(raw));
  }

  function isDiscreteGpu(vendorOrModel, model = '') {
    const raw = combineGpuName(vendorOrModel, model);
    const norm = normalizeTrademarks(raw);
    if (!norm || isSoftwareRenderer(norm)) return false;

    // Explicit Ryzen APU RX Vega 3/6/8/9/10/11 exclusion BEFORE AMD discrete matcher
    if (RYZEN_APU_VEGA_RE.test(norm)) return false;

    if (NVIDIA_DISCRETE_RE.test(norm)) return true;
    if (AMD_DISCRETE_RE.test(norm)) return true;
    if (INTEL_ARC_DISCRETE_RE.test(norm)) return true;
    return false;
  }

  function hasDualGpuControllers(controllers = [], dgpuList = []) {
    const hwCtrls = (Array.isArray(controllers) ? controllers : [])
      .filter(c => c && !isSoftwareRenderer(`${c.vendor || ''} ${c.model || ''}`));
    const hasDgpu = (Array.isArray(dgpuList) && dgpuList.length > 0)
      || hwCtrls.some(c => isDiscreteGpu(c.vendor, c.model));
    const hasIgpu = hwCtrls.some(c => !isDiscreteGpu(c.vendor, c.model));
    return Boolean(hasDgpu && hasIgpu);
  }

  function formatShortRenderer(renderer) {
    if (typeof renderer !== 'string' || !renderer.trim()) {
      return 'WebGL GPU';
    }
    const trimmed = renderer.trim();
    if (isSoftwareRenderer(trimmed)) {
      if (/swiftshader/i.test(trimmed)) return 'Google SwiftShader (Software)';
      if (/microsoft\s+basic\s+render/i.test(trimmed)) return 'Microsoft Basic Render (Software)';
      if (/basic\s+display\s+adapter/i.test(trimmed)) return 'Microsoft Basic Display (Software)';
      if (/llvmpipe/i.test(trimmed)) return 'Mesa llvmpipe (Software)';
      if (/softpipe/i.test(trimmed)) return 'Mesa softpipe (Software)';
      if (/lavapipe/i.test(trimmed)) return 'Mesa lavapipe (Software)';
      if (/standard\s+vga/i.test(trimmed)) return 'Standard VGA (Software)';
      if (/\bwarp\b/i.test(trimmed)) return 'Microsoft WARP (Software)';
      const compact = normalizeTrademarks(trimmed).slice(0, 34).trimEnd();
      return `${compact} (Software)`;
    }

    let s = trimmed;
    const angleMatch = s.match(/^ANGLE\s*\(([^,]+),\s*(.+)\)$/i);
    if (angleMatch) {
      s = angleMatch[2];
    }

    s = s
      .replace(/,\s*(?:D3D11|D3D9|OpenGL|Vulkan|Metal).*$/i, '')
      .replace(/Direct3D\d+.*$/i, '')
      .replace(/vs_\d+_\d+.*$/i, '')
      .replace(/\(\s*0x[0-9a-fA-F]+\s*\)/g, '')
      .replace(/\((?:r|tm|c)\)|[®™©]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!s) s = trimmed;
    if (s.length > 48) {
      return `${s.slice(0, 47).trimEnd()}…`;
    }
    return s;
  }

  function getSlotKeys(panelSlot, isDualGpu) {
    if (Boolean(isDualGpu) && panelSlot === 'dgpu') {
      return {
        panelSlot: 'dgpu',
        uiPrefix: 'dgpu',
        stressKey: 'gpuDgpu',
        combinedKey: 'gpuCombinedDgpu',
        vramKey: 'gpuVramDgpu',
        computeKey: 'gpuComputeDgpu',
        transferKey: 'gpuTransferDgpu',
        renderKey: 'gpuRenderDgpu',
        repeatKey: 'gpuRepeatDgpu',
        graphTask1Key: 'gpuDgpu',
        graphTask3Key: 'gpuCombinedDgpu',
        sessionResultKey: 'gpuDgpu',
        clearKeys: [
          'gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu',
          'gpuComputeDgpu', 'gpuTransferDgpu', 'gpuRenderDgpu', 'gpuRepeatDgpu'
        ]
      };
    }
    if (Boolean(isDualGpu)) {
      return {
        panelSlot: 'igpu',
        uiPrefix: 'igpu',
        stressKey: 'gpuIgpu',
        combinedKey: 'gpuCombinedIgpu',
        vramKey: 'gpuVramIgpu',
        computeKey: 'gpuComputeIgpu',
        transferKey: 'gpuTransferIgpu',
        renderKey: 'gpuRenderIgpu',
        repeatKey: 'gpuRepeatIgpu',
        graphTask1Key: 'gpuIgpu',
        graphTask3Key: 'gpuCombinedIgpu',
        sessionResultKey: 'gpuIgpu',
        clearKeys: [
          'gpuIgpu', 'gpuCombinedIgpu', 'gpuVramIgpu',
          'gpuComputeIgpu', 'gpuTransferIgpu', 'gpuRenderIgpu', 'gpuRepeatIgpu',
          'gpuStress', 'gpuVram'
        ]
      };
    }
    return {
      panelSlot: 'igpu',
      uiPrefix: 'igpu',
      stressKey: 'gpuIgpu',
      combinedKey: 'gpuCombinedIgpu',
      vramKey: 'gpuVramIgpu',
      computeKey: 'gpuComputeIgpu',
      transferKey: 'gpuTransferIgpu',
      renderKey: 'gpuRenderIgpu',
      repeatKey: 'gpuRepeatIgpu',
      graphTask1Key: 'gpuIgpu',
      graphTask3Key: 'gpuCombinedIgpu',
      sessionResultKey: 'gpuIgpu',
      clearKeys: [
        'gpuIgpu', 'gpuCombinedIgpu', 'gpuVramIgpu',
        'gpuComputeIgpu', 'gpuTransferIgpu', 'gpuRenderIgpu', 'gpuRepeatIgpu',
        'gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu',
        'gpuComputeDgpu', 'gpuTransferDgpu', 'gpuRenderDgpu', 'gpuRepeatDgpu',
        'gpuStress', 'gpuVram', 'acDrain'
      ]
    };
  }

  function updateThermalKillState(state, params = {}) {
    const { gpuTemp = null, cpuTemp = null, isDgpu = false } = params || {};
    const prevGpuTicks = (state && typeof state.gpuHighTicks === 'number' && Number.isFinite(state.gpuHighTicks))
      ? Math.max(0, Math.floor(state.gpuHighTicks))
      : 0;
    const prevCpuTicks = (state && typeof state.cpuHighTicks === 'number' && Number.isFinite(state.cpuHighTicks))
      ? Math.max(0, Math.floor(state.cpuHighTicks))
      : 0;

    const effGpu = (Boolean(isDgpu) && typeof gpuTemp === 'number' && Number.isFinite(gpuTemp)) ? gpuTemp : null;
    const effCpu = (typeof cpuTemp === 'number' && Number.isFinite(cpuTemp)) ? cpuTemp : null;

    const nextGpuTicks = (effGpu !== null && effGpu >= CONSTANTS.GPU_KILL_TEMP_C) ? (prevGpuTicks + 1) : 0;
    const nextCpuTicks = (effCpu !== null && effCpu >= CONSTANTS.CPU_KILL_TEMP_C) ? (prevCpuTicks + 1) : 0;
    const nextState = { gpuHighTicks: nextGpuTicks, cpuHighTicks: nextCpuTicks };

    if (effGpu !== null && effGpu >= CONSTANTS.GPU_INSTANT_KILL_TEMP_C) {
      return {
        triggered: true,
        killSource: 'gpu',
        instant: true,
        reason: `GPU ${Math.round(effGpu)}°C ≥ ${CONSTANTS.GPU_INSTANT_KILL_TEMP_C}°C (Instant Ceiling)`,
        state: nextState
      };
    }
    if (nextGpuTicks >= CONSTANTS.THERMAL_DEBOUNCE_TICKS) {
      return {
        triggered: true,
        killSource: 'gpu',
        instant: false,
        reason: `GPU ${Math.round(effGpu)}°C ≥ ${CONSTANTS.GPU_KILL_TEMP_C}°C (Sustained ${CONSTANTS.THERMAL_DEBOUNCE_TICKS} ticks)`,
        state: nextState
      };
    }
    if (effCpu !== null && effCpu >= CONSTANTS.CPU_INSTANT_KILL_TEMP_C) {
      return {
        triggered: true,
        killSource: 'cpu',
        instant: true,
        reason: `CPU ${Math.round(effCpu)}°C ≥ ${CONSTANTS.CPU_INSTANT_KILL_TEMP_C}°C (Instant Ceiling)`,
        state: nextState
      };
    }
    if (nextCpuTicks >= CONSTANTS.THERMAL_DEBOUNCE_TICKS) {
      return {
        triggered: true,
        killSource: 'cpu',
        instant: false,
        reason: `CPU ${Math.round(effCpu)}°C ≥ ${CONSTANTS.CPU_KILL_TEMP_C}°C (Sustained ${CONSTANTS.THERMAL_DEBOUNCE_TICKS} ticks)`,
        state: nextState
      };
    }

    return {
      triggered: false,
      killSource: null,
      instant: false,
      reason: null,
      state: nextState
    };
  }

  function computeAdaptiveGpuScore({
    peakTemp = null,
    isIgpuSoc = false,
    stabilityPct = null,
    contextLost = 0,
    tdrSpikes = 0,
    autoStopped = false,
    killSource = null,
    artifactsFlagged = false,
    softwareRenderer = false
  } = {}) {
    const deductions = [];
    let cap = null;
    const flags = {};
    const applyCap = (c) => {
      cap = cap === null ? c : Math.min(cap, c);
    };

    const hasPeak = typeof peakTemp === 'number' && Number.isFinite(peakTemp);

    // 1. Software Rasterizer Fallback
    if (softwareRenderer === true) {
      deductions.push({ label: 'Software Rasterizer Fallback', points: 75 });
      applyCap(25);
      flags.softwareFallback = true;
    }

    // 2. Thermal Curve (aligned 92°C dGPU vs 98°C iGPU/SoC)
    if (!isIgpuSoc) {
      const cpuCausedStop = Boolean(autoStopped && killSource === 'cpu');
      if (cpuCausedStop) {
        flags.cpuThermalStop = true;
      }
      const dgpuAutoStop = Boolean(autoStopped && killSource !== 'cpu');
      if ((hasPeak && peakTemp >= CONSTANTS.GPU_KILL_TEMP_C) || dgpuAutoStop) {
        const label = hasPeak
          ? `GPU Thermal ${Math.round(peakTemp)}°C (≥92°C / Auto-Stop)`
          : 'GPU Thermal Kill-Switch Auto-Stop (≥92°C)';
        deductions.push({ label, points: 50 });
        applyCap(40);
      } else if (hasPeak && peakTemp >= 89) {
        deductions.push({ label: `GPU Thermal ${Math.round(peakTemp)}°C (89–91°C)`, points: 30 });
        applyCap(65);
      } else if (hasPeak && peakTemp >= 85) {
        deductions.push({ label: `GPU Thermal ${Math.round(peakTemp)}°C (85–88°C)`, points: 15 });
        applyCap(85);
      } else if (hasPeak && peakTemp >= 75) {
        deductions.push({ label: `GPU Thermal ${Math.round(peakTemp)}°C (75–84°C)`, points: 5 });
      }
    } else {
      if ((hasPeak && peakTemp >= CONSTANTS.CPU_KILL_TEMP_C) || Boolean(autoStopped)) {
        const label = hasPeak
          ? `SoC Thermal ${Math.round(peakTemp)}°C (≥98°C / Auto-Stop)`
          : 'SoC Thermal Kill-Switch Auto-Stop (≥98°C)';
        deductions.push({ label, points: 50 });
        applyCap(40);
      } else if (hasPeak && peakTemp >= 95) {
        deductions.push({ label: `SoC Thermal ${Math.round(peakTemp)}°C (95–97°C)`, points: 30 });
        applyCap(65);
      } else if (hasPeak && peakTemp >= 90) {
        deductions.push({ label: `SoC Thermal ${Math.round(peakTemp)}°C (90–94°C)`, points: 15 });
        applyCap(85);
      } else if (hasPeak && peakTemp >= 85) {
        deductions.push({ label: `SoC Thermal ${Math.round(peakTemp)}°C (85–89°C)`, points: 5 });
      }
    }

    // 3. Locked-Soak Throughput Drop (strictly guarded against null/NaN)
    const hasStability = typeof stabilityPct === 'number' && Number.isFinite(stabilityPct);
    const dropPct = hasStability ? Math.max(0, 100 - stabilityPct) : 0;
    if (hasStability) {
      if (dropPct > 35) {
        deductions.push({ label: `Locked-Soak Throughput Drop ${Math.round(dropPct)}% (>35%)`, points: 45 });
        applyCap(45);
      } else if (dropPct >= 20) {
        deductions.push({ label: `Locked-Soak Throughput Drop ${Math.round(dropPct)}% (20–35%)`, points: 25 });
        applyCap(70);
      } else if (dropPct >= 10) {
        deductions.push({ label: `Locked-Soak Throughput Drop ${Math.round(dropPct)}% (10–19%)`, points: 10 });
      }
    }

    // 4. Freeze / Near-TDR Spikes (independent of dropPct)
    const spikes = (typeof tdrSpikes === 'number' && Number.isFinite(tdrSpikes))
      ? Math.max(0, Math.floor(tdrSpikes))
      : 0;
    if (spikes >= 5) {
      deductions.push({ label: `Severe Freeze / Near-TDR Spikes (${spikes}× >500ms)`, points: 45 });
      applyCap(45);
    } else if (spikes >= 2) {
      deductions.push({ label: `Freeze / Near-TDR Spikes (${spikes}× >500ms)`, points: 15 });
      applyCap(85);
    }

    // 5. WebGL Context Lost
    const ctxLostCount = (typeof contextLost === 'number' && Number.isFinite(contextLost))
      ? Math.max(0, Math.floor(contextLost))
      : (contextLost ? 1 : 0);
    if (ctxLostCount > 0) {
      deductions.push({ label: `WebGL Context Lost / Driver Reset (${ctxLostCount}×)`, points: 50 });
      applyCap(35);
      flags.contextLost = true;
    }

    // 6. Visual Artifacts / Glitches
    if (artifactsFlagged === true) {
      deductions.push({ label: 'Visual Artifacts / Glitches Flagged', points: 70 });
      applyCap(20);
      flags.artifacts = true;
    }

    let score = 100;
    for (const d of deductions) {
      score -= d.points;
    }
    if (cap !== null) {
      score = Math.min(score, cap);
    }
    score = Math.max(0, Math.min(100, Math.round(score)));
    const status = score >= 80 ? 'pass' : score >= 55 ? 'warn' : 'fail';

    return { score, status, deductions, cap, flags };
  }

  function normalizeSlotResult(task) {
    if (!task || typeof task !== 'object') return null;
    const score = (typeof task.score === 'number' && Number.isFinite(task.score))
      ? Math.max(0, Math.min(100, Math.round(task.score)))
      : (task.status === 'fail' ? 20 : task.status === 'warn' ? 65 : 100);
    let status = (task.status === 'fail' || task.status === 'warn' || task.status === 'pass')
      ? task.status
      : (score >= 80 ? 'pass' : score >= 55 ? 'warn' : 'fail');
    if (score < 55) status = 'fail';
    else if (score < 80 && status === 'pass') status = 'warn';

    const cap = (typeof task.cap === 'number' && Number.isFinite(task.cap)) ? task.cap : null;
    const seen = new Set();
    const deductions = [];
    if (Array.isArray(task.deductions)) {
      for (const d of task.deductions) {
        if (!d || typeof d !== 'object') continue;
        const item = { label: String(d.label || ''), points: Number(d.points) || 0 };
        const key = `${item.label}::${item.points}`;
        if (!seen.has(key)) {
          seen.add(key);
          deductions.push(item);
        }
      }
    }

    const flags = {};
    if (task.flags && typeof task.flags === 'object') {
      for (const [k, v] of Object.entries(task.flags)) {
        if (v) flags[k] = true;
      }
    }

    const peakTempC = (typeof task.peakTempC === 'number' && Number.isFinite(task.peakTempC))
      ? task.peakTempC
      : null;
    const detail = (typeof task.detail === 'string' && task.detail.trim())
      ? task.detail
      : `Score ${score}/100`;

    return { score, status, cap, deductions, flags, peakTempC, detail };
  }

  function mergeGpuTaskResults(task1, task3) {
    const t1 = normalizeSlotResult(task1);
    const t3 = normalizeSlotResult(task3);
    if (!t1 && !t3) return null;
    if (!t1) return t3;
    if (!t3) return t1;

    const score = Math.min(t1.score, t3.score);
    const rank = { pass: 0, warn: 1, fail: 2 };
    let status = rank[t1.status] >= rank[t3.status] ? t1.status : t3.status;
    if (score < 55) status = 'fail';
    else if (score < 80 && status === 'pass') status = 'warn';

    const cap = (t1.cap !== null && t3.cap !== null)
      ? Math.min(t1.cap, t3.cap)
      : (t1.cap !== null ? t1.cap : t3.cap);

    const seen = new Set();
    const deductions = [];
    for (const d of [...t1.deductions, ...t3.deductions]) {
      const key = `${d.label}::${d.points}`;
      if (!seen.has(key)) {
        seen.add(key);
        deductions.push({ label: d.label, points: d.points });
      }
    }

    const flags = {};
    for (const k of Object.keys(t1.flags)) {
      if (t1.flags[k]) flags[k] = true;
    }
    for (const k of Object.keys(t3.flags)) {
      if (t3.flags[k]) flags[k] = true;
    }

    const peakTempC = (t1.peakTempC !== null && t3.peakTempC !== null)
      ? Math.max(t1.peakTempC, t3.peakTempC)
      : (t1.peakTempC !== null ? t1.peakTempC : t3.peakTempC);

    const detail = (t1.score < t3.score || (t1.score === t3.score && rank[t1.status] >= rank[t3.status]))
      ? t1.detail
      : t3.detail;

    return { score, status, cap, deductions, flags, peakTempC, detail };
  }

  function factorWorkload(targetW) {
    const num = Number(targetW);
    const clampedW = Math.max(
      CONSTANTS.GPU_MIN_ITERATIONS,
      Math.min(
        CONSTANTS.GPU_MAX_WORK,
        Math.round(Number.isFinite(num) ? num : CONSTANTS.GPU_MIN_ITERATIONS)
      )
    );
    const passes = Math.max(
      CONSTANTS.GPU_MIN_PASSES,
      Math.min(CONSTANTS.GPU_MAX_PASSES, Math.ceil(clampedW / CONSTANTS.GPU_MAX_ITERATIONS))
    );
    const iterations = Math.max(
      CONSTANTS.GPU_MIN_ITERATIONS,
      Math.min(CONSTANTS.GPU_MAX_ITERATIONS, Math.round(clampedW / passes))
    );
    return { iterations, passes, workload: iterations * passes };
  }

  function shouldLockSoak({ elapsedSec = 0, emaFrameMs = 0, soakLocked = false } = {}) {
    return Boolean(
      soakLocked ||
      (elapsedSec >= CONSTANTS.GPU_SOAK_MIN_SEC && emaFrameMs >= CONSTANTS.GPU_TARGET_MIN_MS) ||
      elapsedSec >= CONSTANTS.GPU_SOAK_MAX_RAMP_SEC
    );
  }

  function computeNextWorkload({
    iterations = CONSTANTS.GPU_MIN_ITERATIONS,
    passes = CONSTANTS.GPU_MIN_PASSES,
    emaFrameMs = 16,
    dtMs,
    isLockedSoak = false,
    isWarmup = false,
    effectiveFrameMs = 16,
    lastStepDownMs = 0,
    nowMs = 0,
    lastScaleMs = 0,
    tuneIntervalMs = 500
  } = {}) {
    const rawFrameMs = Number(effectiveFrameMs);
    const safeFrameMs = (Number.isFinite(rawFrameMs) && rawFrameMs > 0) ? rawFrameMs : 0.1;
    const clampedInput = Math.min(Math.max(safeFrameMs, 0.1), CONSTANTS.GPU_EMA_CLAMP_MS);
    const rawDt = Number(dtMs);
    const clampedDt = Math.max(
      1,
      Math.min((Number.isFinite(rawDt) && rawDt > 0) ? rawDt : clampedInput, CONSTANTS.GPU_EMA_DT_CLAMP_MS)
    );
    const alpha = 1 - Math.exp(-clampedDt / CONSTANTS.GPU_EMA_TAU_MS);
    const prevEma = (typeof emaFrameMs === 'number' && Number.isFinite(emaFrameMs)) ? emaFrameMs : clampedInput;
    const nextEma = prevEma * (1 - alpha) + clampedInput * alpha;

    const curIter = Math.max(
      CONSTANTS.GPU_MIN_ITERATIONS,
      Math.min(CONSTANTS.GPU_MAX_ITERATIONS, Math.round(Number(iterations) || CONSTANTS.GPU_MIN_ITERATIONS))
    );
    const curPasses = Math.max(
      CONSTANTS.GPU_MIN_PASSES,
      Math.min(CONSTANTS.GPU_MAX_PASSES, Math.round(Number(passes) || CONSTANTS.GPU_MIN_PASSES))
    );

    if (isWarmup) {
      return {
        iterations: curIter,
        passes: curPasses,
        workload: curIter * curPasses,
        emaFrameMs: nextEma,
        tdrSpike: false,
        scaled: false,
        lastScaleMs,
        lastStepDownMs
      };
    }

    const tdrSpike = safeFrameMs > CONSTANTS.GPU_TDR_FRAME_MS;

    if (isLockedSoak) {
      return {
        iterations: curIter,
        passes: curPasses,
        workload: curIter * curPasses,
        emaFrameMs: nextEma,
        tdrSpike,
        scaled: false,
        lastScaleMs,
        lastStepDownMs
      };
    }

    const W = Math.max(CONSTANTS.GPU_MIN_ITERATIONS, curIter * curPasses);
    let nextIter = curIter;
    let nextPasses = curPasses;
    let scaled = false;
    let nextLastScaleMs = lastScaleMs;
    let nextLastStepDownMs = lastStepDownMs;

    if (tdrSpike) {
      if (nowMs - lastStepDownMs >= 300) {
        const f = factorWorkload(W * 0.75);
        nextIter = f.iterations;
        nextPasses = f.passes;
        scaled = (nextIter !== curIter || nextPasses !== curPasses);
        nextLastStepDownMs = nowMs;
        nextLastScaleMs = nowMs;
      }
    } else if (nextEma > CONSTANTS.GPU_STEPDOWN_EMA_MS) {
      if (nowMs - lastStepDownMs >= 300) {
        const gain = Math.max(0.65, Math.min(0.85, CONSTANTS.GPU_TARGET_IDEAL_MS / nextEma));
        const f = factorWorkload(W * gain);
        nextIter = f.iterations;
        nextPasses = f.passes;
        scaled = (nextIter !== curIter || nextPasses !== curPasses);
        nextLastStepDownMs = nowMs;
        nextLastScaleMs = nowMs;
      }
    } else if (nowMs - lastScaleMs >= tuneIntervalMs) {
      if (nextEma < CONSTANTS.GPU_TARGET_MIN_MS) {
        const rawGain = CONSTANTS.GPU_TARGET_IDEAL_MS / Math.max(nextEma, 0.5);
        const maxGain = nextEma < 5 ? 2.0 : nextEma < 12 ? 1.55 : 1.35;
        const gain = Math.max(1.15, Math.min(maxGain, rawGain));
        const f = factorWorkload(W * gain);
        nextIter = f.iterations;
        nextPasses = f.passes;
        scaled = (nextIter !== curIter || nextPasses !== curPasses);
      } else if (nextEma > CONSTANTS.GPU_TARGET_MAX_MS) {
        const gain = Math.max(0.75, Math.min(0.90, CONSTANTS.GPU_TARGET_IDEAL_MS / nextEma));
        const f = factorWorkload(W * gain);
        nextIter = f.iterations;
        nextPasses = f.passes;
        scaled = (nextIter !== curIter || nextPasses !== curPasses);
      }
      nextLastScaleMs = nowMs;
    }

    return {
      iterations: nextIter,
      passes: nextPasses,
      workload: nextIter * nextPasses,
      emaFrameMs: nextEma,
      tdrSpike,
      scaled,
      lastScaleMs: nextLastScaleMs,
      lastStepDownMs: nextLastStepDownMs
    };
  }

  function computeSoakStability(samples) {
    const list = Array.isArray(samples) ? samples : [];
    if (list.length < CONSTANTS.GPU_MIN_SOAK_SAMPLES) {
      return {
        complete: false,
        stabilityPct: null,
        baseAvg: null,
        tailAvg: null,
        sampleCount: list.length
      };
    }

    const values = list.map(s => {
      if (typeof s === 'number') return Number.isFinite(s) ? s : 0;
      const v = Number(s && s.workPerSec);
      return Number.isFinite(v) ? v : 0;
    });

    const sliceLen = Math.max(2, Math.floor(values.length / 4));
    let baseSum = 0;
    for (let i = 0; i < sliceLen; i++) baseSum += values[i];
    let tailSum = 0;
    for (let i = values.length - sliceLen; i < values.length; i++) tailSum += values[i];

    const baseAvg = baseSum / sliceLen;
    const tailAvg = tailSum / sliceLen;
    const stabilityPct = baseAvg > 0
      ? Math.max(0, Math.min(100, Math.round((tailAvg / baseAvg) * 100)))
      : 0;

    return {
      complete: true,
      stabilityPct,
      baseAvg,
      tailAvg,
      sampleCount: values.length
    };
  }

  function computeOnePercentLowFps(soakFrameTimesMs) {
    if (!Array.isArray(soakFrameTimesMs)) return null;
    const valid = soakFrameTimesMs.filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (valid.length < CONSTANTS.GPU_MIN_1PCT_FRAMES) return null;

    valid.sort((a, b) => b - a);
    const worstCount = Math.max(1, Math.ceil(valid.length * 0.01));
    let sum = 0;
    for (let i = 0; i < worstCount; i++) sum += valid[i];
    const avgWorstMs = sum / worstCount;
    if (!(avgWorstMs > 0)) return null;
    return Math.max(0, Math.round(1000 / avgWorstMs));
  }

  function evaluateVramCheckResult({
    allocatedChunks = 0,
    targetChunks = 2,
    chunkMB = 32,
    detectedVramMB = 0,
    targetMB = 64,
    readbackMismatches = 0,
    fatalErrors = 0,
    oomReached = false,
    contextLost = false
  } = {}) {
    const safeAllocated = Math.max(0, Math.floor(Number(allocatedChunks) || 0));
    const safeTargetChunks = Math.max(1, Math.floor(Number(targetChunks) || 1));
    const safeChunkMB = Math.max(1, Number(chunkMB) || 32);
    const testedMB = safeAllocated * safeChunkMB;
    const safeTargetMB = (Number(targetMB) > 0) ? Math.round(Number(targetMB)) : safeTargetChunks * safeChunkMB;
    const safeDetected = Number(detectedVramMB) || 0;
    const safeMismatches = Math.max(0, Math.floor(Number(readbackMismatches) || 0));
    const safeFatalErrors = Math.max(0, Math.floor(Number(fatalErrors) || 0));
    const isContextLost = Boolean(contextLost);
    const isOom = Boolean(oomReached);

    let totalVramLabel = 'Shared / Unknown';
    if (safeDetected >= 1024) {
      const gb = safeDetected / 1024;
      totalVramLabel = Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
    } else if (safeDetected > 0) {
      totalVramLabel = `${Math.round(safeDetected)} MB`;
    }
    const ratioStr = safeDetected > 0
      ? `${testedMB} MB / ${totalVramLabel}`
      : `${testedMB} MB / ${safeTargetMB} MB target`;

    // 1. FAIL precedence
    if (isContextLost || safeMismatches > 0 || safeFatalErrors > 0 || safeAllocated <= 0) {
      let reason = 'Failed to allocate any VRAM chunks (0 MB)';
      if (isContextLost) {
        reason = 'WebGL context lost during VRAM verification';
      } else if (safeMismatches > 0) {
        reason = `${safeMismatches} VRAM readback bit mismatch(es) detected`;
      } else if (safeFatalErrors > 0) {
        reason = `${safeFatalErrors} fatal WebGL error(s) during VRAM verification`;
      }
      return {
        status: 'fail',
        deduction: 70,
        cap: 20,
        globalCap: 50,
        testedMB,
        totalVramLabel,
        ratioStr,
        browserQuotaCapped: false,
        detail: `VRAM FAIL (${ratioStr}) — ${reason}`,
        reason,
        flags: { vramFail: true }
      };
    }

    // 2. WARN precedence
    if (safeAllocated < 2 || (!isOom && safeAllocated < safeTargetChunks)) {
      const reason = safeAllocated < 2
        ? `Partial allocation only (${testedMB} MB < 64 MB minimum)`
        : `Incomplete allocation (${safeAllocated}/${safeTargetChunks} chunks without OOM)`;
      return {
        status: 'warn',
        deduction: 15,
        cap: 85,
        globalCap: null,
        testedMB,
        totalVramLabel,
        ratioStr,
        browserQuotaCapped: false,
        detail: `VRAM Partial (${ratioStr}) — ${reason}`,
        reason,
        flags: {}
      };
    }

    // 3. PASS
    const browserQuotaCapped = Boolean(isOom && safeAllocated < safeTargetChunks);
    const reason = browserQuotaCapped
      ? `Verified ${testedMB} MB cleanly (browser WebGL quota cap reached, 0 bit errors)`
      : `Verified ${testedMB} MB (0 bit errors)`;
    const detail = browserQuotaCapped
      ? `VRAM PASS (${ratioStr}) — Browser quota cap at ${testedMB} MB, 0 bit errors`
      : `VRAM PASS (${ratioStr}) — 0 bit errors`;

    return {
      status: 'pass',
      deduction: 0,
      cap: null,
      globalCap: null,
      testedMB,
      totalVramLabel,
      ratioStr,
      browserQuotaCapped,
      detail,
      reason,
      flags: {}
    };
  }

  // =========================================================================
  // v3.5.0-rev2: Pure Post-Run Offline Analyzers (Tasks A–G), Spike Classifier
  // =========================================================================

  function statusFromScore(score) {
    if (typeof score !== 'number' || !Number.isFinite(score)) return 'FAIL';
    if (score >= CONSTANTS.SCORE_PASS_MIN) return 'PASS';
    if (score >= CONSTANTS.SCORE_WARN_MIN) return 'WARN';
    return 'FAIL';
  }

  function finiteNum(val) {
    return (typeof val === 'number' && Number.isFinite(val)) ? val : null;
  }

  function computeMedian(values) {
    const valid = values.filter(v => typeof v === 'number' && Number.isFinite(v));
    if (valid.length === 0) return null;
    const sorted = valid.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return (sorted.length % 2 === 1) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function computePercentile(values, pct) {
    const valid = values.filter(v => typeof v === 'number' && Number.isFinite(v));
    if (valid.length === 0) return null;
    const sorted = valid.slice().sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
    return sorted[idx];
  }

  function round1(n) {
    return (typeof n === 'number' && Number.isFinite(n)) ? Math.round(n * 10) / 10 : null;
  }

  function round2(n) {
    return (typeof n === 'number' && Number.isFinite(n)) ? Math.round(n * 100) / 100 : null;
  }

  function makeUnifiedResult({
    taskId,
    status,
    score = null,
    summary = '',
    reason = '',
    deductions = [],
    cap = null,
    globalCap = null,
    flags = {},
    metrics = {},
    spikes = null,
    degradation = null
  }) {
    const out = {
      taskId: String(taskId || ''),
      status,
      score,
      summary,
      reason,
      deductions: Array.isArray(deductions) ? deductions.map(d => ({ label: String(d.label || ''), points: Number(d.points) || 0 })) : [],
      cap: finiteNum(cap),
      flags: flags && typeof flags === 'object' ? { ...flags } : {},
      metrics: metrics && typeof metrics === 'object' ? { ...metrics } : {},
      spikes: spikes || null,
      degradation: degradation || null
    };
    if (finiteNum(globalCap) !== null) {
      out.globalCap = globalCap;
    }
    return out;
  }

  function normalizeSample(s, idx) {
    if (typeof s === 'number') {
      return {
        elapsedSec: idx + 1,
        frameTimeMs: (Number.isFinite(s) && s > 0) ? s : null,
        fps: (Number.isFinite(s) && s > 0) ? (1000 / s) : null,
        gpuTemp: null,
        cpuTemp: null,
        gpuPowerW: null,
        cpuPowerW: null,
        batteryPowerW: null,
        gpuClockMhz: null,
        errors: 0,
        contextLost: false
      };
    }
    if (!s || typeof s !== 'object') return null;
    const ft = finiteNum(s.frameTimeMs) !== null && s.frameTimeMs > 0
      ? s.frameTimeMs
      : (finiteNum(s.fps) !== null && s.fps > 0 ? 1000 / s.fps : null);
    const fps = finiteNum(s.fps) !== null && s.fps > 0
      ? s.fps
      : (ft !== null && ft > 0 ? 1000 / ft : null);
    const elapsedSec = finiteNum(s.elapsedSec) !== null ? s.elapsedSec : (idx + 1);
    const battW = finiteNum(s.batteryPowerW) !== null
      ? s.batteryPowerW
      : finiteNum(s.batteryDischargeW);
    return {
      elapsedSec,
      frameTimeMs: ft,
      fps,
      gpuTemp: finiteNum(s.gpuTemp),
      cpuTemp: finiteNum(s.cpuTemp),
      gpuPowerW: finiteNum(s.gpuPowerW),
      cpuPowerW: finiteNum(s.cpuPowerW),
      batteryPowerW: battW,
      gpuClockMhz: finiteNum(s.gpuClockMhz),
      errors: Math.max(0, Math.floor(Number(s.errors) || 0)),
      contextLost: Boolean(s.contextLost)
    };
  }

  function classifyFrameSpikes(samples = [], options = {}) {
    const list = Array.isArray(samples) ? samples : [];
    const mult = (typeof options.spikeMultiplier === 'number' && Number.isFinite(options.spikeMultiplier) && options.spikeMultiplier > 0)
      ? options.spikeMultiplier
      : CONSTANTS.SPIKE_MEDIAN_MULTIPLIER;
    const warmupSec = (typeof options.warmupSec === 'number' && Number.isFinite(options.warmupSec) && options.warmupSec >= 0)
      ? options.warmupSec
      : CONSTANTS.SPIKE_WARMUP_SEC;
    const isDgpu = Boolean(options.isDgpu);

    const normalized = [];
    for (let i = 0; i < list.length; i++) {
      const n = normalizeSample(list[i], i);
      if (n && n.frameTimeMs !== null && n.frameTimeMs > 0) {
        normalized.push(n);
      }
    }

    if (normalized.length === 0) {
      return {
        medianFrameTimeMs: null,
        thresholdMs: null,
        totalSpikes: 0,
        warmupSpikes: 0,
        isolatedSpikes: 0,
        repeatedStutter: false,
        thermalPowerCorrelated: false,
        errorCorrelated: false,
        category: 'NONE',
        penalty: 0,
        cap: null,
        statusImpact: 'PASS',
        note: 'No frame-time samples'
      };
    }

    const postWarmupSamples = normalized.filter(s => s.elapsedSec > warmupSec);
    const medianBase = postWarmupSamples.length > 0 ? postWarmupSamples : normalized;
    const medianFrameTimeMs = computeMedian(medianBase.map(s => s.frameTimeMs));
    const thresholdMs = medianFrameTimeMs * mult;

    const allSpikes = normalized.filter(s => s.frameTimeMs > thresholdMs);
    const warmupSpikeList = allSpikes.filter(s => s.elapsedSec <= warmupSec);
    const postWarmupSpikes = allSpikes.filter(s => s.elapsedSec > warmupSec);

    const medianGpuPower = computeMedian(medianBase.map(s => s.gpuPowerW).filter(v => v !== null && v > 0));
    const medianCpuPower = computeMedian(medianBase.map(s => s.cpuPowerW).filter(v => v !== null && v > 0));
    const medianClock = computeMedian(medianBase.map(s => s.gpuClockMhz).filter(v => v !== null && v > 0));

    const optErrors = (Number(options.contextLost) > 0) || (Number(options.errorCount) > 0);
    const errorCorrelated = postWarmupSpikes.some(s => s.errors > 0 || s.contextLost)
      || (postWarmupSpikes.length > 0 && optErrors);

    const thermalPowerCorrelated = postWarmupSpikes.some(s => {
      const highThermal = (isDgpu && s.gpuTemp !== null && s.gpuTemp >= 85)
        || (s.cpuTemp !== null && s.cpuTemp >= 90);
      const gpuPowerDrop = (medianGpuPower !== null && s.gpuPowerW !== null && s.gpuPowerW <= medianGpuPower * 0.85);
      const cpuPowerDrop = (medianCpuPower !== null && s.cpuPowerW !== null && s.cpuPowerW <= medianCpuPower * 0.85);
      const clockDrop = (medianClock !== null && s.gpuClockMhz !== null && s.gpuClockMhz <= medianClock * 0.85);
      return highThermal || gpuPowerDrop || cpuPowerDrop || clockDrop;
    });

    const repeatedStutter = postWarmupSpikes.length >= 3;
    const isolatedSpikes = (postWarmupSpikes.length >= 1 && postWarmupSpikes.length <= 2 && !errorCorrelated && !thermalPowerCorrelated)
      ? postWarmupSpikes.length
      : 0;

    let category = 'NONE';
    let penalty = 0;
    let cap = null;
    let statusImpact = 'PASS';
    let note = `Stable frame pacing (median ${round1(medianFrameTimeMs)} ms, 0 spikes > ${round1(thresholdMs)} ms)`;

    if (errorCorrelated) {
      category = 'ERROR_CORRELATED';
      penalty = 60;
      cap = CONSTANTS.CORRECTNESS_FAIL_CAP;
      statusImpact = 'FAIL';
      note = `${postWarmupSpikes.length} spike(s) correlated with GL error / context lost`;
    } else if (postWarmupSpikes.length >= 3 && thermalPowerCorrelated) {
      category = 'THERMAL_POWER_CORRELATED';
      penalty = 20;
      cap = 75;
      statusImpact = 'WARN';
      note = `${postWarmupSpikes.length} repeated spikes correlated with thermal/power/clock throttling`;
    } else if (postWarmupSpikes.length >= 3) {
      category = 'REPEATED_STUTTER';
      penalty = 20;
      cap = 75;
      statusImpact = 'WARN';
      note = `${postWarmupSpikes.length} repeated post-warmup frame spikes (> ${round1(thresholdMs)} ms)`;
    } else if (postWarmupSpikes.length >= 1 && thermalPowerCorrelated) {
      category = 'THERMAL_POWER_CORRELATED';
      penalty = 10;
      cap = 79;
      statusImpact = 'WARN';
      note = `${postWarmupSpikes.length} post-warmup spike(s) correlated with thermal/power/clock throttling`;
    } else if (postWarmupSpikes.length >= 1) {
      category = 'ISOLATED';
      penalty = postWarmupSpikes.length === 1 ? 0 : 1;
      cap = null;
      statusImpact = 'PASS';
      note = `${postWarmupSpikes.length} isolated post-warmup spike(s) (> ${round1(thresholdMs)} ms); rest of run stable`;
    } else if (warmupSpikeList.length > 0) {
      category = 'WARMUP_ONLY';
      penalty = 0;
      cap = null;
      statusImpact = 'PASS';
      note = `${warmupSpikeList.length} warm-up spike(s) (≤${warmupSec}s) ignored; 0 post-warmup spikes`;
    }

    return {
      medianFrameTimeMs: round2(medianFrameTimeMs),
      thresholdMs: round2(thresholdMs),
      totalSpikes: allSpikes.length,
      warmupSpikes: warmupSpikeList.length,
      isolatedSpikes,
      repeatedStutter,
      thermalPowerCorrelated,
      errorCorrelated,
      category,
      penalty,
      cap,
      statusImpact,
      note
    };
  }

  function analyzePerformanceDegradation(samples = [], options = {}) {
    const list = Array.isArray(samples) ? samples : [];
    const warmupSec = (typeof options.warmupSec === 'number' && Number.isFinite(options.warmupSec) && options.warmupSec >= 0)
      ? options.warmupSec
      : CONSTANTS.SPIKE_WARMUP_SEC;
    const isDgpu = Boolean(options.isDgpu);

    const postWarmup = [];
    for (let i = 0; i < list.length; i++) {
      const n = normalizeSample(list[i], i);
      if (n && n.elapsedSec > warmupSec && n.fps !== null && n.fps > 0) {
        postWarmup.push(n);
      }
    }

    if (postWarmup.length < 6) {
      return {
        available: false,
        degradationPct: null,
        earlyFps: null,
        lateFps: null,
        causes: [],
        note: 'Insufficient post-warmup samples'
      };
    }

    const winLen = Math.max(2, Math.floor(postWarmup.length * 0.25));
    const early = postWarmup.slice(0, winLen);
    const late = postWarmup.slice(postWarmup.length - winLen);

    const earlyFps = computeMedian(early.map(s => s.fps));
    const lateFps = computeMedian(late.map(s => s.fps));
    const degradationPct = (earlyFps !== null && earlyFps > 0 && lateFps !== null)
      ? Math.max(0, Math.round(((earlyFps - lateFps) / earlyFps) * 1000) / 10)
      : 0;

    const causes = [];
    const earlyGpuT = computeMedian(early.map(s => s.gpuTemp));
    const lateGpuT = computeMedian(late.map(s => s.gpuTemp));
    const peakGpuT = postWarmup.reduce((m, s) => (s.gpuTemp !== null ? (m === null ? s.gpuTemp : Math.max(m, s.gpuTemp)) : m), null);
    const earlyCpuT = computeMedian(early.map(s => s.cpuTemp));
    const lateCpuT = computeMedian(late.map(s => s.cpuTemp));
    const peakCpuT = postWarmup.reduce((m, s) => (s.cpuTemp !== null ? (m === null ? s.cpuTemp : Math.max(m, s.cpuTemp)) : m), null);

    const thermalEvidence = (earlyGpuT !== null && lateGpuT !== null && lateGpuT >= earlyGpuT + 5)
      || (earlyCpuT !== null && lateCpuT !== null && lateCpuT >= earlyCpuT + 5)
      || (isDgpu && peakGpuT !== null && peakGpuT >= 85)
      || (peakCpuT !== null && peakCpuT >= 90);
    if (degradationPct >= 5 && thermalEvidence) causes.push('thermal');

    const earlyGpuP = computeMedian(early.map(s => s.gpuPowerW).filter(v => v !== null && v > 0));
    const lateGpuP = computeMedian(late.map(s => s.gpuPowerW).filter(v => v !== null && v > 0));
    const earlyCpuP = computeMedian(early.map(s => s.cpuPowerW).filter(v => v !== null && v > 0));
    const lateCpuP = computeMedian(late.map(s => s.cpuPowerW).filter(v => v !== null && v > 0));
    if ((earlyGpuP !== null && lateGpuP !== null && lateGpuP <= earlyGpuP * 0.90)
      || (earlyCpuP !== null && lateCpuP !== null && lateCpuP <= earlyCpuP * 0.90)) {
      causes.push('power');
    }

    const earlyClk = computeMedian(early.map(s => s.gpuClockMhz).filter(v => v !== null && v > 0));
    const lateClk = computeMedian(late.map(s => s.gpuClockMhz).filter(v => v !== null && v > 0));
    if (earlyClk !== null && lateClk !== null && lateClk <= earlyClk * 0.90) {
      causes.push('clock');
    }

    const causeStr = (degradationPct >= 5 && causes.length > 0) ? ` (${causes.join('/')} evidence)` : '';
    const note = degradationPct > 0
      ? `Throughput changed ${round1(earlyFps)} → ${round1(lateFps)} FPS (−${degradationPct}%)${causeStr}`
      : `Sustained throughput stable (${round1(earlyFps)} → ${round1(lateFps)} FPS)`;

    return {
      available: true,
      degradationPct,
      earlyFps: round1(earlyFps),
      lateFps: round1(lateFps),
      causes,
      note
    };
  }

  function analyzeTaskA({
    supported = true,
    aborted = false,
    contextLost = false,
    softwareRenderer = false,
    totalPixels = 0,
    mismatchPixels = 0,
    maxChannelError = 0,
    tolerance = 1,
    gflops = null,
    elapsedMs = 0,
    errorMessage = null
  } = {}) {
    const metrics = {
      totalPixels: Math.max(0, Math.floor(Number(totalPixels) || 0)),
      mismatchPixels: Math.max(0, Math.floor(Number(mismatchPixels) || 0)),
      maxChannelError: Number(maxChannelError) || 0,
      tolerance: Number(tolerance) >= 0 ? Number(tolerance) : 1,
      gflops: finiteNum(gflops) !== null ? round2(gflops) : null,
      elapsedMs: Math.max(0, Math.round(Number(elapsedMs) || 0))
    };

    if (!supported) {
      return makeUnifiedResult({
        taskId: 'A',
        status: 'UNSUPPORTED',
        score: null,
        summary: 'GPU Compute unsupported on this context',
        reason: errorMessage || 'WebGL compute shader workload unsupported',
        metrics
      });
    }
    if (aborted) {
      return makeUnifiedResult({
        taskId: 'A',
        status: 'INCOMPLETE',
        score: null,
        summary: 'GPU Compute aborted by user',
        reason: 'Stopped before verification completed',
        metrics
      });
    }
    if (contextLost || errorMessage) {
      return makeUnifiedResult({
        taskId: 'A',
        status: 'ERROR',
        score: 20,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: contextLost ? 'WebGL Context Lost during Compute' : `Compute Error: ${errorMessage}`, points: 80 }],
        flags: { contextLost: true },
        summary: 'GPU Compute ERROR — context lost or runtime error',
        reason: errorMessage || 'WebGL context lost during deterministic compute kernel',
        metrics
      });
    }
    if (softwareRenderer) {
      return makeUnifiedResult({
        taskId: 'A',
        status: 'FAIL',
        score: 25,
        cap: 25,
        deductions: [{ label: 'Software Rasterizer Fallback', points: 75 }],
        flags: { softwareFallback: true },
        summary: 'GPU Compute FAIL — software rasterizer fallback',
        reason: 'Running on software rasterizer instead of hardware GPU',
        metrics
      });
    }
    if (metrics.mismatchPixels > 0 || metrics.maxChannelError > metrics.tolerance) {
      return makeUnifiedResult({
        taskId: 'A',
        status: 'FAIL',
        score: 20,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: `Compute Output Mismatch (${metrics.mismatchPixels} px, max Δ${metrics.maxChannelError})`, points: 80 }],
        flags: { computeError: true },
        summary: `GPU Compute FAIL — ${metrics.mismatchPixels} mismatched pixel(s)`,
        reason: `GPU output diverged from CPU reference (${metrics.mismatchPixels}/${metrics.totalPixels} px, max channel error ${metrics.maxChannelError} > tolerance ${metrics.tolerance})`,
        metrics
      });
    }

    const gflopsStr = metrics.gflops !== null ? `${metrics.gflops} GFLOP/s` : 'N/A GFLOP/s';
    return makeUnifiedResult({
      taskId: 'A',
      status: 'PASS',
      score: 100,
      summary: `GPU Compute PASS — ${gflopsStr}, 0 mismatches`,
      reason: `Deterministic shader verified ${metrics.totalPixels} pixels within ≤${metrics.tolerance} LSB tolerance (0 mismatches, ${gflopsStr})`,
      metrics
    });
  }

  function analyzeTaskB({
    supported = true,
    aborted = false,
    contextLost = false,
    softwareRenderer = false,
    uploadMedianMBs = null,
    readbackMedianMBs = null,
    sizesMB = [4, 16, 64],
    errors = 0,
    errorMessage = null
  } = {}) {
    const labelPrefix = 'Host↔GPU Transfer Bandwidth (not internal VRAM bandwidth)';
    const metrics = {
      uploadMedianMBs: finiteNum(uploadMedianMBs) !== null ? round1(uploadMedianMBs) : null,
      readbackMedianMBs: finiteNum(readbackMedianMBs) !== null ? round1(readbackMedianMBs) : null,
      sizesMB: Array.isArray(sizesMB) ? sizesMB.slice() : [4, 16, 64],
      errors: Math.max(0, Math.floor(Number(errors) || 0))
    };

    if (!supported) {
      return makeUnifiedResult({
        taskId: 'B',
        status: 'UNSUPPORTED',
        score: null,
        summary: `${labelPrefix} — unsupported`,
        reason: errorMessage || `${labelPrefix} test unsupported on this context`,
        metrics
      });
    }
    if (aborted) {
      return makeUnifiedResult({
        taskId: 'B',
        status: 'INCOMPLETE',
        score: null,
        summary: `${labelPrefix} — aborted`,
        reason: 'Stopped before transfer benchmark completed',
        metrics
      });
    }
    if (contextLost || metrics.errors > 0 || errorMessage) {
      return makeUnifiedResult({
        taskId: 'B',
        status: 'ERROR',
        score: 20,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: contextLost ? 'WebGL Context Lost during Memory Transfer' : `Memory Transfer Error (${metrics.errors || 1})`, points: 80 }],
        flags: { contextLost: Boolean(contextLost) },
        summary: `${labelPrefix} — ERROR`,
        reason: errorMessage || (contextLost ? 'WebGL context lost during Host↔GPU transfer' : `${metrics.errors} GL error(s) during Host↔GPU transfer`),
        metrics
      });
    }
    if (softwareRenderer) {
      return makeUnifiedResult({
        taskId: 'B',
        status: 'FAIL',
        score: 25,
        cap: 25,
        deductions: [{ label: 'Software Rasterizer Fallback', points: 75 }],
        flags: { softwareFallback: true },
        summary: `${labelPrefix} — FAIL (software fallback)`,
        reason: 'Running on software rasterizer instead of hardware GPU',
        metrics
      });
    }

    const upStr = metrics.uploadMedianMBs !== null ? `${metrics.uploadMedianMBs} MB/s` : 'N/A';
    const rbStr = metrics.readbackMedianMBs !== null ? `${metrics.readbackMedianMBs} MB/s` : 'N/A';
    return makeUnifiedResult({
      taskId: 'B',
      status: 'PASS',
      score: 100,
      summary: `${labelPrefix} — H2D ${upStr} / D2H ${rbStr}`,
      reason: `${labelPrefix} measured across ${metrics.sizesMB.join('/')} MB buffers (observational; 0 transfer errors)`,
      metrics
    });
  }

  function analyzeTaskC({
    supported = true,
    aborted = false,
    softwareRenderer = false,
    allocatedChunks = 0,
    targetChunks = 2,
    chunkMB = 32,
    detectedVramMB = 0,
    targetMB = 64,
    readbackMismatches = 0,
    fatalErrors = 0,
    oomReached = false,
    deferredOomInVerify = false,
    contextLost = false
  } = {}) {
    if (!supported) {
      return makeUnifiedResult({
        taskId: 'C',
        status: 'UNSUPPORTED',
        score: null,
        summary: 'VRAM Capacity & Integrity unsupported',
        reason: 'WebGL VRAM allocation workload unsupported on this context',
        metrics: { allocatedChunks: 0, targetChunks, testedMB: 0 }
      });
    }
    if (aborted) {
      return makeUnifiedResult({
        taskId: 'C',
        status: 'INCOMPLETE',
        score: null,
        summary: 'VRAM Capacity & Integrity aborted',
        reason: 'Stopped before VRAM verification completed',
        metrics: { allocatedChunks, targetChunks, testedMB: allocatedChunks * chunkMB }
      });
    }
    if (softwareRenderer) {
      return makeUnifiedResult({
        taskId: 'C',
        status: 'FAIL',
        score: 25,
        cap: 25,
        deductions: [{ label: 'Software Rasterizer Fallback', points: 75 }],
        flags: { softwareFallback: true },
        summary: 'VRAM Check FAIL — software rasterizer fallback',
        reason: 'Running on software rasterizer instead of hardware GPU',
        metrics: { allocatedChunks, targetChunks, testedMB: allocatedChunks * chunkMB }
      });
    }

    const effectiveOom = Boolean(oomReached || deferredOomInVerify);
    const vramRes = evaluateVramCheckResult({
      allocatedChunks,
      targetChunks,
      chunkMB,
      detectedVramMB,
      targetMB,
      readbackMismatches,
      fatalErrors,
      oomReached: effectiveOom,
      contextLost
    });

    const status = vramRes.status === 'fail' ? 'FAIL' : vramRes.status === 'warn' ? 'WARN' : 'PASS';
    const rawScore = Math.max(0, 100 - vramRes.deduction);
    const score = vramRes.cap !== null ? Math.min(rawScore, vramRes.cap) : rawScore;
    const deductions = vramRes.deduction > 0 ? [{ label: vramRes.reason, points: vramRes.deduction }] : [];

    return makeUnifiedResult({
      taskId: 'C',
      status,
      score,
      cap: vramRes.cap,
      globalCap: vramRes.globalCap,
      deductions,
      flags: vramRes.flags,
      summary: vramRes.detail,
      reason: deferredOomInVerify && status === 'PASS'
        ? `${vramRes.reason} (deferred OOM during Verify treated as capacity boundary)`
        : vramRes.reason,
      metrics: {
        allocatedChunks,
        targetChunks,
        testedMB: vramRes.testedMB,
        totalVramLabel: vramRes.totalVramLabel,
        ratioStr: vramRes.ratioStr,
        readbackMismatches,
        fatalErrors,
        oomReached: effectiveOom,
        deferredOomInVerify: Boolean(deferredOomInVerify),
        browserQuotaCapped: vramRes.browserQuotaCapped
      }
    });
  }

  function analyzeTaskD({
    supported = true,
    aborted = false,
    contextLost = false,
    softwareRenderer = false,
    frameTimesMs = [],
    samples = [],
    warmupSec = 3,
    isDgpu = false,
    errorMessage = null
  } = {}) {
    if (!supported) {
      return makeUnifiedResult({
        taskId: 'D',
        status: 'UNSUPPORTED',
        score: null,
        summary: 'Graphics Render unsupported',
        reason: errorMessage || 'Offscreen render workload unsupported on this context',
        metrics: {}
      });
    }
    if (aborted) {
      return makeUnifiedResult({
        taskId: 'D',
        status: 'INCOMPLETE',
        score: null,
        summary: 'Graphics Render aborted by user',
        reason: 'Stopped before render benchmark completed',
        metrics: {}
      });
    }
    if (contextLost || errorMessage) {
      return makeUnifiedResult({
        taskId: 'D',
        status: 'ERROR',
        score: 20,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: contextLost ? 'WebGL Context Lost during Render' : `Render Error: ${errorMessage}`, points: 80 }],
        flags: { contextLost: true },
        summary: 'Graphics Render ERROR — context lost or runtime error',
        reason: errorMessage || 'WebGL context lost during offscreen render test',
        metrics: {}
      });
    }
    if (softwareRenderer) {
      return makeUnifiedResult({
        taskId: 'D',
        status: 'FAIL',
        score: 25,
        cap: 25,
        deductions: [{ label: 'Software Rasterizer Fallback', points: 75 }],
        flags: { softwareFallback: true },
        summary: 'Graphics Render FAIL — software rasterizer fallback',
        reason: 'Running on software rasterizer instead of hardware GPU',
        metrics: {}
      });
    }

    // Filter post-warmup frame times if objects with elapsedSec, or use numeric array directly
    const rawFrames = Array.isArray(frameTimesMs) ? frameTimesMs : [];
    const postFrames = [];
    for (let i = 0; i < rawFrames.length; i++) {
      const f = rawFrames[i];
      if (typeof f === 'number' && Number.isFinite(f) && f > 0) {
        postFrames.push(f);
      } else if (f && typeof f === 'object') {
        const ft = finiteNum(f.frameTimeMs);
        const el = finiteNum(f.elapsedSec);
        if (ft !== null && ft > 0 && (el === null || el > warmupSec)) {
          postFrames.push(ft);
        }
      }
    }

    const spikeSource = (Array.isArray(samples) && samples.length > 0) ? samples : postFrames;
    const spikes = classifyFrameSpikes(spikeSource, { warmupSec, isDgpu });

    const p50Ms = round2(computePercentile(postFrames, 50));
    const p95Ms = round2(computePercentile(postFrames, 95));
    const p99Ms = round2(computePercentile(postFrames, 99));
    const maxMs = postFrames.length > 0 ? round2(Math.max(...postFrames)) : null;
    const medianFps = (p50Ms !== null && p50Ms > 0) ? round1(1000 / p50Ms) : null;
    const onePctLowFps = computeOnePercentLowFps(postFrames);

    const deductions = [];
    let cap = null;
    if (spikes.penalty > 0) {
      deductions.push({ label: `Frame Pacing (${spikes.category})`, points: spikes.penalty });
    }
    if (spikes.cap !== null) {
      cap = spikes.cap;
    }

    let score = 100 - spikes.penalty;
    if (cap !== null) score = Math.min(score, cap);
    score = Math.max(0, Math.min(100, Math.round(score)));
    const status = statusFromScore(score);

    const fpsLabel = medianFps !== null ? `${medianFps} FPS median` : 'N/A FPS';
    const lowLabel = onePctLowFps !== null ? `${onePctLowFps} FPS 1% low` : '1% low N/A';

    return makeUnifiedResult({
      taskId: 'D',
      status,
      score,
      cap,
      deductions,
      summary: `Graphics Render ${status} — ${fpsLabel}, ${lowLabel}`,
      reason: `p50 ${p50Ms ?? 'N/A'}ms / p95 ${p95Ms ?? 'N/A'}ms / p99 ${p99Ms ?? 'N/A'}ms • ${spikes.note}`,
      metrics: {
        frameCount: postFrames.length,
        medianFps,
        onePctLowFps,
        p50Ms,
        p95Ms,
        p99Ms,
        maxMs,
        warmupSec
      },
      spikes
    });
  }

  function analyzeTaskE({
    supported = true,
    manualStop = false,
    autoStopped = false,
    autoStopReason = null,
    killSource = null,
    contextLost = 0,
    softwareRenderer = false,
    artifactsFlagged = false,
    isDgpu = false,
    durationPresetSec = 300,
    elapsedSec = 0,
    samples = []
  } = {}) {
    const taskId = 'E';
    if (!supported) {
      return makeUnifiedResult({
        taskId,
        status: 'UNSUPPORTED',
        score: null,
        summary: 'GPU Sustained Stress unsupported',
        reason: 'WebGL sustained stress workload unsupported on this context',
        metrics: { durationPresetSec, elapsedSec }
      });
    }

    const ctxLostCount = (typeof contextLost === 'number' && Number.isFinite(contextLost))
      ? Math.max(0, Math.floor(contextLost))
      : (contextLost ? 1 : 0);

    if (manualStop && !autoStopped && ctxLostCount === 0 && !artifactsFlagged) {
      return makeUnifiedResult({
        taskId,
        status: 'INCOMPLETE',
        score: null,
        summary: `GPU Sustained Stress INCOMPLETE — stopped manually at ${Math.round(elapsedSec)}s / ${durationPresetSec}s`,
        reason: 'Manual stop before preset duration completed',
        metrics: { durationPresetSec, elapsedSec, sampleCount: Array.isArray(samples) ? samples.length : 0 }
      });
    }

    const list = Array.isArray(samples) ? samples : [];
    const norm = [];
    for (let i = 0; i < list.length; i++) {
      const n = normalizeSample(list[i], i);
      if (n) norm.push(n);
    }

    const peakGpuTemp = norm.reduce((m, s) => (s.gpuTemp !== null ? (m === null ? s.gpuTemp : Math.max(m, s.gpuTemp)) : m), null);
    const peakCpuTemp = norm.reduce((m, s) => (s.cpuTemp !== null ? (m === null ? s.cpuTemp : Math.max(m, s.cpuTemp)) : m), null);
    const postWarmup = norm.filter(s => s.elapsedSec > CONSTANTS.SPIKE_WARMUP_SEC);
    const fpsPool = (postWarmup.length > 0 ? postWarmup : norm).map(s => s.fps).filter(v => v !== null && v > 0);
    const ftPool = (postWarmup.length > 0 ? postWarmup : norm).map(s => s.frameTimeMs).filter(v => v !== null && v > 0);

    const medianFps = round1(computeMedian(fpsPool));
    const onePctLowFps = computeOnePercentLowFps(ftPool);

    const avgOf = (arr) => {
      const v = arr.filter(x => x !== null);
      if (!v.length) return null;
      return round1(v.reduce((a, b) => a + b, 0) / v.length);
    };
    const avgGpuPowerW = avgOf(norm.map(s => s.gpuPowerW));
    const avgCpuPowerW = avgOf(norm.map(s => s.cpuPowerW));
    const avgBatteryDischargeW = avgOf(norm.map(s => s.batteryPowerW));

    const spikes = classifyFrameSpikes(list, { isDgpu, contextLost: ctxLostCount });
    const degradation = analyzePerformanceDegradation(list, { isDgpu });

    const deductions = [];
    let cap = null;
    let globalCap = null;
    const flags = {};
    const applyCap = (c) => {
      if (c === null || c === undefined) return;
      cap = cap === null ? c : Math.min(cap, c);
    };

    // 1. Software fallback
    if (softwareRenderer) {
      deductions.push({ label: 'Software Rasterizer Fallback', points: 75 });
      applyCap(25);
      flags.softwareFallback = true;
    }

    // 2. Context lost
    if (ctxLostCount > 0) {
      deductions.push({ label: `WebGL Context Lost / Driver Reset (${ctxLostCount}×)`, points: 50 });
      applyCap(35);
      flags.contextLost = true;
    }

    // 3. Visual artifacts
    if (artifactsFlagged) {
      deductions.push({ label: 'Visual Artifacts / Glitches Flagged', points: 70 });
      applyCap(20);
      globalCap = 50;
      flags.artifacts = true;
    }

    // 4. Thermal curve (aligned dGPU 75/85/89/92°C vs iGPU/SoC 85/90/95/98°C)
    const dropPct = (degradation && degradation.available && typeof degradation.degradationPct === 'number')
      ? degradation.degradationPct
      : 0;
    if (isDgpu) {
      const cpuCausedStop = Boolean(autoStopped && killSource === 'cpu');
      if (cpuCausedStop) {
        flags.cpuThermalStop = true;
      }
      const dgpuAutoStop = Boolean(autoStopped && killSource !== 'cpu');
      if ((peakGpuTemp !== null && peakGpuTemp >= CONSTANTS.GPU_KILL_TEMP_C) || dgpuAutoStop) {
        const label = peakGpuTemp !== null
          ? `GPU Thermal ${Math.round(peakGpuTemp)}°C (≥92°C / Auto-Stop)`
          : 'GPU Thermal Kill-Switch Auto-Stop (≥92°C)';
        deductions.push({ label, points: 50 });
        applyCap(40);
      } else if (peakGpuTemp !== null && peakGpuTemp >= 89) {
        deductions.push({ label: `GPU Thermal ${Math.round(peakGpuTemp)}°C (89–91°C)`, points: 15 });
        applyCap(85);
      } else if (peakGpuTemp !== null && peakGpuTemp >= 85) {
        if (dropPct >= 5) {
          deductions.push({ label: `GPU Thermal ${Math.round(peakGpuTemp)}°C (85–88°C, −${round1(dropPct)}% drop)`, points: 15 });
          applyCap(85);
        } else {
          deductions.push({ label: `GPU Thermal ${Math.round(peakGpuTemp)}°C (85–88°C, stable)`, points: 5 });
        }
      } else if (peakGpuTemp !== null && peakGpuTemp >= 75) {
        deductions.push({ label: `GPU Thermal ${Math.round(peakGpuTemp)}°C (75–84°C)`, points: 5 });
      }
    } else {
      const socPeak = peakCpuTemp !== null ? peakCpuTemp : peakGpuTemp;
      if ((socPeak !== null && socPeak >= CONSTANTS.CPU_KILL_TEMP_C) || Boolean(autoStopped)) {
        const label = socPeak !== null
          ? `SoC Thermal ${Math.round(socPeak)}°C (≥98°C / Auto-Stop)`
          : 'SoC Thermal Kill-Switch Auto-Stop (≥98°C)';
        deductions.push({ label, points: 50 });
        applyCap(40);
      } else if (socPeak !== null && socPeak >= 95) {
        deductions.push({ label: `SoC Thermal ${Math.round(socPeak)}°C (95–97°C)`, points: 30 });
        applyCap(65);
      } else if (socPeak !== null && socPeak >= 90) {
        deductions.push({ label: `SoC Thermal ${Math.round(socPeak)}°C (90–94°C)`, points: 15 });
        applyCap(85);
      } else if (socPeak !== null && socPeak >= 85) {
        deductions.push({ label: `SoC Thermal ${Math.round(socPeak)}°C (85–89°C)`, points: 5 });
      }
    }

    // 5. Spikes
    if (spikes.penalty > 0) {
      deductions.push({ label: `Frame Pacing (${spikes.category})`, points: spikes.penalty });
    }
    if (spikes.cap !== null) {
      applyCap(spikes.cap);
    }

    // 6. Performance degradation (WARN observation at >=25%, NEVER auto-FAILs by itself)
    if (degradation.available && degradation.degradationPct >= 25) {
      const causeTag = degradation.causes.length > 0 ? ` (${degradation.causes.join('/')})` : '';
      deductions.push({ label: `Sustained Throughput Drop −${degradation.degradationPct}%${causeTag}`, points: 15 });
      applyCap(79);
    }

    let score = 100;
    for (const d of deductions) score -= d.points;
    if (cap !== null) score = Math.min(score, cap);
    score = Math.max(0, Math.min(100, Math.round(score)));
    const status = ctxLostCount > 0 ? 'ERROR' : statusFromScore(score);

    const reasons = [];
    if (autoStopReason) reasons.push(`Auto-stopped: ${autoStopReason}`);
    if (ctxLostCount > 0) reasons.push(`Context lost ${ctxLostCount}×`);
    if (artifactsFlagged) reasons.push('Visual artifacts flagged');
    reasons.push(spikes.note);
    if (degradation.available) reasons.push(degradation.note);

    return makeUnifiedResult({
      taskId,
      status,
      score,
      cap,
      globalCap,
      deductions,
      flags,
      summary: `GPU Sustained Stress ${status} (${score}/100) — ${medianFps !== null ? `${medianFps} FPS median` : 'no FPS'}`,
      reason: reasons.join(' • '),
      metrics: {
        durationPresetSec,
        elapsedSec,
        sampleCount: norm.length,
        peakGpuTemp,
        peakCpuTemp,
        medianFps,
        onePctLowFps,
        avgGpuPowerW,
        avgCpuPowerW,
        avgBatteryDischargeW,
        autoStopped: Boolean(autoStopped),
        killSource: killSource || null
      },
      spikes,
      degradation
    });
  }

  function analyzeTaskF({
    supported = true,
    aborted = false,
    contextLost = false,
    softwareRenderer = false,
    iterationsCompleted = 0,
    totalMismatches = 0,
    failedIterations = 0,
    maxChannelError = 0,
    tolerance = 1,
    peakGpuTemp = null,
    peakCpuTemp = null,
    elapsedSec = 0,
    errorMessage = null
  } = {}) {
    const metrics = {
      iterationsCompleted: Math.max(0, Math.floor(Number(iterationsCompleted) || 0)),
      totalMismatches: Math.max(0, Math.floor(Number(totalMismatches) || 0)),
      failedIterations: Math.max(0, Math.floor(Number(failedIterations) || 0)),
      maxChannelError: Number(maxChannelError) || 0,
      tolerance: Number(tolerance) >= 0 ? Number(tolerance) : 1,
      peakGpuTemp: finiteNum(peakGpuTemp),
      peakCpuTemp: finiteNum(peakCpuTemp),
      elapsedSec: Math.max(0, Math.round(Number(elapsedSec) || 0))
    };

    if (!supported) {
      return makeUnifiedResult({
        taskId: 'F',
        status: 'UNSUPPORTED',
        score: null,
        summary: 'Repeated Correctness unsupported',
        reason: errorMessage || 'Repeated compute correctness workload unsupported',
        metrics
      });
    }
    // Failures are NEVER hidden by averaging or aborting
    if (metrics.totalMismatches > 0 || metrics.failedIterations > 0) {
      return makeUnifiedResult({
        taskId: 'F',
        status: 'FAIL',
        score: 15,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: `Repeated Compute Failure (${metrics.failedIterations || 1} iter, ${metrics.totalMismatches} mismatches)`, points: 85 }],
        flags: { computeError: true },
        summary: `Repeated Correctness FAIL — ${metrics.totalMismatches} mismatch(es) across ${metrics.iterationsCompleted} iterations`,
        reason: `Intermittent/thermal compute error detected (${metrics.failedIterations || 1} failing iteration(s), ${metrics.totalMismatches} mismatched pixel(s), max Δ${metrics.maxChannelError})`,
        metrics
      });
    }
    if (aborted) {
      return makeUnifiedResult({
        taskId: 'F',
        status: 'INCOMPLETE',
        score: null,
        summary: `Repeated Correctness INCOMPLETE — aborted after ${metrics.iterationsCompleted} clean iterations`,
        reason: 'Manual stop before repeated correctness duration completed',
        metrics
      });
    }
    if (contextLost || errorMessage) {
      return makeUnifiedResult({
        taskId: 'F',
        status: 'ERROR',
        score: 20,
        cap: CONSTANTS.CORRECTNESS_FAIL_CAP,
        deductions: [{ label: contextLost ? 'WebGL Context Lost during Repeated Correctness' : `Repeated Correctness Error: ${errorMessage}`, points: 80 }],
        flags: { contextLost: true },
        summary: 'Repeated Correctness ERROR — context lost or runtime error',
        reason: errorMessage || 'WebGL context lost during repeated correctness loop',
        metrics
      });
    }
    if (softwareRenderer) {
      return makeUnifiedResult({
        taskId: 'F',
        status: 'FAIL',
        score: 25,
        cap: 25,
        deductions: [{ label: 'Software Rasterizer Fallback', points: 75 }],
        flags: { softwareFallback: true },
        summary: 'Repeated Correctness FAIL — software rasterizer fallback',
        reason: 'Running on software rasterizer instead of hardware GPU',
        metrics
      });
    }

    return makeUnifiedResult({
      taskId: 'F',
      status: 'PASS',
      score: 100,
      summary: `Repeated Correctness PASS — ${metrics.iterationsCompleted}/${metrics.iterationsCompleted} clean iterations`,
      reason: `All ${metrics.iterationsCompleted} multi-seed compute iterations matched CPU reference with 0 mismatches`,
      metrics
    });
  }

  function analyzeTaskG(input = {}) {
    const {
      gpuOnlyMedianFps = null,
      acDrainDetected = false,
      acDrainDetail = null,
      acBatteryDropPct = 0,
      maxBatteryDischargeOnAcW = null,
      ...taskEInput
    } = input || {};

    const base = analyzeTaskE(taskEInput);
    const combinedMedianFps = base.metrics.medianFps;
    const baselineFps = finiteNum(gpuOnlyMedianFps);
    const fpsDeltaPct = (baselineFps !== null && baselineFps > 0 && combinedMedianFps !== null)
      ? round1(((combinedMedianFps - baselineFps) / baselineFps) * 100)
      : null;

    const flags = { ...base.flags };
    if (acDrainDetected) {
      flags.acDrain = true;
    }

    const extraReasons = [];
    if (fpsDeltaPct !== null) {
      const sign = fpsDeltaPct > 0 ? '+' : '';
      extraReasons.push(`Combined vs GPU-only: ${sign}${fpsDeltaPct}% (${combinedMedianFps} vs ${baselineFps} FPS)`);
    }
    if (acDrainDetected) {
      extraReasons.push(acDrainDetail || `AC battery drain detected (${acBatteryDropPct}% drop; scored in Battery category)`);
    }
    if (flags.cpuThermalStop) {
      extraReasons.push('Stopped by CPU thermal ceiling (dGPU remained within safe range)');
    }

    const reason = [base.reason, ...extraReasons].filter(Boolean).join(' • ');
    const summary = base.status === 'INCOMPLETE' || base.status === 'UNSUPPORTED'
      ? base.summary.replace('GPU Sustained Stress', 'CPU + GPU Combined Stress')
      : `CPU + GPU Combined Stress ${base.status} (${base.score}/100) — ${combinedMedianFps !== null ? `${combinedMedianFps} FPS median` : 'no FPS'}`;

    return makeUnifiedResult({
      taskId: 'G',
      status: base.status,
      score: base.score,
      cap: base.cap,
      globalCap: base.globalCap,
      deductions: base.deductions,
      flags,
      summary,
      reason,
      metrics: {
        ...base.metrics,
        gpuOnlyMedianFps: baselineFps,
        combinedMedianFps,
        fpsDeltaPct,
        acDrainDetected: Boolean(acDrainDetected),
        acBatteryDropPct: Number(acBatteryDropPct) || 0,
        maxBatteryDischargeOnAcW: finiteNum(maxBatteryDischargeOnAcW)
      },
      spikes: base.spikes,
      degradation: base.degradation
    });
  }

  function mergeGpuTaskResultsList(results = []) {
    if (!Array.isArray(results) || results.length === 0) return null;
    let acc = null;
    let lowestGlobalCap = null;

    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const rawStatus = typeof item.status === 'string' ? item.status.toUpperCase() : '';
      if (rawStatus === 'INCOMPLETE' || rawStatus === 'UNSUPPORTED') continue;

      const mappedStatus = (rawStatus === 'ERROR' || rawStatus === 'FAIL')
        ? 'fail'
        : rawStatus === 'WARN'
          ? 'warn'
          : rawStatus === 'PASS'
            ? 'pass'
            : item.status;

      const normalizedInput = {
        score: item.score,
        status: mappedStatus,
        cap: item.cap,
        deductions: item.deductions,
        flags: item.flags,
        peakTempC: finiteNum(item.peakTempC) !== null
          ? item.peakTempC
          : (item.metrics ? (finiteNum(item.metrics.peakGpuTemp) ?? finiteNum(item.metrics.peakCpuTemp)) : null),
        detail: item.detail || item.summary || item.reason
      };

      if (finiteNum(item.globalCap) !== null) {
        lowestGlobalCap = lowestGlobalCap === null ? item.globalCap : Math.min(lowestGlobalCap, item.globalCap);
      }

      acc = acc === null ? normalizeSlotResult(normalizedInput) : mergeGpuTaskResults(acc, normalizedInput);
    }

    if (acc && lowestGlobalCap !== null) {
      acc.globalCap = lowestGlobalCap;
    }
    return acc;
  }

  return Object.freeze({
    CONSTANTS,
    ...CONSTANTS,
    isSoftwareRenderer,
    isBasicDisplayAdapter,
    isDiscreteGpu,
    hasDualGpuControllers,
    formatShortRenderer,
    getSlotKeys,
    updateThermalKillState,
    computeAdaptiveGpuScore,
    mergeGpuTaskResults,
    factorWorkload,
    shouldLockSoak,
    computeNextWorkload,
    computeSoakStability,
    computeOnePercentLowFps,
    evaluateVramCheckResult,
    statusFromScore,
    classifyFrameSpikes,
    analyzePerformanceDegradation,
    analyzeTaskA,
    analyzeTaskB,
    analyzeTaskC,
    analyzeTaskD,
    analyzeTaskE,
    analyzeTaskF,
    analyzeTaskG,
    mergeGpuTaskResultsList
  });
});
