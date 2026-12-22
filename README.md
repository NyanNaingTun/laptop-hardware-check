# LaptopCheck Portable — USB Second-Hand Laptop Hardware Inspector

Built by the 5-Agent Team (`@pm`, `@design`, `@code`, `@reviewer`, `@auto`).

## Features
- **Auto-Scan on Launch + Overall Score (0–100, Grade A–F)** with Buy Recommendation
- **Battery & Power Source**: Health %, Wear %, Cycle Count, AC Adapter & Charging status
- **CPU & GPU Stress**: CPU model/cores/temp + Stress Burst; GPU model/VRAM + WebGL 3D FPS Benchmark
- **RAM & Storage**: RAM modules + 128MB Pattern Stability Test; SSD/HDD SMART health + 64MB Read/Write Speed Benchmark
- **Motherboard, Ports & Security**: Motherboard/BIOS, Network, USB devices, Windows Activation / BitLocker / TPM 2.0 check
- **Interactive Tests** (Pass/Fail updates Overall Score): LCD Dead Pixel Fullscreen, L/R Stereo Speaker + Mic Meter, Touchpad, Touchscreen Auto-detect Grid, Keyboard Matrix, Webcam
- **5-Agent Live Hub**: Watch `@pm`, `@design`, `@code`, `@reviewer`, `@auto` live status, `TODO.md`, and chat with them directly.

## Quick Run (Dev / Browser)
```bash
npm install --omit=dev
npm run dev
# Opens at http://localhost:3456
```

## Build Portable `.exe` for USB Stick (Windows 10 & Windows 11, 64-bit)
Targets **Windows 10 & Windows 11 (x64)** using Electron 33 + `electron-builder --win portable`.
Run on a Windows PC (or with Wine on Linux):
```bash
npm install
npm run build:win
```
Copy `dist/LaptopCheck-Portable-1.0.0.exe` onto your USB stick. Plug it into any second-hand Windows 10 or Windows 11 laptop and double-click to run — **no installation required**!

> **Recommended on Windows 10 / 11:** **Right-click → Run as Administrator** on `LaptopCheck-Portable-1.0.0.exe` for full access to **BIOS Lock (WMI)**, **BitLocker / Device Encryption**, **SMART / NVMe Wear**, and **CPU/GPU Thermal Sensors**.

