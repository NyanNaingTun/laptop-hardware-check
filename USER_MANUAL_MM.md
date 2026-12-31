# FlameLion DeskCheck v3.5.4 — အသုံးပြုနည်း လမ်းညွှန် (First Release)

**Second-hand / Used Laptop ဝယ်မယ့်သူတိုင်း နည်းပညာမကျွမ်းလည်း လွယ်လွယ်ကူကူ စစ်ဆေးနိုင်အောင်** ရေးဆွဲထားတဲ့ Portable စစ်ဆေးရေး Tool ဖြစ်ပါတယ်။ စက်ထဲ Install လုပ်စရာမလိုဘဲ USB Stick ထဲကနေ တိုက်ရိုက်ဖွင့်စစ်ရုံပါပဲ။

> **မစစ်ခင် သတိပြုရန်:** Laptop ကို **အားသွင်းကြိုး (AC Charger) ပလပ်ထိုးထားပါ**။ နောက်ကွယ်မှာ ပွင့်နေတဲ့ Browser / Game / App တွေ အားလုံးပိတ်ထားပါ။

---

## ၁။ စစစ်ဆေးရမယ့် အဆင့် ၇ ဆင့် (Step-by-Step)

### အဆင့် ၁ & ၂ — စတင်ဖွင့်ခြင်း + Overview Dashboard
1. USB Stick ကို စစ်မယ့် Laptop မှာ ထိုးပြီး `FlameLion-DeskCheck-3.5.4.exe` ကို **Right-click → Run as Administrator** နှိပ်ဖွင့်ပါ။
2. Browser မှာ ပွင့်လာတဲ့ **Overview Dashboard** မှာ အောက်ပါ ၄ ချက်ကို အရင်ကြည့်ပါ —
   - **စက် Spec:** CPU, RAM, SSD/HDD, GPU မှန်/မမှန် တိုက်စစ်ပါ။
   - **Battery Health:** ဘက်ထရီ ကျန်ရှိရာခိုင်နှုန်း (`≥ 85%` ဆို ကောင်းမွန်)။
   - **BIOS / MDM Lock:** ကုမ္ပဏီ Lock / BIOS Password ရှိ/မရှိ စစ်ပါ။
   - **SMART Health:** SSD/HDD ကျန်းမာရေး Healthy ဖြစ်/မဖြစ် ကြည့်ပါ။

![Overview Dashboard](docs/images/01_overview.png)

### အဆင့် ၃ (က) — CPU စစ်ဆေးခြင်း (Tasks 1–2)
- **CPU Task 1 (Core Speed & Scaling):** `⚡ Quick Bench (3s)` နှိပ်ပြီး CPU Core အားလုံး အပြည့်အဝ အလုပ်လုပ်/မလုပ် စစ်ပါ (`≥ 65% PASS`)။
- **CPU Task 2 (Sustained Thermal Stress):** `🌡️ 30s` · `🌡️ 60s` · `🌡️ 120s` · `🌡️ 5m` ကြိုက်ရာတစ်ခုနှိပ်တာနဲ့ ချက်ချင်းစ run ပါမယ် (ရပ်ချင်ရင် `⏹ Stop` နှိပ်ပါ)။ အပူချိန် `≥ 98°C` (၂ ကြိမ်ဆက်) သို့ `≥ 102°C` ချက်ချင်းရောက်ရင် စက်မပျက်အောင် **Auto-Stop** ရပ်ပေးပြီး `−60 FAIL` ပြပါမယ်။

![CPU Stress & GPU Monitor](docs/images/02_cpu_stress.png)

### အဆင့် ၃ (ခ) — GPU စစ်ဆေးခြင်း — Tasks 1–4
> **Dual-GPU Laptop ဖြစ်ရင်:** **Step 1** အရင်ဆုံး **iGPU** စစ်ပါ → GPU ပြောင်း (**Switch**) → **Step 2** **dGPU** ဆက်စစ်ပါ။

- **Task 1 · GPU Compute** (`🧮 Run Compute`): ဂရပ်ဖစ်ကတ် တွက်ချက်မှု မှန်/မမှန် စစ်ပါတယ်။
- **Task 2 · Memory Transfer** (`⇄ Run Transfer`): CPU နဲ့ GPU ကြား ဒေတာအသွားအလာ ချောမွေ့/မချောမွေ့ စစ်ပါတယ်။
- **Task 3 · VRAM Integrity** (`🧩 Run VRAM Check`): VRAM အပြည့်သုံးရ/မရ စစ်ပါတယ် (Deferred OOM = ဘေးကင်း PASS; Bit Error ≥ 1 = `−80 FAIL`)။
- **Task 4 · Graphics Render** (`🎬 Run Render`): ပုံရိပ်ဆွဲရင် ထစ်နေလား (Stutter) စစ်ပါတယ်။

![GPU Tasks 1–4](docs/images/03_gpu_tasks_1_4.png)

### အဆင့် ၃ (ဂ) — GPU Tasks 5–7 + GPU သိထားသင့်တဲ့ မှတ်ချက် ၂ ချက်
- **Task 5 · GPU Sustained Stress:** `5m` / `15m` / `30m` ရွေး → `🔥 Start GPU Stress` (ဆိုင်မှာ `5m`, အိမ်မှာ `15m / 30m`)။ မျက်နှာပြင် အစင်း/အစက်ပေါ်ရင် `⚠ Screen Glitches / Lines` နှိပ်မှတ်ပါ။
- **Task 6 · Repeated Correctness:** `🔁 Run Correctness` — ပူနေချိန် GPU တွက်ချက်မှု Error တက်/မတက် စစ်ပါတယ်။
- **Task 7 · CPU + GPU Combined Stress:** `5m` / `15m` / `30m` → `⚡ Start Combined Stress` — အအေးပေးစနစ်နဲ့ AC Charger နိုင်/မနိုင် ပြိုင်တူစစ်ပါတယ်။

> **GPU မှတ်ချက် (၁) — Monitor Hz ထက် FPS ပိုများနေတာ ဘာလို့လဲ?**
> Laptop Screen က 60Hz/144Hz ပဲ ရှိပေမဲ့ Task 4/5 မှာ 200–400 FPS ပြနိုင်ပါတယ်။ VSync ကန့်သတ်ချက်ဖြုတ်ပြီး **Offscreen Render** နဲ့ စစ်ထားလို့ GPU ကို 100% အပြည့်ဖိစစ်နိုင်တာပါ — Error မဟုတ်ပါ။
>
> **GPU မှတ်ချက် (၂) — Task Manager နဲ့ App NVIDIA Load % မတူရင်:**
> Windows 11 HAGS ကြောင့် Task Manager `3D` graph က `10–20%` မှားပြတတ်ပါတယ်။ App က `nvidia-smi` ကနေ `99–100%` အမှန်ဖတ်ပါတယ်။ ကိုယ်တိုင် `cmd` မှာ စစ်ချင်ရင် —

```cmd
nvidia-smi --query-gpu=utilization.gpu,temperature.gpu,power.draw,clocks.gr --format=csv -l 1
```

![GPU Tasks 5–7](docs/images/04_gpu_tasks_5_7.png)

### အဆင့် ၄ — RAM & Storage စစ်ဆေးခြင်း
- **RAM Tasks 1–2:** `⚡ Quick Speed Check (128MB)` + `🔥 Deep 5-Pass (35% Free)` / `🔬 Heavy 5-Pass (55% Free)` (Bit Error စစ် — Error ≥ 1 ဆို `−80 FAIL`)။
- **Storage Tasks 1–3:** `⚡ 64MB Quick Speed` + `🧪 Fake SSD / Speed-Drop Check (1GB)` (SSD အတု/အညံ့ စစ်) + `🔍 Quick 32MB` / `🔬 Deep 256MB` (Bad Sector စစ်)။

![RAM & Storage](docs/images/05_ram_storage.png)

### အဆင့် ၅ — Interactive Tests (ကိုယ်တိုင်စမ်းသပ်ရန်)
- **LCD Dead Pixel:** `Launch Fullscreen LCD Test` နှိပ်ပြီး အရောင်ပြောင်းကြည့်ပါ။
- **Speaker (1m Stereo Music):** `🎵 Play Music (1m)` နှိပ်ပြီး Volume slider (0–100%) နဲ့ `🔊 Stereo (L+R)` / `🔈 Left Only` / `🔉 Right Only` ပြောင်းနားထောင်ပါ (စပီကာအသံကွဲ/တုန်တာနဲ့ ဘယ်/ညာ တစ်ဖက်ပျက်တာ ချက်ချင်းသိနိုင်)။
- **Microphone (15s Record):** `🎤 Record 15s` နှိပ်ပြီး စကားပြောအသံသွင်း → `▶ Play Recording` နှိပ်ပြီး ပြန်နားထောင်ပါ (အသံတိုး/ဆူ/မိုက်ပျက် ချက်ချင်းသိနိုင်)။
- **Touchscreen (Fullscreen 12×8):** `👆 Launch Fullscreen Touch Test` နှိပ်ပြီး Screen တစ်ခုလုံး (96 zones, ထောင့် ၄ ထောင့်အပါအဝင်) လက်နဲ့ပွတ်စမ်းပါ → `✅ Pass & Exit` / `❌ Fail & Exit` / `✕ Exit (ESC)` (Touchscreen မပါတဲ့စက်ဆို `N/A`)။
- **Touchpad & Keyboard Matrix:** Touchpad ဆွဲစမ်းပါ၊ ကီးဘုတ်ခလုတ်တိုင်း နှိပ်ကြည့်ပါ။
- **Webcam:** `Start Camera` / `Stop` နှိပ်ပြီး ကင်မရာ ပုံကြည်/မကြည် စစ်ပါ။

![Interactive Tests](docs/images/06_interactive.png)

### အဆင့် ၆ & ၇ — Physical Check + Save PDF Report
- **Physical Check:** Cosmetic Grade (A/B/C), ပတ္တာ (Hinges), ကိုယ်ထည် (Chassis), ဘက်ထရီဖောင်း (Swollen Battery), ရေဝင်/သံချေး (Liquid Corrosion) ဖြည့်ပါ။
- **Step 7 (`📄 Save PDF Report`):** နှိပ်ပြီး A4 PDF Report သိမ်းကာ ဝယ်သင့်/မဝယ်သင့် ဆုံးဖြတ်ပါ။

![Physical Check](docs/images/07_physical.png)

---

## ၂။ အမှတ်ပေးစနစ် (Score, Verdict, Deductions & Deal-Breaker Caps)

- **Score Status:** `80–100 PASS` · `55–79 WARN` · `0–54 (<55) FAIL`
- **Overall Buyer Verdict:** `85–100 Strong Buy` · `70–84 Buy / ဈေးနည်းနည်းညှိ` · `55–69 ဈေးသေချာညှိ` · `<55 သို့ Deal-Breaker → မဝယ်သင့် (Walk Away)`

![Rating Guide Overview](docs/images/08_rating_guide.png)

| အပိုင်း | အခြေအနေ (Start `100` − Deductions) | နှုတ်မယ့်အမှတ် |
|---|---|---|
| **CPU** | Scaling < 65% / 85–94°C / 95–97°C / **Auto-Stop ≥ 98°C** | `−10` မှ `−25` / `−60 (FAIL)` |
| **GPU (1–7)** | **GPU 85–88°C တည်ငြိမ်** / 89–91°C·Stutter / **Auto-Stop (dGPU ≥92°C, iGPU ≥98°C)** / VRAM Error | `−5 (PASS)` / `−10..−20` / `−60..−80 (FAIL)` |
| **RAM** | Single-Channel·Speed / **Bit Error ≥ 1** | `−10..−15` / `−80 (FAIL)` |
| **Storage** | Wear ≥70% (≥90%) / Fake SSD / **SMART FAIL** | `−15 (−30)` / `−15` / `−80 (FAIL)` |
| **Battery** | < 85% (Wear %) / AC Drain / **ဘက်ထရီဖောင်း** | `Wear %` / `−15` / `−95 (FAIL)` |
| **Interactive** | ခလုတ်·မိုက်·ကင်မရာ / KB·Audio / **LCD ပျက်** | `−15` / `−30` / `−40 (FAIL)` |
| **Physical** | Grade B (C) / ပတ္တာချောင် / **ပတ္တာကျိုး** / **ရေဝင်** | `−10 (−25)` / `−40` / `−65` / `−80 (FAIL)` |
| **Motherboard** | USB / Wi-Fi / အားသွင်းပေါက် / **BIOS·MDM Lock** | `−15..−40` / `−85 (FAIL)` |

> **Deal-Breaker Caps:** ဘက်ထရီဖောင်း **`≤ 35`** · BIOS/MDM Lock သို့ GPU TDR **`≤ 40`** · RAM Error / SMART FAIL / ရေဝင် **`≤ 45`** · GPU/CPU Auto-Stop သို့ Compute/VRAM Error **`≤ 50`**။

![Rating Guide GPU Tasks 1–7](docs/images/09_rating_guide_gpu.png)

---

## ၃။ Task တစ်ခုစီ အဓိပ္ပာယ် စုစည်းဇယား (All Tasks Quick Reference)

| အပိုင်း | Task | ဘာကို စစ်တာလဲ? |
|---|---|---|
| **CPU** | Task 1 · Core Speed & Scaling | CPU Core အားလုံး အပြည့်အဝ အလုပ်လုပ်/မလုပ်၊ နှေးနေလား |
| | Task 2 · Sustained Thermal | ကြာကြာသုံးရင် အပူလွန်ပြီး နှေးသွားလား / စက်ပိတ်လား |
| **GPU** | Task 1 · GPU Compute | ဂရပ်ဖစ်ကတ် တွက်ချက်မှု မှန်/မမှန် (အတု/ပျက် ဟုတ်/မဟုတ်) |
| | Task 2 · Memory Transfer | CPU နဲ့ GPU ကြား ဒေတာအသွားအလာ ချောမွေ့/မချောမွေ့ |
| | Task 3 · VRAM Integrity | GPU Memory (VRAM) အပြည့်သုံးရ/မရ၊ Bit Error ရှိ/မရှိ |
| | Task 4 · Graphics Render | ဂိမ်း/ဗီဒီယိုလို ပုံရိပ်ဆွဲရင် ထစ်နေလား (Stutter ရှိ/မရှိ) |
| | Task 5 · GPU Sustained Stress | GPU အပြည့်ဖိသုံးရင် အပူချိန်နဲ့ FPS တည်ငြိမ်/မတည်ငြိမ် |
| | Task 6 · Repeated Correctness | ပူနေချိန် GPU တွက်ချက်မှု Error တက်/မတက် |
| | Task 7 · CPU + GPU Combined | CPU + GPU ပြိုင်တူသုံးရင် အအေးပေးစနစ်နဲ့ AC နိုင်/မနိုင် |
| **RAM** | Task 1 · Capacity & Speed | RAM ပမာဏ အပြည့်ပေါ်/မပေါ်၊ Dual/Single Channel မှန်/မမှန် |
| | Task 2 · RAM 5-Pass | စက် Hang / Blue Screen ဖြစ်စေမယ့် RAM Bit Error ရှိ/မရှိ |
| **Storage** | Task 1 · SMART & Wear | SSD/HDD ကျန်းမာရေးနဲ့ သက်တမ်းကုန်ခါနီး ဖြစ်/မဖြစ် |
| | Task 2 · Fake SSD (1GB fsync) | 1GB ဖိုင်ရေးရင် အမြန်နှုန်းထိုးကျတဲ့ SSD အတု/အညံ့ ဟုတ်/မဟုတ် |
| | Task 3 · Surface Scan | Disk ထဲမှာ ပျက်နေတဲ့နေရာ (Bad Sector / I/O Error) ရှိ/မရှိ |
| **Battery** | Health & AC Drain | ဘက်ထရီ ဘယ်နှ % ကျန်လဲ၊ ဖိသုံးရင် AC မနိုင်ဘဲ ကျလား |
| **Interactive** | LCD / Sound / KB / Touchpad / Cam | မျက်နှာပြင်၊ စပီကာ၊ မိုက်၊ ကီးဘုတ်၊ Touchpad၊ ကင်မရာ |
| **Physical** | Grade / Hinge / Swollen / Liquid | အပြင်ပိုင်းသန့်/မသန့်၊ ပတ္တာ၊ ဘက်ထရီဖောင်း၊ ရေဝင်ဖူးလား |
| **Motherboard** | BIOS / MDM Lock & Ports | BIOS/MDM Lock ရှိ/မရှိ၊ USB / Wi-Fi / LAN / အားသွင်းပေါက် |
