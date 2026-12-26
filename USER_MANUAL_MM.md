# 🦁 FlameLion DeskCheck (v3.0.1) — အသုံးပြုနည်းလမ်းညွှန် (User Manual)

**FlameLion DeskCheck v3.0.1** သည် Second-hand (တစ်ပတ်ရစ်) Windows 10 / 11 Laptop များ ဝယ်ယူရာတွင် Hardware အစိတ်အပိုင်းအားလုံး ကောင်း/မကောင်းကို **Install လုပ်စရာမလိုဘဲ USB / `.exe` တစ်ခုတည်းဖြင့်** တိတိကျကျ စစ်ဆေးပေးနိုင်သော Portable Hardware Inspector ဖြစ်ပါသည်။

---

## ၁။ စတင်ဖွင့်နည်း (How to Run)

1. `FlameLion-DeskCheck-3.0.1.exe` ကို USB သို့မဟုတ် စက်ထဲကူးပြီး Double-Click နှိပ်၍ ဖွင့်ပါ (Install လုပ်စရာမလိုပါ)။
2. Windows SmartScreen (*"Windows protected your PC"*) ပေါ်လာပါက **More info → Run anyway** ကို နှိပ်ပါ။
3. *(အကြံပြုချက်)* BIOS Lock, BitLocker, SMART / NVMe Wear % နှင့် Thermal Sensor များ အပြည့်အစုံဖတ်နိုင်ရန် **Right-click → Run as Administrator** ဖြင့် ဖွင့်ပါ။
4. App ပွင့်လာသည်နှင့် Laptop ၏ CPU, GPU, RAM, Storage, Battery, BIOS, Network များကို အလိုအလျောက် Scan ဖတ်ပြီး **Overall Score (0 – 100)** နှင့် **Smart Buyer Suggestions** ကို ပြသပေးပါမည်။

---

## ၂။ အမှတ်ပေးစနစ် (v3.0.1 — 8-Category Start-at-100 Deduction)

v3.0.1 တွင် Category တစ်ခုချင်းစီသည် **100 မှတ်မှ စတင်ပြီး** ပြဿနာတွေ့ရှိမှသာ အမှတ်လျှော့သော စနစ်ကို အသုံးပြုထားပါသည်။ မစစ်ရသေးသော သို့မဟုတ် `N/A` ဖြစ်နေသော Category များကို ကျန်အပိုင်းများထံ **100% ပြည့်အောင် အလိုအလျောက် ပြန်ညှိ (Auto-Normalize)** ပေးပါသည်။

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
- **Dead dGPU / VRAM Fail / Screen Artifacts (မျက်နှာပြင်လိုင်းထ)/ CPU Thermal Shutdown:** Overall Max **≤ 50**

---

## ၃။ အဓိက စစ်ဆေးမှု Task ၁၀ ခု (10 Core Detail Tasks)

v3.0.1 တွင် စစ်ဆေးမှုတိုင်းကို **`.task-card`** တစ်ခုချင်းစီ ခွဲထုတ်ထားပြီး **Result Bar**, **Live Badge**, **`🧹 Clear`** ခလုတ်၊ **`🕒 Last Tested`** အချိန် နှင့် **Per-Task Auto-Scoring Rules** များကို Card တစ်ခုချင်းစီအောက်တွင် တိုက်ရိုက်ကြည့်နိုင်ပါသည်။

### 🔥 CPU (2 Tasks)
1. **Core Speed & Scaling Check:** CPU ၏ Multi-Core စွမ်းဆောင်ရည်နှင့် Speed Scaling ကို အမြန်စစ်ဆေးပါသည်။
2. **Sustained Heat & Slowdown Stress (`30s / 60s / 120s / 5m`):** CPU ကို ဝန်အပြည့်တင်ပြီး အပူချိန်နှင့် Thermal Throttling ရှိ/မရှိ စစ်ဆေးပါသည်။ *(≥ 98°C ရောက်ပါက စက်မပျက်စီးစေရန် Thermal Kill-Switch ဖြင့် အလိုအလျောက် ရပ်ပေးပါသည်။)*

### 🎮 GPU (3 Tasks — Universal Adaptive Engine + Dual-GPU 2-Step Stepper)
Intel UHD, AMD Radeon RX/780M/890M, Intel Arc B580 မှ NVIDIA RTX 30/40/5090 အထိ GPU Model ခွဲခြားကန့်သတ်မှုမရှိဘဲ အလိုအလျောက် ဝန်ညှိစစ်ဆေးပေးပါသည်။ *(≥ 85°C တွင် သတိပေးပြီး ≥ 92°C တွင် Auto-Stop Kill-Switch ဖြင့် ရပ်ပေးပါသည်။)*
3. **GPU Cooling & Stability Stress (`60s / 3m / 5m`):** 3D Stress စမ်းသပ်စဉ် မျက်နှာပြင်တွင် လိုင်းထခြင်း/အစက်အပြောက်ပေါ်ခြင်း တွေ့ပါက **`⚠ Screen Glitches / Lines`** ခလုတ်ကို နှိပ်၍ မှတ်တမ်းတင်နိုင်ပါသည်။
   - **Dual-GPU စက်များအတွက် (2-Step Stepper):** Step 1 (iGPU) နှင့် Step 2 (dGPU) ကို ခလုတ်တစ်ချက်နှိပ်ရုံဖြင့် App Restart လုပ်ကာ သီးခြားစီ စစ်ဆေးနိုင်ပါသည်။
4. **Video Memory (VRAM) Check:** GPU ၏ Video Memory ချို့ယွင်းမှု ရှိ/မရှိ စစ်ဆေးပါသည်။
5. **Full-Laptop Power & Cooling Stress:** CPU နှင့် GPU ကို တစ်ပြိုင်နက်တည်း ဝန်တင်ပြီး Cooling စနစ်နှင့် **AC Charger Drain** (အားသွင်းကြိုး ဝန်နိုင်/မနိုင်) ကို စစ်ဆေးပါသည်။

### 🧠 RAM (2 Tasks)
6. **Memory Speed & Bandwidth Check (`128MB`):** RAM Read/Write Speed နှင့် Bandwidth ကို အမြန်စစ်ဆေးပါသည်။
7. **Memory Error & Stability Check (`Deep 35%` / `Heavy 55%` — 5-Pass):** Free RAM ၏ 35% သို့မဟုတ် 55% ကို 5-Pass ဖြင့် Bit Error ရှိ/မရှိ အသေးစိတ် Burn-in စစ်ဆေးပါသည်။

### 💾 Storage (3 Tasks)
8. **Quick Speed Check (`64MB`):** SSD / NVMe / HDD ၏ Read & Write Speed (MB/s) ကို အမြန်စစ်ဆေးပါသည်။
9. **Fake SSD / Speed-Drop Check (`1GB fsync` + OEM NVMe Brand Check):** `1GB` ဆက်တိုက်ရေးသွင်းပြီး Cache ကုန်သွားချိန်တွင် Speed ထိုးကျခြင်း (Fake/QLC SSD) နှင့် OEM NVMe Brand မှန်/မမှန် စစ်ဆေးပါသည်။
10. **Bad Sector / Surface Scan (`Quick 32MB` / `Deep 256MB`):** Random Block များကို ဖတ်စစ်ပြီး I/O Error နှင့် Latency Spike (Bad Sector လက္ခဏာ) ရှိ/မရှိ စစ်ဆေးပါသည်။

---

## ၄။ ကျန် Tab များ နှင့် PDF Report

- **🔋 Battery & Power:** Battery Health %, Wear %, Cycle Count, Charge/Discharge Wattage (W) နှင့် Swollen Battery စစ်ဆေးမှု။
- **🔌 Motherboard & Security:** Motherboard Model, BIOS Version/Date, Wi-Fi/USB, BitLocker, TPM 2.0 နှင့် BIOS/MDM Lock စစ်ဆေးမှု။
- **🧪 Interactive Tests:** LCD Dead Pixel / Backlight Bleed (High-Refresh Hz ပြ), L/R Do-Re-Mi Speaker + Mic, Touchpad, Touchscreen (`N/A` ရွေးနိုင်), Keyboard Matrix နှင့် Webcam။
- **🔍 Physical Check:** Hinges, Chassis, Bezel/Glass, Ports, Charger, Keyboard Wear, Fan Noise, Swollen Battery နှင့် Liquid Corrosion။
- **ℹ️ Rating Guide (Tabbed Modal):** အမှတ်ပေးစည်းမျဉ်း၊ Deal-Breaker Cap များနှင့် Task တစ်ခုချင်းစီ၏ Threshold များကို Tab ခွဲ၍ အလွယ်တကူ ကြည့်နိုင်ပါသည်။
- **📄 Save PDF Report:** ဘယ်ဘက် Sidebar အောက်ခြေမှ နှိပ်၍ စစ်ဆေးမှုရလဒ်အားလုံးပါဝင်သော **A4 PDF Report** ကို တိုက်ရိုက် Save လုပ်နိုင်ပါသည်။
