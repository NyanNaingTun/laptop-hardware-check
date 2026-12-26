# ARCHITECTURE.md — 🦁 FlameLion DeskCheck v3.0.1

A concise architectural guide covering the Electron shell, Express REST & Socket.IO backend, 8-category deduction scoring engine, and Universal Adaptive GPU Stress Engine.

---

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Electron["Electron Desktop Shell (FlameLion-DeskCheck-3.0.1.exe)"]
    Main["electron/main.js<br/>BrowserWindow + IPC (switch-gpu, save-pdf)"]
    Preload["electron/preload.js<br/>window.flameLionAPI"]
    UI["public/index.html + styles.css + app.js<br/>Task-Oriented .task-card UI + Adaptive WebGL Stress<br/>+ Dual-GPU 2-Step Stepper + Tabbed Rating Guide"]
  end

  subgraph Backend["Local Express + Socket.IO Server (127.0.0.1:3456)"]
    API["server/index.js<br/>GET /api/scan<br/>POST /api/interactive-result, /api/stress-result, /api/stress-result/clear<br/>POST /api/physical-result, /api/board-result<br/>POST /api/bench/cpu, /ram, /ram-deep, /disk, /disk-sustained, /surface<br/>POST /api/stress/cpu/start, /api/stress/cpu/stop"]
    HW["server/hardware.js<br/>Telemetry, 10 Core Benchmarks &<br/>8-Category calculateOverallScore()"]
  end

  subgraph OS["Windows 10/11 Native Telemetry"]
    SI["systeminformation"]
    PS["PowerShell / WMI / PDH<br/>Get-PhysicalDisk, Get-StorageReliabilityCounter,<br/>Win32_BIOS, BatteryStatus, *engtype_3D GPU Load"]
    NV["nvidia-smi<br/>dGPU Temp, VRAM, Util, Power (W)"]
  end

  Main -->|spawns| API
  Main <-->|IPC| Preload
  Preload <--> UI
  UI <-->|HTTP JSON + Socket.IO| API
  API --> HW
  HW --> SI
  HW --> PS
  HW --> NV
```

---

## 2. 8-Category Deduction Scoring & Deal-Breaker Pipeline

```mermaid
flowchart TD
  Inputs["All Inspection Inputs<br/>• Core (80%): CPU 18%, Storage 17%, RAM 15%, GPU 15%, Battery 15%<br/>• Secondary (20%): Interactive 8%, Physical 7%, Motherboard 5%"] --> Calc["calculateOverallScore()<br/>Start-at-100 Deduction Engine"]

  Calc --> Norm["N/A Auto-Normalization<br/>Remaining active weights scale to 100%"]
  Norm --> Caps{"Global Deal-Breaker Caps?"}

  Caps -->|Swollen Battery| C35["Cap Overall <= 35"]
  Caps -->|BIOS / MDM Lock<br/>or GPU Crash| C40["Cap Overall <= 40"]
  Caps -->|Failing SMART / RAM Bit Errors<br/>or Liquid Corrosion| C45["Cap Overall <= 45"]
  Caps -->|Dead dGPU / VRAM Fail / Artifacts<br/>or CPU Thermal Shutdown| C50["Cap Overall <= 50"]
  Caps -->|No Deal-Breaker| Verdict

  C35 --> Verdict["Final Buyer Verdict<br/>85-100 Strong Buy | 70-84 Buy / Light Negotiate<br/>55-69 Negotiate Price Down | <55 or Cap: Walk Away / Avoid"]
  C40 --> Verdict
  C45 --> Verdict
  C50 --> Verdict
```

---

## 3. Universal Adaptive GPU Stress & Dual-GPU Switch Flow

```mermaid
sequenceDiagram
  participant User
  participant UI as public/app.js
  participant GL as WebGL + ANGLE Sync Probe
  participant API as server/index.js
  participant IPC as electron/main.js

  User->>UI: Starts GPU Stress (60s / 3m / 5m) or Combined Stress
  loop Every rAF Frame
    UI->>GL: Render adaptive shader load + 1x1 gl.readPixels sync
    GL-->>UI: True frame delta (ms) & FPS (zero GPU model hardcoding)
    UI->>API: Poll live temps & PDH *engtype_3D / nvidia-smi load
    alt GPU >= 92C or CPU >= 98C
      UI->>UI: Thermal Kill-Switch Auto-Stop (>=85C warn)
    end
  end
  UI->>API: POST /api/stress-result (with optional Screen Glitches flag)
  API-->>UI: Updated 8-Category Score + Buyer Suggestions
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
| `electron/main.js` | Starts the embedded Express + Socket.IO server, creates the main Electron window, handles IPC (`switch-gpu` relaunch with/without `--force_high_performance_gpu`, direct A4 PDF export). |
| `electron/preload.js` | Exposes safe `window.flameLionAPI` bridge (`switchGpu`, `savePdf`) to the renderer. |
| `server/index.js` | Express + Socket.IO server exposing `/api/scan`, `/api/interactive-result`, `/api/stress-result`, `/api/stress-result/clear`, `/api/physical-result`, `/api/board-result`, `/api/bench/cpu`, `/api/bench/ram`, `/api/bench/ram-deep`, `/api/bench/disk`, `/api/bench/disk-sustained`, `/api/bench/surface`, `/api/stress/cpu/start`, and `/api/stress/cpu/stop`. |
| `server/hardware.js` | Core telemetry collector, Windows PowerShell/WMI/PDH (`*engtype_3D`) helpers, `nvidia-smi` telemetry, 10 core hardware benchmarks (including 1GB `fsync` Fake SSD check and 5-Pass Deep/Heavy RAM burn-in), and the 8-category `calculateOverallScore()` engine with Global Deal-Breaker Caps. |
| `public/index.html` | Multi-tab diagnostic UI with `.task-card` layout for all 10 Core Detail Tasks, Overview Weighted Points breakdown, Dual-GPU 2-Step Stepper, Smart Buyer Suggestions, and Tabbed Rating Guide modal. |
| `public/styles.css` | Dark-theme Precision Hardware Lab styling, `.task-card` with dedicated Result Bar & Live Badge, per-task auto-scoring footers, semantic pass/fair/fail/na buttons, and custom tooltips. |
| `public/app.js` | Frontend controller: renders live telemetry & 8-category weighted score, runs the Universal Adaptive GPU Stress Engine (`rAF` + `1×1 gl.readPixels` + Thermal Kill-Switch), manages Interactive/Physical/Board checks, persists state in `localStorage`, and builds the A4 PDF report. |
| `tests/scoring.test.js` | Automated QA unit test suite (**21/21 PASS**) validating 8-category weighting, N/A auto-normalization, Buyer Verdicts, and all Global Deal-Breaker Caps. |
| `.github/workflows/build-portable.yml` | Manual `workflow_dispatch` GitHub Actions pipeline on `windows-latest` (Node 22) that runs `npm run build:win` and uploads `FlameLion-DeskCheck-3.0.1.exe`. |
