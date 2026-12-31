#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '3.5.1';
const INPUT_MD = path.join(ROOT, 'USER_MANUAL_MM.md');
const OUTPUT_DIR = path.join(ROOT, 'dist');
const OUTPUT_HTML = path.join(OUTPUT_DIR, `FlameLion-DeskCheck-User-Manual-MM-v${VERSION}.html`);
const OUTPUT_PDF = path.join(OUTPUT_DIR, `FlameLion-DeskCheck-User-Manual-MM-v${VERSION}.pdf`);

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

function renderInline(text) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      let s = escapeHtml(part);
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      return s;
    })
    .join('');
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      i++;
      const codeLines = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${renderInline(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const alt = escapeHtml(imgMatch[1]);
      const dataUri = embedImage(imgMatch[2].trim());
      out.push(
        `<figure class="screenshot"><img src="${dataUri}" alt="${alt}"><figcaption>${alt}</figcaption></figure>`
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const bqLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${bqLines.map((l) => renderInline(l)).join('<br>')}</blockquote>`);
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const parseRow = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      let tableHtml = '<div class="table-wrap"><table><thead><tr>';
      for (const h of headers) {
        tableHtml += `<th>${renderInline(h)}</th>`;
      }
      tableHtml += '</tr></thead><tbody>';
      for (const r of rows) {
        tableHtml += '<tr>';
        for (let c = 0; c < headers.length; c++) {
          tableHtml += `<td>${renderInline(r[c] || '')}</td>`;
        }
        tableHtml += '</tr>';
      }
      tableHtml += '</tbody></table></div>';
      out.push(tableHtml);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      let html = '<ol>';
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const content = lines[i].trim().replace(/^\d+\.\s+/, '');
        html += `<li>${renderInline(content)}</li>`;
        i++;
      }
      html += '</ol>';
      out.push(html);
      continue;
    }

    if (/^-\s+/.test(trimmed)) {
      let html = '<ul>';
      while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
        const raw = lines[i];
        const indent = raw.match(/^(\s*)/)[1].length;
        const content = raw.trim().replace(/^-\s+/, '');
        if (indent >= 2 && html.endsWith('</li>')) {
          html = html.slice(0, -5) + '<ul>';
          while (i < lines.length && /^\s{2,}-\s+/.test(lines[i])) {
            const sub = lines[i].trim().replace(/^-\s+/, '');
            html += `<li>${renderInline(sub)}</li>`;
            i++;
          }
          html += '</ul></li>';
        } else {
          html += `<li>${renderInline(content)}</li>`;
          i++;
        }
      }
      html += '</ul>';
      out.push(html);
      continue;
    }

    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3}\s+|---+$|>|\||\d+\.\s+|-\s+|!\[)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${pLines.map((l) => renderInline(l)).join(' ')}</p>`);
  }

  return out.join('\n');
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

function build() {
  if (!fs.existsSync(INPUT_MD)) {
    throw new Error(`Input manual not found: ${INPUT_MD}`);
  }
  const md = fs.readFileSync(INPUT_MD, 'utf8');
  const bodyHtml = markdownToHtml(md);

  const html = `<!DOCTYPE html>
<html lang="my">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FlameLion DeskCheck v${VERSION} — အသုံးပြုနည်း လမ်းညွှန် (Myanmar User Manual)</title>
  <style>
    :root {
      --bg: #f8fafc;
      --paper: #ffffff;
      --text: #1e293b;
      --muted: #475569;
      --border: #e2e8f0;
      --accent: #ea580c;
      --accent-soft: #fff7ed;
      --code-bg: #f1f5f9;
      --th-bg: #f8fafc;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 16px 48px;
      background: var(--bg);
      color: var(--text);
      font-family: "Myanmar Text", "Noto Sans Myanmar", "Padauk", "Pyidaungsu", "Segoe UI", system-ui, -apple-system, sans-serif;
      font-size: 15px;
      line-height: 1.75;
    }
    .toolbar {
      max-width: 920px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 10px;
    }
    .print-btn {
      appearance: none;
      border: 1px solid #c2410c;
      background: var(--accent);
      color: #ffffff;
      font-family: inherit;
      font-size: 14px;
      font-weight: 600;
      padding: 9px 16px;
      border-radius: 8px;
      cursor: pointer;
      box-shadow: 0 2px 6px rgba(234, 88, 12, 0.25);
    }
    .page {
      max-width: 920px;
      margin: 0 auto;
      background: var(--paper);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 36px 40px;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
    }
    h1 {
      margin-top: 0;
      font-size: 1.65rem;
      line-height: 1.4;
      color: #0f172a;
      border-bottom: 3px solid var(--accent);
      padding-bottom: 12px;
    }
    h2 {
      margin-top: 30px;
      font-size: 1.25rem;
      color: #0f172a;
      border-left: 4px solid var(--accent);
      padding-left: 10px;
    }
    h3 {
      margin-top: 22px;
      font-size: 1.05rem;
      color: #c2410c;
    }
    p { margin: 10px 0; }
    hr {
      border: 0;
      border-top: 1px solid var(--border);
      margin: 26px 0;
    }
    blockquote {
      margin: 14px 0;
      padding: 12px 16px;
      background: var(--accent-soft);
      border-left: 4px solid var(--accent);
      border-radius: 6px;
      color: #7c2d12;
    }
    ul, ol {
      margin: 8px 0 12px;
      padding-left: 24px;
    }
    li { margin: 4px 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.9em;
      background: var(--code-bg);
      color: #0f172a;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid var(--border);
    }
    pre {
      margin: 10px 0 14px;
      padding: 12px 14px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 8px;
      overflow-x: auto;
      break-inside: avoid;
    }
    pre code {
      background: transparent;
      color: inherit;
      border: 0;
      padding: 0;
      font-size: 13px;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .table-wrap {
      overflow-x: auto;
      margin: 14px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
      background: var(--paper);
    }
    th, td {
      border: 1px solid var(--border);
      padding: 8px 10px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: var(--th-bg);
      font-weight: 700;
      color: #0f172a;
    }
    tbody tr:nth-child(even) { background: #fcfcfd; }
    figure.screenshot {
      margin: 16px 0 22px;
      padding: 10px;
      background: #f8fafc;
      border: 1px solid var(--border);
      border-radius: 10px;
      text-align: center;
      break-inside: avoid;
    }
    figure.screenshot img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      display: block;
      margin: 0 auto;
    }
    figure.screenshot figcaption {
      margin-top: 8px;
      font-size: 13px;
      color: var(--muted);
    }
    @page {
      size: A4;
      margin: 12mm;
    }
    @media print {
      body {
        background: #ffffff;
        padding: 0;
        font-size: 12px;
        line-height: 1.55;
      }
      .toolbar, .print-btn { display: none !important; }
      .page {
        max-width: none;
        border: 0;
        border-radius: 0;
        padding: 0;
        box-shadow: none;
      }
      table, figure.screenshot, blockquote { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="print-btn" type="button" onclick="window.print()">🖨️ Print / Save PDF</button>
  </div>
  <main class="page">
${bodyHtml}
  </main>
</body>
</html>
`;

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUTPUT_HTML).size;
  console.log(`Built ${path.relative(ROOT, OUTPUT_HTML)} (${(sizeBytes / 1024).toFixed(1)} KB)`);

  renderPdf(OUTPUT_HTML, OUTPUT_PDF);
}

build();
