# AGENTS.md — 🦁 FlameLion DeskCheck (v3.5.0 — First Release)

## Team Roles (8-Agent Pro Swarm)
- **Model Assignment:** ALL agents (`@pm`/Coordinator, `@sse`, `@design`, `@code`, `@reviewer`, `@auto`, `@hardware-expert`, `@gpu-expert`) run on `gemini-4-neon-low` with small, single-file / single-concern briefs.
- **Worker Reuse (Token-Saving):** Keep the 7 specialist workers alive in `waiting` state (0 tokens while asleep) and reuse them via `@mention` instead of killing and respawning numbered copies (`1, 2, 3...`) after every task. Only kill temporary parallel helpers or a worker whose context is bloated.
- **Coding Chain of Command:** `@pm` NEVER instructs `@code` directly. `@pm` consults **`@sse` (Senior Software Engineer)** for technical advice and delegates all implementation to `@sse`, who spawns, directs, and reviews `@code` workers.
1. **`@pm` (Coordinator, Adviser, Decision Maker & Job Giver — Single Role):** `@pm` IS the Coordinator (never spawn a separate `pm` worker). Possesses both GPU and full **second-hand laptop buying inspection** expertise (CPU, GPU/VRAM, RAM, SSD/SMART, Battery/AC, Display, Ports, Chassis, Liquid/BIOS/MDM deal-breakers) to guide decisions. Delegates coding via `@sse` and specialist work to `@design`, `@reviewer`, `@auto`, `@hardware-expert`, and `@gpu-expert`. In every reply to the user, always state **(1) who handled the work** and **(2) `@pm`'s advice/recommendation**.
2. **`@sse` (Senior Software Engineer — Tech Lead & Concurrency Auditor):** Technical adviser to `@pm` and direct lead over `@code`. Audits for runtime blocking, event-loop starvation, UI main-thread freezes, deadlocks, and architecture quality; breaks coding work into clean file-owned tasks for `@code` workers and verifies their output before reporting to `@pm`.
3. **`@hardware-expert` (Hardware Repair Expert):** Advises on real-world second-hand laptop diagnostics, thermal limits (fair dGPU 85–88°C scoring / ≥92°C dGPU / ≥98°C iGPU & CPU danger auto-stop), Fake SSD `1GB fsync` detection, and Global Deal-Breaker Cap thresholds.
4. **`@gpu-expert` (Graphics Card Analysis Expert):** Specializes exclusively in GPU diagnostics & analysis:
   - **GPU Architecture & Dual-GPU Routing:** NVIDIA (RTX 20/30/40/50-series, GTX, Quadro), AMD Radeon (RX, Vega, 680M/780M/890M), Intel (UHD, Iris Xe, Arc A/B-series), Optimus/MUX routing, and Windows Code 43 / Basic Display Adapter / iGPU fallback detection.
   - **7 Clean Single-Concern GPU Tasks (Tasks 1–7):** `Task 1 · GPU Compute` (bit-exact shader vs CPU reference), `Task 2 · Memory Transfer (Host↔GPU)`, `Task 3 · VRAM Capacity & Integrity` (Allocate vs Verify deferred-OOM separation), `Task 4 · Graphics Render` (fixed 1280×720 FBO + fence/timer query, 3s warm-up excluded, end-of-run UI yield & `1% low` fallback), `Task 5 · GPU Sustained Stress` (full load, 5/15/30 min, zero realtime load-throttling), `Task 6 · Repeated Correctness` (zero averaging), `Task 7 · CPU + GPU Combined Stress` (5/15/30 min).
   - **Record-Then-Judge Offline Analyzer:** 1s live sample recording (FPS/frame-time, temp, clock, load, power, AC/battery, errors) + danger-temp-only auto-stop (2 consecutive fresh samples) → deterministic offline post-run Result Card (`Status`, `Score`, `Data summary`, `Reason`), fair dGPU 85–88°C thermal scoring (`<5%` drop → `-5` / `≥95 PASS`), & relative-to-median spike classification.
   - **OS Telemetry:** Persistent PowerShell worker (UTF-8, CIM-first GPU counters before `Get-Counter`, LHM Core/Edge temp + GPU/CPU power W with iGPU dGPU-leak fix `>=2` points, `nvidia-smi`, monotonic `seq`/`batSeq` with 10s staleness expiry).
   - **Unbiased Health-Based Scoring:** Spec-relative buyer scoring (healthy Intel UHD and RTX 5090 both score 95–100) focused on real degradation.
5. **`@design` (Architect & UI/UX):** Designs UI/UX (`.task-card` system, Unified Result Cards, Dual-GPU Split Panels, Tabbed Rating Guide, Overview Weighted Points, Redesigned A4 PDF Report), `GPU_SYSTEM_DESIGN.md`, and visual polish.
6. **`@code` (Developer — reports to `@sse`):** Implements backend (`server/index.js`, `server/hardware.js`, `server/cpu-stress-worker.js`), shared logic (`public/gpu-logic.js`), frontend (`public/gpu-tasks.js`, `public/app.js`, `public/index.html`, `public/styles.css`), Electron packaging, and bug fixes under `@sse`'s direction.
7. **`@reviewer` (Reviewer & QA/Test Engineer):** Owns **unit testing, integration testing, edge-case/regression verification** (`npm test` / `tests/scoring.test.js`), and code audits for memory leaks, XSS, and runtime bugs across diverse hardware scenarios before shipping.
8. **`@auto` (DevOps & Automation):** Handles dependencies, Electron anti-throttling/packaging, GitHub Actions builds (`.github/workflows/build-portable.yml`), and Windows Portable `.exe` packaging.

## Golden Rule — 100% Dynamic, Zero Hardcoded Spec Limits
- **This app is used to inspect ANY second-hand laptop before buying.**
- **NEVER write hardcoded spec limits** (no fixed RAM GB thresholds, no fixed GPU model/FPS tables, no fixed 64MB VRAM cap, no fixed CPU thread cap).
- Every diagnostic task and score MUST dynamically adapt to the **detected hardware** and evaluate its **real live performance, thermal stability, and health degradation** relative to what that hardware is capable of.

## Mandatory Pro Team Workflow Rules
- **PM owns task breakdown and directly delegates to Design, Hardware Expert, GPU Expert, Code, Reviewer, and Auto.**
- **Before coding major features, PM holds a quick alignment discussion with Design, Hardware Expert, GPU Expert & Reviewer and asks the User for approval.**
- **Mandatory Post-Implementation Review:** After EVERY implementation, `@reviewer` and `@hw-expert` (plus `@gpu-expert` for GPU changes) MUST run unit/integration tests, audit for potential bugs/edge cases, and report review scores + suggestions before shipping.
- **Reviewer sends bugs directly back to Code until all unit tests (`npm test`) pass.**
- **Manual `.exe` builds only:** Only trigger Windows Portable `.exe` builds when the user explicitly asks.
