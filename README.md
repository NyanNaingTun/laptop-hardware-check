# 🦁 FlameLion DeskCheck v3.5.1 — First Release

**USB-Portable Second-Hand Laptop Hardware Inspector for Windows 10 & Windows 11 (x64) — Production First Release**

Plug a single portable `.exe` (`FlameLion-DeskCheck-3.5.1.exe`) from a USB stick into any second-hand laptop to run a complete hardware, thermal, stress, and physical inspection — powered by an **8-Category Weighted Start-at-100 Deduction Engine**, **Global Deal-Breaker Safety Caps**, a **7-Task Deterministic Offline GPU Suite (Tasks 1–7)**, and a **Redesigned Direct A4 PDF Inspection Report**.

---

## Key Features (v3.5.1 — First Release)

### 1. 8-Category Weighted Start-at-100 Deduction Scoring (80% Core / 20% Secondary)
Every category starts at **100** and deducts only for verified issues or failed tests. Unrun or `N/A` categories auto-normalize so the remaining weights always sum to **100%**.

| Group | Category | Weight |
|---|---|---|
| **Core Hardware (80%)** | CPU & Thermals | **18%** |
| | Storage & SMART | **17%** |
| | RAM / Memory | **15%** |
| | GPU & Video Memory | **15%** |
| | Battery & Power | **15%** |
| **Secondary & Physical (20%)** | Interactive Tests | **8%** |
| | Physical Condition | **7%** |
| | Motherboard & Security | **5%** |

- **Buyer Verdicts:**
  - **85–100:** `Strong Buy`
  - **70–84:** `Buy / Light Negotiate`
  - **55–69:** `Negotiate Price Down`
  - **<55 or Deal-Breaker Cap:** `Walk Away / Avoid`
- **Global Deal-Breaker Overall Max Scores:**
  - **Swollen Battery** → Overall Score capped at **≤ 35**
  - **BIOS / MDM Lock** → Overall Score capped at **≤ 40**
  - **GPU Driver Crash / TDR** → Overall Score capped at **≤ 40**
  - **Failing SMART / RAM Bit Errors / Liquid Corrosion** → Overall Score capped at **≤ 45**
  - **Dead dGPU / VRAM Fail / GPU Compute Error / Screen Artifacts / CPU Thermal Shutdown** → Overall Score capped at **≤ 50**

### 2. Core Detail Tasks (`.task-card` UI & Unified Result Cards)
Every hardware diagnostic uses a `.task-card` with **Status**, **Score**, **Data summary**, **Reason**, **`🧹 Clear` reset**, and **`🕒 Last Tested`** timestamp:
- **CPU (2 tasks):**
  1. **Core Speed & Scaling Check** (multi-core scaling & clock verification)
  2. **Sustained Heat & Slowdown Stress** (`30s` / `60s` / `120s` / `5m` thermal & throttling stress)
- **GPU (7 single-concern tasks — Task 1 → Task 7):**
  - **Task 1 · GPU Compute (~20s):** Bit-exact IEEE-754 `mod256` shader vs CPU reference + GFLOP/s estimate
  - **Task 2 · Memory Transfer (Host↔GPU) (~15s):** 4 / 16 / 64 MB Host↔GPU upload & readback bandwidth (explicitly labeled transfer, not VRAM bandwidth)
  - **Task 3 · VRAM Capacity & Integrity (~1–3m):** Separate Allocate vs Verify phases (deferred OOM = capacity boundary, bit mismatch = FAIL)
  - **Task 4 · Graphics Render (~30s):** Fixed 1280×720 offscreen FBO + WebGL2 fence/timer query (3s warm-up excluded, end-of-run UI yield & `1% low` fallback) → median FPS, 1% low, frame-time percentiles
  - **Task 5 · GPU Sustained Stress (`5m` / `15m` / `30m`):** Full load with zero program-side throttling, 1s sample recording, danger-temp-only auto-stop + `⚠ Screen Glitches / Lines` flag
  - **Task 6 · Repeated Correctness (~75s):** Repeated Task 1 compute checks with danger-temp auto-stop; any mismatch = FAIL (never hidden by averaging)
  - **Task 7 · CPU + GPU Combined Stress (`5m` / `15m` / `30m`):** Simultaneous full CPU worker + GPU load, GPU-only vs combined FPS comparison, and AC Charger Drain check
- **RAM (2 tasks):**
  - **Memory Speed & Bandwidth Check** (`128MB` quick pattern & bandwidth check)
  - **Memory Error & Stability Check** (`Deep 35%` / `Heavy 55%` 5-Pass bit-error burn-in)
- **Storage (3 tasks):**
  - **Quick Speed Check** (`64MB` sequential read/write)
  - **Fake SSD / Speed-Drop Check** (`1GB` sustained `fsync` write + OEM NVMe brand verification)
  - **Bad Sector / Surface Scan** (`Quick 32MB` / `Deep 256MB` random-block read-verify & latency spike scan)

### 3. Record-Then-Judge Offline Analyzer, Power Telemetry & Dual-GPU Stepper
- **Zero Model Hardcoding & 100% Offline:** Works on Intel UHD, AMD Radeon RX / 780M / 890M, Intel Arc A/B-series, and NVIDIA RTX 20/30/40/50-series with zero internet or AI dependency.
- **Post-Run Spike, Degradation & Fair Thermal Analysis:** Classifies frame spikes relative to each machine's own median (warm-up ≤10s, isolated, repeated stutter, thermal/power correlated, error correlated), compares early vs late performance windows, and applies fair dGPU `85–88°C` thermal scoring (`<5%` drop → `-5` / `≥95 PASS`, without false `(thermal evidence)`).
- **Persistent Windows Telemetry & Power:** UTF-8 PowerShell worker using CIM-first GPU counters (`GPUEngine` / `GPUAdapterMemory`), `nvidia-smi`, and LibreHardwareMonitor Core/Edge temps + GPU/CPU/Battery power (W) with iGPU `GPU Power (W)` dGPU-leak protection (`>=2` points); unavailable sensors report `N/A` (never guessed).
- **Safety & Packaging Hardening:** Auto-stops only on 2 consecutive fresh readings at dangerous temperature (≥92°C dGPU / ≥98°C iGPU & CPU) across Tasks 4 (30s), 5, 6 (75s), and 7; includes an **Unplugged / Low-Battery (<20%) stress confirmation guard** and `app.asar.unpacked` worker path resolution for portable `.exe` builds.
- **Non-Blocking Runtime Architecture:** Disk/Sustained Write/Surface benchmarks use async `fs.promises`, RAM stress yields via `setImmediate`, CPU single-core runs in `worker_threads`, `POST /api/session` is async, Task 3 VRAM yields per texture with abort rollback, and Tasks 1/2/4/6 use `rAF`/4ms `yieldToUi()` to keep the UI and Electron IPC responsive.
- **Dual-GPU 2-Step Stepper:** Cleanly tests Step 1 (iGPU) and Step 2 (dGPU) with 1-click Electron GPU switching (`--force_high_performance_gpu`) and atomic disk + `localStorage` session persistence.

### 4. Interactive Suite, Physical Check & Redesigned A4 PDF Report
- **Interactive Tests:** Fullscreen LCD Dead Pixel & Backlight Bleed (with High-Refresh Hz display), L/R Do-Re-Mi Stereo Speaker + Microphone level, Touchpad, Touchscreen auto-detect grid, Keyboard Matrix, and Webcam.
- **Physical Condition & Motherboard/Security:** Hinges, Chassis, Bezel/Glass, Ports, Charger/Cable, Keyboard/Palmrest Wear, Fan Noise, Swollen Battery, Liquid Corrosion, BIOS/MDM Lock, BitLocker, and TPM 2.0.
- **Smart Buyer Suggestions & Redesigned A4 PDF Report:** Clean white-background printable A4 PDF inspection receipt featuring **Page 1 Computer Spec Overview + 8-Category Score Breakdown (with Overall Buyer Score total row)**, **Category-grouped tables (`Task | Score | Reason & Data`)** with separate rows per GPU ordered `Task 1 → 7`, **all recorded graphs inline under their tasks**, Interactive/Physical/Suggestions, and an **always-included Per-Task Scoring Rules & Deal-Breaker Thresholds Appendix**.

---

## Quick Run & Tests

```bash
# Install dependencies and start local dev server
npm install --omit=dev
npm run dev
# Opens at http://localhost:3456

# Run full unit & integration test suite (77/77 PASS — 10 suites)
# Real-world Windows 11 hardware verified (ASUS TUF Gaming F15: Intel UHD + NVIDIA RTX 3050 Laptop)
npm test
```

## Build Portable `.exe` for USB Stick (Windows 10 & 11 x64)

### Option A: Manual GitHub Actions Build (Recommended)
1. Go to your GitHub repository → **Actions** tab → **Build Portable Windows EXE** (`.github/workflows/build-portable.yml`).
2. Click **Run workflow** (manual `workflow_dispatch`).
3. Once finished, download the **`FlameLion-DeskCheck-Windows`** artifact containing `FlameLion-DeskCheck-3.5.1.exe`.

### Option B: Local Build on Windows
```bash
npm install
npm run build:win
```
Copy `dist/FlameLion-DeskCheck-3.5.1.exe` onto your USB stick. Plug it into any second-hand Windows 10/11 laptop and double-click — **no installation required**.

> **Tip on Windows 10 / 11:** **Right-click → Run as Administrator** for full access to **BIOS Lock (WMI)**, **BitLocker**, **SMART / NVMe Reliability Counters**, and **Thermal / Power Sensors**.
