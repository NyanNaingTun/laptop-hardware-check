# ARCHITECTURE.md — 🦁 FlameLion DeskCheck v3.5.0

A concise architectural guide covering the Electron shell, Express REST & Socket.IO backend, persistent Windows telemetry worker, 8-category deduction scoring engine, and the **Tasks A–G Deterministic Post-Run GPU Suite** (detailed spec in `GPU_SYSTEM_DESIGN.md`).

---

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Electron["Electron Desktop Shell (FlameLion-DeskCheck-3.5.0.exe)"]
    Main["electron/main.js<br/>BrowserWindow + powerSaveBlocker + IPC (switch-gpu, save-pdf, set-stress-active)"]
    Preload["electron/preload.js<br/>window.flameLionAPI"]
    UI["public/index.html + styles.css + app.js<br/>public/gpu-logic.js + public/gpu-tasks.js<br/>Tasks A–G GPU Suite + Offline Post-Run Analyzer + Result Cards"]
  end

  subgraph Backend["Local Express + Socket.IO Server (127.0.0.1:3456)"]
    API["server/index.js<br/>GET /api/scan, GET/POST /api/session, POST /api/reset-all<br/>POST /api/gpu-stress-state, /api/stress-result, /api/stress-result/clear<br/>POST /api/interactive-result, /api/physical-result, /api/board-result<br/>POST /api/bench/*, /api/stress/cpu/start|stop"]
    HW["server/hardware.js<br/>Persistent PS Telemetry Worker, Benchmarks &<br/>8-Category calculateOverallScore()"]
    CPUW["server/cpu-stress-worker.js<br/>PRIORITY_BELOW_NORMAL fork (+ worker_threads fallback)"]
  end

  subgraph OS["Windows 10/11 Native Telemetry"]
    SI["systeminformation"]
    PS["Persistent PowerShell Worker (UTF-8)<br/>CIM GPUEngine/GPUAdapterMemory, LHM Temp & Power W,<br/>Win32_BIOS, Multi-Battery Status, monotonic seq/batSeq"]
    NV["nvidia-smi<br/>dGPU Temp, VRAM, Util, Power (W)"]
  end

  Main -->|spawns| API
  Main <-->|IPC| Preload
  Preload <--> UI
  UI <-->|HTTP JSON + Socket.IO| API
  API --> HW
  HW --> CPUW
  HW --> SI
  HW --> PS
  HW --> NV
```

---

## 2. 8-Category Deduction Scoring & Deal-Breaker Pipeline

```mermaid
flowchart TD
  Inputs["All Inspection Inputs<br/>• Core (80%): CPU 18%, Storage 17%, RAM 15%, GPU 15%, Battery 15%<br/>• Secondary (20%): Interactive 8%, Physical 7%, Motherboard 5%"] --> Calc["calculateOverallScore()<br/>Start-at-100 Deduction Engine + mergeGpuTaskResultsList(A–G)"]

  Calc --> Norm["N/A Auto-Normalization<br/>Remaining active weights scale to 100%"]
  Norm --> Caps{"Global Deal-Breaker Caps?"}

  Caps -->|Swollen Battery| C35["Cap Overall <= 35"]
  Caps -->|BIOS / MDM Lock<br/>or GPU Crash| C40["Cap Overall <= 40"]
  Caps -->|Failing SMART / RAM Bit Errors<br/>or Liquid Corrosion| C45["Cap Overall <= 45"]
  Caps -->|Dead dGPU / VRAM Fail / Compute Error<br/>Artifacts / CPU Thermal Shutdown| C50["Cap Overall <= 50"]
  Caps -->|No Deal-Breaker| Verdict

  C35 --> Verdict["Final Buyer Verdict<br/>85-100 Strong Buy | 70-84 Buy / Light Negotiate<br/>55-69 Negotiate Price Down | <55 or Cap: Walk Away / Avoid"]
  C40 --> Verdict
  C45 --> Verdict
  C50 --> Verdict
```

---

## 3. Tasks A–G Record-Then-Judge Flow & Dual-GPU Switch

```mermaid
sequenceDiagram
  participant User
  participant UI as public/app.js + gpu-tasks.js
  participant GL as WebGL2 Offscreen FBO / Fence / WebGL1 Fallback
  participant Logic as public/gpu-logic.js (Offline Analyzer)
  participant API as server/index.js
  participant IPC as electron/main.js

  User->>UI: Runs GPU Task A–G (Stress E/G: 5m / 15m / 30m full load)
  loop Real-time Execution (No Program-Side Load Throttling)
    UI->>GL: Fixed full-load shader / compute / transfer / VRAM pattern
    GL-->>UI: Frame time, FPS, readback validation
    API-->>UI: hardware:live (temp, load, clock, power W, AC/battery, seq)
    UI->>UI: Record 1s sample + update live graph
    alt 2 Consecutive Fresh Samples >= Danger Temp (dGPU 92C / iGPU & CPU 98C)
      UI->>UI: Safety Auto-Stop (thermalAutoStop)
    end
  end
  UI->>Logic: Analyze recorded samples offline (spikes, degradation, power, errors)
  Logic-->>UI: Unified Result Card (Status, Score, Data Summary, Reason)
  UI->>API: POST /api/stress-result (merged into 8-category score)
  opt Dual-GPU 2-Step Stepper
    User->>UI: Clicks Switch to dGPU / iGPU
    UI->>IPC: window.flameLionAPI.switchGpu('dgpu' | 'igpu')
    IPC->>IPC: Relaunch Electron with/without --force_high_performance_gpu
  end
```

---

## 4. File-by-File Code Map

| File | Responsibility |
|---|---|
| `GPU_SYSTEM_DESIGN.md` | Authoritative `v3.5.0-rev2` technical design spec for Tasks A–G, offline analyzer, power telemetry, and Windows hardening. |
| `electron/main.js` | Starts the embedded Express + Socket.IO server (with `EADDRINUSE` fallback), creates the anti-throttled Electron window, manages `powerSaveBlocker`, and handles IPC (`switch-gpu`, `save-pdf`, `set-stress-active`). |
| `electron/preload.js` | Exposes safe `window.flameLionAPI` bridge (`switchGpu`, `savePdf`, `setStressActive`) to the renderer. |
| `server/index.js` | Express + Socket.IO server exposing `/api/scan`, non-blocking async atomic `POST /api/session`, `/api/reset-all`, `/api/gpu-stress-state`, `/api/stress-result` (all Tasks A–G keys), `/api/bench/*`, `/api/stress/cpu/start|stop`, and 6s disconnect grace cleanup. |
| `server/hardware.js` | Persistent UTF-8 PowerShell telemetry worker (CIM-first GPU counters, LHM Core/Edge temps & GPU/CPU power W, multi-battery status, monotonic `seq`/`batSeq` with 10s staleness expiry), `nvidia-smi` telemetry, non-blocking benchmarks (async `fs.promises` Disk/Sustained Write/Surface, `setImmediate`-yielding RAM stress, `worker_threads` CPU single-core, `app.asar.unpacked` worker path resolution), and `calculateOverallScore()`. |
| `server/cpu-stress-worker.js` | Isolated `PRIORITY_BELOW_NORMAL` child process for CPU/Combined stress (up to 1800s, `app.asar.unpacked` path resolution, with in-process `worker_threads` fallback). |
| `public/gpu-logic.js` | Shared UMD pure-logic module: GPU classification, Dual-GPU slot keys, thermal kill-switch state machine (`shouldThermalStop`), spike classification, early-vs-late degradation analyzer, and deterministic offline analyzers `analyzeTaskA`–`analyzeTaskG` + `mergeGpuTaskResultsList`. |
| `public/gpu-tasks.js` | Standalone WebGL engines for Tasks A (bit-exact `mod256` compute), B (4/16/64 MB transfer), D (1280×720 FBO + fence/timer query, 30s danger-temp auto-stop), F (75s repeated correctness + danger-temp auto-stop), `rAF`/4ms `yieldToUi()` non-blocking pacing for Tasks A/B/F, and Unified Result Card renderer. |
| `public/index.html` | Multi-tab diagnostic UI with `.task-card` layout for CPU, GPU Tasks A–G (5/15/30m presets), RAM, Storage, Dual-GPU Split Panels, Overview Weighted Points, and Tabbed Rating Guide modal. |
| `public/styles.css` | Dark-theme Precision Hardware Lab styling, `.task-card`, Unified Result Cards, live chart containers, semantic buttons, and tooltips. |
| `public/app.js` | Frontend controller: Task C VRAM Allocate-vs-Verify engine (per-texture yielding with abort rollback), Tasks E/G full-load stress + 1s sample recording, Unplugged / Low-Battery (<20%) stress confirmation guard, XSS-safe session restore, A4 PDF report builder, and live Socket.IO telemetry wiring. |
| `tests/scoring.test.js` | Automated QA unit & integration test suite (**76/76 PASS**, 10 test suites including Suite 10: Low-End to Ultra-High-End & iGPU/dGPU matrix, `shouldThermalStop` early-exit, `onProgress` normalization) validating 8-category scoring, Deal-Breaker Caps, Express APIs, GPU classification, VRAM deferred OOM, and Tasks A–G offline analyzers. |
| `.github/workflows/build-portable.yml` | Manual `workflow_dispatch` GitHub Actions pipeline on `windows-latest` (Node 22) that runs `npm test` + `npm run build:win` and uploads `FlameLion-DeskCheck-3.5.0.exe`. |
