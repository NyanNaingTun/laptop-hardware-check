# DESIGN.md — LaptopCheck Portable Architecture & UI/UX

Designed by **`@design` (Architect & UI/UX)**

## 1. Visual Theme
- **Aesthetic:** Precision Hardware Lab — Dark Slate (`#0b0f19`), Elevated Cards (`#111827`), Subtle Borders (`#1f2937`), Neon Emerald (`#10b981`) for Pass, Amber (`#f59e0b`) for Warning, Rose (`#ef4444`) for Fail, Cyan (`#06b6d4`) for Active/Scan.
- **Typography:** Inter / system-ui for UI, JetBrains Mono / monospace for hardware specs, temperatures, and benchmark numbers.

## 2. Navigation Layout
- **Left Sidebar:**
  1. `Overview & Score` — Auto-scan summary, Circular Overall Score (0–100 + Grade A–F), Buy Recommendation badge, Quick Hardware Cards, Export Report button.
  2. `Battery & Power` — Battery health %, wear level, cycle count, AC charger status, live drain/charge monitor.
  3. `CPU & GPU Stress` — CPU model/cores/temp + live CPU Stress Test; GPU model/VRAM + WebGL 3D FPS Benchmark.
  4. `RAM & Storage` — RAM slots/speed + Memory Stability Test; SSD/HDD SMART health, bad sector check, Disk Read/Write Benchmark.
  5. `Motherboard & Ports` — Motherboard/BIOS/Serial, Wi-Fi/Bluetooth/Ethernet, USB devices, Security/Lock check (Activation/BitLocker/TPM).
  6. `Interactive Tests` — LCD/Dead Pixel, Sound (L/R Speaker + Mic), Touchpad, Touchscreen, Keyboard Matrix, Webcam.
  7. `5-Agent Hub` — Live status of `@pm`, `@design`, `@code`, `@reviewer`, `@auto`, live `TODO.md` checklist, and real-time Agent Chat.

## 3. Overall Score Formula (0–100)
| Category | Weight | Scoring Logic |
|---|---|---|
| Battery Health | 20% | Health ≥85% = 100, 70–84% = 80, 50–69% = 55, <50% = 25 (Desktop/No Battery = N/A, redistributed) |
| Storage & SMART | 20% | SMART OK + no bad sectors = 100, Warning = 50, Fail = 10 |
| CPU & Thermals | 15% | Temp <75°C = 100, 75–85°C = 75, >85°C = 40 |
| RAM / Memory | 15% | ≥16GB = 100, 8GB = 85, 4GB = 55, <4GB = 30 |
| GPU / Display | 10% | Dedicated/Modern GPU + Display OK = 100 |
| Interactive Pass Rate | 20% | % of interactive tests marked Pass (LCD, Sound, Keyboard, Touchpad, Webcam, etc.) |

- **Grade Scale:** `A+` (95–100), `A` (85–94), `B` (75–84), `C` (60–74), `D` (45–59), `F` (<45)
- **Buy Verdict:** `Recommended Buy` (≥80), `Negotiate Price / Caution` (60–79), `Do Not Buy / Major Issues` (<60)
