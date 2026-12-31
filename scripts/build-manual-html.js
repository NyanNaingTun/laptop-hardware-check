#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '3.5.1';
const OUTPUT_DIR = path.join(ROOT, 'dist');
const OUTPUT_HTML = path.join(OUTPUT_DIR, 'FlameLion-DeskCheck-User-Manual-MM.html');
const OUTPUT_PDF = path.join(OUTPUT_DIR, `FlameLion-DeskCheck-User-Manual-MM-v${VERSION}.pdf`);

function embedImage(imgRelPath) {
  const fullPath = path.resolve(ROOT, imgRelPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Image not found: ${fullPath}`);
  }
  const ext = path.extname(fullPath).toLowerCase().replace('.', '') || 'png';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
  const b64 = fs.readFileSync(fullPath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

function findHeadlessBrowser() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'msedge',
          'chrome',
        ]
      : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'];

  for (const bin of candidates) {
    if (bin.includes('\\') || bin.includes('/')) {
      if (fs.existsSync(bin)) return bin;
    } else {
      try {
        execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], {
          stdio: 'ignore',
        });
        return bin;
      } catch {
        // try next
      }
    }
  }
  return null;
}

function renderPdf(htmlPath, pdfPath) {
  const browser = findHeadlessBrowser();
  if (!browser) {
    throw new Error(
      'No headless Edge/Chrome/Chromium browser found to render PDF. Install Edge or Chrome/Chromium.'
    );
  }
  const fileUrl = pathToFileURL(htmlPath).href;
  const args = [
    '--headless',
    '--disable-gpu',
    '--no-sandbox',
    `--print-to-pdf=${pdfPath}`,
    '--print-to-pdf-no-header',
    fileUrl,
  ];
  console.log(`Rendering PDF with ${browser}...`);
  execFileSync(browser, args, { stdio: 'inherit', timeout: 120000 });
  if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size === 0) {
    throw new Error(`PDF rendering failed: ${pdfPath} was not created or is empty.`);
  }
  const pdfBytes = fs.statSync(pdfPath).size;
  console.log(`Built ${path.relative(ROOT, pdfPath)} (${(pdfBytes / 1024).toFixed(1)} KB)`);
}

function pageHeader(badge, title) {
  return `
    <header class="page-head">
      <div class="head-left">
        <span class="step-badge">${badge}</span>
        <h2>${title}</h2>
      </div>
      <div class="head-brand">🦁 FlameLion DeskCheck v${VERSION}</div>
    </header>
  `;
}

function pageFooter(pageNum, totalPages = 11) {
  return `
    <footer class="page-foot">
      <span>FlameLion DeskCheck v${VERSION} — Second-Hand Laptop Buyer Guide (Myanmar)</span>
      <span class="page-num">စာမျက်နှာ ${pageNum} / ${totalPages}</span>
    </footer>
  `;
}

function shotCard(src, caption, extraClass = '') {
  return `
    <figure class="shot-card ${extraClass}">
      <img src="${src}" alt="${caption}">
      <figcaption>${caption}</figcaption>
    </figure>
  `;
}

function buildBookletHtml() {
  const imgs = {
    overview: embedImage('docs/images/01_overview.png'),
    cpu: embedImage('docs/images/02_cpu_stress.png'),
    gpu14: embedImage('docs/images/03_gpu_tasks_1_4.png'),
    gpu57: embedImage('docs/images/04_gpu_tasks_5_7.png'),
    ramStorage: embedImage('docs/images/05_ram_storage.png'),
    interactive: embedImage('docs/images/06_interactive.png'),
    physical: embedImage('docs/images/07_physical.png'),
    guideOverview: embedImage('docs/images/08_rating_guide.png'),
    guideGpu: embedImage('docs/images/09_rating_guide_gpu.png'),
  };

  return `<!DOCTYPE html>
<html lang="my">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FlameLion DeskCheck v${VERSION} — အသုံးပြုနည်း လမ်းညွှန် (Myanmar)</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 10mm 12mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    body {
      margin: 0;
      padding: 16px 0 32px;
      background: #e2e8f0;
      color: #0f172a;
      font-family: "Myanmar Text", "Noto Sans Myanmar", "Padauk", "Segoe UI", system-ui, -apple-system, sans-serif;
      font-size: 11.5px;
      line-height: 1.5;
    }

    .toolbar {
      width: 273mm;
      margin: 0 auto 12px;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .print-btn {
      background: #0284c7;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 2px 6px rgba(2, 132, 199, 0.3);
    }
    .print-btn:hover { background: #0369a1; }

    .page {
      width: 273mm;
      height: 189mm;
      max-height: 189mm;
      margin: 0 auto 18px;
      background: #ffffff;
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
      padding: 12px 16px 10px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .page:last-of-type {
      page-break-after: auto;
      break-after: auto;
    }

    /* Header & Footer */
    .page-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 6px;
      margin-bottom: 10px;
      flex-shrink: 0;
    }
    .head-left {
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .step-badge {
      background: #0f172a;
      color: #38bdf8;
      font-size: 10px;
      font-weight: 800;
      padding: 3px 9px;
      border-radius: 999px;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .page-head h2 {
      margin: 0;
      font-size: 15.5px;
      color: #0f172a;
      font-weight: 800;
    }
    .head-brand {
      font-size: 11px;
      font-weight: 700;
      color: #475569;
      white-space: nowrap;
    }

    .page-foot {
      margin-top: auto;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9.5px;
      color: #64748b;
      flex-shrink: 0;
    }
    .page-num {
      font-weight: 700;
      color: #334155;
    }

    /* 2-Column Layout */
    .two-col {
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      gap: 16px;
      align-items: start;
      flex: 1;
      min-height: 0;
    }
    .col-text {
      display: flex;
      flex-direction: column;
      gap: 7px;
      min-height: 0;
    }
    .col-media {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-height: 0;
    }

    /* Screenshot Cards */
    .shot-card {
      margin: 0;
      background: #0f172a;
      border: 1.5px solid #cbd5e1;
      border-radius: 8px;
      padding: 5px;
      text-align: center;
    }
    .shot-card img {
      width: 100%;
      max-height: 142mm;
      object-fit: contain;
      display: block;
      margin: 0 auto;
      border-radius: 5px;
      background: #0b1120;
    }
    .shot-card.half img {
      max-height: 64mm;
    }
    .shot-card figcaption {
      margin-top: 4px;
      font-size: 9.5px;
      color: #cbd5e1;
      font-weight: 600;
    }

    /* Content Blocks */
    .card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 7px 10px;
    }
    .card-title {
      margin: 0 0 4px;
      font-size: 12px;
      font-weight: 800;
      color: #0369a1;
    }
    .card p {
      margin: 0 0 4px;
    }
    .card p:last-child { margin-bottom: 0; }

    ul.clean-list {
      margin: 0;
      padding-left: 16px;
    }
    ul.clean-list li {
      margin-bottom: 3px;
    }
    ul.clean-list li:last-child { margin-bottom: 0; }

    .callout {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-left: 4px solid #f59e0b;
      border-radius: 6px;
      padding: 6px 9px;
      font-size: 10.8px;
      color: #78350f;
    }
    .callout.info {
      background: #f0f9ff;
      border-color: #bae6fd;
      border-left-color: #0284c7;
      color: #0c4a6e;
    }
    .callout.danger {
      background: #fef2f2;
      border-color: #fecaca;
      border-left-color: #dc2626;
      color: #7f1d1d;
    }

    /* UI Button Chips & Score Pills */
    .btn-chip {
      display: inline-block;
      background: #1e293b;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 5px;
      padding: 1px 6px;
      font-size: 10px;
      font-weight: 700;
      white-space: nowrap;
    }
    .pill {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 9.8px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid transparent;
      white-space: nowrap;
    }
    .pill.good { background: #ecfdf5; color: #059669; border-color: #a7f3d0; }
    .pill.warn { background: #fffbeb; color: #d97706; border-color: #fde68a; }
    .pill.bad  { background: #fef2f2; color: #dc2626; border-color: #fecaca; }

    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: #e2e8f0;
      color: #0f172a;
      padding: 1px 4px;
      border-radius: 4px;
      font-size: 10px;
    }
    pre.cmd-box {
      margin: 4px 0 0;
      background: #0f172a;
      color: #38bdf8;
      padding: 6px 8px;
      border-radius: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 9.3px;
      line-height: 1.35;
      white-space: pre-wrap;
      word-break: break-all;
    }

    /* Tables */
    table.compact {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.2px;
      line-height: 1.35;
    }
    table.compact th, table.compact td {
      border: 1px solid #cbd5e1;
      padding: 4px 6px;
      text-align: left;
      vertical-align: top;
    }
    table.compact th {
      background: #0f172a;
      color: #f8fafc;
      font-weight: 700;
      font-size: 10px;
    }
    table.compact tbody tr:nth-child(even) {
      background: #f8fafc;
    }

    /* Cover Page */
    .cover-page {
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 62%, #0c4a6e 100%);
      color: #f8fafc;
      padding: 20px 26px;
      justify-content: space-between;
    }
    .cover-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .cover-tag {
      background: rgba(56, 189, 248, 0.18);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.4);
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .cover-main {
      margin: auto 0;
      max-width: 92%;
    }
    .cover-main h1 {
      margin: 0 0 8px;
      font-size: 32px;
      line-height: 1.2;
      color: #ffffff;
    }
    .cover-sub {
      margin: 0 0 16px;
      font-size: 15px;
      color: #cbd5e1;
      line-height: 1.6;
    }
    .cover-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 18px;
    }
    .cover-pill {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #f8fafc;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
    }
    .cover-remind {
      background: rgba(245, 158, 11, 0.16);
      border: 1px solid rgba(251, 191, 36, 0.45);
      border-left: 4px solid #fbbf24;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 12px;
      color: #fef3c7;
    }
    .cover-foot {
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      color: #94a3b8;
      border-top: 1px solid rgba(148, 163, 184, 0.25);
      padding-top: 8px;
    }

    /* TOC Page */
    .toc-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px 16px;
      margin-top: 4px;
    }
    .toc-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 12px;
    }
    .toc-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .toc-num {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: #0f172a;
      color: #38bdf8;
      font-weight: 800;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .toc-title {
      font-weight: 700;
      font-size: 11.8px;
      color: #0f172a;
    }
    .toc-sub {
      font-size: 10px;
      color: #64748b;
    }
    .toc-pg {
      font-weight: 800;
      font-size: 11px;
      color: #0284c7;
      white-space: nowrap;
    }
    .summary-strip {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin-top: 12px;
    }
    .strip-box {
      background: #f0f9ff;
      border: 1px solid #bae6fd;
      border-radius: 8px;
      padding: 8px 10px;
    }
    .strip-box strong {
      display: block;
      color: #0369a1;
      font-size: 11.5px;
      margin-bottom: 2px;
    }
    .strip-box span {
      font-size: 10.5px;
      color: #334155;
    }

    /* Page 11 2-Col Quick Reference */
    .ref-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      flex: 1;
      min-height: 0;
    }

    @media print {
      body {
        background: #ffffff;
        padding: 0;
      }
      .toolbar, .print-btn { display: none !important; }
      .page {
        margin: 0;
        border-radius: 0;
        box-shadow: none;
        width: 273mm;
        height: 189mm;
        max-height: 189mm;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="print-btn" type="button" onclick="window.print()">🖨️ Print / Save PDF</button>
  </div>

  <!-- PAGE 1: COVER -->
  <section class="page cover-page">
    <div class="cover-top">
      <span class="cover-tag">FIRST RELEASE · v${VERSION}</span>
      <span class="cover-tag">A4 LANDSCAPE BUYER MANUAL</span>
    </div>
    <div class="cover-main">
      <h1>🦁 FlameLion DeskCheck v${VERSION}</h1>
      <p class="cover-sub">
        Second-Hand / Used Laptop ဝယ်မယ့်သူတိုင်း နည်းပညာမကျွမ်းလည်း<br>
        <strong>အဆင့်ဆင့် လွယ်လွယ်ကူကူ စစ်ဆေးနိုင်မယ့် မြန်မာလို အသုံးပြုနည်း လမ်းညွှန်</strong>
      </p>
      <div class="cover-pills">
        <span class="cover-pill">✓ 100% Offline</span>
        <span class="cover-pill">✓ USB Portable (.exe)</span>
        <span class="cover-pill">✓ 8-Category Score (0–100)</span>
        <span class="cover-pill">✓ A4 PDF Report</span>
      </div>
      <div class="cover-remind">
        <strong>⚡ မစစ်ဆေးခင် အရေးကြီးသတိပေးချက် (Before You Start):</strong><br>
        ၁) စစ်မယ့် Laptop ကို <strong>အားသွင်းကြိုး (AC Charger) ပလပ်ထိုးထားပါ</strong>။<br>
        ၂) <code>FlameLion-DeskCheck-${VERSION}.exe</code> ကို <strong>Right-click → Run as Administrator</strong> နှိပ်ဖွင့်ပါ။
      </div>
    </div>
    <div class="cover-foot">
      <span>FlameLion DeskCheck — Portable Windows Laptop Diagnostic Suite</span>
      <span>စာမျက်နှာ 1 / 11</span>
    </div>
  </section>

  <!-- PAGE 2: TABLE OF CONTENTS -->
  <section class="page">
    ${pageHeader('မာတိကာ', 'Table of Contents — စစ်ဆေးရမယ့် အစီအစဉ်')}
    <div class="toc-grid">
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">3</span><div><div class="toc-title">အဆင့် ၁ &amp; ၂: စတင်ဖွင့်ခြင်း + Overview Dashboard</div><div class="toc-sub">USB ထိုး → Run as Administrator · Spec, Battery, BIOS/MDM, SMART</div></div></div>
        <span class="toc-pg">Page 3</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">4</span><div><div class="toc-title">အဆင့် ၃ (က): CPU စစ်ဆေးခြင်း (Tasks 1–2)</div><div class="toc-sub">Core Speed &amp; Scaling + Sustained Thermal Stress (≥98°C Auto-Stop)</div></div></div>
        <span class="toc-pg">Page 4</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">5</span><div><div class="toc-title">အဆင့် ၃ (ခ): GPU စစ်ဆေးခြင်း — Tasks 1–4</div><div class="toc-sub">Dual-GPU 2-Step · Compute, Transfer, VRAM Integrity, Render</div></div></div>
        <span class="toc-pg">Page 5</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">6</span><div><div class="toc-title">အဆင့် ၃ (ဂ): GPU Tasks 5–7 + GPU မှတ်ချက် ၂ ချက်</div><div class="toc-sub">Sustained Stress, Correctness, Combined Stress + FPS &amp; nvidia-smi</div></div></div>
        <span class="toc-pg">Page 6</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">7</span><div><div class="toc-title">အဆင့် ၄: RAM &amp; Storage စစ်ဆေးခြင်း</div><div class="toc-sub">RAM 5-Pass Bit Error + Fake SSD 1GB fsync + Surface Scan</div></div></div>
        <span class="toc-pg">Page 7</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">8</span><div><div class="toc-title">အဆင့် ၅: Interactive Tests (ကိုယ်တိုင်စမ်းသပ်ရန်)</div><div class="toc-sub">LCD Dead Pixel, Speaker/Mic, Touchpad, Keyboard, Webcam</div></div></div>
        <span class="toc-pg">Page 8</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">9</span><div><div class="toc-title">အဆင့် ၆ &amp; ၇: Physical Check + Save PDF Report</div><div class="toc-sub">ပတ္တာ၊ ကိုယ်ထည်၊ ဘက်ထရီဖောင်း၊ ရေဝင် + A4 PDF သိမ်းနည်း</div></div></div>
        <span class="toc-pg">Page 9</span>
      </div>
      <div class="toc-item">
        <div class="toc-left"><span class="toc-num">10</span><div><div class="toc-title">အမှတ်ပေးစနစ် (Score, Verdict &amp; Deal-Breaker Caps)</div><div class="toc-sub">PASS / WARN / FAIL · 100 − Deductions · မဝယ်သင့်တဲ့ ကန့်သတ်ချက်</div></div></div>
        <span class="toc-pg">Page 10</span>
      </div>
      <div class="toc-item" style="grid-column: span 2;">
        <div class="toc-left"><span class="toc-num">11</span><div><div class="toc-title">Task တစ်ခုစီ အဓိပ္ပာယ် စုစည်းဇယား (All Tasks Quick Reference)</div><div class="toc-sub">CPU, GPU (1–7), RAM, Storage, Battery, Interactive, Physical, Motherboard အားလုံး တစ်မျက်နှာတည်း</div></div></div>
        <span class="toc-pg">Page 11</span>
      </div>
    </div>

    <div class="summary-strip">
      <div class="strip-box">
        <strong>① ဖွင့်ပြီး Overview ကြည့် (၂ မိနစ်)</strong>
        <span>USB ထိုး → Run as Admin → Spec, Battery, BIOS Lock, SMART ချက်ချင်းစစ်။</span>
      </div>
      <div class="strip-box">
        <strong>② Stress + RAM/SSD + ကိုယ်တိုင်စမ်း (၁၀–၁၅ မိနစ်)</strong>
        <span>CPU/GPU Stress, RAM 5-Pass, Fake SSD, LCD/KB/Sound နဲ့ Physical ဖြည့်။</span>
      </div>
      <div class="strip-box">
        <strong>③ Save PDF နှိပ်ပြီး ဆုံးဖြတ် (၁ မိနစ်)</strong>
        <span>Overall Score 85+ Strong Buy · &lt;55 သို့ Deal-Breaker ဆို မဝယ်သင့်။</span>
      </div>
    </div>
    ${pageFooter(2)}
  </section>

  <!-- PAGE 3: STEP 1 & 2 -->
  <section class="page">
    ${pageHeader('STEP 1 & 2', 'အဆင့် ၁ & ၂: စတင်ဖွင့်ခြင်း + Overview Dashboard')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">အဆင့် ၁ — USB ထိုးပြီး Administrator အနေနဲ့ ဖွင့်ပါ</div>
          <ul class="clean-list">
            <li>USB Stick ကို စစ်မယ့် Laptop မှာ ထိုးပါ (Install လုပ်စရာ မလိုပါ)။</li>
            <li><code>FlameLion-DeskCheck-${VERSION}.exe</code> ကို <strong>Right-click → Run as Administrator</strong> နှိပ်ဖွင့်ပါ။</li>
            <li>စက္ကန့်အနည်းငယ်အတွင်း Browser မှာ App စာမျက်နှာ အလိုအလျောက် ပွင့်လာပါမယ်။</li>
          </ul>
        </div>
        <div class="card">
          <div class="card-title">အဆင့် ၂ — Overview Dashboard မှာ ဘာတွေကြည့်မလဲ?</div>
          <ul class="clean-list">
            <li><strong>စက် Spec မှန်/မမှန်:</strong> ရောင်းသူပြောတဲ့ CPU, RAM (GB), SSD/HDD, GPU နဲ့ တကယ်ပါတဲ့ Spec ကိုက်/မကိုက် တိုက်စစ်ပါ။</li>
            <li><strong>Battery Health:</strong> ဘက်ထရီ ကျန်ရှိရာခိုင်နှုန်း (<strong>≥ 85%</strong> ဆို ကောင်းမွန်)။</li>
            <li><strong>BIOS / MDM / Computrace Lock:</strong> ကုမ္ပဏီ Lock သို့ BIOS Password ရှိနေရင် <span class="pill bad">FAIL</span> — ချက်ချင်း ရှောင်ပါ။</li>
            <li><strong>Storage SMART Health:</strong> SSD/HDD ကျန်းမာရေး <strong>Healthy</strong> ဖြစ်/မဖြစ် ကြည့်ပါ။</li>
          </ul>
        </div>
        <div class="callout">
          <strong>💡 သတိပြုရန်:</strong> မစစ်ခင် Laptop ကို <strong>အားသွင်းကြိုး (AC Charger)</strong> ထိုးထားပြီး နောက်ကွယ်က Game / Browser တွေ အားလုံးပိတ်ထားပါ။
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.overview, 'Overview Dashboard — Spec, Battery, BIOS/MDM Lock & SMART')}
      </div>
    </div>
    ${pageFooter(3)}
  </section>

  <!-- PAGE 4: STEP 3A CPU -->
  <section class="page">
    ${pageHeader('STEP 3A · CPU', 'အဆင့် ၃ (က): CPU စစ်ဆေးခြင်း (Tasks 1–2)')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">CPU Task 1 · Core Speed &amp; Scaling</div>
          <ul class="clean-list">
            <li><strong>ဘာကို စစ်တာလဲ:</strong> CPU Core အားလုံး အပြည့်အဝ အလုပ်လုပ်/မလုပ်၊ Power Limit ကျနေလား သို့မဟုတ် စက်နှေးနေလား စစ်ပါတယ်။</li>
            <li><strong>နှိပ်ရမယ့် ခလုတ်:</strong> <span class="btn-chip">⚡ Quick Bench (3s)</span></li>
            <li><strong>ကောင်းတဲ့အဖြေ:</strong> Scaling <strong>≥ 65%</strong> ဆို <span class="pill good">PASS</span> · 65% အောက်ဆို <span class="pill warn">−20 WARN</span></li>
          </ul>
        </div>
        <div class="card">
          <div class="card-title">CPU Task 2 · Sustained Thermal Stress</div>
          <ul class="clean-list">
            <li><strong>ဘာကို စစ်တာလဲ:</strong> CPU ကို ကြာကြာဖိသုံးတဲ့အခါ အပူချိန် အရမ်းတက်ပြီး နှေးသွားလား (Throttle)၊ စက်ပိတ်သွားလား စစ်ပါတယ်။</li>
            <li><strong>နှိပ်ရမယ့် ခလုတ်:</strong> <span class="btn-chip">🌡️ 30s</span> · <span class="btn-chip">🌡️ 60s</span> · <span class="btn-chip">🌡️ 120s</span> · <span class="btn-chip">🌡️ 5m</span> ကြိုက်ရာတစ်ခုနှိပ်တာနဲ့ ချက်ချင်းစ run ပါမယ် (ရပ်ချင်ရင် <span class="btn-chip">⏹ Stop</span> နှိပ်ပါ)။</li>
            <li><strong>အပူချိန် စံနှုန်း:</strong> &lt; 85°C <span class="pill good">PASS</span> · 85–94°C <span class="pill warn">−10</span> · 95–97°C <span class="pill warn">−25</span></li>
          </ul>
        </div>
        <div class="callout danger">
          <strong>🔥 Thermal Auto-Stop (≥ 98°C):</strong> CPU အပူချိန် <strong>98°C</strong> (၂ ကြိမ်ဆက်) သို့မဟုတ် <strong>102°C</strong> ချက်ချင်းရောက်ရင် စက်မပျက်အောင် App က အလိုအလျောက် ရပ်ပေးပြီး <span class="pill bad">−60 FAIL</span> ပြပါမယ်။
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.cpu, 'CPU Stress & Live Thermal Monitor')}
      </div>
    </div>
    ${pageFooter(4)}
  </section>

  <!-- PAGE 5: STEP 3B GPU 1-4 -->
  <section class="page">
    ${pageHeader('STEP 3B · GPU 1–4', 'အဆင့် ၃ (ခ): GPU စစ်ဆေးခြင်း — Tasks 1–4')}
    <div class="two-col">
      <div class="col-text">
        <div class="callout info">
          <strong>🔄 Dual-GPU Laptop ဖြစ်ရင် (iGPU + dGPU):</strong><br>
          <strong>Step 1:</strong> အရင်ဆုံး <strong>iGPU</strong> (Intel/AMD) ကို စစ်ပါ → <strong>Step 2:</strong> GPU ပြောင်း (<strong>Switch</strong>) ပြီး <strong>dGPU</strong> (NVIDIA/AMD) ကို ဆက်စစ်ပါ။
        </div>
        <div class="card">
          <div class="card-title">GPU Tasks 1–4 — တစ်ခုချင်း ဘာစစ် &amp; ဘယ်ခလုတ်နှိပ်</div>
          <ul class="clean-list">
            <li><strong>Task 1 · GPU Compute</strong> → <span class="btn-chip">🧮 Run Compute</span><br>ဂရပ်ဖစ်ကတ် အတွင်းပိုင်း တွက်ချက်မှု မှန်/မမှန် (အတု/ပျက် ဟုတ်/မဟုတ်) စစ်ပါတယ်။ Error ၁ ခုတွေ့တာနဲ့ <span class="pill bad">−60 FAIL</span>။</li>
            <li><strong>Task 2 · Memory Transfer</strong> → <span class="btn-chip">⇄ Run Transfer</span><br>CPU နဲ့ GPU ကြား ဒေတာအသွားအလာ ချောမွေ့/မချောမွေ့ စစ်ပါတယ်။</li>
            <li><strong>Task 3 · VRAM Integrity</strong> → <span class="btn-chip">🧩 Run VRAM Check</span><br>GPU Memory (VRAM) အပြည့်သုံးလို့ရ/မရ စစ်ပါတယ်။ <em>Deferred OOM = ဘေးကင်း PASS</em> ဖြစ်ပြီး <strong>Bit Error ≥ 1</strong> တွေ့မှ <span class="pill bad">−80 FAIL</span> ပါ။</li>
            <li><strong>Task 4 · Graphics Render</strong> → <span class="btn-chip">🎬 Run Render</span><br>ဂိမ်း/ဗီဒီယိုလို ပုံရိပ်ဆွဲတဲ့အခါ ထစ်နေလား (Frame Spike / Stutter) စစ်ပါတယ်။</li>
          </ul>
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.gpu14, 'GPU Diagnostics — Tasks 1–4 (Compute, Transfer, VRAM, Render)')}
      </div>
    </div>
    ${pageFooter(5)}
  </section>

  <!-- PAGE 6: STEP 3C GPU 5-7 + GPU NOTES -->
  <section class="page">
    ${pageHeader('STEP 3C · GPU 5–7', 'အဆင့် ၃ (ဂ): GPU Tasks 5–7 + GPU သိထားသင့်တဲ့ မှတ်ချက်များ')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">GPU Tasks 5–7 — ဖိအားပေး စစ်ဆေးခြင်း</div>
          <ul class="clean-list">
            <li><strong>Task 5 · GPU Sustained Stress:</strong> <span class="btn-chip">5m / 15m / 30m</span> ရွေး → <span class="btn-chip">🔥 Start GPU Stress</span> (ဆိုင်မှာ <code>5m</code>, အိမ်မှာ <code>15m/30m</code>)။ စစ်နေတုန်း မျက်နှာပြင် အစင်း/အစက်ပေါ်ရင် <span class="btn-chip">⚠ Screen Glitches / Lines</span> နှိပ်မှတ်ပါ။</li>
            <li><strong>Task 6 · Repeated Correctness:</strong> <span class="btn-chip">🔁 Run Correctness</span> — GPU ပူနေချိန် တွက်ချက်မှု Error တက်/မတက် စစ်ပါတယ်။</li>
            <li><strong>Task 7 · CPU + GPU Combined Stress:</strong> <span class="btn-chip">5m / 15m / 30m</span> → <span class="btn-chip">⚡ Start Combined Stress</span> — အအေးပေးစနစ်နဲ့ AC Charger နိုင်/မနိုင် ပြိုင်တူစစ်ပါတယ်။</li>
          </ul>
        </div>
        <div class="callout info">
          <strong>📌 GPU မှတ်ချက် (၁) — Monitor Hz ထက် FPS ပိုများနေတာ ဘာလို့လဲ?</strong><br>
          Screen က 60Hz/144Hz ပဲ ရှိပေမဲ့ Task 4/5 မှာ <strong>200–400 FPS</strong> ပြနိုင်ပါတယ်။ VSync ကန့်သတ်ချက်ဖြုတ်ပြီး <strong>Offscreen Render</strong> နဲ့ စစ်ထားလို့ GPU ကို 100% အပြည့်ဖိစစ်နိုင်တာပါ — Error မဟုတ်ပါ။
        </div>
        <div class="callout">
          <strong>📌 GPU မှတ်ချက် (၂) — Task Manager နဲ့ App NVIDIA Load % မတူရင်:</strong><br>
          Windows 11 HAGS ကြောင့် Task Manager <code>3D</code> graph က <code>10–20%</code> မှားပြတတ်ပါတယ်။ App က <code>nvidia-smi</code> ကနေ <code>99–100%</code> အမှန်ဖတ်ပါတယ်။ ကိုယ်တိုင် <code>cmd</code> မှာ စစ်ချင်ရင် —
          <pre class="cmd-box">nvidia-smi --query-gpu=utilization.gpu,temperature.gpu,power.draw,clocks.gr --format=csv -l 1</pre>
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.gpu57, 'GPU Tasks 5–7 (Sustained Stress, Correctness, Combined Stress)')}
      </div>
    </div>
    ${pageFooter(6)}
  </section>

  <!-- PAGE 7: STEP 4 RAM & STORAGE -->
  <section class="page">
    ${pageHeader('STEP 4 · RAM & SSD', 'အဆင့် ၄: RAM & Storage စစ်ဆေးခြင်း')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">RAM စစ်ဆေးခြင်း (Tasks 1–2)</div>
          <ul class="clean-list">
            <li><strong>Task 1 · Capacity &amp; Speed:</strong> <span class="btn-chip">⚡ Quick Speed Check (128MB)</span> နှိပ်ပြီး RAM အပြည့်ပေါ်/မပေါ်နဲ့ အမြန်နှုန်း စစ်ပါ။</li>
            <li><strong>Task 2 · RAM 5-Pass Bit Error:</strong> <span class="btn-chip">🔥 Deep 5-Pass (35% Free)</span> သို့ <span class="btn-chip">🔬 Heavy 5-Pass (55% Free)</span> နှိပ်ပြီး RAM မှာ Bit Error ရှိ/မရှိ ၅ ကြိမ်ဆက်တိုက် စစ်ပါ။</li>
            <li><strong>အဖြေကြည့်နည်း:</strong> 0 Error <span class="pill good">PASS</span> · Bit Error ≥ 1 တွေ့ရင် <span class="pill bad">−80 FAIL</span> (Blue Screen / Hang ဖြစ်မယ့် RAM — မဝယ်သင့်)။</li>
          </ul>
        </div>
        <div class="card">
          <div class="card-title">Storage (SSD / HDD) စစ်ဆေးခြင်း (Tasks 1–3)</div>
          <ul class="clean-list">
            <li><strong>Task 1 · Quick Speed &amp; SMART:</strong> <span class="btn-chip">⚡ 64MB Quick Speed</span> — SSD/HDD အမြန်နှုန်းနဲ့ သက်တမ်း (Wear %) စစ်ပါတယ်။</li>
            <li><strong>Task 2 · Fake SSD Check:</strong> <span class="btn-chip">🧪 Fake SSD / Speed-Drop Check (1GB)</span> — 1GB ဖိုင်ရေးပြီး အမြန်နှုန်း ထိုးကျသွားတဲ့ SSD အတု/အညံ့ ဟုတ်/မဟုတ် စစ်ပါတယ်။</li>
            <li><strong>Task 3 · Surface Scan:</strong> <span class="btn-chip">🔍 Quick 32MB</span> သို့ <span class="btn-chip">🔬 Deep 256MB</span> — Bad Sector / I/O Error ရှိ/မရှိ စစ်ပါတယ်။</li>
          </ul>
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.ramStorage, 'RAM 5-Pass & Storage (Fake SSD 1GB + Surface Scan)')}
      </div>
    </div>
    ${pageFooter(7)}
  </section>

  <!-- PAGE 8: STEP 5 INTERACTIVE -->
  <section class="page">
    ${pageHeader('STEP 5 · INTERACTIVE', 'အဆင့် ၅: Interactive Tests (ကိုယ်တိုင်စမ်းသပ်ရန်)')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">မျက်နှာပြင်ပေါ်က ခလုတ်လေးတွေ နှိပ်ပြီး တစ်ခုချင်း စမ်းပါ</div>
          <ul class="clean-list">
            <li><strong>LCD Dead Pixel:</strong> <span class="btn-chip">Launch Fullscreen LCD Test</span> နှိပ်ပြီး အရောင်ပြောင်းကြည့်ပါ — အစက်အပြောက်၊ အစင်းကြောင်း၊ အဖြူကွက် ရှိ/မရှိ စစ်ပါ။</li>
            <li><strong>Speaker (1m Stereo Music):</strong> <span class="btn-chip">🎵 Play Music (1m)</span> နှိပ်ပြီး <strong>Volume slider (0–100%)</strong> နဲ့ <span class="btn-chip">🔊 Stereo (L+R)</span> / <span class="btn-chip">🔈 Left Only</span> / <span class="btn-chip">🔉 Right Only</span> ပြောင်းနားထောင်ပါ (စပီကာအသံကွဲ/တုန်တာနဲ့ ဘယ်/ညာ တစ်ဖက်ပျက်တာ ချက်ချင်းသိနိုင်)။</li>
            <li><strong>Microphone (15s Record):</strong> <span class="btn-chip">🎤 Record 15s</span> နှိပ်ပြီး စကားပြောအသံသွင်းပါ (15s countdown) → ပြီးရင် <span class="btn-chip">▶ Play Recording</span> နှိပ်ပြီး ကိုယ့်အသံပြန်နားထောင်ပါ (အသံတိုး/ဆူ/မိုက်ပျက် ချက်ချင်းသိနိုင်)။</li>
            <li><strong>Touchscreen (Fullscreen 12×8):</strong> <span class="btn-chip">👆 Launch Fullscreen Touch Test</span> နှိပ်ပြီး Screen တစ်ခုလုံး (96 zones, ထောင့် ၄ ထောင့်အပါအဝင်) လက်နဲ့ပွတ်စမ်းပါ → <span class="btn-chip">✅ Pass &amp; Exit</span> / <span class="btn-chip">❌ Fail &amp; Exit</span> / <span class="btn-chip">✕ Exit (ESC)</span> (Touchscreen မပါရင် <code>N/A</code>)။</li>
            <li><strong>Touchpad &amp; Keyboard:</strong> Touchpad ဆွဲစမ်းပါ၊ ကီးဘုတ်ခလုတ်တိုင်း နှိပ်ကြည့်ပါ (မိတဲ့ခလုတ် အစိမ်းပြောင်း)။</li>
            <li><strong>Webcam:</strong> <span class="btn-chip">Start Camera</span> / <span class="btn-chip">Stop</span> နှိပ်ပြီး ကင်မရာ ပုံကြည်/မကြည် စစ်ပါ။</li>
          </ul>
        </div>
        <div class="callout info">
          <strong>💡 အကြံပြုချက်:</strong> စမ်းပြီးတိုင်း တွေ့တဲ့အတိုင်း <strong>Pass / Fail / N/A</strong> ရွေးပေးမှ Overall Score မှန်မှန်ကန်ကန် တွက်ပေးပါမယ်။
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.interactive, 'Interactive Tests — LCD, Speaker Music, Mic 15s Record, Keyboard, Webcam')}
      </div>
    </div>
    ${pageFooter(8)}
  </section>

  <!-- PAGE 9: STEP 6 & 7 PHYSICAL + PDF -->
  <section class="page">
    ${pageHeader('STEP 6 & 7', 'အဆင့် ၆ & ၇: Physical Check + Save PDF Report')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">အဆင့် ၆ — Physical Check (အပြင်ပိုင်း စစ်ဆေးချက် ဖြည့်ပါ)</div>
          <ul class="clean-list">
            <li><strong>Cosmetic Grade (A / B / C):</strong> အပြင်ပိုင်း ခြစ်ရာ၊ ပွန်းရာ အနည်းအများအလိုက် ရွေးပါ။</li>
            <li><strong>Hinges &amp; Chassis (ပတ္တာနဲ့ ကိုယ်ထည်):</strong> အဖွင့်အပိတ် လုပ်ကြည့်ပြီး ပတ္တာချောင်နေလား၊ ကျိုးနေလား၊ ကိုယ်ထည်ကွေးနေလား စစ်ပါ။</li>
            <li><strong>Swollen Battery (ဘက်ထရီဖောင်း):</strong> Keyboard သို့ Touchpad ဖောင်းကြွနေရင် အမှန်ခြစ်ပါ — <span class="pill bad">−95 FAIL · ≤ 35</span> (မီးဘေးအန္တရာယ်)။</li>
            <li><strong>Liquid / Corrosion (ရေဝင် / သံချေး):</strong> USB ပေါက်/အတွင်းပိုင်း ရေဝင်ဖူးတဲ့ အရာတွေ့ရင် အမှန်ခြစ်ပါ — <span class="pill bad">−80 FAIL · ≤ 45</span>။</li>
          </ul>
        </div>
        <div class="card">
          <div class="card-title">အဆင့် ၇ — Save PDF Report နှိပ်ပြီး ဆုံးဖြတ်ပါ</div>
          <ul class="clean-list">
            <li>အားလုံးစစ်ပြီးရင် အပေါ်ညာဘက်က <span class="btn-chip">📄 Save PDF Report</span> ခလုတ်ကို နှိပ်ပါ။</li>
            <li>စက် Spec, စစ်ဆေးချက်အားလုံးနဲ့ Overall Score ပါတဲ့ <strong>A4 PDF Report</strong> ထွက်လာပါမယ် — ဝယ်သူ/ရောင်းသူ အထောက်အထားအဖြစ် သိမ်းထားနိုင်ပါတယ်။</li>
          </ul>
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.physical, 'Physical Check & Save PDF Report')}
      </div>
    </div>
    ${pageFooter(9)}
  </section>

  <!-- PAGE 10: SCORING, VERDICT & DEAL-BREAKER CAPS -->
  <section class="page">
    ${pageHeader('SCORING SYSTEM', 'အမှတ်ပေးစနစ် (Score, Verdict, Deductions & Deal-Breaker Caps)')}
    <div class="two-col">
      <div class="col-text">
        <div class="card">
          <div class="card-title">Score Status &amp; Overall Buyer Verdict</div>
          <p>
            <strong>Status:</strong>
            <span class="pill good">80–100 PASS</span> ·
            <span class="pill warn">55–79 WARN</span> ·
            <span class="pill bad">0–54 FAIL</span>
          </p>
          <p>
            <strong>Verdict:</strong>
            <span class="pill good">85–100 Strong Buy</span> ·
            <span class="pill good">70–84 Buy / ဈေးနည်းနည်းညှိ</span> ·
            <span class="pill warn">55–69 ဈေးသေချာညှိ</span> ·
            <span class="pill bad">&lt;55 Walk Away (မဝယ်သင့်)</span>
          </p>
        </div>
        <table class="compact">
          <thead>
            <tr><th style="width:22%">အပိုင်း</th><th style="width:52%">အခြေအနေ (Start 100 − Deductions)</th><th style="width:26%">အမှတ်</th></tr>
          </thead>
          <tbody>
            <tr><td><strong>CPU</strong></td><td>Scaling &lt;65% / 85–94°C / 95–97°C / <strong>Auto-Stop ≥98°C</strong></td><td><span class="pill warn">−10 to −25</span> <span class="pill bad">−60 FAIL</span></td></tr>
            <tr><td><strong>GPU (1–7)</strong></td><td>85–88°C တည်ငြိမ် / 89–91°C·Stutter / <strong>Auto-Stop (dGPU ≥92°C, iGPU ≥98°C)</strong> / VRAM Error</td><td><span class="pill good">−5 PASS</span> <span class="pill warn">−10..−20</span> <span class="pill bad">−60..−80</span></td></tr>
            <tr><td><strong>RAM</strong></td><td>Single-Channel·Speed / <strong>Bit Error ≥ 1</strong></td><td><span class="pill warn">−10..−15</span> <span class="pill bad">−80 FAIL</span></td></tr>
            <tr><td><strong>Storage</strong></td><td>Wear ≥70% (≥90%) / Fake SSD / <strong>SMART FAIL</strong></td><td><span class="pill warn">−15..−30</span> <span class="pill bad">−80 FAIL</span></td></tr>
            <tr><td><strong>Battery</strong></td><td>&lt;85% (Wear %) / AC Drain / <strong>ဘက်ထရီဖောင်း</strong></td><td><span class="pill warn">Wear / −15</span> <span class="pill bad">−95 FAIL</span></td></tr>
            <tr><td><strong>Interactive</strong></td><td>ခလုတ်·မိုက်·ကင်မရာ / KB·Audio / <strong>LCD ပျက်</strong></td><td><span class="pill warn">−15..−30</span> <span class="pill bad">−40 FAIL</span></td></tr>
            <tr><td><strong>Physical</strong></td><td>Grade B/C / ပတ္တာချောင် / <strong>ပတ္တာကျိုး</strong> / <strong>ရေဝင်</strong></td><td><span class="pill warn">−10..−40</span> <span class="pill bad">−65..−80</span></td></tr>
            <tr><td><strong>Motherboard</strong></td><td>USB / Wi-Fi / အားသွင်းပေါက် / <strong>BIOS·MDM Lock</strong></td><td><span class="pill warn">−15..−40</span> <span class="pill bad">−85 FAIL</span></td></tr>
          </tbody>
        </table>
        <div class="callout danger">
          <strong>⛔ Deal-Breaker Caps:</strong> ဘက်ထရီဖောင်း <span class="pill bad">≤ 35</span> · BIOS/MDM Lock သို့ GPU TDR <span class="pill bad">≤ 40</span> · RAM Error / SMART FAIL / ရေဝင် <span class="pill bad">≤ 45</span> · GPU/CPU Auto-Stop သို့ Compute/VRAM Error <span class="pill bad">≤ 50</span>
        </div>
      </div>
      <div class="col-media">
        ${shotCard(imgs.guideOverview, 'Rating Guide — Grade & Safety Caps', 'half')}
        ${shotCard(imgs.guideGpu, 'Rating Guide — GPU Tasks 1–7 Rules', 'half')}
      </div>
    </div>
    ${pageFooter(10)}
  </section>

  <!-- PAGE 11: ALL TASKS QUICK REFERENCE -->
  <section class="page">
    ${pageHeader('QUICK REFERENCE', 'Task တစ်ခုစီ အဓိပ္ပာယ် စုစည်းဇယား (All Tasks Quick Reference)')}
    <div class="ref-grid">
      <div>
        <table class="compact">
          <thead>
            <tr><th style="width:20%">အပိုင်း</th><th style="width:32%">Task</th><th style="width:48%">ဘာကို စစ်တာလဲ? (လွယ်လွယ်နားလည်အောင်)</th></tr>
          </thead>
          <tbody>
            <tr><td><strong>CPU</strong></td><td>Task 1 · Core Speed</td><td>CPU Core အားလုံး အပြည့်အဝ အလုပ်လုပ်/မလုပ်၊ နှေးနေလား</td></tr>
            <tr><td><strong>CPU</strong></td><td>Task 2 · Heat Stress</td><td>ကြာကြာသုံးရင် အပူလွန်ပြီး နှေးသွားလား / စက်ပိတ်လား</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 1 · GPU Compute</td><td>ဂရပ်ဖစ်ကတ် တွက်ချက်မှု မှန်/မမှန် (အတု/ပျက် ဟုတ်/မဟုတ်)</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 2 · Mem Transfer</td><td>CPU နဲ့ GPU ကြား ဒေတာအသွားအလာ ချောမွေ့/မချောမွေ့</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 3 · VRAM Check</td><td>GPU Memory (VRAM) အပြည့်သုံးရ/မရ၊ Bit Error ရှိ/မရှိ</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 4 · Render</td><td>ဂိမ်း/ဗီဒီယိုလို ပုံရိပ်ဆွဲရင် ထစ်နေလား (Stutter ရှိ/မရှိ)</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 5 · GPU Stress</td><td>GPU အပြည့်ဖိသုံးရင် အပူချိန်နဲ့ FPS တည်ငြိမ်/မတည်ငြိမ်</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 6 · Correctness</td><td>ပူနေချိန် GPU တွက်ချက်မှု Error တက်/မတက်</td></tr>
            <tr><td><strong>GPU</strong></td><td>Task 7 · Combined</td><td>CPU + GPU ပြိုင်တူသုံးရင် အအေးပေးစနစ်နဲ့ AC နိုင်/မနိုင်</td></tr>
          </tbody>
        </table>
      </div>
      <div>
        <table class="compact">
          <thead>
            <tr><th style="width:22%">အပိုင်း</th><th style="width:30%">Task</th><th style="width:48%">ဘာကို စစ်တာလဲ? (လွယ်လွယ်နားလည်အောင်)</th></tr>
          </thead>
          <tbody>
            <tr><td><strong>RAM</strong></td><td>Task 1 · Speed/Cap</td><td>RAM ပမာဏ အပြည့်ပေါ်/မပေါ်၊ Dual/Single Channel မှန်/မမှန်</td></tr>
            <tr><td><strong>RAM</strong></td><td>Task 2 · 5-Pass Test</td><td>စက် Hang / Blue Screen ဖြစ်စေမယ့် RAM Bit Error ရှိ/မရှိ</td></tr>
            <tr><td><strong>Storage</strong></td><td>Task 1 · SMART/Wear</td><td>SSD/HDD ကျန်းမာရေးနဲ့ သက်တမ်းကုန်ခါနီး ဖြစ်/မဖြစ်</td></tr>
            <tr><td><strong>Storage</strong></td><td>Task 2 · Fake SSD</td><td>1GB ဖိုင်ရေးရင် အမြန်နှုန်းထိုးကျတဲ့ SSD အတု/အညံ့ ဟုတ်/မဟုတ်</td></tr>
            <tr><td><strong>Storage</strong></td><td>Task 3 · Surface Scan</td><td>Disk ထဲမှာ ပျက်နေတဲ့နေရာ (Bad Sector / I/O Error) ရှိ/မရှိ</td></tr>
            <tr><td><strong>Battery</strong></td><td>Health &amp; AC Drain</td><td>ဘက်ထရီ ဘယ်နှ % ကျန်လဲ၊ ဖိသုံးရင် AC မနိုင်ဘဲ ကျလား</td></tr>
            <tr><td><strong>Interactive</strong></td><td>LCD / IO / Cam</td><td>မျက်နှာပြင်၊ စပီကာ၊ မိုက်၊ ကီးဘုတ်၊ Touchpad၊ ကင်မရာ</td></tr>
            <tr><td><strong>Physical</strong></td><td>Body / Safety</td><td>အပြင်ပိုင်းသန့်/မသန့်၊ ပတ္တာ၊ ဘက်ထရီဖောင်း၊ ရေဝင်ဖူးလား</td></tr>
            <tr><td><strong>Motherboard</strong></td><td>Locks &amp; Ports</td><td>BIOS/MDM Lock ရှိ/မရှိ၊ USB / Wi-Fi / LAN / အားသွင်းပေါက်</td></tr>
          </tbody>
        </table>
      </div>
    </div>
    ${pageFooter(11)}
  </section>
</body>
</html>
`;
}

function build() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const html = buildBookletHtml();
  fs.writeFileSync(OUTPUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUTPUT_HTML).size;
  console.log(`Built ${path.relative(ROOT, OUTPUT_HTML)} (${(sizeBytes / 1024).toFixed(1)} KB)`);

  renderPdf(OUTPUT_HTML, OUTPUT_PDF);
}

build();
