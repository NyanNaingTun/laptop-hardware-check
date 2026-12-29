# 🦁 FlameLion DeskCheck (v3.5.0 — First Release) — အသုံးပြုနည်းလမ်းညွှန် (User Manual)

**FlameLion DeskCheck v3.5.0 — First Release (Production Release)** သည် Second-hand (တစ်ပတ်ရစ်) Windows 10 / 11 Laptop များ ဝယ်ယူရာတွင် Hardware အစိတ်အပိုင်းအားလုံး ကောင်း/မကောင်းကို **Install လုပ်စရာမလိုဘဲ USB / `.exe` တစ်ခုတည်းဖြင့်** 100% Offline တိတိကျကျ စစ်ဆေးပေးနိုင်သော Portable Hardware Inspector ဖြစ်ပါသည်။

---

## ၁။ စတင်ဖွင့်နည်း (How to Run)

1. `FlameLion-DeskCheck-3.5.0.exe` ကို USB သို့မဟုတ် စက်ထဲကူးပြီး Double-Click နှိပ်၍ ဖွင့်ပါ (Install လုပ်စရာမလိုပါ)။
2. Windows SmartScreen (*"Windows protected your PC"*) ပေါ်လာပါက **More info → Run anyway** ကို နှိပ်ပါ။
3. *(အကြံပြုချက်)* BIOS Lock, BitLocker, SMART / NVMe Wear % နှင့် Thermal / Power Sensor များ အပြည့်အစုံဖတ်နိုင်ရန် **Right-click → Run as Administrator** ဖြင့် ဖွင့်ပါ။
4. App ပွင့်လာသည်နှင့် Laptop ၏ CPU, GPU, RAM, Storage, Battery, BIOS, Network များကို အလိုအလျောက် Scan ဖတ်ပြီး **Overall Score (0 – 100)** နှင့် **Smart Buyer Suggestions** ကို ပြသပေးပါမည်။

---

## ၂။ အမှတ်ပေးစနစ် (v3.5.0 — First Release: 8-Category Start-at-100 Deduction)

Category တစ်ခုချင်းစီသည် **100 မှတ်မှ စတင်ပြီး** ပြဿနာတွေ့ရှိမှသာ အမှတ်လျှော့သော စနစ်ကို အသုံးပြုထားပါသည်။ မစစ်ရသေးသော သို့မဟုတ် `N/A` ဖြစ်နေသော Category များကို ကျန်အပိုင်းများထံ **100% ပြည့်အောင် အလိုအလျောက် ပြန်ညှိ (Auto-Normalize)** ပေးပါသည်။

### 📊 အပိုင်း ၈ ခု အလေးချိန်ခွဲဝေပုံ (80% Core / 20% Secondary)
- **Core Hardware (80%):** CPU **18%**, Storage **17%**, RAM **15%**, GPU **15%**, Battery **15%**
- **Secondary & Physical (20%):** Interactive Tests **8%**, Physical Condition **7%**, Motherboard & Security **5%**

### 🏷️ ဝယ်ယူရန် ဆုံးဖြတ်ချက် (Buyer Verdicts)
- **85 – 100:** `Strong Buy` — အလွန်ကောင်းမွန်သည်၊ စိတ်ချလက်ချ ဝယ်ယူနိုင်ပါသည်။
- **70 – 84:** `Buy / Light Negotiate` — ကောင်းမွန်သည်၊ အနည်းငယ် ဈေးညှိဝယ်နိုင်ပါသည်။
- **55 – 69:** `Negotiate Price Down` — အားနည်းချက်အချို့ရှိသည်၊ ဈေးသေချာညှိပြီးမှ ဝယ်သင့်ပါသည်။
- **< 55 သို့မဟုတ် Deal-Breaker Cap မိလျှင်:** `Walk Away / Avoid` — ကြီးမားသော ချို့ယွင်းချက်ရှိသဖြင့် မဝယ်သင့်ပါ။

### 🚨 Global Deal-Breaker Caps (အမှတ်ကန့်သတ်ချက်များ)
အောက်ပါ ပြဿနာကြီးတစ်ခုခု တွေ့ရှိပါက ကျန်အစိတ်အပိုင်းများ မည်မျှကောင်းနေစေကာမူ Overall Score ကို အလိုအလျောက် ကန့်သတ်ပြီး `Walk Away / Avoid` ဟု သတိပေးပါမည် —
- **Swollen Battery (ဘက်ထရီဖောင်းနေခြင်း):** Overall Max **≤ 35**
- **BIOS / MDM Lock** သို့မဟုတ် **GPU Driver Crash:** Overall Max **≤ 40**
- **Failing SMART / RAM Bit Errors / Liquid Corrosion (ရေဝင်/သံချေး):** Overall Max **≤ 45**
- **Dead dGPU / VRAM Fail / GPU Compute Error / Screen Artifacts (မျက်နှာပြင်လိုင်းထ) / CPU Thermal Shutdown:** Overall Max **≤ 50**

---

## ၃။ အဓိက စစ်ဆေးမှု Task များ (Core Detail Tasks)

စစ်ဆေးမှုတိုင်းကို **`.task-card`** တစ်ခုချင်းစီ ခွဲထုတ်ထားပြီး **Unified Result Card (Status, Score, Data Summary, Reason)**, **`🧹 Clear`** ခလုတ်၊ **`🕒 Last Tested`** အချိန် နှင့် **Per-Task Auto-Scoring Rules** များကို Card တစ်ခုချင်းစီအောက်တွင် တိုက်ရိုက်ကြည့်နိုင်ပါသည်။

### 🔥 CPU (2 Tasks)
1. **Core Speed & Scaling Check:** CPU ၏ Multi-Core စွမ်းဆောင်ရည်နှင့် Speed Scaling ကို အမြန်စစ်ဆေးပါသည်။
2. **Sustained Heat & Slowdown Stress (`30s / 60s / 120s / 5m`):** CPU ကို ဝန်အပြည့်တင်ပြီး အပူချိန်နှင့် Thermal Throttling ရှိ/မရှိ စစ်ဆေးပါသည်။ *(≥ 98°C ရောက်ပါက စက်မပျက်စီးစေရန် Auto-Stop ဖြင့် အလိုအလျောက် ရပ်ပေးပါသည်။)*

### 🎮 GPU (7 Single-Concern Tasks — Task 1 → Task 7 + Offline Post-Run Analyzer)
Intel UHD, AMD Radeon RX/780M/890M, Intel Arc A/B-series မှ NVIDIA RTX 20/30/40/50-series အထိ GPU Model ကန့်သတ်မှုမရှိဘဲ တစ်ပိုင်းချင်း သန့်သန့်လေး စစ်ဆေးပေးပါသည်။ Stress run နေစဉ် Program ဘက်မှ ဝန်လျှော့ထိန်းခြင်းမပြုဘဲ ဝန်အပြည့်လွှတ်၍ 1s တိုင်း Data မှတ်တမ်းတင်ကာ ပြီးမှ **100% Offline Post-Run Analyzer** ဖြင့် သုံးသပ်အမှတ်ပေးပါသည်။ *(dGPU အပူချိန် `85–88°C` တွင် FPS ကျဆင်းမှု `<5%` သာရှိပါက `-5` / `≥95 PASS` ဖြင့် မျှတစွာ အမှတ်ပေးပါသည်။ Tasks 4 (30s), 5, 6 (75s) နှင့် 7 တို့တွင် Dangerous Temp dGPU ≥ 92°C / iGPU & CPU ≥ 98°C ရောက်ပါက Safety Auto-Stop ဖြင့် အလိုအလျောက် ရပ်ပေးပြီး၊ အားသွင်းကြိုးဖြုတ်ထားချိန် သို့မဟုတ် Battery < 20% ဖြစ်နေပါက Stress မစမီ Confirmation Guard ဖြင့် သတိပေးပါသည်။)*
- **Task 1 · GPU Compute (`~20s`):** Shader သင်္ချာတွက်ချက်မှုကို CPU အဖြေနှင့် တိုက်စစ်ပြီး မှန်/မှား နှင့် GFLOP/s ခန့်မှန်းချက် ပြပါသည်။
- **Task 2 · Memory Transfer (Host↔GPU) (`~15s`):** 4 / 16 / 64 MB Host↔GPU Upload နှင့် Readback အမြန်နှုန်း (MB/s) ကို တိုင်းပါသည်။
- **Task 3 · VRAM Capacity & Integrity (`~1–3m`):** Allocate နှင့် Verify အဆင့်ခွဲစစ်ပြီး OOM (memory ပြည့်ခြင်း) နှင့် Bit Mismatch (VRAM ပျက်ခြင်း) ကို တိကျစွာ ခွဲခြားပြပါသည်။
- **Task 4 · Graphics Render (`~30s`):** Fixed `1280×720` Offscreen Render ဖြင့် Warm-up 3s ဖယ်ပြီး Median FPS, 1% Low (fallback ပါဝင်) နှင့် Frame-Time ကို တိုင်းပါသည် (Danger-temp auto-stop နှင့် end-of-run UI yield ပါဝင်သည်)။
- **Task 5 · GPU Sustained Stress (`5m / 15m / 30m`):** ဆိုင်တွင် အမြန်စစ်ရန် `5m`၊ အိမ်တွင် အေးအေးဆေးဆေးစစ်ရန် `15m / 30m` ရွေးနိုင်ပြီး FPS/Temp/Power Graph နှင့် Early vs Late Degradation, Spike ခွဲခြားချက်များ ထုတ်ပေးပါသည်။ မျက်နှာပြင်လိုင်းထပါက **`⚠ Screen Glitches / Lines`** ဖြင့် မှတ်တမ်းတင်နိုင်ပါသည်။
- **Task 6 · Repeated Correctness (`~75s`):** Task 1 ကို ထပ်ခါထပ်ခါ run ပြီး တစ်ခါတလေ မှားတတ်သော GPU ချို့ယွင်းချက်ကို ဖမ်းပါသည် (Danger-temp auto-stop ပါဝင်သည်)။
- **Task 7 · CPU + GPU Combined Stress (`5m / 15m / 30m`):** CPU နှင့် GPU ကို တစ်ပြိုင်နက်တည်း ဝန်အပြည့်တင်ပြီး Shared Cooling စနစ်နှင့် **AC Charger Drain** (အားသွင်းကြိုး ဝန်နိုင်/မနိုင်) ကို စစ်ဆေးပါသည်။
- **Dual-GPU စက်များအတွက် (2-Step Stepper):** Step 1 (iGPU) နှင့် Step 2 (dGPU) ကို ခလုတ်တစ်ချက်နှိပ်ရုံဖြင့် App Restart လုပ်ကာ သီးခြားစီ စစ်ဆေးနိုင်ပါသည်။

### 🧠 RAM (2 Tasks)
- **Memory Speed & Bandwidth Check (`128MB`):** RAM Read/Write Speed နှင့် Bandwidth ကို အမြန်စစ်ဆေးပါသည်။
- **Memory Error & Stability Check (`Deep 35%` / `Heavy 55%` — 5-Pass):** Free RAM ၏ 35% သို့မဟုတ် 55% ကို 5-Pass ဖြင့် Bit Error ရှိ/မရှိ အသေးစိတ် Burn-in စစ်ဆေးပါသည်။

### 💾 Storage (3 Tasks)
- **Quick Speed Check (`64MB`):** SSD / NVMe / HDD ၏ Read & Write Speed (MB/s) ကို အမြန်စစ်ဆေးပါသည်။
- **Fake SSD / Speed-Drop Check (`1GB fsync` + OEM NVMe Brand Check):** `1GB` ဆက်တိုက်ရေးသွင်းပြီး Cache ကုန်သွားချိန်တွင် Speed ထိုးကျခြင်း (Fake/QLC SSD) နှင့် OEM NVMe Brand မှန်/မမှန် စစ်ဆေးပါသည်။
- **Bad Sector / Surface Scan (`Quick 32MB` / `Deep 256MB`):** Random Block များကို ဖတ်စစ်ပြီး I/O Error နှင့် Latency Spike (Bad Sector လက္ခဏာ) ရှိ/မရှိ စစ်ဆေးပါသည်။

---

## ၄။ ကျန် Tab များ နှင့် Redesigned A4 PDF Report

- **🔋 Battery & Power:** Battery Health %, Wear %, Cycle Count, Charge/Discharge Wattage (W), GPU/CPU Power (ဖတ်နိုင်သောစက်များတွင် — iGPU power dGPU-leak မဖြစ်အောင် ကာကွယ်ထားပြီး မရလျှင် `N/A`) နှင့် Swollen Battery စစ်ဆေးမှု။
- **🔌 Motherboard & Security:** Motherboard Model, BIOS Version/Date, Wi-Fi/USB, BitLocker, TPM 2.0 နှင့် BIOS/MDM Lock စစ်ဆေးမှု။
- **🧪 Interactive Tests:** LCD Dead Pixel / Backlight Bleed (High-Refresh Hz ပြ), L/R Do-Re-Mi Speaker + Mic, Touchpad, Touchscreen (`N/A` ရွေးနိုင်), Keyboard Matrix နှင့် Webcam။
- **🔍 Physical Check:** Hinges, Chassis, Bezel/Glass, Ports, Charger, Keyboard Wear, Fan Noise, Swollen Battery နှင့် Liquid Corrosion။
- **ℹ️ Rating Guide (Tabbed Modal):** အမှတ်ပေးစည်းမျဉ်း၊ Deal-Breaker Cap များနှင့် Task တစ်ခုချင်းစီ၏ Threshold များကို Tab ခွဲ၍ အလွယ်တကူ ကြည့်နိုင်ပါသည်။
- **📄 Save PDF Report (Redesigned A4 PDF):** ဘယ်ဘက် Sidebar အောက်ခြေမှ နှိပ်၍ **Page 1 Computer Spec Overview + 8-Category Score Breakdown (Overall Buyer Score total row အပါအဝင်)**၊ **Category-grouped tables (`Task | Score | Reason & Data`)** (GPU တစ်ခုချင်းစီအတွက် `Task 1 → 7` အစဉ်လိုက် ခွဲပြ)၊ **Recorded Graphs များအားလုံးကို Task အောက်တိုက်ရိုက်ထည့်သွင်းမှု**၊ Interactive / Physical / Buyer Suggestions နှင့် **Per-Task Scoring Rules & Deal-Breaker Thresholds Appendix** အပြည့်အစုံပါဝင်သော **A4 PDF Report** ကို တိုက်ရိုက် Save လုပ်နိုင်ပါသည်။
