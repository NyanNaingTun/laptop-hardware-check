# 🦁 FlameLion DeskCheck v1.0

**USB-Portable Second-Hand Laptop Hardware Inspector for Windows 10 & Windows 11 (x64)**

Plug a single portable `.exe` from a USB stick into any second-hand laptop to run a complete 5–10 minute hardware, thermal, stress, and physical inspection — with **Spec-Relative Performance + Health Scoring (0–100, Grade A+ to F)**, **Critical Hardware Safety Caps**, and a **Direct A4 PDF Inspection Report**.

---

## Key Features

### 1. Spec-Relative Performance + Health Scoring (0–100 + Safety Caps)
- **Fair across all tiers:** A healthy 4GB/8GB office laptop with a SATA SSD or HDD can still score **100/100 (A+)** if its hardware is healthy and performing normally for its own spec.
- **Spec-Relative Benchmarks:**
  - **RAM:** Any capacity with 0 errors & no slot mismatch = `100`. Bandwidth is evaluated against its own DDR generation (`DDR5`, `DDR4`, `DDR3`). Slot mismatch = `40`; Memory Errors > 0 = `10`.
  - **Storage:** Read speed is evaluated against drive type (`NVMe`, `SATA SSD`, `HDD`), and thermal thresholds are drive-type-aware (`NVMe/SSD <70°C` Good, `HDD <50°C` Good).
  - **CPU:** Checks thermal headroom (`<80°C` Cool, `80–90°C` Warm, `>90°C` Overheating) and multi-core scaling/throttling.
- **Critical Hardware Safety Caps:** A laptop with a major defect can **never** show "Recommended Buy":
  - Failing RAM (`Errors > 0`) → **Overall Score capped at 49 (Grade D)**
  - Failing Disk (`SMART Bad` / Uncorrected Errors), **BIOS Lock (`LOCKED`)**, or **Overheating CPU/GPU (`>90°C`)** → **Overall Score capped at 55 (Grade D)** with explicit English & Burmese blocker verdicts.

### 2. Dual-GPU & Single-GPU Auto-Routed Stress + 1-Click GPU Switch
- **Single-GPU Office Laptops:** Clean 1-slot UI (`Built-in / iGPU`) with zero clutter.
- **Dual-GPU Gaming/Creator Laptops:** Side-by-side `Slot 1: Built-in (iGPU)` + `Slot 2: Add-on (dGPU)` status strip, auto-routed by real `UNMASKED_RENDERER_WEBGL` name.
- **1-Click In-App GPU Switch (Electron):** `🚀 Switch to dGPU` and `🔋 Switch to iGPU` buttons automatically relaunch Electron with/without `--force_high_performance_gpu` while preserving all test scores in `localStorage`.
- **Component Power (W) Telemetry:** Live NVIDIA dGPU `power.draw / power.limit`, Windows Battery Charge/Discharge Power (W) & Voltage (V), and optional CPU Package Power (W) via LibreHardwareMonitor/OpenHardwareMonitor WMI.

### 3. CrystalDiskInfo-Style Disk Health & Quick Surface Sample
- Displays **Health Status (`Good` / `Caution` / `Bad`)**, **Temperature**, **Wear %**, **Power-On Hours**, **Read/Write Uncorrected Errors**, **Firmware**, and **Serial Number** via `Get-PhysicalDisk` + `Get-StorageReliabilityCounter`.
- **64MB Sequential Read/Write Benchmark** + **32MB Quick Surface Sample** (random 1MB block read-verify measuring max latency & I/O errors).

### 4. Motherboard, BIOS Lock & Security
- Queries `Win32_BIOS` (`ReleaseDate`, `SerialNumber`, `Version`), Motherboard model, Network/Wi-Fi/USB ports, Windows Activation, BitLocker, TPM 2.0, and **BIOS Supervisor Password / Lock** (Lenovo/Dell/HP WMI + fallback).

### 5. Interactive Hardware Tests & Separate Physical Condition Score
- **Interactive Suite:** Fullscreen LCD Dead Pixel & Backlight Bleed test (with High-Refresh Hz display), **L/R Do-Re-Mi Stereo Speaker** scale + Microphone live level & **Fan Noise** check, Touchpad, Touchscreen auto-detect grid, Keyboard Matrix, and Webcam.
- **100% Separate Physical Condition Score (`🔍 Physical Check` tab):** Rates Hinges, Chassis, Bezel/Glass, Ports, Charger/Cable, and Keyboard/Palmrest Wear (`Good=100`, `Fair=60`, `Damaged=0`, `N/A=Excluded`) with its own Grade & Verdict without mixing into Hardware Score.

### 6. Polished UI & Direct A4 PDF Report
- **Custom Multi-Line Hover Tooltips** on every score breakdown card, **Per-Tab Score & Ranking Rules Banners**, and an interactive **`ℹ️ Rating Guide` Modal**.
- **Direct A4 PDF Report:** Clean white-background printable inspection receipt with FlameLion branding, Hardware Score, BIOS/Disk/Power telemetry, Stress results, Interactive results, and **Section 5: Physical Condition Check (Separate Score)**.

---

## Quick Run (Development / Browser)
```bash
npm install --omit=dev
npm run dev
# Opens at http://localhost:3456
```

## Build Portable `.exe` for USB Stick (Windows 10 & 11 x64)

### Option A: Manual GitHub Actions Build (Recommended)
1. Go to your GitHub repository → **Actions** tab → **Build Portable Windows EXE** (`.github/workflows/build-portable.yml`).
2. Click **Run workflow** (manual `workflow_dispatch`).
3. Once finished, download the **`FlameLion-DeskCheck-Windows`** artifact containing the portable `.exe`.

### Option B: Local Build on Windows
```bash
npm install
npm run build:win
```
Copy the generated portable `.exe` from `dist/` onto your USB stick. Plug it into any second-hand Windows 10/11 laptop and double-click — **no installation required**.

> **Tip on Windows 10 / 11:** **Right-click → Run as Administrator** for full access to **BIOS Lock (WMI)**, **BitLocker**, **SMART / NVMe Reliability Counters**, and **Thermal Sensors**.
