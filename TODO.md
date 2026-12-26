# TODO.md — 🦁 FlameLion DeskCheck v3.0.1 (USB Second-Hand Laptop Hardware Inspector)

Managed by **`@pm`** | Team: `@pm`, `@design`, `@code`, `@reviewer`, `@auto`, `@hardware-expert`

## Milestone 1–8: v1.0 Foundation & Core Hardware Suite (`@pm`, `@design`, `@code`, `@reviewer`, `@auto`)
- [x] USB-portable Windows 10/11 Electron `.exe` + embedded Express/Socket.IO backend
- [x] Auto-Scan telemetry (`systeminformation`, PowerShell/WMI, `Win32_BIOS`, `nvidia-smi`, CrystalDiskInfo-style NVMe/SMART)
- [x] Interactive Hardware Tests (LCD/Dead Pixel, L/R Do-Re-Mi Speaker + Mic, Touchpad, Touchscreen, Keyboard Matrix, Webcam)
- [x] Physical Condition Check, Direct A4 PDF Report, and manual GitHub Actions portable build (`.github/workflows/build-portable.yml`)

## Milestone 9: v2.0.0 — Deep RAM Burn-in, Clear Controls & User Manual (`@code`, `@design`, `@reviewer`)
- [x] Dynamic Deep (35% Free RAM, 5-Pass) & Heavy (55% Free RAM, 5-Pass) RAM bit-error burn-in tests
- [x] Deep 256MB Storage Surface Scan alongside Quick 32MB scan
- [x] Per-test `🧹 Clear` reset buttons and `🕒 Last Tested` timestamps with `localStorage` persistence
- [x] Initial Burmese User Manual (`USER_MANUAL_MM.md`)

## Milestone 10: v2.0.0.1 — Stability & Telemetry Polish (`@code`, `@reviewer`)
- [x] Refined thermal & disk telemetry fallbacks on Windows 10/11 non-admin and admin sessions
- [x] Hardened interactive test cleanup and session restoration across Electron GPU switches

## Milestone 11: v2.1.0 — Fake SSD Check, Combined Stress & Hardware Repair Audit (`@hardware-expert`, `@code`, `@reviewer`)
- [x] Fake SSD / Speed-Drop Check (`1GB` sustained `fsync` write + OEM NVMe brand verification)
- [x] Full-Laptop Power & Cooling Stress (simultaneous CPU + GPU load + AC Charger Drain check)
- [x] Video Memory (VRAM) Check & `⚠ Screen Glitches / Lines` artifact reporting

## Milestone 12: v3.0.0 — 8-Category Deduction Engine & Task-Oriented UI (`@pm`, `@design`, `@code`, `@hardware-expert`)
- [x] Replaced legacy scoring with **8-Category Weighted Start-at-100 Deduction Engine** (80% Core: CPU 18%, Storage 17%, RAM 15%, GPU 15%, Battery 15% / 20% Secondary: Interactive 8%, Physical 7%, Motherboard 5%; N/A auto-normalization)
- [x] Implemented **Buyer Verdicts** (85–100 Strong Buy, 70–84 Buy / Light Negotiate, 55–69 Negotiate Price Down, <55 or Cap → Walk Away / Avoid)
- [x] Implemented **Global Deal-Breaker Caps** (Swollen Battery ≤35, BIOS/MDM Lock ≤40, GPU Crash ≤40, Failing SMART / RAM Bit Errors / Liquid Corrosion ≤45, Dead dGPU / VRAM Fail / Artifacts / CPU Thermal Shutdown ≤50)
- [x] Redesigned all 10 Core Detail Tasks into `.task-card` UI with dedicated Result Bar, Live Badge, and Per-Task Auto-Scoring Rules Footer
- [x] Added Overview Weighted Points, Smart Buyer Suggestions, Dual-GPU 2-Step Stepper, and Tabbed Rating Guide Modal

## Milestone 13: v3.0.1 — Universal Adaptive GPU Stress Engine & QA Verification (`@code`, `@reviewer`, `@docs`)
- [x] Universal Adaptive GPU Stress Engine with zero GPU model hardcoding (Intel UHD, AMD Radeon RX/780M/890M, Intel Arc B580, NVIDIA RTX 30/40/5090)
- [x] Real `rAF` frame delta + `1×1 gl.readPixels` ANGLE sync probe
- [x] Thermal Kill-Switch (≥85°C warn, ≥92°C GPU / ≥98°C CPU auto-stop) & Windows PDH `*engtype_3D` GPU load fallback
- [x] Automated QA suite `tests/scoring.test.js` (**21/21 PASS**)
- [x] Updated all 6 project documentation files (`README.md`, `USER_MANUAL_MM.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TODO.md`, `AGENTS.md`) to **v3.0.1**
