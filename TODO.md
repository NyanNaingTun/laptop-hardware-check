# TODO.md — 🦁 FlameLion DeskCheck v3.5.0 — First Release (USB Second-Hand Laptop Hardware Inspector)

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

## Milestone 14: v3.5.0 — First Release (Production Release): Tasks 1–7 Deterministic Post-Run GPU Suite, Redesigned A4 PDF, Non-Blocking Runtime & Zero-Bug QA (`@pm`, `@sse`, `@design`, `@code`, `@gpu-expert`, `@hardware-expert`, `@reviewer`, `@auto`)
- [x] Recorded full architecture in `GPU_SYSTEM_DESIGN.md` (`v3.5.0-rev2`)
- [x] Implemented 7 clean single-concern GPU tasks (`public/gpu-tasks.js`, `public/app.js`, `public/gpu-logic.js`) labeled **Task 1 → Task 7**:
  - **`Task 1 · GPU Compute`** (bit-exact IEEE-754 `mod256` shader vs CPU reference), **`Task 2 · Memory Transfer (Host↔GPU)`** (4/16/64 MB), **`Task 3 · VRAM Capacity & Integrity`** (Allocate vs Verify deferred-OOM separation), **`Task 4 · Graphics Render`** (1280×720 FBO + fence/timer query, 3s warm-up excluded, 30s danger-temp auto-stop, end-of-run UI yield & `1% low` fallback), **`Task 5 · GPU Sustained Stress`** (5/15/30 min full load, zero realtime throttling), **`Task 6 · Repeated Correctness`** (75s repeated validation + danger-temp auto-stop, zero averaging), **`Task 7 · CPU + GPU Combined Stress`** (5/15/30 min + AC drain)
- [x] 100% offline deterministic post-run analyzer + Unified Result Cards (`Status`, `Score`, `Data summary`, `Reason`) + relative-to-median spike classification + **fair dGPU `85–88°C` thermal scoring** (`<5%` drop → `-5` / `≥95 PASS`, no false `(thermal evidence)`)
- [x] **Redesigned A4 PDF Report:** Page 1 Computer Spec Overview + 8-Category Score Breakdown (with Overall Buyer Score total row), Category-grouped tables (`Task | Score | Reason & Data`), separate rows per GPU ordered `Task 1 → 7`, all recorded graphs inline under their tasks, Interactive/Physical/Suggestions, and always-included Per-Task Scoring Rules & Deal-Breaker Thresholds Appendix
- [x] Non-Blocking Runtime Architecture (`@sse1`): async `fs.promises` Disk/Sustained Write/Surface benchmarks, `setImmediate`-yielding RAM stress, `worker_threads` CPU single-core, async `POST /api/session`, per-texture Task 3 VRAM yielding with abort rollback, and `rAF`/4ms `yieldToUi()` in Tasks 1/2/4/6
- [x] Safety & Packaging Hardening: Task 4 (30s) & Task 6 (75s) danger-temp auto-stop, Unplugged / Low-Battery (<20%) stress confirmation guard, `app.asar.unpacked` worker path resolution, 6s Socket.IO disconnect grace, Electron anti-throttling & `powerSaveBlocker`
- [x] Persistent Windows PowerShell telemetry worker (UTF-8, CIM-first GPU perf counters, LHM Core/Edge temp + GPU/CPU power W with iGPU `GPU Power (W)` dGPU-leak fix `>=2` points, `Stopwatch` pacing, monotonic `seq`/`batSeq` with 10s staleness expiry, multi-battery `DischargeRate` gating)
- [x] Automated QA suite `npm test` (**77/77 PASS**, 10 test suites including Suite 10: Low-End to Ultra-High-End & iGPU/dGPU matrix, `shouldThermalStop` early-exit, `onProgress` normalization) + real-world Windows 11 hardware verified (ASUS TUF Gaming F15: Intel UHD + NVIDIA RTX 3050 Laptop) + independent **ZERO P0 / ZERO P1** sign-off from `@reviewer`, `@gpu-expert`, and `@hardware-expert`
- [x] Synced all 6 project documentation files (`README.md`, `USER_MANUAL_MM.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TODO.md`, `AGENTS.md`) to **v3.5.0 — First Release**
