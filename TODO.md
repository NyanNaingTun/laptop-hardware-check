# TODO.md — LaptopCheck Portable (Second-Hand Laptop Hardware Inspector)

Managed by **`@pm`** | Team: `@pm`, `@design`, `@code`, `@reviewer`, `@auto`

## Milestone 1: Planning & Architecture (`@pm`, `@design`)
- [x] Define target use case: USB-portable Windows/Cross-platform hardware inspection app
- [x] Define Overall Score (0–100, Grade A–F) weighting across hardware categories
- [x] Design dark-mode diagnostic dashboard UI + Interactive Test Suite + 5-Agent Hub

## Milestone 2: Core Hardware Telemetry Backend (`@code`)
- [x] Auto-Scan on launch via `systeminformation` + OS native checks
- [x] Battery Health (Design vs Full Charge capacity, Wear %, Cycle count)
- [x] Power Source / Charger detection (AC connected, charging status, voltage)
- [x] Storage Health & Bad Sector / SMART check + Disk Read/Write Speed Benchmark
- [x] RAM / Memory info (Total, Type, Speed, Slots) + Quick Stability Test
- [x] Motherboard & BIOS info (Model, Manufacturer, BIOS version, Serial)
- [x] CPU Info, Thermal / Temperature & Stress Test
- [x] GPU Info + WebGL 3D FPS Benchmark
- [x] Wi-Fi, Bluetooth, USB Port detection & Security/Lock check (Activation, BitLocker, TPM)
- [x] BIOS Lock / Supervisor Password Check (Lenovo/Dell/HP WMI + fallback)
- [x] Overall Score calculator (0–100 + Grade A–F) + Exportable HTML/Print Report

## Milestone 3: Interactive Hardware Tests (`@code`)
- [x] LCD / Display Test (Dead Pixel RGB/Black/White/Gray, Backlight Bleed, Refresh Rate)
- [x] Sound Test (Left/Right Stereo Speaker tones + Microphone live level & record/playback)
- [x] Touchpad Test (Cursor tracking, Left/Right/Middle click, Scroll, Multi-touch)
- [x] Touchscreen Test (Auto-detect touch capability + interactive touch grid)
- [x] Keyboard Matrix Test (Full key press detection & stuck key check)
- [x] Webcam Test (Live camera preview & resolution)

## Milestone 4: 5-Agent Live Dashboard & Conversation UI (`@code`)
- [x] Live status board for `@pm`, `@design`, `@code`, `@reviewer`, `@auto`
- [x] Live `TODO.md` progress tracker
- [x] Interactive Agent Chat (`@pm`, `@design`, `@code`, `@reviewer`, `@auto`)

## Milestone 5: QA Review & Verification (`@reviewer`)
- [x] Audit memory leaks & cleanup on interactive tests (camera/mic/canvas/intervals)
- [x] Verify graceful fallbacks when sensors/SMART/battery are unavailable
- [x] Test all API endpoints & UI flows live

## Milestone 6: USB Portable Packaging (`@auto`)
- [x] Install dependencies (`npm install`)
- [x] Configure `electron-builder` for Windows Portable `.exe` (USB stick ready)
- [x] Verify server startup & provide clear USB usage instructions

## Milestone 7: Multi-Brand & Gaming Laptop Compatibility Upgrades (`@code`, `@design`)
- [ ] Dual-GPU / Gaming Stress: Upgrade GPU test to WebGL (`powerPreference: 'high-performance'`), Electron `--force_high_performance_gpu`, and `nvidia-smi` dGPU temp/VRAM/utilization
- [ ] High-Refresh Display UI: Render `refreshRate` (e.g., `120 Hz`, `144 Hz`, `165 Hz`, `240 Hz`) in Overview & CPU/GPU tabs
- [ ] Admin Elevation & BitLocker Accuracy: Show Windows Admin status badge and report `'Unknown (Run as Admin)'` when `Get-BitLockerVolume` returns empty
- [ ] NVMe Wear & Surface Ergonomics: Add `Get-StorageReliabilityCounter` (Admin) for NVMe wear % / temp, plus `N/A` option on Touchscreen/Keyboard tests

## Milestone 8: CrystalDiskInfo-Style Disk Health, Win32_BIOS & Score Integration (`@code`, `@design`, `@reviewer`)
- [ ] CrystalDiskInfo-style Detailed Disk Health: Display Health Status (`Good` / `Caution` / `Bad`), Temperature, Wear %, Power-On Hours, Read/Write Uncorrected Errors, Firmware, and Serial Number
- [ ] Windows `Win32_BIOS` Telemetry: Query `ReleaseDate` and `SerialNumber` via `Get-CimInstance Win32_BIOS` and display in Motherboard & BIOS view
- [ ] Storage & Overall Score Integration: Factor detailed Disk Health metrics (uncorrected errors, wear %, temperature) directly into the Storage Score and Overall Score (0–100)

