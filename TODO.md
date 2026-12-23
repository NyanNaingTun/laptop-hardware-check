# TODO.md — 🦁 FlameLion DeskCheck v1.0 (USB Second-Hand Laptop Hardware Inspector)

Managed by **`@pm`** | Team: `@pm`, `@design`, `@code`, `@reviewer`, `@auto`

## Milestone 1: Planning & Architecture (`@pm`, `@design`)
- [x] Define target use case: USB-portable Windows/Cross-platform hardware inspection app
- [x] Define Overall Score (0–100, Grade A+ to F) weighting & Critical Hardware Safety Caps
- [x] Design dark-mode diagnostic dashboard UI + Interactive Test Suite + A4 PDF Report

## Milestone 2: Core Hardware Telemetry Backend (`@code`)
- [x] Auto-Scan on launch via `systeminformation` + OS native checks
- [x] Battery Health (Design vs Full Charge capacity, Wear %, Cycle count) + Windows Charge/Discharge Power (W) & Voltage (V)
- [x] Power Source / Charger detection (AC connected, charging status, voltage)
- [x] Storage Health & Bad Sector / SMART check + 64MB Disk Read/Write Benchmark + 32MB Quick Surface Sample
- [x] RAM / Memory info (Total, Type, Speed, Slots, Slot Mismatch detection) + 128MB Pattern Stability Test
- [x] Motherboard & BIOS info (Model, Manufacturer, BIOS version, ReleaseDate, SerialNumber)
- [x] CPU Info, Tiered Thermal Fallback (`LibreHardwareMonitor` / `OpenHardwareMonitor` / `MSAcpi`), Power (W) & Stress Test
- [x] GPU Info + WebGL 3D FPS Benchmark + NVIDIA `nvidia-smi` Temp/VRAM/Power (W)
- [x] Wi-Fi, Bluetooth, USB Port detection & Security/Lock check (Activation, BitLocker, TPM)
- [x] BIOS Lock / Supervisor Password Check (Lenovo/Dell/HP WMI + fallback)
- [x] Spec-Relative Overall Score calculator (0–100 + Grade A+ to F + Safety Caps) + Direct A4 PDF Report

## Milestone 3: Interactive Hardware Tests & Separate Physical Check (`@code`)
- [x] LCD / Display Test (Dead Pixel RGB/Black/White/Gray, Backlight Bleed, High-Refresh Rate)
- [x] Sound Test (Left/Right Do-Re-Mi Stereo Speaker scale + Microphone live level & Fan Noise check)
- [x] Touchpad Test (Cursor tracking, Left/Right/Middle click, Scroll, Multi-touch)
- [x] Touchscreen Test (Auto-detect touch capability + interactive touch grid + `N/A`)
- [x] Keyboard Matrix Test (Full key press detection & stuck key check + `N/A`)
- [x] Webcam Test (Live camera preview & resolution)
- [x] Separate Physical Condition Check Tab (`🔍 Physical Check`) with independent 0–100 Physical Score (Hinges, Chassis, Bezel, Ports, Charger, Wear)

## Milestone 4: UI Polish, Tooltips & Rating Guide (`@code`, `@design`)
- [x] Custom multi-line hover tooltips (`.custom-tip`) on every score breakdown card
- [x] Per-tab Score & Ranking Rules banners (`#bannerBattery`, `#bannerCpuGpu`, `#bannerRamDisk`, `#bannerInteractive`)
- [x] Interactive `ℹ️ Rating Guide` modal explaining Grade Scale, Criteria, Safety Caps & Physical Score

## Milestone 5: QA Review & Verification (`@reviewer`)
- [x] Audit memory leaks & cleanup on interactive tests (camera/mic/canvas/intervals)
- [x] Verify graceful fallbacks when sensors/SMART/battery/nvidia-smi are unavailable
- [x] Execute comprehensive per-component & multi-scenario Unit Test Matrix against `calculateOverallScore()`

## Milestone 6: USB Portable Packaging & CI (`@auto`)
- [x] Install dependencies (`npm install`)
- [x] Configure `electron-builder` for Windows Portable `.exe` (USB stick ready)
- [x] Configure manual GitHub Actions workflow (`.github/workflows/build-portable.yml`) for `FlameLion-DeskCheck-Windows`

## Milestone 7: Multi-Brand & Gaming Laptop Compatibility Upgrades (`@code`, `@design`)
- [x] Dual-GPU / Gaming Stress: Auto-Routed Single-GPU vs Dual-GPU slots, 1-Click In-App GPU Switch (`switch-gpu` IPC + `localStorage` session persistence), and `nvidia-smi` dGPU temp/VRAM/utilization/Power (W)
- [x] High-Refresh Display UI: Render `refreshRate` (e.g., `120 Hz`, `144 Hz`, `165 Hz`, `240 Hz`) in Overview & CPU/GPU tabs
- [x] Admin Elevation & BitLocker Accuracy: Show Windows Admin status badge and report `'Unknown (Run as Admin)'` when `Get-BitLockerVolume` returns empty
- [x] NVMe Wear & Surface Ergonomics: Add `Get-StorageReliabilityCounter` (Admin) for NVMe wear % / temp, plus `N/A` option on Touchscreen/Keyboard tests

## Milestone 8: CrystalDiskInfo-Style Disk Health, Win32_BIOS & Score Integration (`@code`, `@design`, `@reviewer`)
- [x] CrystalDiskInfo-style Detailed Disk Health: Display Health Status (`Good` / `Caution` / `Bad`), Temperature (NVMe `<70°C` / HDD `<50°C`), Wear %, Power-On Hours, Read/Write Uncorrected Errors, Firmware, and Serial Number
- [x] Windows `Win32_BIOS` Telemetry: Query `ReleaseDate` and `SerialNumber` via `Get-CimInstance Win32_BIOS` and display in Overview, Motherboard tab, and PDF report
- [x] Storage, Stress & Overall Score Integration: Factor detailed Disk Health (errors/wear/temp) and Stress/Benchmark results directly into Category & Overall Scores (0–100) with Critical Hardware Safety Caps
