# ARCHITECTURE.md — 🦁 FlameLion DeskCheck v1.0

A concise architectural guide so anyone can understand the entire codebase in 2 minutes.

---

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Electron["Electron Desktop Shell (Windows Portable .exe)"]
    Main["electron/main.js<br/>BrowserWindow + IPC (switch-gpu, save-pdf)"]
    Preload["electron/preload.js<br/>window.flameLionAPI"]
    UI["public/index.html + styles.css + app.js<br/>6-Tab Dashboard + WebGL 3D + Interactive Tests"]
  end

  subgraph Backend["Local Express Server (127.0.0.1:3456)"]
    API["server/index.js<br/>REST API (/api/scan, /api/live, /api/bench/*, /api/stress-result)"]
    HW["server/hardware.js<br/>Telemetry, Benchmarks & calculateOverallScore()"]
  end

  subgraph OS["Windows 10/11 Native Telemetry"]
    SI["systeminformation"]
    PS["PowerShell / WMI<br/>Get-PhysicalDisk, Get-StorageReliabilityCounter,<br/>Win32_BIOS, BatteryStatus, LibreHardwareMonitor"]
    NV["nvidia-smi<br/>dGPU Temp, VRAM, Util, Power (W)"]
  end

  Main -->|spawns| API
  Main <-->|IPC| Preload
  Preload <--> UI
  UI <-->|HTTP JSON| API
  API --> HW
  HW --> SI
  HW --> PS
  HW --> NV
```

---

## 2. App State & 1-Click GPU Switch Flow

```mermaid
sequenceDiagram
  participant User
  participant UI as public/app.js
  participant LS as localStorage (flamelion_session_v1)
  participant IPC as electron/main.js
  participant API as server/index.js

  User->>UI: Launches App
  UI->>API: GET /api/scan
  API-->>UI: Hardware Telemetry + Initial Score
  UI->>LS: restoreSessionState() (if relaunched)
  UI->>API: Sync restored stressResults -> POST /api/stress-result
  User->>UI: Runs CPU/GPU/RAM/Disk Stress or Interactive Test
  UI->>API: POST /api/stress-result or /api/interactive
  API-->>UI: Recalculated Score (0-100 + Safety Caps)
  UI->>LS: saveSessionState()
  User->>UI: Clicks "Switch to dGPU / iGPU"
  UI->>LS: saveSessionState()
  UI->>IPC: window.flameLionAPI.switchGpu('dgpu' | 'igpu')
  IPC->>IPC: app.relaunch(--force_high_performance_gpu) + app.exit(0)
```

---

## 3. Scoring & Critical Hardware Safety Cap Pipeline

```mermaid
flowchart TD
  Scan["Hardware Scan Telemetry<br/>(Battery, Storage/NVMe, RAM, CPU, GPU, BIOS Lock)"] --> Calc["calculateOverallScore()"]
  Stress["Stress & Benchmark Results<br/>(cpuHeat, gpuIgpu, gpuDgpu, ramBench, diskBench)"] --> Calc
  Inter["Interactive Tests<br/>(LCD, Audio, Keyboard, Touchpad, Webcam)"] --> Calc

  Calc --> Weights["Weighted Average (0-100)<br/>Spec-Relative: Unrun Tests = 0 Penalty"]
  Weights --> Caps{"Critical Hardware Safety Caps?"}

  Caps -->|RAM Errors > 0| Cap49["Cap Overall <= 49 (Grade D)<br/>Major Issues: Failing RAM"]
  Caps -->|Failing Disk / BIOS LOCKED /<br/>CPU or GPU Overheating >90C| Cap55["Cap Overall <= 55 (Grade D)<br/>Major Issues: Critical Blocker"]
  Caps -->|No Critical Blockers| Final["Final Hardware Score (0-100)<br/>Grade A+ to F + English/Burmese Verdict"]

  Phys["Physical Check Tab<br/>(Hinges, Chassis, Bezel, Ports, Charger, Wear)"] --> PhysScore["100% Separate Physical Score (0-100)<br/>Never modifies Hardware Score"]
```

---

## 4. File-by-File Code Map

| File | Responsibility |
|---|---|
| `electron/main.js` | Starts the embedded Express server, creates the main Electron window, handles IPC (`switch-gpu` relaunch with/without `--force_high_performance_gpu`, direct A4 PDF export). |
| `electron/preload.js` | Exposes safe `window.flameLionAPI` bridge (`switchGpu`, `savePdf`) to the renderer. |
| `server/index.js` | Express HTTP server serving `public/` and REST endpoints: `/api/scan`, `/api/live`, `/api/interactive`, `/api/stress-result`, `/api/bench/cpu`, `/api/bench/ram`, `/api/bench/disk`, `/api/bench/surface`. |
| `server/hardware.js` | Core telemetry collector (`runFullScan`, `getLiveTelemetry`), Windows PowerShell/WMI helpers (`getWindowsNvmeHealth`, `getWindowsBiosInfo`, `getWindowsBatteryPower`, `getWindowsCpuTempFallback`, `getNvidiaDgpuTelemetry`), benchmarks (`runCpuStress`, `runRamTest`, `runDiskBenchmark`, `runQuickSurfaceSample`), and `calculateOverallScore()`. |
| `public/index.html` | 6-tab diagnostic UI (Overview, Battery & Power, CPU & GPU Stress, RAM & Storage, Motherboard & Security, Interactive Tests, Physical Check) + `#ratingGuideModal`. |
| `public/styles.css` | Dark-theme styling, semantic button system (`.btn-pass`, `.btn-fair`, `.btn-fail`, `.btn-na`), custom multi-line tooltips (`.custom-tip`), and per-tab score banners (`.tab-score-banner`). |
| `public/app.js` | Frontend controller: renders live telemetry & score ring, runs WebGL 3D GPU stress with auto-routed Single/Dual-GPU slots, manages interactive hardware tests, computes separate `calculatePhysicalScore()`, persists state in `localStorage`, and generates the A4 PDF report HTML (`buildPdfReportHtml`). |
| `.github/workflows/build-portable.yml` | Manual `workflow_dispatch` GitHub Actions pipeline on `windows-latest` (Node 22) that runs `npm run build:win` and uploads `FlameLion-DeskCheck-Windows`. |
