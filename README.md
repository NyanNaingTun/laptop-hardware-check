# 🦁 FlameLion DeskCheck v3.0.1

**USB-Portable Second-Hand Laptop Hardware Inspector for Windows 10 & Windows 11 (x64)**

Plug a single portable `.exe` (`FlameLion-DeskCheck-3.0.1.exe`) from a USB stick into any second-hand laptop to run a complete 5–10 minute hardware, thermal, stress, and physical inspection — powered by an **8-Category Weighted Start-at-100 Deduction Engine**, **Global Deal-Breaker Safety Caps**, **10 Task-Oriented Core Diagnostics**, a **Universal Adaptive GPU Stress Engine**, and a **Direct A4 PDF Inspection Report**.

---

## Key Features (v3.0.1)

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
  - **Dead dGPU / VRAM Fail / Screen Artifacts / CPU Thermal Shutdown** → Overall Score capped at **≤ 50**

### 2. 10 Core Detail Tasks (`.task-card` UI)
Every hardware diagnostic is organized into a dedicated `.task-card` with its own **Result Bar**, **Live Badge**, **`🧹 Clear` reset**, **`🕒 Last Tested` timestamp**, and **Per-Task Auto-Scoring Rules Footer**:
- **CPU (2 tasks):**
  1. **Core Speed & Scaling Check** (multi-core scaling & clock verification)
  2. **Sustained Heat & Slowdown Stress** (`30s` / `60s` / `120s` / `5m` thermal & throttling stress)
- **GPU (3 tasks):**
  3. **GPU Cooling & Stability Stress** (`60s` / `3m` / `5m` + `⚠ Screen Glitches / Lines` manual artifact flag)
  4. **Video Memory (VRAM) Check** (WebGL texture allocation & readback integrity)
  5. **Full-Laptop Power & Cooling Stress** (simultaneous CPU + GPU combined load + AC Charger Drain monitoring)
- **RAM (2 tasks):**
  6. **Memory Speed & Bandwidth Check** (`128MB` quick pattern & bandwidth check)
  7. **Memory Error & Stability Check** (`Deep 35%` / `Heavy 55%` 5-Pass bit-error burn-in)
- **Storage (3 tasks):**
  8. **Quick Speed Check** (`64MB` sequential read/write)
  9. **Fake SSD / Speed-Drop Check** (`1GB` sustained `fsync` write + OEM NVMe brand verification)
  10. **Bad Sector / Surface Scan** (`Quick 32MB` / `Deep 256MB` random-block read-verify & latency spike scan)

### 3. Universal Adaptive GPU Stress Engine & Dual-GPU 2-Step Stepper
- **Zero Model Hardcoding:** Automatically adapts workload across **Intel UHD**, **AMD Radeon RX / 780M / 890M**, **Intel Arc B580**, and **NVIDIA RTX 30 / 40 / 5090** without hardcoded GPU tables.
- **Real Timing & Sync:** Uses real `requestAnimationFrame` (`rAF`) frame delta + `1×1 gl.readPixels` ANGLE sync probe to measure true GPU completion time.
- **Thermal Kill-Switch:** Automatically warns at **≥ 85°C** and auto-stops at **≥ 92°C GPU** or **≥ 98°C CPU** to protect hardware.
- **Windows PDH Fallback:** Reads Windows PDH `*engtype_3D` GPU utilization when vendor-specific APIs are unavailable.
- **Dual-GPU 2-Step Stepper:** Cleanly guides testers through Step 1 (iGPU) and Step 2 (dGPU) with 1-click Electron GPU switching (`--force_high_performance_gpu`) and `localStorage` session persistence.

### 4. Interactive Suite, Physical Check & Direct A4 PDF Report
- **Interactive Tests:** Fullscreen LCD Dead Pixel & Backlight Bleed (with High-Refresh Hz display), L/R Do-Re-Mi Stereo Speaker + Microphone level, Touchpad, Touchscreen auto-detect grid, Keyboard Matrix, and Webcam.
- **Physical Condition & Motherboard/Security:** Hinges, Chassis, Bezel/Glass, Ports, Charger/Cable, Keyboard/Palmrest Wear, Fan Noise, Swollen Battery, Liquid Corrosion, BIOS/MDM Lock, BitLocker, and TPM 2.0.
- **Smart Buyer Suggestions & Direct A4 PDF Report:** Actionable negotiation tips + clean white-background printable A4 PDF inspection receipt.

---

## Quick Run & Tests

```bash
# Install dependencies and start local dev server
npm install --omit=dev
npm run dev
# Opens at http://localhost:3456

# Run scoring & deal-breaker unit test suite (21/21 PASS)
node tests/scoring.test.js
```

## Build Portable `.exe` for USB Stick (Windows 10 & 11 x64)

### Option A: Manual GitHub Actions Build (Recommended)
1. Go to your GitHub repository → **Actions** tab → **Build Portable Windows EXE** (`.github/workflows/build-portable.yml`).
2. Click **Run workflow** (manual `workflow_dispatch`).
3. Once finished, download the **`FlameLion-DeskCheck-Windows`** artifact containing `FlameLion-DeskCheck-3.0.1.exe`.

### Option B: Local Build on Windows
```bash
npm install
npm run build:win
```
Copy `dist/FlameLion-DeskCheck-3.0.1.exe` onto your USB stick. Plug it into any second-hand Windows 10/11 laptop and double-click — **no installation required**.

> **Tip on Windows 10 / 11:** **Right-click → Run as Administrator** for full access to **BIOS Lock (WMI)**, **BitLocker**, **SMART / NVMe Reliability Counters**, and **Thermal Sensors**.
