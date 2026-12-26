# DESIGN.md — 🦁 FlameLion DeskCheck v3.0.1 UI/UX & Scoring Spec

Designed by **`@design` (Architect & UI/UX)** with **`@hardware-expert` (Hardware Repair Expert)**

---

## 1. Visual Theme
- **Aesthetic:** Precision Hardware Lab — Dark Slate (`#0b0f19`), Elevated Cards (`#111827`), Subtle Borders (`#1f2937`), Neon Emerald (`#10b981`) for Pass/Strong Buy, Amber (`#f59e0b`) for Caution/Negotiate, Rose (`#ef4444`) for Fail/Deal-Breaker, Cyan (`#06b6d4`) for Active Scan/Live Stress.
- **Typography:** Inter / system-ui for UI copy, JetBrains Mono / monospace for hardware specs, temperatures, bandwidth, and weighted point readouts.

---

## 2. v3.0.1 UI Components & Layout

### A. Overview Weighted Points & Smart Buyer Suggestions
- **Circular Overall Score (0–100)** with color-coded **Buyer Verdict** badge:
  - `85–100`: **Strong Buy** (Emerald)
  - `70–84`: **Buy / Light Negotiate** (Cyan/Green)
  - `55–69`: **Negotiate Price Down** (Amber)
  - `<55` or **Deal-Breaker Cap**: **Walk Away / Avoid** (Rose)
- **8-Category Weighted Points Breakdown:** Displays each category's score alongside its exact weighted contribution (Core 80% / Secondary 20%, auto-normalized when any category is `N/A`).
- **Smart Buyer Suggestions Panel:** Dynamically summarizes detected wear, thermal warnings, or deal-breakers into plain-language negotiation talking points.

### B. Task-Oriented `.task-card` System (10 Core Detail Tasks)
Each of the 10 hardware diagnostics uses a standardized `.task-card` layout:
1. **Header & Controls:** Task title, duration/mode buttons, **`🧹 Clear`** reset button, and **`🕒 Last Tested`** timestamp.
2. **Dedicated Result Bar + Live Badge:** High-contrast inline status strip showing real-time progress, peak temp, FPS/MB/s, and Pass/Warn/Fail badge.
3. **Per-Task Auto-Scoring Rules Footer:** Transparent, single-glance explanation of exact deduction thresholds and deal-breaker triggers for that specific task.

**The 10 Core Detail Tasks:**
- **CPU (2):** Core Speed & Scaling Check; Sustained Heat & Slowdown Stress (`30s` / `60s` / `120s` / `5m`).
- **GPU (3):** GPU Cooling & Stability Stress (`60s` / `3m` / `5m` + `⚠ Screen Glitches / Lines` toggle); Video Memory (VRAM) Check; Full-Laptop Power & Cooling Stress (CPU + GPU + AC Charger Drain).
- **RAM (2):** Memory Speed & Bandwidth Check (`128MB`); Memory Error & Stability Check (`Deep 35%` / `Heavy 55%` 5-Pass).
- **Storage (3):** Quick Speed Check (`64MB`); Fake SSD / Speed-Drop Check (`1GB fsync` + OEM NVMe Brand Check); Bad Sector / Surface Scan (`Quick 32MB` / `Deep 256MB`).

### C. Dual-GPU 2-Step Stepper
- **Single-GPU Laptops:** Clean single-slot view (`Built-in / iGPU`).
- **Dual-GPU Laptops:** Guided **2-Step Stepper** (`Step 1: Built-in iGPU` → `Step 2: Add-on dGPU`) with 1-click Electron GPU switch (`--force_high_performance_gpu`), preserving completed results across relaunches.

### D. Tabbed Rating Guide Modal
- Interactive **`ℹ️ Rating Guide`** modal organized into clean tabs:
  - **Overview & Verdicts** (85–100 / 70–84 / 55–69 / <55)
  - **8-Category Weights** (80% Core / 20% Secondary + N/A normalization)
  - **Deal-Breaker Caps** (≤35, ≤40, ≤45, ≤50 rules)
  - **Per-Task Thresholds** (CPU, GPU, RAM, Storage, Battery, Interactive, Physical, Board)

---

## 3. 8-Category Weighted Deduction Formula (Start-at-100)

| Group | Category | Weight | Key Deduction & Cap Triggers |
|---|---|---|---|
| **Core (80%)** | CPU & Thermals | **18%** | Scaling drop, sustained throttling, thermal warning (≥85°C), **Thermal Shutdown (Cap ≤50)** |
| | Storage & SMART | **17%** | High wear %, slow/fake SSD `1GB fsync` drop, surface latency/errors, **Failing SMART (Cap ≤45)** |
| | RAM / Memory | **15%** | Slot mismatch, bandwidth drop, **RAM Bit Errors (Cap ≤45)** |
| | GPU & VRAM | **15%** | Adaptive stress FPS/thermal throttle (≥85°C warn / ≥92°C kill-switch), **GPU Crash (Cap ≤40)**, **Dead dGPU / VRAM Fail / Artifacts (Cap ≤50)** |
| | Battery & Power | **15%** | Wear level / health %, AC charger drain under combined load, **Swollen Battery (Cap ≤35)** |
| **Secondary (20%)** | Interactive Tests | **8%** | Pass/Fail rate across LCD, Audio/Mic, Touchpad, Touchscreen, Keyboard, Webcam (`N/A` excluded) |
| | Physical Condition | **7%** | Hinges, Chassis, Bezel, Ports, Charger, Wear, Fan Noise, **Liquid Corrosion (Cap ≤45)** |
| | Motherboard & Security | **5%** | Ports/Wi-Fi/USB health, BitLocker/TPM, **BIOS / MDM Lock (Cap ≤40)** |
