# TODO.md — 🦁 FlameLion DeskCheck v3.5.0 (USB Second-Hand Laptop Hardware Inspector)

Managed by **`@pm`** | 8-Agent Pro Swarm: `@pm`, `@sse`, `@design`, `@code`, `@reviewer`, `@gpu-expert`, `@hardware-expert`, `@auto`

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
- [x] Redesigned all Core Detail Tasks into `.task-card` UI with dedicated Result Bar, Live Badge, and Per-Task Auto-Scoring Rules Footer
- [x] Added Overview Weighted Points, Smart Buyer Suggestions, Dual-GPU 2-Step Stepper, and Tabbed Rating Guide Modal

## Milestone 13: Pre-v3.5.0 — Adaptive GPU Stress, Dual-GPU Split Panels & Live Graphs (`@code`, `@design`, `@gpu-expert`, `@reviewer`)
- [x] Dual-GPU Split Panels, live FPS/Temp/Load/Clock charts, and `localStorage` + disk `/api/session` persistence
- [x] Pre-Flight Windows GPU error-code detection (Code 43 / Code 22 / Code 10 / Microsoft Basic Display Adapter)

## Milestone 14: v3.5.0 — Tasks A–G Deterministic Post-Run GPU Suite, Non-Blocking Runtime & Zero-Bug QA (`@pm`, `@sse`, `@design`, `@code`, `@gpu-expert`, `@hardware-expert`, `@reviewer`, `@auto`)
- [x] Recorded full architecture in `GPU_SYSTEM_DESIGN.md` (`v3.5.0-rev2`)
- [x] Implemented 7 clean single-concern GPU tasks (`public/gpu-tasks.js`, `public/app.js`, `public/gpu-logic.js`):
  - **A Compute** (bit-exact IEEE-754 `mod256` shader vs CPU reference), **B Memory Transfer** (4/16/64 MB Host↔GPU), **C VRAM Capacity & Integrity** (Allocate vs Verify deferred-OOM separation), **D Graphics Render** (1280×720 FBO + fence/timer query, 3s warm-up excluded, 30s danger-temp auto-stop), **E GPU Sustained Stress** (5/15/30 min full load, zero realtime throttling), **F Repeated Correctness** (75s repeated validation + danger-temp auto-stop, zero averaging), **G CPU+GPU Combined Stress** (5/15/30 min + AC drain)
- [x] 100% offline deterministic post-run analyzer + Unified Result Cards (`Status`, `Score`, `Data summary`, `Reason`) + relative-to-median spike classification
- [x] Non-Blocking Runtime Architecture (`@sse1`): async `fs.promises` Disk/Sustained Write/Surface benchmarks, `setImmediate`-yielding RAM stress, `worker_threads` CPU single-core, async `POST /api/session`, per-texture Task C VRAM yielding with abort rollback, and `rAF`/4ms `yieldToUi()` in Tasks A/B/F
- [x] Safety & Packaging Hardening: Task D (30s) & Task F (75s) danger-temp auto-stop, Unplugged / Low-Battery (<20%) stress confirmation guard, `app.asar.unpacked` worker path resolution, 6s Socket.IO disconnect grace, Electron anti-throttling & `powerSaveBlocker`
- [x] Persistent Windows PowerShell telemetry worker (UTF-8, CIM-first GPU perf counters, LHM Core/Edge temp + GPU/CPU power W, `Stopwatch` pacing, monotonic `seq`/`batSeq` with 10s staleness expiry, multi-battery `DischargeRate` gating)
- [x] Automated QA suite `npm test` (**76/76 PASS**, 10 test suites including Suite 10: Low-End to Ultra-High-End & iGPU/dGPU matrix, `shouldThermalStop` early-exit, `onProgress` normalization) + independent **ZERO P0 / ZERO P1** sign-off from `@reviewer`, `@gpu-expert`, and `@hardware-expert`
- [x] Synced all project documentation files (`README.md`, `USER_MANUAL_MM.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TODO.md`) to **v3.5.0**
