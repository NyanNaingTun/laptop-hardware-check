# FlameLion DeskCheck v3.5.4+ — AI Report Reader & Context Guide

> **အသုံးပြုနည်း (Myanmar Quick Note):** FlameLion DeskCheck PDF Report ကို ChatGPT / Claude / Gemini စတဲ့ AI တွေဆီ ပို့ပြီး Laptop ဝယ်သင့်/မဝယ်သင့် ခွဲခြမ်းစိတ်ဖြာခိုင်းတဲ့အခါ **ဒီ `AI_REPORT_READER_GUIDE.md` ဖိုင်ကို PDF Report နဲ့အတူ ပူးတွဲ (Attach) ပေးပါ**။ ဒါမှ တခြား AI က FlameLion ရဲ့ Score, Metric နဲ့ Inspector Remarks တွေကို မှားမဖတ်ဘဲ ၁၀၀% တိကျစွာ သုံးသပ်ပေးနိုင်မှာ ဖြစ်ပါတယ်။

---

## 1. Quick Usage & Copy-Paste Prompt

Attach **both** this file (`AI_REPORT_READER_GUIDE.md`) and the exported **FlameLion DeskCheck PDF Report** to ChatGPT, Claude, or Gemini, then paste:

```text
Please analyze the attached FlameLion DeskCheck v3.5.4+ PDF report for a second-hand laptop I am considering buying.
Strictly follow all scoring rules, interpretation guidelines, and anti-misreading rules in the attached AI_REPORT_READER_GUIDE.md.
Pay close attention to all non-empty Inspector Remarks (Interactive, Physical, and Board/Ports/Lock) and factor them into your repair estimates, price negotiation points, and final buyer verdict.
Provide your response in the 4-section output format specified at the bottom of the guide (Burmese + English).
```

---

## 2. Report Anatomy & Scoring System (v3.5.4+)

### 8-Category Start-at-100 Deduction Engine
Every category starts at **100** and subtracts points only for verified defects or thermal/stability degradation:
- **Core Hardware (80% total):** `CPU 18%` · `Storage 17%` · `RAM 15%` · `GPU 15%` · `Battery 15%`
- **Secondary / Physical (20% total):** `Interactive 8%` · `Physical 7%` · `Motherboard 5%`

### N/A Auto-Normalization (IMPORTANT)
- Categories marked **`Pending`** or **`N/A`** (not yet tested by the buyer) are **excluded from the denominator**, and the remaining tested category weights automatically scale to 100%.
- **NEVER** treat a `Pending` / `N/A` category as `0/100` or as a hardware failure. Instead, list it under *Missing Checks* to remind the buyer to test it before paying.

### Score Status & Overall Buyer Verdicts
| Category Score | Status | Overall Score | Grade | Buyer Verdict |
|---|---|---|---|---|
| **80–100** | **PASS** | **85–100** | **A+ / A** | **Strong Buy** |
| **55–79** | **WARN** | **70–84** | **B** | **Buy / Light Negotiate** |
| **0–54 (<55)** | **FAIL** | **55–69** | **C** | **Negotiate Price Down** |
| — | — | **< 55 or Deal-Breaker** | **D / F** | **Walk Away / Avoid** |

### Global Deal-Breaker Safety Caps
Even if all other categories score 100, a single deal-breaker caps the **Overall Score**:
- **Overall ≤ 35:** Swollen Battery (fire/safety hazard)
- **Overall ≤ 40:** BIOS / Computrace / MDM / Activation Lock, or GPU Crash / TDR
- **Overall ≤ 45:** Failing SMART / Bad Sectors, RAM Bit Errors (≥ 1), or Liquid Residue / Corrosion
- **Overall ≤ 50:** Dead dGPU, VRAM Bit Mismatch (≥ 1), GPU Compute Error (≥ 1), Screen Artifacts / Glitches, or CPU Thermal Shutdown / Auto-Stop

---

## 3. CRITICAL Misinterpretation Traps (DO NOT MISREAD THESE!)

When analyzing a FlameLion DeskCheck v3.5.4+ report, strictly enforce these 12 technical truths:

1. **Golden Rule — Zero Spec Bias:**
   - FlameLion grades **hardware health, stability, and degradation**, NEVER hardware tier.
   - A healthy low-end laptop (e.g., Intel UHD running at 25 FPS) legitimately scores **95–100/100**, identical to a healthy RTX 5090 (240 FPS). Never penalize a laptop for low raw FPS or budget specs.
2. **GPU Task 1 (Compute) & Task 6 (Repeated Correctness):**
   - Zero-tolerance deterministic math checks. Even **1 mismatch** = hard **FAIL** (Category ≤ 40, Global ≤ 50).
   - Reported `GFLOP/s` is a deterministic WebGL shader throughput estimate — do **NOT** compare it directly to CUDA/3DMark benchmarks.
3. **GPU Task 2 (Memory Transfer):**
   - Explicitly measures **Host ↔ GPU transfer (PCIe / UMA)**, **NOT** internal VRAM bandwidth.
   - Never flag H2D / D2H MB/s numbers as "slow VRAM" or a defective memory bus.
4. **GPU Task 3 (VRAM Capacity & Integrity):**
   - **Deferred OOM** (e.g., `1024 MB / 4 GB` or `416 MB / 7.9 GB` allocated before browser/OS quota stops allocation) is a **normal, expected browser/OS memory boundary (`100 PASS`)** — it is **NOT** fake, missing, or damaged VRAM.
   - Only **`bit errors ≥ 1`** indicates faulty VRAM (`−80 FAIL`, Global ≤ 50).
5. **GPU Task 4 (Graphics Render) & Task 5 (GPU Sustained Stress) — Offscreen Render:**
   - Runs uncapped offscreen at a fixed **`1280×720`** FBO (deliberately bypassing 60Hz/144Hz monitor VSync).
   - Seeing **`215–409 FPS`** on a `144Hz` (or `60Hz`) screen is **expected and healthy** — it ensures fast dGPUs hit 100% real load and full TGP.
6. **GPU Thermal Thresholds (`85–88°C` vs `89–91°C` vs Auto-Stop):**
   - **`85–88°C` with `< 5%` FPS drop:** `−5 (95/100 PASS)` — warm but stable, **NO thermal throttling claim**.
   - **`89–91°C` or `≥ 5%` FPS drop (throttle):** `−15 WARN` (negotiate repaste/cleaning).
   - **Auto-Stop (`dGPU ≥ 92°C` or `iGPU / CPU ≥ 98°C`):** `−60 FAIL` (Global ≤ 50) — overheating safety stop.
7. **GPU Task 7 (CPU + GPU Combined Stress):**
   - Stresses shared heatpipes and AC power delivery simultaneously.
   - **`AC Held Charge`** = charger is adequate; **`AC Power Drain` (`≥ 2%` or `≥ 5W` battery drain while plugged in)** = `−15` deduction on Battery (undersized or weak AC adapter).
8. **Dual-GPU Scoring Rule:**
   - On Dual-GPU laptops (iGPU + dGPU), the GPU Category score is **`min(iGPU, dGPU)`** across Tasks 1–7. A broken or overheating dGPU is never masked by a healthy iGPU.
9. **Flat CPU Temp (e.g., constant `58°C`) & `BIOS Lock: Unknown`:**
   - Usually caused by running the tool **without Administrator privileges** (Windows ACPI static thermal fallback + restricted WMI/UEFI access), **NOT** a broken thermal sensor or a locked BIOS.
   - Recommend re-running `FlameLion-DeskCheck-3.5.4.exe` via **Right-click → Run as Administrator**, or verifying BIOS lock manually at boot.
10. **Storage Task 1 (`64MB Quick`) vs Task 2 (`1GB fsync`):**
    - Task 1 (`64MB`) read speed is OS-cached and only checks basic responsiveness.
    - **Task 2 (`1GB fsync`)** is the true **Fake SSD / SLC-cache-collapse** test (`> 70%` sustained write drop = `−15 WARN`).
11. **Windows 11 Task Manager vs FlameLion NVIDIA GPU Load %:**
    - Under Windows 11 **Hardware-Accelerated GPU Scheduling (HAGS)**, Task Manager's `3D` graph often under-reports GPU load (`10–20%`), while FlameLion reads NVIDIA's driver sensor (`nvidia-smi`) directly (`99–100%`). Always trust FlameLion / `nvidia-smi` telemetry over Task Manager's `3D` graph.
12. **Read & Weigh Inspector Remarks (Interactive, Physical, Board/Ports/Lock):**
    - Starting in **v3.5.4+**, the PDF includes firsthand human inspection notes across 3 sections that automated sensors cannot see:
      1. **Interactive Hardware Checklist (`Remark` column):** e.g., tiny white spot on LCD, faint speaker buzz at 100%, sticky key, webcam flicker.
      2. **Physical Condition Check (`Remark` column + Physical Flag Remarks):** e.g., lid scratch, slightly tight hinge, frayed charger cable, fan dust noise.
      3. **Board, Ports & Lock (`Board & Lock Remarks` in Section 1):** e.g., slightly loose USB-C port, minor port wear, BIOS password/MDM details.
    - **How to weigh them:**
      - A **`PASS` / `Good`** item with a minor cosmetic Remark (e.g., *"light scratch on top lid"*) does **NOT** turn it into a `FAIL` — use it as a **realistic price negotiation** talking point.
      - A **`WARN` / `Fair` / `Damaged` / `Flagged`** item's Remark clarifies exact defect severity (e.g., whether a loose USB-C port still charges reliably vs. is completely dead) — factor it directly into **repair cost estimates** and **buyer advice**.
      - **Never ignore** non-empty Remarks; treat `—` as *"no extra note recorded"*.

---

## 4. Expected AI Output Format

When answering the user, structure your analysis into exactly these **4 concise sections** (provide clear **Burmese + English** summaries):

1. **Overall Verdict & Confidence (ဝယ်သင့်/မဝယ်သင့် ဆုံးဖြတ်ချက်):**
   - State the reported Overall Score, Grade, Verdict, whether any Deal-Breaker Cap was triggered, and how any critical **Inspector Remarks** affect the final verdict.
   - Note confidence level (High if all 8 categories tested as Admin; Medium if Interactive/Physical are `Pending` or run without Admin).
2. **Verified Strengths (စစ်ဆေးတွေ့ရှိရတဲ့ ကောင်းကွက်များ):**
   - Bullet the passing core hardware results (CPU, GPU Tasks 1–7, RAM 5-Pass, Storage SMART & 1GB fsync, Battery health, AC power stability).
3. **Real Risks, Inspector Remarks & Missing Checks (သတိထားရမယ့် အချက်များ၊ မှတ်ချက်များနှင့် မစစ်ရသေးတဲ့ အပိုင်းများ):**
   - Separate **confirmed issues** (real deductions/warnings/fails), **non-empty Inspector Remarks** (Interactive / Physical / Board & Lock notes), and **missing checks** (`Pending` categories or Non-Admin caveats). Never invent defects from the traps in Section 3.
4. **Fair Negotiation Points & Repair Estimate (ဈေးညှိရန် အချက်များနှင့် ပြင်စရိတ်ခန့်မှန်းချက် — Burmese + English):**
   - Incorporate both automated deductions and **Inspector Remarks** into practical, buyer-friendly negotiation talking points and rough repair cost considerations (e.g., thermal repaste, battery wear, cosmetic/port/keyboard notes, or *"Walk Away"* if a Deal-Breaker is present).
