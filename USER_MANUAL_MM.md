# 🦁 FlameLion DeskCheck (v2.0.0.1) — အသုံးပြုနည်းလမ်းညွှန် (User Manual)

**FlameLion DeskCheck** သည် Second-hand (တစ်ပတ်ရစ်) Windows 10 / 11 Laptop များ ဝယ်ယူရာတွင် Hardware အစိတ်အပိုင်းအားလုံး ကောင်း/မကောင်းကို **Install လုပ်စရာမလိုဘဲ USB / `.exe` တစ်ခုတည်းဖြင့်** အလွယ်တကူ စစ်ဆေးပေးနိုင်သော Portable Hardware Inspector ဖြစ်ပါသည်။

---

## ၁။ စတင်ဖွင့်နည်း (How to Run)

1. `FlameLion-DeskCheck-2.0.1.exe` ကို Download လုပ်ပြီး Double-Click နှိပ်၍ ဖွင့်ပါ (Install လုပ်စရာမလိုပါ)။
2. Windows SmartScreen (*"Windows protected your PC"*) ပေါ်လာပါက **More info → Run anyway** ကို နှိပ်၍ ဖွင့်ပါ။
3. App ပွင့်လာသည်နှင့် Laptop ၏ CPU, GPU, RAM, Storage, Battery, BIOS, Network များကို အလိုအလျောက် Scan ဖတ်ပြီး **Overall Hardware Score (0 – 100)** ကို ပြသပေးပါမည်။

---

## ၂။ Tab တစ်ခုချင်းစီ အသုံးပြုနည်း

### 📊 1. Overview & Score (အကျဉ်းချုပ် နှင့် အမှတ်ပေးစနစ်)
- **Overall Hardware Score (0 – 100) & Grade (`A+` မှ `F`):** Laptop တစ်လုံးလုံး၏ ကျန်းမာရေးအခြေအနေကို တစ်နေရာတည်းတွင် မြင်နိုင်ပါသည်။
  - **80 – 100 (အစိမ်း):** Recommended Buy — ဝယ်ယူရန် သင့်တော်ပါသည်။
  - **60 – 79 (အဝါ):** Caution / Negotiate — ဈေးညှိဝယ်သင့်သည် / အနည်းငယ်စစ်ဆေးရန် လိုအပ်ပါသည်။
  - **0 – 59 (အနီ):** Major Issues Found — ပြဿနာကြီးရှိနေပါသည် (မဝယ်မီ သေချာစစ်ဆေးပါ)။
- **`ℹ️ Rating Guide` ခလုတ်:** အမှတ်တွက်ချက်ပုံ စည်းမျဉ်းအသေးစိတ်ကို ဇယားဖြင့် ကြည့်နိုင်ပါသည်။
- **Breakdown Cards ပေါ် Mouse တင်ကြည့်ခြင်း:** Battery, Storage, CPU, RAM, GPU, Interactive တစ်ခုချင်းစီ၏ အမှတ်ပေးပုံကို Tooltip ဖြင့် ချက်ချင်းကြည့်နိုင်ပါသည်။

---

### 🔋 2. Battery & Power (ဘက်ထရီ နှင့် အားသွင်းစနစ်)
- **Design Capacity vs Full Charge Capacity (Battery Health %)** နှင့် **Cycle Count** ကို အလိုအလျောက် ပြပေးပါသည်။
- **အမှတ်ပေးပုံ:**
  - `≥ 85%` → **100** (အလွန်ကောင်း)
  - `70% – 84%` → **80** (ကောင်း)
  - `50% – 69%` → **55** (အားကျနေပြီ)
  - `< 50%` → **25** (ဘက်ထရီ လဲသင့်သည်)
  - Desktop / Battery မပါလျှင် **N/A** (အမှတ်မဖြတ်ပါ)

---

### 🚀 3. CPU & GPU Stress (အပူချိန် နှင့် ဂရပ်ဖစ်ကတ် စမ်းသပ်ခြင်း)

#### 🔥 CPU Benchmark & Heat Stress Test
- **⚡ Quick Bench (3s):** CPU စွမ်းဆောင်ရည် နှင့် Multi-Core Scaling ကို ၃ စက္ကန့်အတွင်း အမြန်စစ်ပါသည်။
- **🌡️ 30s / 60s / 120s / 5m:** CPU ကို ဝန်အပြည့်တင်ပြီး အပူချိန် (**Peak Temp**) ဘယ်လောက်အထိ တက်သလဲ စစ်ဆေးပါသည်။
  - `< 80°C` → **100** (အေးမြ / ကောင်းမွန်)
  - `80°C – 90°C` → **65** (အနည်းငယ်ပူ)
  - `> 90°C` → **25** (အပူလွန်ကဲ — Overall Max Score 55)

#### 🎮 GPU 3D Stress & Thermal Test
- **Duration (`30s / 60s / 120s / 5m`)** နှင့် **Load (`Normal / Heavy / Extreme`)** ရွေးချယ်ပြီး **`🔥 Start GPU Stress`** ကို နှိပ်ပါ။
- **Dual-GPU (Built-in iGPU + Add-on dGPU) ပါသော စက်များအတွက်:**
  - **🚀 Switch to dGPU** / **🔋 Switch to iGPU** ခလုတ်ကို နှိပ်ပါက App ကို အလိုအလျောက် Restart လုပ်ပြီး ရွေးထားသော GPU ဖြင့် သီးခြားစီ စစ်ဆေးပေးပါမည်။ (စစ်ပြီးသား GPU Result များကို အလိုအလျောက် သိမ်းထားပေးပါသည်။)
- **အမှတ်ပေးပုံ:**
  - Tier FPS PASS & `< 85°C` → **100**
  - `85°C – 90°C` / Throttling → **60**
  - `> 90°C` / Fail → **20** (Overall Max Score 55)

---

### 💾 4. RAM & Storage (မန်မိုရီ နှင့် ဟာ့ဒစ်/SSD စစ်ဆေးခြင်း)

#### RAM / Memory Modules (Dynamic — 4GB/8GB/16GB/32GB/64GB+ အကုန်စစ်နိုင်)
- **⚡ Quick (128MB):** အမြန် Read/Write Pattern စစ်ဆေးခြင်း။
- **🔥 Deep (5-Pass):** Free RAM ၏ 35% ကို 5-Pass ဖြင့် Bit Error နှင့် Bandwidth Drop စစ်ဆေးခြင်း။
- **🔬 Heavy (5-Pass):** Free RAM ၏ 55% ကို 5-Pass ဖြင့် အသေးစိတ် Burn-in စစ်ဆေးခြင်း။
- **အမှတ်ပေးပုံ:**
  - Bit Errors = 0 & Full Usable Capacity → **100**
  - Bandwidth Drop > 20% → **70**
  - Slot Mismatch (>20% RAM ပျောက်နေခြင်း) → **40**
  - Bit Errors > 0 → **10** (RAM ချို့ယွင်း — Overall Max Score 49)

#### Storage SMART Health & Speed
- **⚡ 64MB Speed Test:** SSD / NVMe / HDD ၏ Read & Write Speed (MB/s) စစ်ဆေးခြင်း။
- **🔍 Surface (32MB) / 🔬 Surface (256MB):** Random Block Read-Verify ဖြင့် I/O Error နှင့် Latency Spike (Bad Sector လက္ခဏာ) များကို စစ်ဆေးခြင်း။
- **အမှတ်ပေးပုံ:**
  - Healthy SMART & Normal Temp (SSD `<70°C` / HDD `<50°C`) → **100**
  - Wear Level `80% – 94%` → **55**
  - Bad SMART / Uncorrected Read Errors → **15** (Overall Max Score 55)

---

### 🔌 5. Board, Ports & Lock (Motherboard, BIOS, Network & Security)
- Motherboard Model, BIOS Version & Date, Wi-Fi / LAN Adapter, USB Devices နှင့် BitLocker / Security Lock အခြေအနေများကို တစ်နေရာတည်းတွင် စစ်ဆေးနိုင်ပါသည်။

---

### 🧪 6. Interactive Tests (ကိုယ်တိုင်စမ်းသပ်ရမည့် အစိတ်အပိုင်းများ)
အောက်ပါ Test ၆ ခုကို စမ်းသပ်ပြီး **Pass / Fail / N/A** ရွေးချယ်ပေးပါက Overall Hardware Score ထဲသို့ အလိုအလျောက် ပေါင်းထည့်တွက်ချက်ပေးပါသည် (`N/A` ကို အမှတ်မဖြတ်ပါ)။
1. **🖥️ LCD / Dead Pixel Test:** Fullscreen အရောင်များ (Red, Green, Blue, White, Black, Gray) ပြောင်း၍ Dead Pixel / Screen Burn စစ်ပါ (`ESC` နှိပ်၍ ပြန်ထွက်ပါ)။
2. **🔊 Sound & Microphone Test:** **◀ Left Speaker** / **Right Speaker ▶** ဖြင့် ဘယ်/ညာ စပီကာ ၇ သံ (Do-Re-Mi-Fa-So-La-Ti-Do) စမ်းသပ်ပြီး **🎤 Test Mic** ဖြင့် မိုက်ကရိုဖုန်း စစ်ပါ။
3. **🖱️ Touchpad & Mouse Test:** Cursor ရွှေ့ခြင်း၊ Left/Right Click နှင့် Scroll စမ်းပါ။
4. **👆 Touchscreen Test:** Touchscreen ပါပါက အကွက်များကို လက်ဖြင့်ထိစမ်းပါ (မပါပါက `N/A` ထားပါ)။
5. **⌨️ Keyboard Matrix Test:** Keyboard ခလုတ်များကို နှိပ်၍ အလုပ်လုပ်/မလုပ် စစ်ပါ။
6. **📷 Webcam Test:** **Start Camera** နှိပ်၍ ကင်မရာ ကြည်လင်မှု စစ်ပါ။

---

### 🔍 7. Physical Check (ပြင်ပကိုယ်ထည် စစ်ဆေးခြင်း — သီးသန့်အမှတ်)
- Hinges (ပတ္တာ), Chassis (ကိုယ်ထည်), Screen Glass/Bezel, USB/HDMI Ports, Charger, Keyboard Wear, **Fan & Cooling Noise (ပန်ကာအသံ)** ၇ ခုကို **Good (100) / Fair (60) / Damaged (0) / N/A** ရွေးချယ်နိုင်ပါသည်။
- Physical Score သည် **Hardware Score နှင့် မရောဘဲ သီးသန့်** ပြသပေးပါသည်။ *(မှတ်ချက် — Fan Noise ကို `Damaged` ရွေးပါက Cooling အန္တရာယ်ရှိသဖြင့် Hardware Overall Max Score 55 ဖြင့် သတိပေးပါသည်။)*

---

## ၃။ 🧹 Clear ခလုတ် နှင့် 🕒 Last Tested အသုံးပြုပုံ

- CPU, GPU, RAM, Storage Stress Test တစ်ခုစီ၏ ဘေးတွင် **`🧹 Clear`** ခလုတ် ပါဝင်ပါသည်။
- အရင်စစ်ထားသော Result ရှိနေပါက Card အောက်တွင် **`🕒 Last tested: <နေ့စွဲ နှင့် အချိန်>`** ကို ပြသပေးပါသည်။
- စက်အသစ်ပြန်စစ်လိုပါက သို့မဟုတ် သက်ဆိုင်ရာ Test တစ်ခုတည်းကို ပြန်စစ်လိုပါက **`🧹 Clear`** ကို နှိပ်လိုက်ရုံဖြင့် အဲဒီ Test ၏ Saved Data နှင့် Score ကို ဖျက်ပြီး Overall Score ကို အလိုအလျောက် ပြန်တွက်ပေးပါမည်။

---

## ၄။ 📄 PDF Report ထုတ်ယူနည်း

- ဘယ်ဘက် Sidebar အောက်ခြေရှိ **`📄 Save PDF Report`** ခလုတ်ကို နှိပ်ပါ။
- စစ်ဆေးထားသော Hardware Spec များ၊ Overall Score၊ Stress Test ရလဒ်များ၊ Interactive & Physical Checklist အားလုံးပါဝင်သော **A4 PDF Report** ကို တိုက်ရိုက် Save လုပ်နိုင်ပါသည်။
