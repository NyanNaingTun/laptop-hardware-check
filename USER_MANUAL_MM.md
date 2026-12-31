# FlameLion DeskCheck v3.5.1 — အသုံးပြုနည်း လမ်းညွှန်

**Second-hand / Used Laptop ဝယ်မယ့်သူတိုင်း နည်းပညာမကျွမ်းလည်း လွယ်လွယ်ကူကူ စစ်ဆေးနိုင်အောင်** ရေးဆွဲထားတဲ့ Portable စစ်ဆေးရေး Tool ဖြစ်ပါတယ်။ စက်ထဲ Install လုပ်စရာမလိုဘဲ USB Stick ထဲကနေ တိုက်ရိုက်ဖွင့်စစ်ရုံပါပဲ။

---

## ၁။ စစစ်ဆေးရမယ့် အဆင့် ၇ ဆင့် (Step-by-Step)

> **မစစ်ခင် သတိပြုရန်:** Laptop ကို **အားသွင်းကြိုး (AC Charger) ပလပ်ထိုးထားပါ**။ နောက်ကွယ်မှာ ပွင့်နေတဲ့ Browser / Game / App တွေ အားလုံးပိတ်ထားပါ။

### အဆင့် ၁ — USB ထိုးပြီး Administrator အနေနဲ့ ဖွင့်ပါ
1. USB Stick ကို စစ်မယ့် Laptop မှာ ထိုးပါ။
2. `FlameLion-DeskCheck-3.5.1.exe` ကို **Right-click → Run as Administrator** နှိပ်ဖွင့်ပါ။
3. စက္ကန့်အနည်းငယ်အတွင်း Browser မှာ FlameLion DeskCheck စာမျက်နှာ အလိုအလျောက် ပွင့်လာပါမယ်။

### အဆင့် ၂ — Overview Dashboard ကြည့်ပါ
စာမျက်နှာပွင့်တာနဲ့ စက်ရဲ့ အခြေခံအချက်အလက်တွေကို တစ်ချက်တည်း မြင်ရပါမယ် —
- **စက် Spec:** CPU, RAM, SSD/HDD, GPU မှန်/မမှန် တိုက်စစ်ပါ။
- **Battery Health:** ဘက်ထရီ ကျန်ရှိရာခိုင်နှုန်း (၈၅% အထက်ဆို ကောင်း)။
- **BIOS / MDM Lock:** ကုမ္ပဏီ Lock / BIOS Password ရှိ/မရှိ စစ်ပါ။
- **SMART Health:** Hard Disk / SSD ကျန်းမာရေး OK ဖြစ်/မဖြစ် ကြည့်ပါ။

![Overview Dashboard](docs/images/01_overview.png)

### အဆင့် ၃ — CPU & GPU Stress စစ်ပါ
- **Dual-GPU စက် (ဥပမာ Intel/AMD iGPU + NVIDIA/AMD dGPU ပါရင်):**
  - **Step 1:** အရင်ဆုံး **iGPU** ကို စစ်ပါ။
  - **Step 2:** ပြီးရင် GPU ပြောင်း (**Switch**) ပြီး **dGPU** ကို ဆက်စစ်ပါ။
- **အချိန်ရွေးချယ်မှု:**
  - ဆိုင်မှာ အမြန်စစ်မယ်ဆိုရင် **`5m`** (၅ မိနစ်) ရွေးပါ။
  - အိမ်မှာ သေချာစစ်မယ်ဆိုရင် **`15m` သို့မဟုတ် `30m`** ရွေးပါ။
- စစ်နေတုန်း အပူချိန် အရမ်းတက်လာရင် စက်မပျက်အောင် **Auto-Stop** က အလိုအလျောက် ရပ်ပေးပါတယ်။

![CPU Stress & GPU Monitor](docs/images/02_cpu_stress.png)
![GPU Tasks 1–4](docs/images/03_gpu_tasks_1_4.png)
![GPU Tasks 5–7](docs/images/04_gpu_tasks_5_7.png)

### အဆင့် ၄ — RAM & Storage စစ်ပါ
- **RAM 5-Pass:** RAM မှာ Error ရှိ/မရှိ ၅ ကြိမ်ဆက်တိုက် စစ်ပါ။
- **Fake SSD 1GB:** SSD အတု/အရည်အသွေးညံ့ ဟုတ်/မဟုတ် 1GB ဖိုင်ရေးပြီး အမြန်နှုန်းကျ/မကျ စစ်ပါ။
- **Surface Scan:** SSD/HDD ထဲမှာ Bad Sector ရှိ/မရှိ စစ်ပါ။

![RAM & Storage](docs/images/05_ram_storage.png)

### အဆင့် ၅ — Interactive Tests (ကိုယ်တိုင်စမ်းသပ်ရန်)
မျက်နှာပြင်ပေါ်က ခလုတ်လေးတွေ နှိပ်ပြီး တစ်ခုချင်း ကိုယ်တိုင်စမ်းပါ —
- **LCD Screen:** အရောင်ပြောင်းကြည့်ပြီး အစက်အပြောက် (Dead Pixel)၊ အစင်းကြောင်း၊ အဖြူကွက် ရှိ/မရှိ။
- **Speaker / Mic:** အသံထွက် ကောင်း/မကောင်း၊ မိုက် အသံဖမ်း/မဖမ်း။
- **Touchpad & Keyboard:** ခလုတ်တိုင်း နှိပ်ကြည့်ပြီး မမိတဲ့ခလုတ် ရှိ/မရှိ။
- **Webcam:** ကင်မရာ ပုံကြည်/မကြည်။

![Interactive Tests](docs/images/06_interactive.png)

### အဆင့် ၆ — Physical Check (အပြင်ပိုင်း စစ်ဆေးချက် ဖြည့်ပါ)
မျက်စိနဲ့ ကိုယ်တိုင်ကြည့်ပြီး တွေ့တဲ့အတိုင်း အမှန်ခြစ်ပေးပါ —
- **ပတ္တာ (Hinge) နဲ့ ကိုယ်ထည် (Chassis):** ချောင်နေလား၊ ကွဲနေလား၊ ကွေးနေလား။
- **ဘက်ထရီဖောင်း (Swollen Battery):** Keyboard / Touchpad ဖောင်းကြွနေလား။
- **ရေဝင် / သံချေး (Liquid / Corrosion):** အပေါက်တွေထဲ ရေဝင်ဖူးတဲ့ အရာ ရှိ/မရှိ။

![Physical Check](docs/images/07_physical.png)

### အဆင့် ၇ — Save PDF Report နှိပ်ပြီး ဆုံးဖြတ်ပါ
စစ်ဆေးမှုအားလုံး ပြီးရင် **Save PDF Report** နှိပ်ပြီး အဖြေစာရွက် သိမ်းထားပါ။ အပေါ်ဆုံးက **Overall Score နဲ့ Buyer Verdict** ကို ကြည့်ပြီး ဝယ်သင့်/မဝယ်သင့် ဆုံးဖြတ်နိုင်ပါပြီ။

---

## ၂။ Task တစ်ခုချင်း ဘာကို စစ်တာလဲ? (လွယ်လွယ်နားလည်အောင်)

| အပိုင်း | Task | ဘာကို စစ်တာလဲ? |
|---|---|---|
| **CPU** | Task 1 · Core Speed & Scaling | CPU Core အားလုံး အပြည့်အဝ အလုပ်လုပ်/မလုပ်၊ နှေးနေလား |
| | Task 2 · Sustained Thermal | ကြာကြာသုံးရင် အပူချိန် အရမ်းတက်ပြီး စက်ပိတ်သွားလား |
| **GPU** | Task 1 · GPU Compute | ဂရပ်ဖစ်ကတ် အတွင်းပိုင်း တွက်ချက်မှု မှန်/မမှန် (အတု/ပျက် ဟုတ်/မဟုတ်) |
| | Task 2 · Memory Transfer | CPU နဲ့ GPU ကြား ဒေတာအသွားအလာ ချောမွေ့/မချောမွေ့ |
| | Task 3 · VRAM Capacity & Integrity | GPU Memory (VRAM) အပြည့်သုံးလို့ရ/မရ၊ Error ရှိ/မရှိ |
| | Task 4 · Graphics Render | ဂိမ်း/ဗီဒီယိုလို ပုံရိပ်ဆွဲတဲ့အခါ ထစ်နေလား (Stutter ရှိ/မရှိ) |
| | Task 5 · GPU Sustained Stress | GPU ကို အပြည့်အဝ ဖိသုံးရင် အပူချိန်နဲ့ FPS တည်ငြိမ်/မတည်ငြိမ် |
| | Task 6 · Repeated Correctness | ပူနေတဲ့အချိန်မှာ GPU တွက်ချက်မှု Error တက်/မတက် |
| | Task 7 · CPU + GPU Combined Stress | CPU ရော GPU ရော ပြိုင်တူသုံးရင် အအေးပေးစနစ်နဲ့ အားသွင်းကြိုး နိုင်/မနိုင် |
| **RAM** | Task 1 · Capacity & Channel | RAM ပမာဏ အပြည့်ပေါ်/မပေါ်၊ Dual/Single Channel မှန်/မမှန် |
| | Task 2 · RAM 5-Pass | RAM မှာ Error (စက် Hang / Blue Screen ဖြစ်စေမယ့် Error) ရှိ/မရှိ |
| **Storage** | Task 1 · SMART Health & Wear | SSD/HDD ကျန်းမာရေးနဲ့ သက်တမ်းကုန်ခါနီး ဖြစ်/မဖြစ် |
| | Task 2 · Fake SSD (1GB fsync) | ဖိုင်ကြီးရေးရင် အမြန်နှုန်း ထိုးကျသွားတဲ့ SSD အတု/အညံ့ ဟုတ်/မဟုတ် |
| | Task 3 · Surface Scan | Disk ထဲမှာ ပျက်နေတဲ့ နေရာ (Bad Sector) ရှိ/မရှိ |
| **Battery** | Health & AC Drain | ဘက်ထရီ ဘယ်နှ % ကျန်လဲ၊ ဖိသုံးရင် အားသွင်းကြိုး မနိုင်ဘဲ ဘက်ထရီကျလား |
| **Interactive** | LCD / Sound / KB / Touchpad / Cam | မျက်နှာပြင်၊ စပီကာ၊ မိုက်၊ ကီးဘုတ်၊ Touchpad၊ ကင်မရာ အကုန်ကောင်း/မကောင်း |
| **Physical** | Grade / Hinge / Swollen / Liquid | အပြင်ပိုင်း သန့်/မသန့်၊ ပတ္တာ၊ ဘက်ထရီဖောင်း၊ ရေဝင်ဖူးလား |
| **Motherboard** | BIOS / MDM Lock & Ports | BIOS Lock / ကုမ္ပဏီ Lock ရှိ/မရှိ၊ USB / Wi-Fi / အားသွင်းပေါက် ကောင်း/မကောင်း |

---

## ၃။ ဘယ်အဖြေက ဘယ် Score ရလဲ? (အမှတ်ပေးစနစ်)

### Score အခြေအနေ (Status)
- **`80–100` → PASS** (ကောင်းမွန်)
- **`55–79` → WARN** (သတိထားရန် / ဈေးညှိရန်)
- **`0–54 (<55)` → FAIL** (ပြဿနာကြီး / မဝယ်သင့်)

### ဝယ်သင့်/မဝယ်သင့် ဆုံးဖြတ်ချက် (Overall Buyer Verdict)
| Overall Score | အဆင့် | ဆုံးဖြတ်ချက် |
|---|---|---|
| **85–100** | **A+ / A** | **Strong Buy** — စက်ကောင်းတယ်၊ ဝယ်လို့ရတယ် |
| **70–84** | **B** | **Buy / ဈေးနည်းနည်းညှိ** — အသေးအဖွဲလေးတွေ ရှိနိုင်၊ ဈေးနည်းနည်းဆစ်ပြီး ဝယ်နိုင် |
| **55–69** | **C** | **ဈေးသေချာညှိ** — ပြင်ရမယ့်အပိုင်း ရှိနေပြီ၊ ပြင်စရိတ်နှုတ်ပြီးမှ ဝယ် |
| **< 55 သို့ Deal-Breaker** | **D / F** | **မဝယ်သင့် (Walk Away)** — ပြဿနာကြီး ရှိနေလို့ ရှောင်တာ အကောင်းဆုံး |

![Rating Guide Overview](docs/images/08_rating_guide.png)

### အမှတ်နှုတ်ပုံ အကျဉ်း (Start `100` − Deductions)
အပိုင်းတိုင်းကို **အမှတ် ၁၀၀** ကနေ စပြီး ပြဿနာတွေ့မှ နှုတ်ပါတယ် —

| အပိုင်း | အခြေအနေ | နှုတ်မယ့်အမှတ် |
|---|---|---|
| **CPU** | ပုံမှန် & အပူ < 85°C | `−0 (PASS)` |
| | Scaling < 65% / အပူ 85–94°C / 95–97°C | `−20` / `−10` / `−25 (WARN)` |
| | **Auto-Stop ≥ 98°C** (သို့ ≥102°C ချက်ချင်း) / စက်ပိတ် | `−60 (FAIL)` |
| **GPU (Tasks 1–7)** | Task 1–4, 6 အကုန်အောင် / **GPU 85–88°C တည်ငြိမ်** | `100 (PASS)` / `−5 (PASS)` |
| | VRAM တစ်ဝက် / 89–91°C သို့ Throttle / Stutter / AC Drain | `−10` မှ `−20 (WARN)` |
| | **Auto-Stop (dGPU ≥ 92°C / iGPU ≥ 98°C)** / Compute Error | `−60 (FAIL)` |
| | VRAM Bit Error / TDR / မျက်နှာပြင်ပုံပျက် (Artifacts) | `−60` မှ `−80 (FAIL)` |
| **RAM** | 0 Error / Single-Channel သို့ Speed နိမ့် / **Bit Error ≥ 1** | `−0 (PASS)` / `−10 မှ −15` / `−80 (FAIL)` |
| **Storage** | Healthy / SSD Wear ≥70% (≥90%) / Fake SSD / **SMART FAIL** | `−0 (PASS)` / `−15 (−30)` / `−15` / `−80 (FAIL)` |
| **Battery** | ≥ 85% / < 85% (Wear % အလိုက်) / AC Drain / **ဘက်ထရီဖောင်း** | `−0 (PASS)` / `Wear %` / `−15` / `−95 (FAIL)` |
| **Interactive** | အကုန်ကောင်း / ခလုတ်·မိုက်·ကင်မရာ / KB·Audio ပျက် / **LCD ပျက်** | `−0 (PASS)` / `−15` / `−30` / `−40 (FAIL)` |
| **Physical** | Grade A / Grade B (C) / ပတ္တာချောင် / **ပတ္တာကျိုး** / **ရေဝင်** | `−0 (PASS)` / `−10 (−25)` / `−40` / `−65` / `−80 (FAIL)` |
| **Motherboard** | အကုန်ကောင်း / USB 1 ပေါက် / Wi-Fi·LAN / အားသွင်းပေါက် / **BIOS·MDM Lock** | `−0 (PASS)` / `−15` / `−35` / `−40` / `−85 (FAIL)` |

> **Deal-Breaker Caps (တစ်ချက်တည်းနဲ့ မဝယ်သင့်တော့တဲ့ ကန့်သတ်ချက်များ):**
> ဘက်ထရီဖောင်း **`≤ 35`** · BIOS/MDM Lock သို့ GPU TDR **`≤ 40`** · RAM Error / SMART FAIL / ရေဝင် **`≤ 45`** · GPU/CPU အပူလွန် Auto-Stop သို့ Compute/VRAM Error **`≤ 50`** (တခြားအပိုင်းတွေ ၁၀၀ ရနေလည်း Overall Score ဒီထက် မကျော်တော့ပါ)။

![Rating Guide GPU Tasks 1–7](docs/images/09_rating_guide_gpu.png)

---

## ၄။ GPU စစ်တဲ့အခါ သိထားသင့်တဲ့ အချက် ၂ ချက်

### ၁) Monitor Hz ထက် FPS ပိုများနေတာ ဘာလို့လဲ? (Offscreen Render / VSync Limit ဖြုတ်ထားခြင်း)
- ဥပမာ Laptop Screen က **60Hz** သို့မဟုတ် **144Hz** ပဲ ရှိပေမဲ့ Task 4 / Task 5 မှာ FPS က **200–400 FPS** အထိ ပြနိုင်ပါတယ်။
- App က Screen ရဲ့ VSync ကန့်သတ်ချက်ကို ဖြုတ်ပြီး **Offscreen Render** နဲ့ စစ်ထားလို့ GPU ကို **100% အပြည့်အဝ** ဖိစစ်နိုင်တာပါ — Error မဟုတ်ဘဲ GPU စွမ်းအားအစစ်ကို တိုင်းနေတာ ဖြစ်ပါတယ်။

### ၂) Task Manager နဲ့ App မှာ NVIDIA GPU Load % မတူတတ်ရင် ဘယ်လို ကိုယ်တိုင်စစ်မလဲ?
- Windows 11 + NVIDIA Laptop တွေမှာ **Hardware-Accelerated GPU Scheduling (HAGS)** ဖွင့်ထားရင် Windows Task Manager ရဲ့ `3D` graph က `10–20%` လောက်ပဲ မှားပြတတ်ပါတယ်။
- ကျွန်တော်တို့ App က NVIDIA driver sensor (`nvidia-smi`) ကနေ တိုက်ရိုက်ဖတ်လို့ `99–100%` အမှန်ပြတာပါ။
- ကိုယ်တိုင် Double-Check စစ်ချင်ရင် GPU Stress run နေတုန်း Windows **Command Prompt (`cmd`)** ဖွင့်ပြီး အောက်ပါ command ကို ရိုက်စစ်နိုင်ပါတယ် (Load %, အပူချိန် °C, Watt W, Clock MHz အစစ်တွေ 1 စက္ကန့်တိုင်း ပြပေးပါမယ်) —

```cmd
nvidia-smi --query-gpu=utilization.gpu,temperature.gpu,power.draw,clocks.gr --format=csv -l 1
```

