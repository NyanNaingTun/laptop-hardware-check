# DESIGN.md — 🦁 FlameLion DeskCheck v3.5.0 — First Release UI/UX & Scoring Spec

Designed by **`@design` (Architect & UI/UX)** with **`@hardware-expert`** & **`@gpu-expert`** | **Production First Release**

---

## 1. Visual Theme
- **Aesthetic:** Precision Hardware Lab — Dark Slate (`#0b0f19`), Elevated Cards (`#111827`), Subtle Borders (`#1f2937`), Neon Emerald (`#10b981`) for Pass/Strong Buy, Amber (`#f59e0b`) for Caution/Negotiate, Rose (`#ef4444`) for Fail/Deal-Breaker, Cyan (`#06b6d4`) for Active Scan/Live Stress.
- **Typography:** Inter / system-ui for UI copy, JetBrains Mono / monospace for hardware specs, temperatures, wattage, bandwidth, and weighted point readouts.

---

## 2. v3.5.0 — First Release UI Components & Layout

### A. Overview Weighted Points & Smart Buyer Suggestions
- **Circular Overall Score (0–100)** with color-coded **Buyer Verdict** badge:
  - `85–100`: **Strong Buy** (Emerald)
  - `70–84`: **Buy / Light Negotiate** (Cyan/Green)
  - `55–69`: **Negotiate Price Down** (Amber)
  - `<55` or **Deal-Breaker Cap**: **Walk Away / Avoid** (Rose)
- **8-Category Weighted Points Breakdown:** Displays each category's score alongside its exact weighted contribution (Core 80% / Secondary 20%, auto-normalized when any category is `N/A`).
- **Smart Buyer Suggestions Panel:** Dynamically summarizes detected wear, thermal warnings, or deal-breakers into plain-language negotiation talking points.

### B. Task-Oriented `.task-card` System & Unified Result Cards
Every hardware diagnostic uses a standardized `.task-card` layout:
1. **Header & Controls:** Task title, duration/mode buttons, **`🧹 Clear`** reset button, and **`🕒 Last Tested`** timestamp.
2. **Unified Result Card:** High-contrast post-run output showing **Status** (`PASS` / `WARN` / `FAIL` / `INCOMPLETE` / `UNSUPPORTED` / `ERROR`), **Score** (`0–100`), **Data summary** (median FPS, 1% low, frame-time, max temp, degradation %, power W, spikes), and **Reason** (deterministic offline explanation).
3. **Per-Task Auto-Scoring Rules Footer:** Transparent explanation of exact deduction thresholds and deal-breaker triggers.

**Core Detail Tasks:**
- **CPU (2):** Core Speed & Scaling Check; Sustained Heat & Slowdown Stress (`30s` / `60s` / `120s` / `5m`).
- **GPU (7 Single-Concern Tasks — Task 1 → Task 7):**
  - **Task 1 · GPU Compute (~20s):** Bit-exact deterministic shader math vs CPU reference + GFLOP/s estimate.
  - **Task 2 · Memory Transfer (Host↔GPU) (~15s):** 4 / 16 / 64 MB Host↔GPU upload & readback bandwidth (explicitly labeled transfer, not internal VRAM).
  - **Task 3 · VRAM Capacity & Integrity (~1–3m):** Separate Allocate vs Verify phases (deferred OOM = boundary reached, bit mismatch = FAIL).
  - **Task 4 · Graphics Render (~30s):** Fixed 1280×720 offscreen FBO + fence/timer query (3s warm-up excluded, 30s danger-temp auto-stop, end-of-run UI yield & `1% low` fallback) → median FPS, 1% low, frame-time percentiles.
  - **Task 5 · GPU Sustained Stress (`5m` / `15m` / `30m`):** Full load (zero realtime load-throttling), 1s telemetry & power recording (with iGPU `GPU Power (W)` dGPU-leak fix `>=2` points), danger-temp-only auto-stop, post-run offline analysis + `⚠ Screen Glitches / Lines` flag.
  - **Task 6 · Repeated Correctness (~75s):** Repeated Task 1 validation with 75s danger-temp auto-stop; any mismatch = FAIL (never hidden by averaging).
  - **Task 7 · CPU + GPU Combined Stress (`5m` / `15m` / `30m`):** Simultaneous full CPU + GPU load, GPU-only vs combined FPS comparison, and AC charger drain detection.
  - **Stress Safety Guard:** Unplugged / Low-Battery (`<20%`) confirmation guard prompts before starting heavy stress tasks.
- **RAM (2):** Memory Speed & Bandwidth Check (`128MB`); Memory Error & Stability Check (`Deep 35%` / `Heavy 55%` 5-Pass).
- **Storage (3):** Quick Speed Check (`64MB`); Fake SSD / Speed-Drop Check (`1GB fsync` + OEM NVMe Brand Check); Bad Sector / Surface Scan (`Quick 32MB` / `Deep 256MB`).

### C. Dual-GPU Split Panels & 2-Step Stepper
- **Single-GPU Laptops:** Clean single-slot view (`Built-in / iGPU` or single MUX `dGPU`).
- **Dual-GPU Laptops:** Guided **2-Step Stepper** (`Step 1: Built-in iGPU` → `Step 2: Add-on dGPU`) with 1-click Electron GPU switch (`--force_high_performance_gpu`), preserving all completed results across relaunches.

### D. Tabbed Rating Guide Modal & Redesigned A4 PDF Report
- **Interactive `ℹ️ Rating Guide` Modal:** Organized into clean tabs — **Overview & Verdicts** (85–100 / 70–84 / 55–69 / <55), **8-Category Weights** (80% Core / 20% Secondary + N/A normalization), **Deal-Breaker Caps** (≤35, ≤40, ≤45, ≤50 rules), and **Per-Task Thresholds** (CPU, GPU Tasks 1–7, RAM, Storage, Battery, Interactive, Physical, Board).
- **Redesigned A4 PDF Report:** Clean printable white-background layout with **Page 1 Computer Spec Overview + 8-Category Score Breakdown (with Overall Buyer Score total row)**, **Category-grouped tables (`Task | Score | Reason & Data`)** with separate rows per GPU ordered `Task 1 → 7`, **all recorded graphs inline under their tasks**, Interactive/Physical/Suggestions, and an **always-included Per-Task Scoring Rules & Deal-Breaker Thresholds Appendix**.

---

## 3. 8-Category Weighted Deduction Formula (Start-at-100)

| Group | Category | Weight | Key Deduction & Cap Triggers |
|---|---|---|---|
| **Core (80%)** | CPU & Thermals | **18%** | Scaling drop, sustained throttling, thermal warning (≥85°C), **Thermal Shutdown (Cap ≤50)** |
| | Storage & SMART | **17%** | High wear %, slow/fake SSD `1GB fsync` drop, surface latency/errors, **Failing SMART (Cap ≤45)** |
| | RAM / Memory | **15%** | Slot mismatch, bandwidth drop, **RAM Bit Errors (Cap ≤45)** |
| | GPU & VRAM | **15%** | Post-run degradation/stutter/thermal analysis across Tasks 1–7 (fair dGPU `85–88°C` scoring: `<5%` drop → `-5` / `≥95 PASS`, no false `(thermal evidence)`; dGPU ≥92°C / iGPU ≥98°C danger auto-stop), **GPU Crash (Cap ≤40)**, **Dead dGPU / VRAM Fail / Compute Error / Artifacts (Cap ≤50)** |
| | Battery & Power | **15%** | Wear level / health %, AC charger drain under combined load, **Swollen Battery (Cap ≤35)** |
| **Secondary (20%)** | Interactive Tests | **8%** | Pass/Fail rate across LCD, Audio/Mic, Touchpad, Touchscreen, Keyboard, Webcam (`N/A` excluded) |
| | Physical Condition | **7%** | Hinges, Chassis, Bezel, Ports, Charger, Wear, Fan Noise, **Liquid Corrosion (Cap ≤45)** |
| | Motherboard & Security | **5%** | Ports/Wi-Fi/USB health, BitLocker/TPM, **BIOS / MDM Lock (Cap ≤40)** |
