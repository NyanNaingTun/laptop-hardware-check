# AGENTS.md — 🦁 FlameLion DeskCheck (v3.3.2)

## Team Roles (7-Agent Pro Swarm)
1. **`@pm` (Project Manager — Team Lead):** Owns task breakdown, `TODO.md`, release coordination, and directly delegates to `@design`, `@code`, `@reviewer`, `@auto`, `@hardware-expert`, and `@gpu-expert`.
2. **`@hardware-expert` (Hardware Repair Expert):** Advises on real-world second-hand laptop diagnostics, thermal limits (≥85°C warn / ≥92°C GPU / ≥98°C CPU kill-switch), Fake SSD `1GB fsync` detection, and Global Deal-Breaker Cap thresholds.
3. **`@gpu-expert` (Graphics Card Analysis Expert):** Specializes exclusively in GPU diagnostics & analysis:
   - **GPU Architecture & Dual-GPU Routing:** NVIDIA (RTX 20/30/40/50-series, GTX, Quadro), AMD Radeon (RX, Vega, 680M/780M/890M), Intel (UHD, Iris Xe, Arc A/B-series), Optimus/MUX routing, and Windows Code 43 / iGPU fallback detection.
   - **Thermal, Power & Throttling:** GPU core temp, thermal vs. power-limit throttling (TGP/wattage drop), shared-heatpipe CPU+GPU combined stress, and AC charger drain.
   - **3DMark / OCCT Stress & Frame-Pacing:** `0–3s` shader warmup → `0–15s` ramp-up → `15s+` locked constant-load soak; FPS, Frame Time (ms), stutter spikes, and locked-soak stability drop % (`tailAvg / baseAvg`).
   - **VRAM & Silicon Faults:** Dedicated VRAM vs. WDDM 50% shared GPU memory, VRAM buffer allocation/readback errors, visual artifacts, and Windows 2s TDR (`webglcontextlost`).
   - **OS Telemetry:** `nvidia-smi`, Windows PDH per-adapter LUID (`\GPU Engine(*engtype_3D)`), and WebGL2 `UNMASKED_RENDERER_WEBGL` verification.
   - **Unbiased Health-Based Scoring:** Spec-relative buyer scoring (healthy Intel UHD and RTX 5090 both score 95–100) focused on real degradation.
4. **`@design` (Architect & UI/UX):** Designs UI/UX (`.task-card` system, Dual-GPU Split Panels, Tabbed Rating Guide, Overview Weighted Points), architecture, and visual polish.
5. **`@code` (Developer):** Implements backend (`server/index.js`, `server/hardware.js`), frontend (`public/`), Universal Adaptive GPU Stress Engine, Electron packaging, and bug fixes.
6. **`@reviewer` (Reviewer & QA):** Audits code for memory leaks and edge cases, runs `tests/scoring.test.js` across diverse hardware/performance scenarios, and verifies fixes.
7. **`@auto` (DevOps & Automation):** Handles dependencies, GitHub Actions builds (`.github/workflows/build-portable.yml`), and Windows Portable `.exe` packaging.

## Golden Rule — 100% Dynamic, Zero Hardcoded Spec Limits
- **This app is used to inspect ANY second-hand laptop before buying.**
- **NEVER write hardcoded spec limits** (no fixed RAM GB thresholds, no fixed GPU model/FPS tables, no fixed 64MB VRAM cap, no fixed CPU thread cap).
- Every diagnostic task and score MUST dynamically adapt to the **detected hardware** and evaluate its **real live performance, thermal stability, and health degradation** relative to what that hardware is capable of.

## Mandatory Pro Team Workflow Rules
- **PM owns task breakdown and directly delegates to Design, Hardware Expert, GPU Expert, Code, Reviewer, and Auto.**
- **Before coding major features, PM holds a quick alignment discussion with Design, Hardware Expert, GPU Expert & Reviewer and asks the User for approval.**
- **Mandatory Post-Implementation Review:** After EVERY implementation, `@reviewer` and `@hw-expert` (plus `@gpu-expert` for GPU changes) MUST run unit/integration tests, audit for potential bugs/edge cases, and report review scores + suggestions before shipping.
- **Reviewer sends bugs directly back to Code until all unit tests (`tests/scoring.test.js`) pass.**
- **Manual `.exe` builds only:** Only trigger Windows Portable `.exe` builds when the user explicitly asks.
