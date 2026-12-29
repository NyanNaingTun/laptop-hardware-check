'use strict';

/**
 * FlameLion DeskCheck — WebGL GPU Tasks Engine (Tasks A, B, D, F + Unified Result Card Renderer)
 * Browser IIFE exporting window.FlameLionGpuTasks (and module.exports in Node).
 */
(function (root, factory) {
  const GpuLogic = (root && root.FlameLionGpuLogic)
    || (typeof require === 'function' ? require('./gpu-logic') : null);
  const api = factory(GpuLogic);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof define === 'function' && define.amd) {
    define(function () { return api; });
  }
  if (root && typeof root === 'object') {
    root.FlameLionGpuTasks = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (GpuLogic) {

  // ---------------------------------------------------------------------------
  // 1. HTML Escaping & Unified Result Card Renderer
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const STATUS_LABELS = Object.freeze({
    PASS: '✅ PASS',
    WARN: '⚠️ WARN',
    FAIL: '❌ FAIL',
    INCOMPLETE: '⏹ INCOMPLETE',
    UNSUPPORTED: '⊘ UNSUPPORTED',
    ERROR: '💥 ERROR'
  });

  function renderResultCardHtml(card) {
    if (!card || typeof card !== 'object') return '';

    const statusUpper = String(card.status || 'ERROR').toUpperCase();
    const statusLower = statusUpper.toLowerCase();
    const badgeLabel = STATUS_LABELS[statusUpper] || `💥 ${statusUpper}`;
    const scoreText = (typeof card.score === 'number' && Number.isFinite(card.score))
      ? `${card.score}/100`
      : '--';

    const chips = [];
    const m = (card.metrics && typeof card.metrics === 'object') ? card.metrics : {};

    if (m.gflops !== null && m.gflops !== undefined) {
      chips.push(`${m.gflops} GFLOP/s`);
    }
    if (m.uploadMedianMBs !== null && m.uploadMedianMBs !== undefined) {
      chips.push(`H2D ${m.uploadMedianMBs} MB/s`);
    }
    if (m.readbackMedianMBs !== null && m.readbackMedianMBs !== undefined) {
      chips.push(`D2H ${m.readbackMedianMBs} MB/s`);
    }
    if (m.ratioStr !== null && m.ratioStr !== undefined && m.ratioStr !== '') {
      chips.push(`VRAM ${m.ratioStr}`);
    }
    if (m.medianFps !== null && m.medianFps !== undefined) {
      chips.push(`${m.medianFps} FPS`);
    }
    if (m.onePctLowFps !== null && m.onePctLowFps !== undefined) {
      chips.push(`1% low ${m.onePctLowFps} FPS`);
    }
    if (m.p95Ms !== null && m.p95Ms !== undefined) {
      chips.push(`p95 ${m.p95Ms}ms`);
    }
    if (m.p99Ms !== null && m.p99Ms !== undefined) {
      chips.push(`p99 ${m.p99Ms}ms`);
    }
    if (m.peakGpuTemp !== null && m.peakGpuTemp !== undefined) {
      chips.push(`Peak GPU ${Math.round(m.peakGpuTemp)}°C`);
    }
    if (m.peakCpuTemp !== null && m.peakCpuTemp !== undefined) {
      chips.push(`Peak CPU ${Math.round(m.peakCpuTemp)}°C`);
    }
    if (m.avgGpuPowerW !== null && m.avgGpuPowerW !== undefined) {
      chips.push(`GPU ${m.avgGpuPowerW}W`);
    }
    if (m.avgCpuPowerW !== null && m.avgCpuPowerW !== undefined) {
      chips.push(`CPU ${m.avgCpuPowerW}W`);
    }
    if (m.avgBatteryDischargeW !== null && m.avgBatteryDischargeW !== undefined) {
      chips.push(`Batt ${m.avgBatteryDischargeW}W`);
    }
    if (m.iterationsCompleted !== null && m.iterationsCompleted !== undefined) {
      chips.push(`${m.iterationsCompleted} iters`);
    }
    if (m.fpsDeltaPct !== null && m.fpsDeltaPct !== undefined) {
      const sign = m.fpsDeltaPct > 0 ? '+' : '';
      chips.push(`ΔFPS ${sign}${m.fpsDeltaPct}%`);
    }
    if (card.spikes && card.spikes.category) {
      chips.push(`Pacing: ${card.spikes.category}`);
    }

    const metricsHtml = chips.length > 0
      ? `<div class="result-card-metrics">${chips.map(c => `<span class="rc-chip">${escapeHtml(c)}</span>`).join('')}</div>`
      : '';

    const summaryHtml = card.summary
      ? `<div class="result-card-summary">${escapeHtml(card.summary)}</div>`
      : '';

    const reasonHtml = card.reason
      ? `<div class="result-card-reason">${escapeHtml(card.reason)}</div>`
      : '';

    return (
      `<div class="result-card rc-${escapeHtml(statusLower)}">` +
        `<div class="result-card-head">` +
          `<span class="rc-badge">${escapeHtml(badgeLabel)}</span>` +
          `<span class="rc-score">${escapeHtml(scoreText)}</span>` +
        `</div>` +
        summaryHtml +
        reasonHtml +
        metricsHtml +
      `</div>`
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Shared Helpers & Isolated WebGL Context Lifecycle
  // ---------------------------------------------------------------------------

  function yieldToUi() {
    return new Promise(resolve => {
      if (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || !document.hidden)) {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(fallbackTimer);
          resolve();
        };
        const fallbackTimer = setTimeout(done, 32);
        requestAnimationFrame(done);
      } else {
        setTimeout(resolve, 4);
      }
    });
  }

  function nowMs() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  function computeMedian(values) {
    if (!Array.isArray(values) || values.length === 0) return null;
    const sorted = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
    if (sorted.length === 0) return null;
    const mid = Math.floor(sorted.length / 2);
    return (sorted.length % 2 === 0)
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }

  function createIsolatedContext({ isDgpu = false, width = 256, height = 256, preferWebGL2 = true } = {}) {
    if (typeof document === 'undefined' || !document.createElement) {
      return { gl: null, isWebGL2: false, supported: false, errorMessage: 'DOM canvas unavailable' };
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const attrs = {
      powerPreference: isDgpu ? 'high-performance' : 'low-power',
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    };

    let gl = null;
    let isWebGL2 = false;
    if (preferWebGL2) {
      gl = canvas.getContext('webgl2', attrs);
      if (gl) isWebGL2 = true;
    }
    if (!gl) {
      gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
    }
    if (!gl) {
      return { gl: null, isWebGL2: false, supported: false, errorMessage: 'WebGL context creation failed' };
    }

    const state = {
      contextLost: gl.isContextLost ? Boolean(gl.isContextLost()) : false
    };

    const onContextLost = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      state.contextLost = true;
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    // Detect renderer via WEBGL_debug_renderer_info
    let renderer = '';
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      }
      if (!renderer) {
        renderer = String(gl.getParameter(gl.RENDERER) || '');
      }
    } catch (_) {
      renderer = '';
    }

    const softwareRenderer = (GpuLogic && typeof GpuLogic.isSoftwareRenderer === 'function')
      ? Boolean(GpuLogic.isSoftwareRenderer(renderer))
      : false;

    const resources = {
      textures: [],
      framebuffers: [],
      buffers: [],
      shaders: [],
      programs: [],
      queries: [],
      syncs: []
    };

    const cleanup = () => {
      try {
        canvas.removeEventListener('webglcontextlost', onContextLost, false);
      } catch (_) {}

      if (gl) {
        try {
          if (!gl.isContextLost()) {
            for (const q of resources.queries) {
              try { gl.deleteQuery(q); } catch (_) {}
            }
            for (const s of resources.syncs) {
              try { gl.deleteSync(s); } catch (_) {}
            }
            for (const fb of resources.framebuffers) {
              try { gl.deleteFramebuffer(fb); } catch (_) {}
            }
            for (const tex of resources.textures) {
              try { gl.deleteTexture(tex); } catch (_) {}
            }
            for (const buf of resources.buffers) {
              try { gl.deleteBuffer(buf); } catch (_) {}
            }
            for (const sh of resources.shaders) {
              try { gl.deleteShader(sh); } catch (_) {}
            }
            for (const prog of resources.programs) {
              try { gl.deleteProgram(prog); } catch (_) {}
            }
          }
        } catch (_) {}

        try {
          const loseExt = gl.getExtension('WEBGL_lose_context');
          if (loseExt && typeof loseExt.loseContext === 'function') {
            loseExt.loseContext();
          }
        } catch (_) {}
      }

      resources.textures.length = 0;
      resources.framebuffers.length = 0;
      resources.buffers.length = 0;
      resources.shaders.length = 0;
      resources.programs.length = 0;
      resources.queries.length = 0;
      resources.syncs.length = 0;
      canvas.width = 1;
      canvas.height = 1;
    };

    return {
      canvas,
      gl,
      isWebGL2,
      supported: true,
      renderer,
      softwareRenderer,
      resources,
      isLost: () => state.contextLost || Boolean(gl.isContextLost && gl.isContextLost()),
      cleanup
    };
  }

  function compileShader(gl, type, source, resources) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to create WebGL shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed: ${log}`);
    }
    if (resources) resources.shaders.push(shader);
    return shader;
  }

  function createProgram(gl, vsSource, fsSource, resources) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource, resources);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource, resources);
    const program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL program');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) || 'Unknown program link error';
      gl.deleteProgram(program);
      throw new Error(`Program link failed: ${log}`);
    }
    if (resources) resources.programs.push(program);
    return program;
  }

  function createFullscreenQuad(gl, program, resources) {
    const buf = gl.createBuffer();
    if (!buf) throw new Error('Failed to create fullscreen quad buffer');
    if (resources) resources.buffers.push(buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const aPos = gl.getAttribLocation(program, 'aPos');
    if (aPos >= 0) {
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    }
    return buf;
  }

  function createRgba8Fbo(gl, width, height, resources) {
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create FBO texture');
    if (resources) resources.textures.push(tex);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fb = gl.createFramebuffer();
    if (!fb) throw new Error('Failed to create framebuffer');
    if (resources) resources.framebuffers.push(fb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Framebuffer incomplete (0x${status.toString(16)})`);
    }
    return { tex, fb };
  }

  // ---------------------------------------------------------------------------
  // 3. Deterministic Integer-Friendly Compute Kernel (shared by Task A & Task F)
  // ---------------------------------------------------------------------------

  const COMPUTE_SIZE = 256;
  const COMPUTE_PIXELS = COMPUTE_SIZE * COMPUTE_SIZE; // 65,536
  const COMPUTE_ITERS = 64;
  // ~18 float ops per iteration (3 channels × (2 mul + 2 add + 1 mod≈2 ops)) -> 1152 FLOPs/pixel estimate
  const COMPUTE_OPS_PER_PIXEL = COMPUTE_ITERS * 18;

  const QUAD_VS = `
    attribute vec2 aPos;
    void main() {
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  // Exact integer-safe power-of-two modular math in IEEE-754 binary32:
  // 1/256 = 0.00390625 = 2^-8 is 100% bit-exact in binary32 (zero reciprocal rounding drift)
  const COMPUTE_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif

    uniform float uSeed;

    float mod256(float x) {
      return x - 256.0 * floor(x * 0.00390625);
    }

    void main() {
      float px = floor(gl_FragCoord.x);
      float py = floor(gl_FragCoord.y);

      float a = mod256(px * 3.0 + py * 5.0 + uSeed);
      float b = mod256(px * 7.0 + py * 11.0 + uSeed * 2.0 + 13.0);
      float c = mod256(px * 13.0 + py * 17.0 + uSeed * 3.0 + 29.0);

      for (int i = 0; i < 64; i++) {
        a = mod256(a * 7.0 + b * 3.0 + 17.0);
        b = mod256(b * 11.0 + c * 5.0 + 23.0);
        c = mod256(c * 13.0 + a * 7.0 + 31.0);
      }

      gl_FragColor = vec4(a / 255.0, b / 255.0, c / 255.0, 1.0);
    }
  `;

  function verifyComputeReadback(pixels, width, height, seed, tolerance = 1) {
    let mismatchPixels = 0;
    let maxChannelError = 0;
    const s = ((seed | 0) & 255);

    for (let py = 0; py < height; py++) {
      const rowOffset = py * width * 4;
      for (let px = 0; px < width; px++) {
        let a = (px * 3 + py * 5 + s) & 255;
        let b = (px * 7 + py * 11 + s * 2 + 13) & 255;
        let c = (px * 13 + py * 17 + s * 3 + 29) & 255;

        for (let i = 0; i < COMPUTE_ITERS; i++) {
          a = (a * 7 + b * 3 + 17) & 255;
          b = (b * 11 + c * 5 + 23) & 255;
          c = (c * 13 + a * 7 + 31) & 255;
        }

        const idx = rowOffset + px * 4;
        const dr = Math.abs(pixels[idx] - a);
        const dg = Math.abs(pixels[idx + 1] - b);
        const db = Math.abs(pixels[idx + 2] - c);
        const err = Math.max(dr, dg, db);
        if (err > maxChannelError) maxChannelError = err;
        if (err > tolerance) mismatchPixels++;
      }
    }

    return {
      totalPixels: width * height,
      mismatchPixels,
      maxChannelError
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Task A — Deterministic GPU Compute & Shader GFLOP/s Estimate
  // ---------------------------------------------------------------------------

  async function runTaskACompute({
    isDgpu = false,
    durationSec = 20,
    shouldAbort = () => false,
    onProgress = () => {}
  } = {}) {
    const targetDurationMs = Math.max(1000, Math.min(30000, Number(durationSec) * 1000 || 20000));
    const ctx = createIsolatedContext({ isDgpu, width: COMPUTE_SIZE, height: COMPUTE_SIZE, preferWebGL2: true });

    if (!ctx.supported) {
      return GpuLogic.analyzeTaskA({ supported: false, errorMessage: ctx.errorMessage });
    }

    const startWall = nowMs();
    try {
      if (ctx.softwareRenderer) {
        return GpuLogic.analyzeTaskA({ softwareRenderer: true });
      }
      if (ctx.isLost()) {
        return GpuLogic.analyzeTaskA({ contextLost: true });
      }

      const { gl, resources } = ctx;
      const program = createProgram(gl, QUAD_VS, COMPUTE_FS, resources);
      gl.useProgram(program);
      createFullscreenQuad(gl, program, resources);
      createRgba8Fbo(gl, COMPUTE_SIZE, COMPUTE_SIZE, resources);
      gl.viewport(0, 0, COMPUTE_SIZE, COMPUTE_SIZE);

      const uSeedLoc = gl.getUniformLocation(program, 'uSeed');
      const readBuf = new Uint8Array(COMPUTE_PIXELS * 4);

      let totalPixelsVerified = 0;
      let mismatchPixels = 0;
      let maxChannelError = 0;
      let totalPixelsProcessed = 0;
      let gpuElapsedMs = 0;
      let batchIndex = 0;
      const dispatchesPerBatch = 8;

      onProgress({ pct: 0, text: 'Initializing deterministic compute kernel...' });

      while (true) {
        if (shouldAbort()) {
          return GpuLogic.analyzeTaskA({
            aborted: true,
            totalPixels: totalPixelsVerified,
            mismatchPixels,
            maxChannelError,
            tolerance: 1,
            elapsedMs: nowMs() - startWall
          });
        }
        if (ctx.isLost()) {
          return GpuLogic.analyzeTaskA({
            contextLost: true,
            totalPixels: totalPixelsVerified,
            mismatchPixels,
            maxChannelError,
            tolerance: 1,
            elapsedMs: nowMs() - startWall
          });
        }

        const seed = (batchIndex * 19 + 7) % 251;
        const t0 = nowMs();
        for (let d = 0; d < dispatchesPerBatch; d++) {
          gl.uniform1f(uSeedLoc, seed);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.finish();
        const dt = nowMs() - t0;

        gpuElapsedMs += Math.max(dt, 0.01);
        totalPixelsProcessed += COMPUTE_PIXELS * dispatchesPerBatch;

        // Readback & verify final dispatch of this batch against CPU reference
        gl.readPixels(0, 0, COMPUTE_SIZE, COMPUTE_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
        const glErr = gl.getError();
        if (glErr !== gl.NO_ERROR) {
          throw new Error(`WebGL error during compute readback: 0x${glErr.toString(16)}`);
        }

        const check = verifyComputeReadback(readBuf, COMPUTE_SIZE, COMPUTE_SIZE, seed, 1);
        totalPixelsVerified += check.totalPixels;
        mismatchPixels += check.mismatchPixels;
        if (check.maxChannelError > maxChannelError) {
          maxChannelError = check.maxChannelError;
        }

        batchIndex++;
        const elapsedMs = nowMs() - startWall;
        const pct = Math.min(99, Math.round((elapsedMs / targetDurationMs) * 100));
        const curGflops = (totalPixelsProcessed * COMPUTE_OPS_PER_PIXEL) / ((gpuElapsedMs / 1000) * 1e9);
        onProgress({
          pct,
          text: `Compute batch #${batchIndex} • ~${curGflops.toFixed(1)} GFLOP/s • ${mismatchPixels} mismatches`
        });

        await yieldToUi();
        if (elapsedMs >= targetDurationMs) break;
      }

      const elapsedMs = nowMs() - startWall;
      const gflops = gpuElapsedMs > 0
        ? (totalPixelsProcessed * COMPUTE_OPS_PER_PIXEL) / ((gpuElapsedMs / 1000) * 1e9)
        : null;

      onProgress({ pct: 100, text: 'GPU Compute verification complete' });
      return GpuLogic.analyzeTaskA({
        supported: true,
        aborted: false,
        contextLost: ctx.isLost(),
        softwareRenderer: false,
        totalPixels: totalPixelsVerified,
        mismatchPixels,
        maxChannelError,
        tolerance: 1,
        gflops,
        elapsedMs
      });
    } catch (err) {
      return GpuLogic.analyzeTaskA({
        contextLost: ctx.isLost(),
        errorMessage: err && err.message ? err.message : String(err),
        elapsedMs: nowMs() - startWall
      });
    } finally {
      ctx.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Task B — Host↔GPU Memory Transfer Bandwidth (4 / 16 / 64 MB)
  // ---------------------------------------------------------------------------

  async function runTaskBTransfer({
    isDgpu = false,
    sizesMB = [4, 16, 64],
    repeats = 3,
    shouldAbort = () => false,
    onProgress = () => {}
  } = {}) {
    const TILE_DIM = 1024; // 1024×1024 RGBA8 = 4 MB, safe for low-end MAX_TEXTURE_SIZE
    const TILE_BYTES = TILE_DIM * TILE_DIM * 4;
    const ctx = createIsolatedContext({ isDgpu, width: TILE_DIM, height: TILE_DIM, preferWebGL2: true });

    if (!ctx.supported) {
      return GpuLogic.analyzeTaskB({ supported: false, sizesMB, errorMessage: ctx.errorMessage });
    }

    try {
      if (ctx.softwareRenderer) {
        return GpuLogic.analyzeTaskB({ softwareRenderer: true, sizesMB });
      }
      if (ctx.isLost()) {
        return GpuLogic.analyzeTaskB({ contextLost: true, sizesMB });
      }

      const { gl, resources } = ctx;
      const { tex, fb } = createRgba8Fbo(gl, TILE_DIM, TILE_DIM, resources);

      // Reusable 4 MB upload & readback buffers
      const uploadBuf = new Uint8Array(TILE_BYTES);
      for (let i = 0; i < TILE_BYTES; i += 4) {
        uploadBuf[i] = (i * 31 + 17) & 255;
        uploadBuf[i + 1] = (i * 13 + 73) & 255;
        uploadBuf[i + 2] = (i * 7 + 191) & 255;
        uploadBuf[i + 3] = 255;
      }
      const readBuf = new Uint8Array(TILE_BYTES);

      const uploadSamples = [];
      const readbackSamples = [];
      const testedSizes = [];
      let errors = 0;
      let oomHit = false;

      const totalSteps = sizesMB.length * repeats * 2;
      let completedSteps = 0;

      onProgress({ pct: 0, text: 'Preparing Host↔GPU transfer buffers...' });

      for (let sIdx = 0; sIdx < sizesMB.length; sIdx++) {
        if (oomHit) break;
        const sizeMB = sizesMB[sIdx];
        const chunks = Math.max(1, Math.round(sizeMB / 4));
        let sizeOk = true;

        for (let r = 0; r < repeats; r++) {
          if (shouldAbort()) {
            return GpuLogic.analyzeTaskB({ aborted: true, sizesMB: testedSizes.length ? testedSizes : sizesMB });
          }
          if (ctx.isLost()) {
            return GpuLogic.analyzeTaskB({ contextLost: true, sizesMB: testedSizes.length ? testedSizes : sizesMB, errors });
          }

          // Host -> Device (Upload)
          gl.bindTexture(gl.TEXTURE_2D, tex);
          const tUp0 = nowMs();
          for (let c = 0; c < chunks; c++) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TILE_DIM, TILE_DIM, gl.RGBA, gl.UNSIGNED_BYTE, uploadBuf);
          }
          gl.finish();
          const dtUpMs = Math.max(nowMs() - tUp0, 0.05);

          const upErr = gl.getError();
          if (upErr === gl.OUT_OF_MEMORY) {
            oomHit = true;
            sizeOk = false;
            break;
          } else if (upErr !== gl.NO_ERROR) {
            errors++;
          } else {
            uploadSamples.push(sizeMB / (dtUpMs / 1000));
          }

          completedSteps++;
          onProgress({
            pct: Math.min(99, Math.round((completedSteps / totalSteps) * 100)),
            text: `Upload ${sizeMB} MB (run ${r + 1}/${repeats})...`
          });
          await yieldToUi();

          if (shouldAbort()) {
            return GpuLogic.analyzeTaskB({ aborted: true, sizesMB: testedSizes.length ? testedSizes : sizesMB });
          }
          if (ctx.isLost()) {
            return GpuLogic.analyzeTaskB({ contextLost: true, sizesMB: testedSizes.length ? testedSizes : sizesMB, errors });
          }

          // Device -> Host (Readback)
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          const tRb0 = nowMs();
          for (let c = 0; c < chunks; c++) {
            gl.readPixels(0, 0, TILE_DIM, TILE_DIM, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
          }
          gl.finish();
          const dtRbMs = Math.max(nowMs() - tRb0, 0.05);

          const rbErr = gl.getError();
          if (rbErr === gl.OUT_OF_MEMORY) {
            oomHit = true;
            sizeOk = false;
            break;
          } else if (rbErr !== gl.NO_ERROR) {
            errors++;
          } else {
            readbackSamples.push(sizeMB / (dtRbMs / 1000));
          }

          completedSteps++;
          onProgress({
            pct: Math.min(99, Math.round((completedSteps / totalSteps) * 100)),
            text: `Readback ${sizeMB} MB (run ${r + 1}/${repeats})...`
          });
          await yieldToUi();
        }

        if (sizeOk) testedSizes.push(sizeMB);
      }

      const uploadMedianMBs = computeMedian(uploadSamples);
      const readbackMedianMBs = computeMedian(readbackSamples);

      onProgress({ pct: 100, text: 'Host↔GPU transfer benchmark complete' });
      return GpuLogic.analyzeTaskB({
        supported: true,
        aborted: false,
        contextLost: ctx.isLost(),
        softwareRenderer: false,
        uploadMedianMBs,
        readbackMedianMBs,
        sizesMB: testedSizes.length ? testedSizes : sizesMB,
        errors
      });
    } catch (err) {
      return GpuLogic.analyzeTaskB({
        contextLost: ctx.isLost(),
        sizesMB,
        errorMessage: err && err.message ? err.message : String(err)
      });
    } finally {
      ctx.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Task D — Fixed 1280×720 Offscreen Graphics Render (Zero Workload Scaling)
  // ---------------------------------------------------------------------------

  const RENDER_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif

    uniform vec2 uResolution;
    uniform float uTime;

    // Fixed 48-iteration procedural raymarch / layered lighting scene
    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
      vec3 ro = vec3(0.0, 0.0, -3.2);
      vec3 rd = normalize(vec3(uv, 1.35));

      float t = 0.0;
      vec3 acc = vec3(0.0);
      float phase = uTime * 0.65;

      for (int i = 0; i < 48; i++) {
        float fi = float(i);
        vec3 p = ro + rd * t;
        float ca = cos(phase + p.z * 0.35);
        float sa = sin(phase + p.z * 0.35);
        p.xy = mat2(ca, -sa, sa, ca) * p.xy;

        vec3 q = mod(p + 1.25, 2.5) - 1.25;
        float dSphere = length(q) - 0.55;
        float dWave = 0.08 * sin(p.x * 3.1 + phase) * cos(p.y * 3.3 - phase);
        float d = max(abs(dSphere + dWave), 0.025);

        float glow = 0.018 / (d + 0.02);
        vec3 col = 0.5 + 0.5 * cos(vec3(0.0, 2.094, 4.188) + fi * 0.12 + p.z * 0.4 + uv.x);
        acc += col * glow;
        t += d * 0.55;
      }

      acc = acc / (1.0 + acc);
      gl_FragColor = vec4(acc, 1.0);
    }
  `;

  function nextAnimationFrame() {
    if (typeof requestAnimationFrame === 'function') {
      return new Promise(resolve => requestAnimationFrame(resolve));
    }
    return new Promise(resolve => setTimeout(() => resolve(nowMs()), 16));
  }

  async function runTaskDRender({
    isDgpu = false,
    durationSec = 30,
    warmupSec = 3,
    shouldAbort = () => false,
    shouldThermalStop = () => false,
    onProgress = () => {}
  } = {}) {
    const targetDurationMs = Math.max(4000, Number(durationSec) * 1000 || 30000);
    const warmupMs = Math.max(0, Number(warmupSec) * 1000 || 3000);
    const ctx = createIsolatedContext({ isDgpu, width: 1280, height: 720, preferWebGL2: true });

    if (!ctx.supported) {
      return GpuLogic.analyzeTaskD({ supported: false, warmupSec, isDgpu, errorMessage: ctx.errorMessage });
    }

    try {
      if (ctx.softwareRenderer) {
        return GpuLogic.analyzeTaskD({ softwareRenderer: true, warmupSec, isDgpu });
      }
      if (ctx.isLost()) {
        return GpuLogic.analyzeTaskD({ contextLost: true, warmupSec, isDgpu });
      }

      const { gl, isWebGL2, resources } = ctx;
      const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 1280;
      const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 1280;
      const limit = Math.min(maxTex, maxRb);
      const width = Math.min(1280, limit);
      const height = Math.min(720, limit);

      const program = createProgram(gl, QUAD_VS, RENDER_FS, resources);
      gl.useProgram(program);
      createFullscreenQuad(gl, program, resources);
      createRgba8Fbo(gl, width, height, resources);
      gl.viewport(0, 0, width, height);

      const uResLoc = gl.getUniformLocation(program, 'uResolution');
      const uTimeLoc = gl.getUniformLocation(program, 'uTime');
      gl.uniform2f(uResLoc, width, height);

      // WebGL2 timer query setup (validated counter bits + disjoint drain)
      let timerExt = null;
      let useTimerQuery = false;
      if (isWebGL2) {
        timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        if (timerExt) {
          const bits = gl.getQuery(timerExt.TIME_ELAPSED_EXT, timerExt.QUERY_COUNTER_BITS_EXT);
          if (bits && bits > 0) {
            gl.getParameter(timerExt.GPU_DISJOINT_EXT); // drain initial disjoint flag
            useTimerQuery = true;
          }
        }
      }

      const pendingQueries = []; // { query, elapsedSec }
      const pendingSyncs = [];
      const MAX_IN_FLIGHT = 2;
      const MAX_PENDING_QUERIES = 4;

      const frameTimesMs = [];
      const wallFrameTimesMs = [];
      const samples = [];
      let bucketFrames = [];
      let lastBucketSec = 0;

      const startWall = nowMs();
      let prevFrameWall = startWall;

      const recordFrameTime = (ftMs, elapsedSec) => {
        if (!Number.isFinite(ftMs) || ftMs <= 0) return;
        if (elapsedSec > warmupSec) {
          frameTimesMs.push(ftMs);
        }
        bucketFrames.push(ftMs);
      };

      const drainTimerQueries = () => {
        if (!useTimerQuery || pendingQueries.length === 0) return;
        const disjoint = Boolean(gl.getParameter(timerExt.GPU_DISJOINT_EXT));
        while (pendingQueries.length > 0) {
          const head = pendingQueries[0];
          const available = gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE);
          if (!available) break;
          pendingQueries.shift();
          const ns = gl.getQueryParameter(head.query, gl.QUERY_RESULT);
          gl.deleteQuery(head.query);
          const qIdx = resources.queries.indexOf(head.query);
          if (qIdx >= 0) resources.queries.splice(qIdx, 1);
          if (!disjoint && typeof ns === 'number' && ns > 0) {
            recordFrameTime(ns / 1e6, head.elapsedSec);
          }
        }
      };

      onProgress({ pct: 0, text: `Rendering ${width}×${height} fixed scene (warmup ${warmupSec}s)...` });

      while (true) {
        if (shouldAbort()) {
          return GpuLogic.analyzeTaskD({ aborted: true, warmupSec, isDgpu });
        }
        const thermalStop = shouldThermalStop && shouldThermalStop();
        if (thermalStop) {
          const killSource = (typeof thermalStop === 'object' && thermalStop.killSource) || (isDgpu ? 'dGPU' : 'CPU');
          const killReason = (typeof thermalStop === 'object' && thermalStop.reason) || `Thermal Kill-Switch triggered (${killSource})`;
          return {
            taskId: 'D',
            status: 'FAIL',
            score: 25,
            cap: (GpuLogic.CONSTANTS && GpuLogic.CONSTANTS.THERMAL_KILL_CAP) || 35,
            deductions: [{ label: `Thermal Kill-Switch (${killSource})`, points: 75 }],
            flags: { thermalAutoStop: true, killSource },
            summary: `Graphics Render FAIL — Thermal auto-stop (${killSource})`,
            reason: killReason,
            metrics: { framesRendered: frameTimesMs.length, elapsedSec: Math.round((nowMs() - startWall) / 1000) },
            thermalAutoStop: true,
            killSource
          };
        }
        if (ctx.isLost()) {
          return GpuLogic.analyzeTaskD({ contextLost: true, warmupSec, isDgpu });
        }

        const now = nowMs();
        const elapsedMs = now - startWall;
        const elapsedSec = elapsedMs / 1000;
        if (elapsedMs >= targetDurationMs) break;

        if (isWebGL2) {
          // Enforce maxInFlight = 2 via fenceSync
          while (pendingSyncs.length >= MAX_IN_FLIGHT) {
            const sync = pendingSyncs[0];
            const status = gl.clientWaitSync(sync, 0, 0);
            if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
              pendingSyncs.shift();
              gl.deleteSync(sync);
              const sIdx = resources.syncs.indexOf(sync);
              if (sIdx >= 0) resources.syncs.splice(sIdx, 1);
            } else {
              break;
            }
          }

          drainTimerQueries();

          let activeQuery = null;
          if (useTimerQuery && pendingQueries.length < MAX_PENDING_QUERIES) {
            activeQuery = gl.createQuery();
            if (activeQuery) {
              resources.queries.push(activeQuery);
              gl.beginQuery(timerExt.TIME_ELAPSED_EXT, activeQuery);
            }
          }

          gl.uniform1f(uTimeLoc, elapsedSec);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          if (activeQuery) {
            gl.endQuery(timerExt.TIME_ELAPSED_EXT);
            pendingQueries.push({ query: activeQuery, elapsedSec });
          }

          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) {
            resources.syncs.push(sync);
            pendingSyncs.push(sync);
          }
          gl.flush();

          const frameEnd = await nextAnimationFrame();
          const wallDt = frameEnd - prevFrameWall;
          prevFrameWall = frameEnd;
          if (elapsedSec > warmupSec && Number.isFinite(wallDt) && wallDt > 0) {
            wallFrameTimesMs.push(wallDt);
          }
          if (!useTimerQuery && wallDt > 0) {
            recordFrameTime(wallDt, elapsedSec);
          }
        } else {
          // WebGL1 fallback: direct rAF + gl.flush() (no readPixels stall)
          gl.uniform1f(uTimeLoc, elapsedSec);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.flush();

          const frameEnd = await nextAnimationFrame();
          const wallDt = frameEnd - prevFrameWall;
          prevFrameWall = frameEnd;
          if (wallDt > 0) {
            recordFrameTime(wallDt, elapsedSec);
          }
        }

        // 1-second sample bucket aggregation
        const wholeSec = Math.floor(elapsedSec);
        if (wholeSec > lastBucketSec && bucketFrames.length > 0) {
          const avgFt = bucketFrames.reduce((a, b) => a + b, 0) / bucketFrames.length;
          const fps = avgFt > 0 ? 1000 / avgFt : 0;
          samples.push({
            elapsedSec: wholeSec,
            frameTimeMs: Number(avgFt.toFixed(2)),
            fps: Number(fps.toFixed(1)),
            errors: 0
          });
          bucketFrames = [];
          lastBucketSec = wholeSec;

          const pct = Math.min(99, Math.round((elapsedMs / targetDurationMs) * 100));
          const phaseLabel = elapsedMs < warmupMs ? 'Warmup' : `${fps.toFixed(1)} FPS`;
          onProgress({
            pct,
            text: `Render ${wholeSec}s / ${Math.round(targetDurationMs / 1000)}s • ${phaseLabel}`
          });
        }
      }

      onProgress({ pct: 100, text: 'Graphics Render benchmark complete' });
      await yieldToUi();

      // Final non-blocking drain of any remaining ready timer queries
      if (useTimerQuery) {
        drainTimerQueries();
      }

      // Non-blocking cleanup of any still-pending queries and sync fences
      while (pendingQueries.length > 0) {
        const item = pendingQueries.shift();
        try { gl.deleteQuery(item.query); } catch (_) { /* ignore */ }
        const qIdx = resources.queries.indexOf(item.query);
        if (qIdx >= 0) resources.queries.splice(qIdx, 1);
      }
      while (pendingSyncs.length > 0) {
        const sync = pendingSyncs.shift();
        try { gl.deleteSync(sync); } catch (_) { /* ignore */ }
        const sIdx = resources.syncs.indexOf(sync);
        if (sIdx >= 0) resources.syncs.splice(sIdx, 1);
      }

      const effectiveFrameTimesMs = (frameTimesMs.length < 20 && wallFrameTimesMs.length > frameTimesMs.length)
        ? wallFrameTimesMs
        : frameTimesMs;

      return GpuLogic.analyzeTaskD({
        supported: true,
        aborted: false,
        contextLost: ctx.isLost(),
        softwareRenderer: false,
        frameTimesMs: effectiveFrameTimesMs,
        samples,
        warmupSec,
        isDgpu
      });
    } catch (err) {
      return GpuLogic.analyzeTaskD({
        contextLost: ctx.isLost(),
        warmupSec,
        isDgpu,
        errorMessage: err && err.message ? err.message : String(err)
      });
    } finally {
      await yieldToUi();
      ctx.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Task F — Repeated Multi-Seed Compute Correctness (1–2m Thermal/Intermittent)
  // ---------------------------------------------------------------------------

  async function runTaskFRepeated({
    isDgpu = false,
    durationSec = 75,
    shouldAbort = () => false,
    shouldThermalStop = () => false,
    onProgress = () => {},
    getTemps = () => ({ gpuTemp: null, cpuTemp: null })
  } = {}) {
    const targetDurationMs = Math.max(5000, Number(durationSec) * 1000 || 75000);
    const ctx = createIsolatedContext({ isDgpu, width: COMPUTE_SIZE, height: COMPUTE_SIZE, preferWebGL2: true });

    if (!ctx.supported) {
      return GpuLogic.analyzeTaskF({ supported: false, errorMessage: ctx.errorMessage });
    }

    const startWall = nowMs();
    let iterationsCompleted = 0;
    let totalMismatches = 0;
    let failedIterations = 0;
    let maxChannelError = 0;
    let peakGpuTemp = null;
    let peakCpuTemp = null;

    const sampleTemps = () => {
      try {
        const t = getTemps() || {};
        if (typeof t.gpuTemp === 'number' && Number.isFinite(t.gpuTemp)) {
          peakGpuTemp = peakGpuTemp === null ? t.gpuTemp : Math.max(peakGpuTemp, t.gpuTemp);
        }
        if (typeof t.cpuTemp === 'number' && Number.isFinite(t.cpuTemp)) {
          peakCpuTemp = peakCpuTemp === null ? t.cpuTemp : Math.max(peakCpuTemp, t.cpuTemp);
        }
      } catch (_) {}
    };

    try {
      if (ctx.softwareRenderer) {
        return GpuLogic.analyzeTaskF({ softwareRenderer: true });
      }
      if (ctx.isLost()) {
        return GpuLogic.analyzeTaskF({ contextLost: true });
      }

      const { gl, resources } = ctx;
      const program = createProgram(gl, QUAD_VS, COMPUTE_FS, resources);
      gl.useProgram(program);
      createFullscreenQuad(gl, program, resources);
      createRgba8Fbo(gl, COMPUTE_SIZE, COMPUTE_SIZE, resources);
      gl.viewport(0, 0, COMPUTE_SIZE, COMPUTE_SIZE);

      const uSeedLoc = gl.getUniformLocation(program, 'uSeed');
      const readBuf = new Uint8Array(COMPUTE_PIXELS * 4);

      onProgress({ pct: 0, text: 'Starting repeated multi-seed correctness loop...' });

      while (true) {
        if (shouldAbort()) {
          return GpuLogic.analyzeTaskF({
            aborted: true,
            iterationsCompleted,
            totalMismatches,
            failedIterations,
            maxChannelError,
            tolerance: 1,
            peakGpuTemp,
            peakCpuTemp,
            elapsedSec: (nowMs() - startWall) / 1000
          });
        }
        const thermalStop = shouldThermalStop && shouldThermalStop();
        if (thermalStop) {
          const killSource = (typeof thermalStop === 'object' && thermalStop.killSource) || (isDgpu ? 'dGPU' : 'CPU');
          const killReason = (typeof thermalStop === 'object' && thermalStop.reason) || `Thermal Kill-Switch triggered (${killSource})`;
          return {
            taskId: 'F',
            status: 'FAIL',
            score: 25,
            cap: (GpuLogic.CONSTANTS && GpuLogic.CONSTANTS.THERMAL_KILL_CAP) || 35,
            deductions: [{ label: `Thermal Kill-Switch (${killSource})`, points: 75 }],
            flags: { thermalAutoStop: true, killSource },
            summary: `Repeated Correctness FAIL — Thermal auto-stop (${killSource})`,
            reason: killReason,
            metrics: {
              iterationsCompleted,
              totalMismatches,
              failedIterations,
              maxChannelError,
              tolerance: 1,
              peakGpuTemp,
              peakCpuTemp,
              elapsedSec: Math.round((nowMs() - startWall) / 1000)
            },
            thermalAutoStop: true,
            killSource
          };
        }
        if (ctx.isLost()) {
          return GpuLogic.analyzeTaskF({
            contextLost: true,
            iterationsCompleted,
            totalMismatches,
            failedIterations,
            maxChannelError,
            tolerance: 1,
            peakGpuTemp,
            peakCpuTemp,
            elapsedSec: (nowMs() - startWall) / 1000
          });
        }

        const seed = (iterationsCompleted * 17 + 3) % 251;
        gl.uniform1f(uSeedLoc, seed);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.readPixels(0, 0, COMPUTE_SIZE, COMPUTE_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);

        const glErr = gl.getError();
        if (glErr !== gl.NO_ERROR) {
          throw new Error(`WebGL error during repeated correctness readback: 0x${glErr.toString(16)}`);
        }

        const check = verifyComputeReadback(readBuf, COMPUTE_SIZE, COMPUTE_SIZE, seed, 1);
        iterationsCompleted++;
        if (check.mismatchPixels > 0 || check.maxChannelError > 1) {
          totalMismatches += check.mismatchPixels;
          failedIterations++;
        }
        if (check.maxChannelError > maxChannelError) {
          maxChannelError = check.maxChannelError;
        }

        sampleTemps();

        const elapsedMs = nowMs() - startWall;
        const pct = Math.min(99, Math.round((elapsedMs / targetDurationMs) * 100));
        onProgress({
          pct,
          text: `Iter #${iterationsCompleted} (seed ${seed}) • ${totalMismatches} mismatches (${failedIterations} failed)`
        });

        await yieldToUi();
        if (elapsedMs >= targetDurationMs) break;
      }

      onProgress({ pct: 100, text: `Repeated correctness complete (${iterationsCompleted} iters, ${totalMismatches} mismatches)` });
      return GpuLogic.analyzeTaskF({
        supported: true,
        aborted: false,
        contextLost: ctx.isLost(),
        softwareRenderer: false,
        iterationsCompleted,
        totalMismatches,
        failedIterations,
        maxChannelError,
        tolerance: 1,
        peakGpuTemp,
        peakCpuTemp,
        elapsedSec: (nowMs() - startWall) / 1000
      });
    } catch (err) {
      return GpuLogic.analyzeTaskF({
        contextLost: ctx.isLost(),
        iterationsCompleted,
        totalMismatches,
        failedIterations,
        maxChannelError,
        tolerance: 1,
        peakGpuTemp,
        peakCpuTemp,
        elapsedSec: (nowMs() - startWall) / 1000,
        errorMessage: err && err.message ? err.message : String(err)
      });
    } finally {
      ctx.cleanup();
    }
  }

  return Object.freeze({
    escapeHtml,
    renderResultCardHtml,
    verifyComputeReadback,
    runTaskACompute,
    runTaskBTransfer,
    runTaskDRender,
    runTaskFRepeated
  });
});
