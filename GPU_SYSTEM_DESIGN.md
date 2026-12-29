# FlameLion DeskCheck — GPU Subsystem Architecture & System Design Specification (`v3.5.0-rev2 (Tasks A–G Deterministic Post-Run Architecture)`)

**Repository:** `/home/antigravity/laptop-hardware-check`  
**Baseline Audited:** `v3.4.2` (commit `f9531e5`) → **Target Release:** `v3.5.0-rev2 (Tasks A–G Deterministic Post-Run Architecture)`  
**Authors:** `@design` (System Architect & UI/UX Lead), synthesized from the 7-Agent Deep GPU Audit (`#277`–`#283`: `@design6`, `@code10`, `@reviewer10`, `@auto2`, `@hw-expert6`, `@gpu-expert2`, `@pm7`) and updated for `v3.5.0-rev2` (`#311`).  
**2026-12-28 Architecture Decision (User-Approved):** Replace realtime workload-throttling/scaler/lock controllers during stress tests with **fixed full-load stress** and a **100% offline deterministic post-run JS analyzer** across 7 single-concern GPU tasks (**Tasks A–G**). During stress runs, the engine records 1s telemetry/frame samples, draws live graphs, and auto-stops **only** on dangerous temperature (or context/device loss). All scoring, spike classification, and degradation analysis execute deterministically after the run completes.  
**Golden Rule Compliance:** 100% spec-relative, zero hardcoded hardware spec limits (no fixed VRAM cutoffs, no model/FPS lookup tables, no fixed CPU thread caps).

---

## 1. Fundamental Root-Cause Analysis (`v3.4.2` Defect Post-Mortem)

Every P0/P1 defect found across graphics pipeline, hardware telemetry, scoring, Electron runtime, and UI/PDF is traced to its exact mathematical/architectural root cause below.

### 1.1 Graphics Pipeline & Stress Engine Defects

| # | Sev | Defect & Source | Mathematical / Architectural Root Cause |
|---|---|---|---|
| **D1** | **P0** | **Stuck `isTuneTick` forces per-frame synchronous `gl.readPixels` during ALL of soak** (`public/app.js:2630, 2639-2644, 2673, 2699`) | `lastScaleMs = now` only executes inside `else if (!isLockedSoak)` (`L2699`) or `>500ms` TDR (`L2673`). Once `soakLocked` latches `true` at `t=15–25s`, `(now - lastScaleMs) >= 500` stays `true` **on every subsequent frame**. `gl.readPixels(0,0,1,1,...)` synchronously stalls the CPU and drains the entire ANGLE/D3D11 command queue to 0% idle on every soak frame, breaking CPU/GPU overlap and capping GPU utilization at ~40–65% with an artificial frame-time cliff at lock-in. |
| **D2** | **P0** | **4× Resolution Cliff + Live D3D11 Swapchain Resize** (`public/app.js:1855-1862, 2622-2628, 2686-2693`) | At `iterations = 4096`, `resIdx` jumps `0→1` (`512×256` → `1024×512`) = **4.0× pixel explosion** (`2.25×` at `720p→1080p` & `1440p→4K`) while keeping `iterations = 4096`. Mutating onscreen `canvas.width/height` reallocates the ANGLE/DXGI swapchain mid-run (pipeline drain + DWM mailbox stall). Between 500ms tune ticks, `gl.flush()` queues 2–4 overloaded frames (~100ms each); the next `gl.readPixels` drains the full queue in one **350–420ms spike**, ruining `1% Low FPS`. Additionally, 4K onscreen rendering copies 33MB/frame through DWM into a 640×260 box, and single `4096`-iter 4K draws cannot be WDDM-preempted mid-draw on older Intel Gen9/Pascal GPUs. |
| **D3** | **P0** | **30–240Hz VSync Quantization & VSync Throttle Blindness** (`public/app.js:2646, 2649, 2686`) | `effectiveFrameMs = Math.max(measuredGpuMs, rafDeltaMs)` feeds VSync-snapped `rafDeltaMs` into the `[22, 45]` ms scaler. **(a) 30Hz panel (`33.3ms`):** Frame 1 (`512×256, ALU 8×`, ~0.1ms GPU) reports `33.3ms ≥ 22ms` → **never ramps**, runs entire test at **<1% GPU load**, scores `100/100 PASS`. **(b) 60Hz panel (`16.67ms`):** an 18ms GPU frame misses 1 VSync and snaps to 2 VSyncs (`33.3ms`), locking scaler at **~54% GPU duty cycle**. If the GPU then thermal-throttles clocks **40%** (`18ms → 30ms`), it still fits inside `33.3ms` (30 FPS) → `workPerSec` stays flat → reports **100% Stability PASS** on a severely throttling GPU. **(c) 120–240Hz:** frame-count EMA (`0.85/0.15`) decays 8× faster at 240Hz than 30Hz. |
| **D4** | **P0** | **`rAF(() => setTimeout(renderFrame, 0))` Dead-Time, Task 3 Starvation & Dual-Loop Race** (`public/app.js:2307-2310, 2766`) | Running `renderFrame` in a macrotask *after* `rAF` misses Chromium's `BeginMainFrame` commit (+1 VSync idle gap) and adds 1–15.6ms Windows timer jitter (exceeding the entire `4.17ms`/`6.94ms` 240Hz/144Hz budget). Under Task 3 CPU load, `setTimeout(0)` starves behind Socket.IO/DOM tasks. Worse, `gpuAnimId` cancels `rAF` but **discards the `setTimeout` ID** — stopping & restarting before that macrotask fires launches **two concurrent `renderFrame` loops** on `#gpuCanvas`. Uncancelled 1200ms progress-bar hide timers (`L2334, L1763`) also hide newly restarted progress bars. |
| **D5** | **P0** | **Missing Shader Checks, Unnormalized `workPerSec`, Soak Step-Down & `1% Low FPS` Distortion** (`public/app.js:2369-2375, 2552-2562, 2660-2672, 2710-2720`) | `compile()`/`linkProgram()` never verify `COMPILE_STATUS`/`LINK_STATUS` (silent shader error renders nothing at 0.05ms → fake `100/100 PASS`). `workPerSec = secWork` omits `/ dtSec` (a 1.25s tick inflates throughput +25%). Any `>500ms` OS blip during `isLockedSoak` permanently cuts `iterations` by 20% (`L2667`), creating a self-inflicted `-20%` stability drop. `gpuFrameTimesMs` includes `3–25s` ramp-overshoot frames and computes single p99 boundary instead of mean of worst 1% soak frames. |
| **D6** | **P0** | **Task 2 VRAM Check Is Allocation-Only & Defeated by GPU Lossless Compression (DCC/CCS)** (`public/app.js:2117-2197`, `server/hardware.js:699-710`) | `texData.fill(0xA5)` is a uniform constant color compressed **16:1–64:1** by NVIDIA/AMD DCC & Intel CCS (`256MB` upload uses <16MB physical VRAM). Unsampled textures stay in WDDM staging RAM. No FBO draw or `gl.readPixels` ever runs — faulty GDDR6 chips with flipped bits pass 100%. Synchronous upload blocks the UI thread; missing `gl.isContextLost()` and `WEBGL_lose_context.loseContext()` leak WebGL contexts (`L2117, L1880`); on 64MB (`targetChunks=2`), OOM on chunk 2 (`allocatedChunks=1`) fails `1 < 2/2` and falsely reports **PASS**; browser sandbox OOM on large targets (`< targetChunks/2`) falsely deducts `-15 / Cap 85`; `hardware.js:699-710` forgets to push VRAM penalties into `gpuDeductions`. |
| **D7** | **P1** | **WebGL Leaks, Hardcoded `powerPreference` & Silent Software Rasterizer PASS** (`public/app.js:1865, 2493, 2502-2506, 2552-2588`) | Shaders, programs, and VBOs are re-created every run without deletion. `canvas.addEventListener('webglcontextlost', ..., { once: true })` stacks N closures across normal stops (multiplying `gpuContextLostCount` N× on one TDR). Dead `#gpuVramCheck` block (`L2578`) leaks textures on cancel. `#gpuCanvas` hardcodes `powerPreference: 'high-performance'` even on iGPU runs. Missing/broken drivers falling back to `Google SwiftShader` / `Microsoft Basic Render Driver` / `llvmpipe` pass `!isDiscreteGpuName()` as a healthy iGPU (**100/100 PASS**). |

### 1.2 Hardware Telemetry, Thermal & Power Defects

| # | Sev | Defect & Source | Mathematical / Architectural Root Cause |
|---|---|---|---|
| **D8** | **P0** | **Windows PowerShell 2s Spawn Storm** (`server/hardware.js:8-15, 65-117, 215-274, 1210-1263`) | Every 2s tick spawns **5–7 cold `cmd.exe` + `powershell.exe`** processes (.NET CLR + AMSI startup: ~150–400ms CPU burn each = 15–35% CPU spikes on 4–8T, 40–80% on Celerons) plus `nvidia-smi` + `si` WMI. Injects 100–400ms frame spikes directly into WebGL `1% Low FPS` & TDR guard, polls absent LHM/OHM every tick forever, stretches `telemetryInFlight` past 2s (delaying kill-switch), and `exec(..., { timeout })` only kills `cmd.exe`, risking orphaned `powershell.exe` processes. PDH fallback sums all engines across all GPUs instead of Task Manager's per-LUID max-engine formula. |
| **D9** | **P0** | **iGPU Leaks Sleeping NVIDIA dGPU Temp + Optimus D3cold 2s Wake Stutters** (`server/hardware.js:43-63, 1216, 1268`, `public/app.js:2412, 2435, 2744, 3343-3377`) | `hardware.js:1268` always emits NVIDIA dGPU `tempC` as `gpuTemp`. Frontend feeds `latestGpuTemp`/`peakGpuTemp` unconditionally into iGPU Live Tile, Thermal Strip, Kill-Switch, Task 1/3 results, UI/PDF graphs, and `reportStressResult('gpuIgpu')` (and accumulates `peakGpuTemp` while idle). Meanwhile, polling `nvidia-smi` every 2s during iGPU stress wakes the sleeping Optimus dGPU from D3cold every 2s (**50–300ms PCIe/DWM stutters**). Conversely, AMD RX & Intel Arc dGPUs have zero temp telemetry, and non-NVIDIA Dual-GPU PDH mixes iGPU+dGPU load into one `total`. |
| **D10** | **P0** | **`92°C` Kill-Switch vs `95°C` Scoring Mismatch + CPU `≥98°C` Blames GPU** (`public/app.js:1748-1827, 2230-2246, 3370-3377`, `server/hardware.js:358-399`) | Socket kill-switch trips at **GPU `≥92°C`** (`autoStopped=true`), jumping straight to `if (peakTemp >= 95 || autoStopped)` (`-50, Cap 40`), making `92–94°C` unreachable in `90–94°C (-30, Cap 65)` and printing the false chip `Thermal ≥95°C / Auto-Stop`. Worse, a single-tick PL2 turbo blip to `98°C CPU` during Task 3 passes `isThermalKillSwitch=true` and penalizes a cool `70°C` **GPU** `-50 / Cap 40` while recording nothing on CPU. CPU Task 2 has no `≥98°C` kill-switch and omits `peakTempC`/`sustainedTempC` from `reportStressResult('cpuHeat')`. |
| **D11** | **P0** | **Task 3 `16ms/4ms` Windows 15.625ms Timer Trap & AC Drain Bugs** (`server/hardware.js:752-781, 1168-1208`, `public/app.js:3304-3333`) | `setTimeout(burnCycle, 4)` sleeps **~15.625ms** under Windows default 64Hz timer resolution → duty cycle collapses from `80%` to `16 / (16 + 15.625) = 50.6%`. Combined with `reserveThreads` and scalar `Math.sqrt`, CPU runs at ~25–40% (2–4T) / ~45–70% (8–16T) — failing to saturate shared heatpipes or trigger 2% AC drain in 60s (which needs ~72W deficit on a 60Wh pack). `startCpuThermalStress` never clears prior auto-stop timers (`L1202`). `acStressStartBatPct` doesn't reset when unplugged mid-test (false positive on replug), `acDrainReported` never resets on Clear, and `hasAcDrain` (`hardware.js:770`) is nested inside `if (typeof healthPercent === 'number')` (silently discarded when battery wear sensor is N/A). |
| **D12** | **P0** | **Golden Rule Violation (`vram >= 3072`) & 3 Divergent `isDiscreteGpu` Matchers** (`server/hardware.js:596, 1032-1036`, `public/app.js:1865-1874`) | `hardware.js:1035` hardcodes `(g.vram || 0) >= 3072`, misclassifying modern AMD APUs (Ryzen 780M/890M/8060S with 4–8GB BIOS UMA) as dGPUs and missing 2GB dGPUs (Radeon 530/540X/625/R7 M445). Frontend `hasDualGpu` checks `c.model` without `c.vendor`, missing `NVIDIA MX450`/`T1000`/`A2000` (backend applies Cap 80 while frontend hides Panel 2!). |

### 1.3 Scoring Integrity, Slot Routing, Persistence & Electron Runtime Defects

| # | Sev | Defect & Source | Mathematical / Architectural Root Cause |
|---|---|---|---|
| **D13** | **P0** | **Task 3 Overwrites Task 1 Failure on Backend + Code 43 Array Mutation** (`public/app.js:2378-2437`, `server/index.js:66, 92`, `server/hardware.js:624-728`) | UI computes `min(prevSlot.score, scored.score)`, but `L2431` sends raw `scored` to `reportStressResult('gpuIgpu'|'gpuDgpu')` — wiping a prior Task 1 failure (`score: 20, flags.artifacts`) when Task 3 passes (and vice versa). In `hardware.js:665,670,686`, `gpuDeductions = res.deductions` aliases the array reference, so `gpuDeductions.push(...)` (`L716,L723`) duplicates Code 43 entries on every `recomputeScore()`. |
| **D14** | **P0** | **Single-GPU dGPU-Only Key Mismatch (`igpu` Panel vs `gpuDgpu` Backend Key)** (`public/app.js:1118-1125, 1464-1499, 1935, 2110, 2356, 2377, 2431, 3091-3097`) | When `!hasDualGpu` on a MUX/dGPU-only machine, Panel 1 (`slotKey='igpu'`) is used, `Task 2` posts `gpuVramIgpu`, `Clear` clears `gpuIgpu`, and PDF reads `gpuIgpu` — yet `L2431` posts `gpuDgpu` (`isDgpu=true`). Result: `Clear` leaves `gpuDgpu` stuck in backend score forever, PDF drops Task 1, and `restoreSessionState` writes to hidden `gpuSlotStatus.dgpu`. |
| **D15** | **P0** | **Early-STOP / Tab-Switch / `!gl` Award Fake `100/100 PASS`** (`public/app.js:17, 2344-2365, 2496-2500`) | When `gpuThroughputSamples.length < 6`, `stabilityPct` defaults to `100` (`L2344`). On `!gl` (`L2498`), manual STOP at `t=5s`, or sidebar tab switch (`L17`), `stopGpuBench(false)` overwrites the error/abort with `✅ PASS — 100/100` and posts `100/100` to backend & `session.json`. |
| **D16** | **P0** | **Chromium 64 KiB `keepalive` Drop & Session Restore Races** (`public/app.js:2035-2039, 3014-3047, 3205-3218, 3381`, `server/index.js:159-170`) | `saveSessionState(true)` uses `fetch(..., { keepalive: true })`. Chromium silently rejects `keepalive` payloads **> 64 KiB**; 300-pt `sessionGraphs` hit 80–110 KiB, losing `session.json` on `switch-gpu` and `beforeunload`. `restoreSessionState` triggers `saveSessionState()` mid-loop (truncation hazard) and strips `sustainedTempC`/`clockDropPct`/`thermalShutdown`/`crash`/`wheaError`. `beforeunload` before initial restore completes overwrites disk with empty state. `server/index.js:163-165` uses non-unique `${pid}.${Date.now()}.tmp` and unretried `renameSync` (Windows AV `EPERM` orphan `.tmp`). |
| **D17** | **P0** | **NSIS Portable Temp-Dir Collision, Missing `backgroundThrottling: false` & `switch-gpu` Port Race** (`package.json:23-49`, `electron/main.js:9-25, 61-104`, `server/index.js:290-295`) | Missing `build.portable.unpackDirName: false` makes NSIS extract every launch to the same `$TEMP\<ksuid>` and run `RMDir /r $INSTDIR` on exit — Instance #1's teardown **deletes Instance #2's files**. `BrowserWindow` defaults to `backgroundThrottling: true` and lacks anti-backgrounding flags / `powerSaveBlocker` (opening Task Manager/HWiNFO pauses `rAF` → 5,000–30,000ms fake TDR spikes). `switch-gpu` spawns Instance #2 *before* closing HTTP server/CPU workers, forcing Instance #2 onto a random port (breaking origin-scoped `localStorage` `flamelion_reopen_tab`) and calling `app.exit(0)` without flushing LevelDB or cleanup. `startServer` lacks `server.once('error', reject)`. |
| **D18** | **P0/P1** | **UI/UX, Graph Contrast, PDF Metrics & 2MB `data:` URL Limit** (`electron/main.js:38-56`, `public/index.html:192,218,246-383`, `public/app.js:943,1001,1059,1108-1126,2084,2294,2451,3363`, `public/styles.css:259,388`) | Task 3 has no progress bar (hijacks Task 1's). `setGpuDockLocked` leaves sibling Start, Clear, Switch, and CPU Task 2 unlocked. `gpuArtifactsFlagged` is global and never resets. `latestGpuLoad <= 99` colors `100%` load amber. PDF `fmtGpuSlot` drops Stability/1% Low/FPS/Peak Temp (`gpuSlotStatus` omits `.detail`); PDF prints `"No AC Power Drain Detected"` when Task 3 never ran; `pdfWin.loadURL('data:text/html,...')` fails silently past Chromium's 2MB URL limit; Light PDF `#facc15` CPU Load line has 1.48:1 contrast on `#ffffff`; `table { break-inside: avoid }` leaves half-blank pages; Panel 1 hardcodes `🔋 Built-in iGPU` on single-dGPU systems; `tdrSpikes >= 5` is shadowed inside `else if` of `dropPct`; `.tab-guide` uses undefined `var(--card)`. |

---

## 2. Universal Compatibility Matrix (`v3.5.0`)

Every tier, refresh rate, GPU topology, fault state, and runtime behaves deterministically with zero hardcoded spec bias:

| Dimension | Scenario | Deterministic `v3.5.0` Behavior |
|---|---|---|
| **GPU Performance Tier** | **Low-End iGPU** (Intel Celeron UHD 600, 12 EUs, 2T, 128MB) | Cold start `1280×720 × 8 iters × 1 pass` (~1.0ms). Ramps smoothly via `computeNextWorkload` to `~220–320 iters × 1 pass` (~30ms) by `t≈6s`, locks soak at `t=15s`. Healthy unit scores **95–100**. Task 3 uses staggered `50ms/2ms` CPU yield on `≤2T`. |
| **GPU Performance Tier** | **Modern APU / Integrated** (Intel Iris Xe / Arc 140V, AMD Vega / 680M / 780M / 890M / 8060S with 4–8GB UMA) | Classified as **iGPU** (no `>=3072` trap; `sharedVramGB` preserved). Ramps to `~600–1024 iters × 1–3 passes` (~33ms). Uses **CPU/SoC Die thermal curve (`98°C` kill)**, never NVIDIA temp. Task 2 VRAM scales to `5%` of `sharedVramGB` (`[64, 512] MB`). |
| **GPU Performance Tier** | **Legacy 2GB dGPU & Workstation** (Radeon 530/540X/625/R7 M445, MX150/MX450, Quadro/RTX A2000/T1000, Radeon Pro, Arc Pro) | Classified as **dGPU** via unified vendor+model matcher. Ramps to `~1–8 passes × ≤1024 iters`. Uses **dGPU thermal curve (`92°C` kill)**. |
| **GPU Performance Tier** | **Flagship dGPU** (RTX 4080/4090/5090 OC Laptop/Desktop, RX 7900M, Arc B580) | Ramps smoothly from `W=8` to `W=40,000–262,144` (`passes ∈ [40..256], iterations ∈ [700..1024]`) in `<15s` (~33ms/frame, `>2×` headroom even on a 2.9GHz OC RTX 5090). Each draw capped at `1024` iters (WDDM-preemptible). |
| **Display Refresh Rate** | **30Hz / 60Hz / 90Hz / 120Hz / 144Hz / 165Hz / 240Hz+** | WebGL2 decoupled offscreen FBO + `gl.fenceSync` (`maxInFlight=2`) + validated `EXT_disjoint_timer_query_webgl2` runs at true GPU frame rate independent of VSync (`rAF` blits only on new `completedFrameSeq`). Time-based EMA (`τ=400ms`, `dt≤80ms`) behaves identically at 30Hz and 240Hz. **Zero 30Hz/60Hz quantization or throttle blindness.** |
| **GPU Topology** | **Single-iGPU** | Panel 1 titled `🔋 Built-in iGPU`, button `🧹 Clear GPU`, Panel 2 hidden. Keys via `getSlotKeys('igpu', false)`. Temp from CPU/SoC die (`98°C` curve). |
| **GPU Topology** | **Single-dGPU** (MUX dGPU-only / Desktop) | Panel 1 titled `🚀 Discrete GPU`, button `🧹 Clear GPU`, Panel 2 hidden. Keys via `getSlotKeys('igpu', false)` (zero Clear/PDF/Restore mismatch; no Dual-GPU Cap 80). Temp & load routed to dGPU (`92°C` curve). |
| **GPU Topology** | **Dual-GPU: NVIDIA Optimus** | Both panels visible; active panel hoisted to top (`order: -1`). Inactive panel offers `⇄ Switch & Relaunch`. Active iGPU run **pauses `nvidia-smi`** (`POST /api/gpu-stress-state`) → zero D3cold wake stutters, zero dGPU temp leak. Static boot-cached DXGI LUID map keeps iGPU/dGPU PDH loads cleanly separated even while dGPU sleeps in D3cold. Untested dGPU caps GPU at `80`. |
| **GPU Topology** | **Dual-GPU: AMD Hybrid / Intel Arc Hybrid** | Both panels visible. Persistent PS PDH worker separates iGPU vs dGPU load via static DXGI `AdapterLuid` map (fallback: `knownDgpuLuid` / active-slot attribution). Cached LHM/OHM WMI joins `Sensor.Parent === Hardware.Identifier` with `isDiscreteGpu(Hardware.Name)` so AMD/Intel dGPU temp never leaks iGPU temp. |
| **Fault / Fallback** | **Software Rasterizer** (`SwiftShader`, `Basic Render Driver`, `llvmpipe`, `WARP`, `Standard VGA`) | Detected immediately via `isSoftwareRenderer()`. Monitor pill turns rose (`Software Rasterizer Fallback`), Task 1/3 scores **`FAIL (-75, Cap 25)`**, and Task 2 VRAM refuses fake system-RAM `PASS`. |
| **Fault / Fallback** | **Windows Code 43 / Code 22 / Code 10 / Basic Display Adapter** | Pre-flight precedence: **Code 43** → `-75, Cap 25, Global ≤50`; **Code 22** (disabled) → `-15, Cap 85` (enable & test to rule out hidden Code 43); **other `errorCode > 0`** → `-15, Cap 85`; **`Microsoft Basic Display Adapter`** (fires **even when an iGPU is also present**, catching uninstalled dead-dGPU drivers) → `-15, Cap 85`. |
| **Fault / Fallback** | **WebGL Unavailable (`!gl`) / WebGL1-Only** | `!gl`: unlocks UI directly, sets `fail` badge without fake `100/100`. WebGL1-only: uses fixed `1280×720` `gl.RGBA` ping-pong FBO + direct `rAF` + isolated pre-drain→draw→post-drain `lastProbeGpuMs` ramp probe (strictly zero `readPixels` once `soakLocked=true`). |
| **Runtime** | **Electron Portable `.exe` vs Standard Browser** | **Electron:** `unpackDirName: false`, `backgroundThrottling: false`, 3 anti-backgrounding flags, `ignore-gpu-blocklist`, `powerSaveBlocker`, clean `switch-gpu` server shutdown + port `3456` retry, temp-file PDF `loadFile`. **Browser:** same WebGL2 `fenceSync` engine, disk `/api/session` persistence, clear OS Graphics Settings hint on `⇄ Switch & Relaunch`, `window.print()` fallback. |

---

## 2B. 7 Single-Concern GPU Tasks (Tasks A–G) — `v3.5.0-rev2`

In `v3.5.0-rev2`, GPU diagnostics are decomposed into **7 single-concern tasks (Tasks A–G)**. Each task tests one distinct hardware property, uses zero hardcoded FPS/hardware cutoffs, and feeds its recorded run data into the **100% offline deterministic post-run JS analyzer** (`public/gpu-logic.js`, Section 3B).

| Task | Name | Target Duration | Primary Concern | Backend Slot Key (`igpu` / `dgpu`) |
|---|---|---|---|---|
| **Task A** | **GPU Compute** | ~20s | Deterministic ALU/shader math correctness + estimated GFLOP/s | `gpuComputeIgpu` / `gpuComputeDgpu` |
| **Task B** | **Memory Transfer** | ~15s | Host↔GPU PCIe/UMA transfer bandwidth (4 MB, 16 MB, 64 MB) | `gpuTransferIgpu` / `gpuTransferDgpu` |
| **Task C** | **VRAM Capacity & Integrity** | ~1–3m | Physical VRAM allocation boundary + non-compressible bit integrity | `gpuVramIgpu` / `gpuVramDgpu` |
| **Task D** | **Graphics Render** | ~30s | Fixed offscreen render throughput & frame-time percentile distribution | `gpuRenderIgpu` / `gpuRenderDgpu` |
| **Task E** | **GPU Sustained Stress** | **5m / 15m / 30m** | Full-load thermal, power, clock & frame-pacing stability (no scaler) | `gpuIgpu` / `gpuDgpu` |
| **Task F** | **Repeated Correctness** | ~1–2m | Intermittent compute errors under changing seeds as GPU warms up | `gpuRepeatIgpu` / `gpuRepeatDgpu` |
| **Task G** | **CPU + GPU Combined Stress** | **5m / 15m / 30m** | Shared heatpipe thermal saturation, power budget & AC battery drain | `gpuCombinedIgpu` / `gpuCombinedDgpu` |

### 2B.1 Task A — GPU Compute (~20s)
- **Workload:** Runs a deterministic, integer-friendly / fixed-point bit-safe fragment shader into an offscreen `RGBA8` (`gl.RGBA` in WebGL1) FBO and reads back via `gl.readPixels`, comparing GPU output against an identical CPU reference implementation.
- **Tolerance & False-FAIL Immunity:** Uses exact integer/fixed-point bit-safe operations with a small fixed tolerance (`<= 1` LSB or exact integer match) to prevent IEEE-754 float rounding false-FAILs across NVIDIA, AMD, Intel, and Apple GPUs.
- **Metrics Reported:** Estimated `gflops` (operations × pixels × iterations / elapsed GPU seconds), `mismatches`, `maxAbsDiff`, `totalChecked`, and exact `PASS`/`FAIL`.
- **Scoring:** Any mismatch exceeding tolerance or context/device loss → `FAIL` (capped `<= 40`). Software rasterizer fallback → `FAIL (-75, Cap 25)`.

### 2B.2 Task B — Memory Transfer (~15s)
- **Workload:** Benchmarks Host→Device uploads (`gl.texImage2D` / `gl.texSubImage2D` + sync drain) and Device→Host readbacks (`gl.readPixels`) across **3 fixed buffer sizes: `4 MB`, `16 MB`, and `64 MB`**.
- **Explicit Labeling:** MUST be explicitly labeled **Host↔GPU Transfer Bandwidth (NOT internal VRAM bandwidth)** in UI, tooltips, and PDF reports.
- **Metrics Reported:** Median Host→Device MB/s (`h2dMedianMBps`), median Device→Host MB/s (`d2hMedianMBps`), per-size medians (`4 MB`, `16 MB`, `64 MB`), and error/OOM flags.
- **Scoring:** Purely observational bandwidth (zero hardcoded MB/s cutoffs — Golden Rule); `FAIL` only on GL error, context loss, or software rasterizer fallback.

### 2B.3 Task C — VRAM Capacity & Integrity (~1–3m)
- **Two-Phase Separation:** Strictly separates **Allocate Phase** (async chunked `32 MB` uploads with non-compressible `vramPatternPixel` hash) from **Verify Phase** (residency draw + `64×64` FBO `gl.readPixels` comparison + inverted-bit Pass 2).
- **OOM & Error-Drain Hygiene:** On `gl.OUT_OF_MEMORY` during Allocate, immediately roll back any partial chunk textures and **drain `gl.getError()` until `gl.NO_ERROR`** before entering Verify.
- **Deferred OOM vs Bit Corruption:** A deferred `gl.OUT_OF_MEMORY` encountered during Verify (e.g., browser sandbox/WDDM quota boundary on `texSubImage2D`) is treated as **capacity boundary reached (NOT FAIL)** — skip verifying the un-updated texture rather than comparing stale bytes. Any actual bit/pattern mismatch or context loss is **`FAIL` (`-70, Cap 20, Global ≤ 50`)**.

### 2B.4 Task D — Graphics Render (~30s)
- **Workload:** Fixed scene and fixed offscreen FBO resolution (`1280×720`) with `gl.fenceSync` + validated `EXT_disjoint_timer_query_webgl2` timing (WebGL1 fallback uses direct `rAF` + wall cadence without fake TDRs).
- **Warm-Up Exclusion:** Excludes the first **3 seconds** (`elapsedSec <= 3`) of warm-up frames from distribution statistics.
- **Metrics Reported:** `medianFps`, `onePctLowFps`, and frame-time distribution (`p50Ms`, `p95Ms`, `p99Ms`, `maxMs`), plus spike classification via `classifyFrameSpikes()`.

### 2B.5 Task E — GPU Sustained Stress (Presets: `5 min` / `15 min` / `30 min`)
- **Full-Load, Zero-Scaler Architecture:** Runs a **fixed heavy offscreen workload** at full load with **NO realtime workload scaler, NO throttling controller, and NO soak-lock controller**.
- **1-Second Telemetry & Frame Sampling:** Records 1s samples throughout the run:
  ```js
  {
    timestamp, elapsedSec, fps, frameTimeMs,
    gpuTemp, cpuTemp, gpuClockMhz, gpuLoad, cpuLoad,
    gpuPowerW, cpuPowerW, batteryDischargeW, batteryChargeW,
    acConnected, batteryPct, errors
  }
  ```
- **Live Graph & Safety Auto-Stop ONLY:** Draws live graphs during the run. Auto-stops **ONLY** on dangerous temperature (2 consecutive fresh samples: **dGPU `≥ 92°C`** or **`≥ 95°C` instant**; **iGPU/SoC `≥ 98°C`** or **`≥ 102°C` instant**).
- **Run Termination Semantics:**
  - **Normal Completion:** Hands all recorded samples to offline `analyzeTaskE(input)`.
  - **Manual Stop:** Marked **`INCOMPLETE`** (`score: null`) — never awards a fake `100/100 PASS` and never overwrites a prior completed result.
  - **Context / Device Lost:** Marked **`ERROR` / `FAIL`** immediately.

### 2B.6 Task F — Repeated Correctness (~1–2m)
- **Workload:** Reuses the Task A deterministic integer/fixed-point shader kernel repeatedly across changing seeds for `60s–90s` (configurable `~1–2m`) to catch intermittent compute errors, thermal bit-flips, or memory instability as the GPU warms up.
- **Zero Averaging of Failures:** Every iteration is verified against its CPU reference. Failures are **NEVER hidden by averaging** — even a single mismatch in any iteration marks the entire task **`FAIL` (capped `<= 40`)** and records the failing seed, iteration index, elapsed time, and temperature at failure.

### 2B.7 Task G — CPU + GPU Combined Stress (Presets: `5 min` / `15 min` / `30 min`)
- **Workload:** Runs the full CPU child worker (`server/cpu-stress-worker.js` at `PRIORITY_BELOW_NORMAL`, `durationSec` up to `1800s` for the 30-min preset) simultaneously with the full-load GPU engine (Task E engine), using the exact same **record-then-judge** offline model.
- **Combined Comparisons & Power Checks:**
  - Compares GPU-only baseline (Task E median FPS / frame time, if available) vs combined FPS to quantify shared thermal/power budget impact.
  - Monitors AC-connected battery drain: flags `acDrain` on `≥ 2%` battery drop on AC **OR** `≥ 5 W` discharge while `acConnected && !isCharging` for `3` consecutive fresh ticks.
  - Safety auto-stop applies both GPU (`92°C` / `95°C`) and CPU (`98°C` / `102°C`) thermal kill curves, attributing CPU-caused stops to CPU without falsely failing a cool dGPU.

---

## 3. Exact Module & Interface Contract (`public/gpu-logic.js` UMD)

Create **`public/gpu-logic.js`** as a zero-dependency UMD module (`module.exports` in Node for `server/hardware.js` & `tests/scoring.test.js`; `window.FlameLionGpuLogic` in Browser loaded before `app.js` in `public/index.html`). **All functions are pure and MUST NOT mutate input arguments.**

### 3.1 Canonical Constants

```js
const CONSTANTS = Object.freeze({
  GPU_KILL_TEMP_C: 92,
  GPU_INSTANT_KILL_TEMP_C: 95,
  CPU_KILL_TEMP_C: 98,
  CPU_INSTANT_KILL_TEMP_C: 102,
  THERMAL_DEBOUNCE_TICKS: 2,
  GPU_TDR_FRAME_MS: 500,
  GPU_TARGET_MIN_MS: 22,
  GPU_TARGET_MAX_MS: 45,
  GPU_TARGET_IDEAL_MS: 33,
  GPU_STEPDOWN_EMA_MS: 55,
  GPU_EMA_CLAMP_MS: 120,
  GPU_EMA_DT_CLAMP_MS: 80,
  GPU_EMA_TAU_MS: 400,
  GPU_WARMUP_SEC: 3,
  GPU_SOAK_MIN_SEC: 15,
  GPU_SOAK_MAX_RAMP_SEC: 25,
  GPU_MIN_SOAK_SAMPLES: 6,
  GPU_MIN_1PCT_FRAMES: 20,
  GPU_FBO_WIDTH: 1280,
  GPU_FBO_HEIGHT: 720,
  GPU_MIN_ITERATIONS: 4,
  GPU_MAX_ITERATIONS: 1024,
  GPU_MIN_PASSES: 1,
  GPU_MAX_PASSES: 256,
  AC_DRAIN_DROP_PCT: 2,
  AC_DRAIN_DISCHARGE_W: 5,
  AC_DRAIN_DEBOUNCE_TICKS: 3
});
```

Export every constant both as top-level properties (`GPU_KILL_TEMP_C`, etc.) and inside `CONSTANTS`.

### 3.2 Classification, Topology & Formatting Functions

#### `isSoftwareRenderer(renderer)`
- **Input:** `renderer: string | null | undefined`
- **Returns:** `boolean`
- **Rule:** Returns `true` iff `typeof renderer === 'string'` and matches:
  `/swiftshader|llvmpipe|softpipe|lavapipe|microsoft\s+basic\s+render|basic\s+display\s+adapter|standard\s+vga|software\s+(?:rasterizer|renderer)|\bwarp\b|mesa\s+offscreen|gdi\s+generic/i`

#### `isBasicDisplayAdapter(vendorOrModel, model = '')`
- **Input:** `(vendorOrModel: string | { vendor?: string, model?: string }, model?: string)`
- **Returns:** `boolean`
- **Rule:** Matches `/microsoft\s+basic\s+display\s+adapter|standard\s+vga\s+graphics/i`.

#### `isDiscreteGpu(vendorOrModel, model = '')`
- **Input:** Either `(vendorStr, modelStr)` OR `(combinedStr)` OR `({ vendor, model })`. **Never accepts or inspects VRAM MB (Golden Rule).**
- **Returns:** `boolean`
- **Exact Precedence:**
  1. Combine `raw = (vendorOrModel && typeof vendorOrModel === 'object') ? `${vendorOrModel.vendor || ''} ${vendorOrModel.model || ''}` : `${vendorOrModel || ''} ${model || ''}`.trim()`.
  2. **Normalize trademark markers FIRST** so Windows `(TM)` / `(R)` strings (`"AMD Radeon(TM) RX 7600S"`, `"Intel(R) Arc(TM) A370M Graphics"`, `"AMD Radeon(TM) 530"`) never break token adjacency:
     ```js
     const norm = raw.replace(/\((?:r|tm|c)\)|[®™©]/gi, ' ').replace(/\s+/g, ' ').trim();
     ```
  3. If `!norm` or `isSoftwareRenderer(norm)` → `return false`.
  4. **Explicit Ryzen APU `RX Vega` Exclusion FIRST** (keeps discrete RX Vega 56/64 & Radeon VII discrete while excluding Ryzen 2000U/3000U/4000U/5000U iGPUs):
     - If `/\bradeon\s+(?:rx\s+)?vega\s+(?:3|6|8|9|10|11)\b/i.test(norm)` → `return false`.
  5. **Discrete Matchers:**
     - NVIDIA: `/\bnvidia\b|\bgeforce\b|\brtx\b|\bgtx\b|\bquadro\b|\btesla\b|\btitan\b/i.test(norm)` → `return true` (covers `NVIDIA MX450`, `NVIDIA T1000`, `RTX A2000`, `GTX 1650`, `RTX 5090`, ANGLE strings).
     - AMD discrete: `/\bradeon\s*(?:rx|pro|vii)\b|\bfirepro\b|\bradeon\s*r[579]\s*m\d{3}\w*|\bradeon\s*hd\s*[678]\d{3}m\b|\bradeon\s*(?:5(?:20|30|35|40|50)x?|6[1-3]0|625)\b/i.test(norm)` → `return true` (covers `RX 7600S`, `Pro W6600M`, `Radeon 530/535/540X/625`, `R7 M445`, `HD 8670M`; word boundary after `610` excludes integrated `610M`).
     - Intel Arc discrete: `/\barc\s+(?:pro\b|[a-z]\d{2,3}\w*)/i.test(norm)` → `return true` (matches `Arc A30M`, `A40`, `A50`, `A60`, `A370M`, `B50`, `B580`, `Pro A60M`, and future `C`-series; excludes Meteor/Lunar/Arrow Lake integrated `Intel(R) Arc(TM) Graphics`, `Arc 130V`, `Arc 140V`, `Arc 140T`).
     - Otherwise → `return false` (covers Intel UHD/Iris Xe/Arc iGPU, AMD Radeon 610M/660M/680M/740M/760M/780M/840M/860M/880M/890M/8050S/8060S/Radeon Graphics, Apple M-series, Qualcomm Adreno).

#### `hasDualGpuControllers(controllers = [], dgpuList = [])`
- **Input:** `controllers: Array<{ vendor?, model?, errorCode? }>`, `dgpuList?: Array<object>`
- **Returns:** `boolean`
- **Rule:**
  ```js
  const hwCtrls = (Array.isArray(controllers) ? controllers : [])
    .filter(c => c && !isSoftwareRenderer(`${c.vendor || ''} ${c.model || ''}`));
  const hasDgpu = (Array.isArray(dgpuList) && dgpuList.length > 0)
    || hwCtrls.some(c => isDiscreteGpu(c.vendor, c.model));
  const hasIgpu = hwCtrls.some(c => !isDiscreteGpu(c.vendor, c.model));
  return Boolean(hasDgpu && hasIgpu);
  ```

#### `formatShortRenderer(renderer)`
- **Input:** `renderer: string | null | undefined`
- **Returns:** `string`
- **Rule:**
  - Empty/null → `'WebGL GPU'`.
  - If `isSoftwareRenderer(renderer)`: return compact tag e.g. `'Google SwiftShader (Software)'` or `'Microsoft Basic Render (Software)'`.
  - If `^ANGLE\s*\(([^,]+),\s*(.+)\)$`: extract inner GPU string (2nd segment), strip trailing `,\s*(?:D3D11|D3D9|OpenGL|Vulkan|Metal).*$`, strip `Direct3D\d+.*$`, strip `vs_\d+_\d+.*$`, strip hex PCI IDs `\(0x[0-9a-fA-F]+\)`, strip `\(R\)|\(TM\)`, collapse whitespace.
  - Truncate cleanly at 48 chars with `'…'` if still longer. UI callers MUST preserve the raw string in the element's `title` attribute.

#### `getSlotKeys(panelSlot, isDualGpu)`
- **Input:** `panelSlot: 'igpu' | 'dgpu'`, `isDualGpu: boolean`
- **Returns:**
  ```js
  // When isDualGpu === true && panelSlot === 'dgpu':
  {
    panelSlot: 'dgpu',
    uiPrefix: 'dgpu',
    stressKey: 'gpuDgpu',
    combinedKey: 'gpuCombinedDgpu',
    vramKey: 'gpuVramDgpu',
    graphTask1Key: 'gpuDgpu',
    graphTask3Key: 'gpuCombinedDgpu',
    sessionResultKey: 'gpuDgpu',
    clearKeys: ['gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu']
  }
  // When isDualGpu === true && panelSlot === 'igpu':
  {
    panelSlot: 'igpu',
    uiPrefix: 'igpu',
    stressKey: 'gpuIgpu',
    combinedKey: 'gpuCombinedIgpu',
    vramKey: 'gpuVramIgpu',
    graphTask1Key: 'gpuIgpu',
    graphTask3Key: 'gpuCombinedIgpu',
    sessionResultKey: 'gpuIgpu',
    clearKeys: ['gpuIgpu', 'gpuCombinedIgpu', 'gpuVramIgpu', 'gpuStress', 'gpuVram']
  }
  // When isDualGpu === false (both Single-iGPU and Single-dGPU MUX/Desktop):
  {
    panelSlot: 'igpu',
    uiPrefix: 'igpu',
    stressKey: 'gpuIgpu',
    combinedKey: 'gpuCombinedIgpu',
    vramKey: 'gpuVramIgpu',
    graphTask1Key: 'gpuIgpu',
    graphTask3Key: 'gpuCombinedIgpu',
    sessionResultKey: 'gpuIgpu',
    clearKeys: [
      'gpuIgpu', 'gpuCombinedIgpu', 'gpuVramIgpu',
      'gpuDgpu', 'gpuCombinedDgpu', 'gpuVramDgpu',
      'gpuStress', 'gpuVram', 'acDrain'
    ]
  }
  ```
- **Architectural Separation:** `getSlotKeys` governs **storage/UI/PDF/clear keys**; hardware sensor & thermal-curve selection is governed independently by `isDiscrete = isDiscreteGpu(activeRenderer)` (or single controller `isDiscreteGpu`).

---

### 3.3 Thermal Kill-Switch State Machine

#### `updateThermalKillState(state, { gpuTemp, cpuTemp, isDgpu })`
- **Input:**
  - `state: { gpuHighTicks?: number, cpuHighTicks?: number } | null | undefined`
  - `{ gpuTemp: number | null, cpuTemp: number | null, isDgpu: boolean }`
- **Returns:**
  ```js
  {
    triggered: boolean,
    killSource: 'gpu' | 'cpu' | null,
    instant: boolean,
    reason: string | null,
    state: { gpuHighTicks: number, cpuHighTicks: number } // fresh object, never mutates input
  }
  ```
- **Exact Transitions:**
  1. `effGpu = (isDgpu && typeof gpuTemp === 'number' && Number.isFinite(gpuTemp)) ? gpuTemp : null` (guarantees iGPU runs NEVER trip on sleeping NVIDIA temp).
  2. `effCpu = (typeof cpuTemp === 'number' && Number.isFinite(cpuTemp)) ? cpuTemp : null`.
  3. `nextGpuTicks = (effGpu !== null && effGpu >= 92) ? ((state?.gpuHighTicks || 0) + 1) : 0`.
  4. `nextCpuTicks = (effCpu !== null && effCpu >= 98) ? ((state?.cpuHighTicks || 0) + 1) : 0`.
  5. Evaluation order:
     - `effGpu !== null && effGpu >= 95` → `triggered: true, killSource: 'gpu', instant: true, reason: 'GPU <T>°C ≥ 95°C (Instant Ceiling)'`
     - `nextGpuTicks >= 2` → `triggered: true, killSource: 'gpu', instant: false, reason: 'GPU <T>°C ≥ 92°C (Sustained 2 ticks)'`
     - `effCpu !== null && effCpu >= 102` → `triggered: true, killSource: 'cpu', instant: true, reason: 'CPU <T>°C ≥ 102°C (Instant Ceiling)'`
     - `nextCpuTicks >= 2` → `triggered: true, killSource: 'cpu', instant: false, reason: 'CPU <T>°C ≥ 98°C (Sustained 2 ticks)'`
     - Otherwise → `triggered: false, killSource: null, instant: false, reason: null`.

---

### 3.4 Adaptive GPU Scoring & Task 1/Task 3 Merge

#### `computeAdaptiveGpuScore({ peakTemp, isIgpuSoc = false, stabilityPct, contextLost = 0, tdrSpikes = 0, autoStopped = false, killSource = null, artifactsFlagged = false, softwareRenderer = false })`
- **Returns:** `{ score: number, status: 'pass' | 'warn' | 'fail', deductions: Array<{ label: string, points: number }>, cap: number | null, flags: object }`
- **Exact Rule Table (evaluated independently and summed, then capped by `min(caps)` and clamped to `[0, 100]`):**

| Fault / Metric | Condition | Deduction | Category Cap | Flags / Global Cap |
|---|---|---|---|---|
| **Software Rasterizer** | `softwareRenderer === true` | `-75` | `Cap 25` | `flags.softwareFallback = true` |
| **dGPU Thermal (`!isIgpuSoc`)** | `peakTemp >= 92` OR (`autoStopped && killSource !== 'cpu'`) | `-50` | `Cap 40` | — |
| | `89 <= peakTemp < 92` | `-30` | `Cap 65` | — |
| | `85 <= peakTemp < 89` | `-15` | `Cap 85` | — |
| | `75 <= peakTemp < 85` | `-5` | — | — |
| | `< 75` or `peakTemp == null` | `0` | — | — |
| **CPU-Caused Stop on dGPU** | `!isIgpuSoc && autoStopped && killSource === 'cpu'` | `0` (dGPU temp scored normally!) | — | `flags.cpuThermalStop = true` (caller reports `thermalAutoStop: true` to `cpuHeat`; if `!stability.complete` and no dGPU fault, mark dGPU incomplete rather than fake `100/100 PASS`) |
| **iGPU / SoC Thermal (`isIgpuSoc`)** | `peakTemp >= 98` OR `autoStopped` | `-50` | `Cap 40` | — |
| | `95 <= peakTemp < 98` | `-30` | `Cap 65` | — |
| | `90 <= peakTemp < 95` | `-15` | `Cap 85` | — |
| | `85 <= peakTemp < 90` | `-5` | — | — |
| | `< 85` or `peakTemp == null` | `0` | — | — |
| **Locked-Soak Drop** *(guarded: `dropPct = (typeof stabilityPct === 'number' && Number.isFinite(stabilityPct)) ? Math.max(0, 100 - stabilityPct) : 0` — NEVER `100 - null === 100`!)* | `dropPct > 35` | `-45` | `Cap 45` | — |
| | `20 <= dropPct <= 35` | `-25` | `Cap 70` | — |
| | `10 <= dropPct < 20` | `-10` | — | — |
| | `< 10` or `stabilityPct == null` | `0` | — | — |
| **Freeze / Near-TDR Spikes** *(DECOUPLED from `dropPct`!)* | `tdrSpikes >= 5` | `-45` | `Cap 45` | — |
| | `2 <= tdrSpikes <= 4` | `-15` | `Cap 85` | — |
| | `tdrSpikes <= 1` | `0` | — | — |
| **WebGL Context Lost** | `contextLost > 0` | `-50` | `Cap 35` | `flags.contextLost = true` |
| **Artifacts / Glitches** | `artifactsFlagged === true` | `-70` | `Cap 20` | `flags.artifacts = true` (Global `≤ 50`) |

- **Status:** `score >= 80 ? 'pass' : score >= 55 ? 'warn' : 'fail'`.

#### `mergeGpuTaskResults(task1, task3)`
- **Input:** `task1: SlotResult | null | undefined`, `task3: SlotResult | null | undefined`
- **Returns:** New merged `SlotResult` object (or `null` if both null/undefined), **never mutating inputs**:
  - `score`: `Math.min(t1.score, t3.score)` (falls back to status-derived score `fail:20, warn:65, pass:100` if numeric `score` absent).
  - `status`: worst of `(t1.status, t3.status)` (`fail > warn > pass`), additionally enforcing `score < 55 => 'fail'` and `score < 80 && status === 'pass' => 'warn'`.
  - `cap`: minimum of numeric caps (or `null`).
  - `deductions`: deduplicated union of `[...t1.deductions, ...t3.deductions]` (by `${label}::${points}`).
  - `flags`: boolean union `{ ...t1.flags, ...t3.flags }` (OR-merged so `artifacts`, `hardCrash`, `vramFail`, `code43Fallback`, `contextLost`, `softwareFallback` are preserved).
  - `peakTempC`: `max` of numeric `peakTempC` values (or `null`).
  - `detail`: if both present, selects the lower-scoring task's detail (or combines `t1` & `t3` scores cleanly).

---

### 3.5 Continuous Adaptive Workload Controller, Stability & `1% Low FPS`

#### `factorWorkload(targetW)` *(exported helper)*
- Clamps `W = Math.max(4, Math.min(262144, Math.round(targetW)))` (`GPU_MAX_ITERATIONS × GPU_MAX_PASSES = 1024 × 256`)
- `passes = Math.max(1, Math.min(256, Math.ceil(W / 1024)))`
- `iterations = Math.max(4, Math.min(1024, Math.round(W / passes)))`
- Returns `{ iterations, passes, workload: iterations * passes }`.
- **Proof of Zero Cliff:** Crossing `W: 900 → 1125` transitions `(900, 1) → (563, 2)` (`W = 1126`, ratio `1.251×`, zero 2×/4× cliff). Crossing down `W: 1080 → 864` transitions `(540, 2) → (864, 1)` (`W = 864`, ratio `0.800×`).

#### `shouldLockSoak({ elapsedSec, emaFrameMs, soakLocked })`
- One-way latch: `return Boolean(soakLocked || (elapsedSec >= 15 && emaFrameMs >= 22) || elapsedSec >= 25);`

#### `computeNextWorkload({ iterations, passes, emaFrameMs, dtMs, isLockedSoak, isWarmup, effectiveFrameMs, lastStepDownMs = 0, nowMs = 0, lastScaleMs = 0, tuneIntervalMs = 500 })`
- **Returns:** `{ iterations, passes, workload, emaFrameMs, tdrSpike, scaled, lastScaleMs, lastStepDownMs }`
- **Exact Step-by-Step Math:**
  1. **Time-based Outlier-Safe EMA:**
     ```js
     const clampedInput = Math.min(Math.max(Number(effectiveFrameMs) || 0.1, 0.1), 120);
     const clampedDt = Math.max(1, Math.min(Number(dtMs) || clampedInput, 80));
     const alpha = 1 - Math.exp(-clampedDt / 400);
     const nextEma = emaFrameMs * (1 - alpha) + clampedInput * alpha;
     ```
     *Proof:* On a `600ms` single OS stall (`emaFrameMs = 33ms`), `clampedInput = 120ms`, `clampedDt = 80ms`, `alpha = 0.1813`, `nextEma = 48.8ms < 55ms` → **zero false step-down**, while normal frames (`4–50ms`) follow exact 400ms wall-time decay invariant across 30Hz–240Hz.
  2. **Warmup (`isWarmup === true`, `elapsedSec < 3`):** No scaling, `tdrSpike = false`, return unchanged `(iterations, passes)` with updated `nextEma`.
  3. **Severe Freeze Detection:** `tdrSpike = effectiveFrameMs > 500`.
  4. **Locked Soak (`isLockedSoak === true`):** **Workload is strictly immutable** (`scaled = false`, `iterations`/`passes` NEVER change). Prevents self-inflicted `-20%` stability drops from transient OS spikes.
  5. **Ramp Phase (`!isWarmup && !isLockedSoak`):**
     - Current work `W = Math.max(4, iterations * passes)`.
     - **Severe Freeze Cut (`tdrSpike`):** If `nowMs - lastStepDownMs >= 300`, scale `W * 0.75`, update `lastStepDownMs = lastScaleMs = nowMs`.
     - **Sustained Overload Cut (`nextEma > 55`):** If `nowMs - lastStepDownMs >= 300`, `gain = Math.max(0.65, Math.min(0.85, 33 / nextEma))`, scale `W * gain`, update `lastStepDownMs = lastScaleMs = nowMs`.
     - **Closed-Loop Tune Tick (`nowMs - lastScaleMs >= tuneIntervalMs`):**
       - If `nextEma < 22`:
         - `rawGain = 33 / Math.max(nextEma, 0.5)`
         - `maxGain = nextEma < 5 ? 2.0 : nextEma < 12 ? 1.55 : 1.35`
         - `gain = Math.max(1.15, Math.min(maxGain, rawGain))`
         - Apply `factorWorkload(W * gain)`.
       - Else if `nextEma > 45`:
         - `gain = Math.max(0.75, Math.min(0.90, 33 / nextEma))`
         - Apply `factorWorkload(W * gain)`.
       - Always update `lastScaleMs = nowMs` on a tune tick (fixes stuck-tick bug permanently).

#### `computeSoakStability(samples)`
- **Input:** `samples: Array<{ workPerSec: number }>` (locked-soak samples only, where `workPerSec = secWork / dtSec`).
- **Returns:**
  - If `!Array.isArray(samples) || samples.length < 6`: `{ complete: false, stabilityPct: null, baseAvg: null, tailAvg: null, sampleCount: samples?.length || 0 }`
  - Else: `sliceLen = Math.max(2, Math.floor(samples.length / 4))`, `baseAvg = mean(first sliceLen)`, `tailAvg = mean(last sliceLen)`, `stabilityPct = baseAvg > 0 ? Math.max(0, Math.min(100, Math.round((tailAvg / baseAvg) * 100))) : 0`, returns `{ complete: true, stabilityPct, baseAvg, tailAvg, sampleCount: samples.length }`.

#### `computeOnePercentLowFps(soakFrameTimesMs)`
- **Input:** `soakFrameTimesMs: number[]` (raw frame durations in ms recorded **exclusively during `isLockedSoak === true`**).
- **Returns:** `number | null`
- **Rule:** Filter finite values `> 0`. If `valid.length < 20`, return `null`. Sort descending, take `worstCount = Math.max(1, Math.ceil(valid.length * 0.01))`, compute arithmetic mean `avgWorstMs` of those slowest 1% frames, return `Math.max(0, Math.round(1000 / avgWorstMs))`.

---

### 3.6 VRAM Check Evaluation

#### `evaluateVramCheckResult({ allocatedChunks, targetChunks, chunkMB = 32, detectedVramMB = 0, targetMB = 64, readbackMismatches = 0, fatalErrors = 0, oomReached = false, contextLost = false })`
- **Returns:**
  ```js
  {
    status: 'pass' | 'warn' | 'fail',
    deduction: 0 | 15 | 70,
    cap: null | 85 | 20,
    globalCap: null | 50,
    testedMB: number,
    totalVramLabel: string,
    ratioStr: string,
    browserQuotaCapped: boolean,
    detail: string,
    reason: string,
    flags: object // { vramFail: true } on fail, {} otherwise
  }
  ```
- **Decision Precedence:**
  1. **`fail` (`-70, Cap 20, Global ≤50, flags: { vramFail: true }`):** `contextLost === true` OR `readbackMismatches > 0` OR `fatalErrors > 0` OR `allocatedChunks <= 0`.
  2. **`warn` (`-15, Cap 85, Global null`):** `allocatedChunks < 2` (`< 64MB`, fixes the 64MB `1 < 2/2` false-PASS bug) OR `(!oomReached && allocatedChunks < targetChunks)`.
  3. **`pass` (`0, Cap null, Global null`):** `allocatedChunks >= 2` AND `(allocatedChunks >= targetChunks || oomReached)` with 0 mismatches, 0 fatal errors, and no context loss. Sets `browserQuotaCapped = Boolean(oomReached && allocatedChunks < targetChunks)` and includes a clear browser-quota note in `detail`.

---

## 3B. Post-Run Offline Analyzer, Spike Classifier & Unified Result Card (`public/gpu-logic.js`)

All `v3.5.0` exports (`CONSTANTS`, `isSoftwareRenderer`, `isBasicDisplayAdapter`, `isDiscreteGpu`, `hasDualGpuControllers`, `formatShortRenderer`, `getSlotKeys`, `updateThermalKillState`, `computeAdaptiveGpuScore`, `mergeGpuTaskResults`, `factorWorkload`, `shouldLockSoak`, `computeNextWorkload`, `computeSoakStability`, `computeOnePercentLowFps`, `evaluateVramCheckResult`) are preserved intact for backwards compatibility. `v3.5.0-rev2` adds the following pure, deterministic offline analysis exports:

### 3B.1 Frame Spike Classifier — `classifyFrameSpikes(samples, options)`
- **Golden Rule (Relative to Run Median):** Zero hardcoded FPS targets. A spike is defined strictly relative to the run's own post-warmup median frame time: `frameTimeMs > 3 * medianFrameTimeMs` (default multiplier `3`, configurable via `options.spikeMultiplier`).
- **Classification Categories & Penalties:**
  | Category | Condition | Severity / Penalty |
  |---|---|---|
  | **Warm-up Spike** | `elapsedSec <= 10` (default `options.warmupSec = 10`) | Note only, **`0` penalty** |
  | **Isolated Spike** | `1–2×` after warm-up, rest of run stable | Note only, **`0` to `−1` penalty** |
  | **Repeated Stutter** | `≥ 3×` after warm-up | **`WARN`** + penalty |
  | **Thermal / Power Correlated** | Spike window correlates with temp rise/ceiling or power/clock drop | **`WARN`** + cite thermal/power cause |
  | **Error / Device-Lost Correlated** | Spike correlates with GL error, TDR, or context/device loss | **`FAIL`** |

### 3B.2 Performance Degradation Analyzer — `analyzePerformanceDegradation(samples)`
- **Method:** Compares the **early post-warmup window** vs the **late window** of a sustained run (ratio of late median/mean throughput or frame time against early baseline).
- **Evidence & Non-Auto-FAIL Rule:** Reports percentage degradation (`degradationPct`), direction, and correlated cause evidence (**thermal**, **power**, or **clock** drop when telemetry is available). **Never auto-FAILs by itself** — thermal/power throttling without instability or overheat is surfaced as an observation or `WARN` with cited cause.

### 3B.3 Task Analyzers & Generalized Merge
- **Per-Task Pure Analyzers:**
  - `analyzeTaskA(input)` — GPU Compute (determinism, `<= 1` LSB / exact integer tolerance, GFLOP/s).
  - `analyzeTaskB(input)` — Memory Transfer (4/16/64 MB H2D/D2H medians, observational, Host↔GPU label).
  - `analyzeTaskC(input)` — VRAM Capacity & Integrity (Allocate vs Verify phase, deferred OOM = capacity boundary, bit mismatch = `FAIL -70, Cap 20, Global ≤ 50`).
  - `analyzeTaskD(input)` — Graphics Render (`1280×720` offscreen, 3s warm-up excluded, median FPS, 1% low FPS, p50/p95/p99/max frame times, spike classification).
  - `analyzeTaskE(input)` — GPU Sustained Stress (full-load 5/15/30m, 1s samples, spike & degradation analysis, thermal kill / manual-stop `INCOMPLETE` / context-lost `ERROR`/`FAIL`).
  - `analyzeTaskF(input)` — Repeated Correctness (multi-seed loop, zero averaging of failures, any mismatch = `FAIL <= 40`).
  - `analyzeTaskG(input)` — CPU + GPU Combined Stress (full-load 5/15/30m, GPU-only vs combined FPS comparison, AC drain check, dual thermal kill attribution).
- **Generalized Merge — `mergeGpuTaskResultsList(results)`:**
  - Generalizes `mergeGpuTaskResults(t1, t3)` across an arbitrary array of Tasks A–G results (while keeping `mergeGpuTaskResults(t1, t3)` intact).
  - Ignores `null`/`undefined`/`INCOMPLETE`/`UNSUPPORTED` entries when computing numeric slot score, takes `min(scores)` and worst status (`FAIL > ERROR > WARN > PASS`), unions deduplicated `deductions` and boolean `flags`, and preserves lowest numeric `cap` and `globalCap`.

### 3B.4 Unified Result Card Schema & Score Mapping
Every `analyzeTaskA`..`analyzeTaskG` returns a standardized **Unified Result Card**:
```js
{
  taskId,       // 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'
  status,       // 'PASS' | 'WARN' | 'FAIL' | 'INCOMPLETE' | 'UNSUPPORTED' | 'ERROR'
  score,        // 0–100, or null for 'INCOMPLETE' / 'UNSUPPORTED'
  summary,      // Short 1-line verdict string
  reason,       // Human-readable root cause / evidence
  deductions,   // Array<{ label: string, points: number }>
  cap,          // number | null
  flags,        // { artifacts?, vramFail?, contextLost?, softwareFallback?, cpuThermalStop?, acDrain?, ... }
  metrics,      // Task-specific telemetry/benchmark object
  spikes,       // Output of classifyFrameSpikes() (or null)
  degradation   // Output of analyzePerformanceDegradation() (or null)
}
```
- **Score Mapping:**
  - `>= 80` → **`PASS`**
  - `55–79` → **`WARN`**
  - `< 55` → **`FAIL`**
  - Correctness / crash `FAIL` → **capped `<= 40`**
  - VRAM bit-mismatch / visual artifacts `FAIL` → **capped `<= 20`** with **Global Cap `<= 50`**

### 3B.5 Expanded Backend Stress Key Mapping (`getSlotKeys(panelSlot, isDualGpu)`)
`getSlotKeys(panelSlot, isDualGpu)` is extended to map all 7 Tasks A–G per slot while preserving all existing keys:
- **New Task Keys:**
  - `computeKey`: `'gpuComputeIgpu'` / `'gpuComputeDgpu'` (Task A)
  - `transferKey`: `'gpuTransferIgpu'` / `'gpuTransferDgpu'` (Task B)
  - `renderKey`: `'gpuRenderIgpu'` / `'gpuRenderDgpu'` (Task D)
  - `repeatKey`: `'gpuRepeatIgpu'` / `'gpuRepeatDgpu'` (Task F)
- **Existing Keys Retained:**
  - `vramKey`: `'gpuVramIgpu'` / `'gpuVramDgpu'` (Task C)
  - `stressKey`: `'gpuIgpu'` / `'gpuDgpu'` (Task E)
  - `combinedKey`: `'gpuCombinedIgpu'` / `'gpuCombinedDgpu'` (Task G)
- **`clearKeys`:** Includes all 7 slot keys (`computeKey`, `transferKey`, `vramKey`, `renderKey`, `stressKey`, `repeatKey`, `combinedKey`) for the target slot (and both iGPU + dGPU + legacy + `acDrain` keys when `!isDualGpu`).

---

## 4. Subsystem Architecture Specifications

### 4.1 Pro Offscreen Ping-Pong FBO + WebGL2 `gl.fenceSync` Compute Engine (`public/app.js`)

```mermaid
flowchart LR
  subgraph ComputePump["Compute Pump (WebGL2 setTimeout 4ms, maxInFlight=2)"]
    A["Harvest oldest gl.fenceSync (clientWaitSync timeout=0)"] --> B["Resolve EXT_disjoint_timer_query_webgl2 + wall cadence"]
    B --> C["computeNextWorkload() & shouldLockSoak()"]
    C --> D["Ping-Pong FBOs 1280x720 (fbo[0] <-> fbo[1], uIterations<=1024)"]
    D --> E["endQuery + gl.fenceSync + gl.flush() -> inFlight.push"]
  end
  subgraph DisplayBlit["Display Loop (direct rAF, no setTimeout wrapper)"]
    F["Bind default FB (fixed 640x360 #gpuCanvas)"] --> G["blitProg draws tex[lastFinalTexIdx]"]
  end
  D -.->|"lastFinalTexIdx (in-order GL queue)"| G
```

1. **Fixed Onscreen Canvas (`#gpuCanvas`):** Fixed at `640×360` (`margin: 0`). Never resized during a run. Context created with `powerPreference: slotKey === 'dgpu' ? 'high-performance' : 'low-power'`, `antialias: false`, `alpha: false`, `depth: false`, `stencil: false`.
2. **Offscreen Ping-Pong FBOs (WebGL2 & WebGL1 Safe):** Allocated once at run start at `min(1280, maxTex, maxRb) × min(720, maxTex, maxRb)` using **`internalFmt = isWebGL2 ? gl.RGBA8 : gl.RGBA`** (`format = gl.RGBA`, `type = gl.UNSIGNED_BYTE`, `LINEAR`, `CLAMP_TO_EDGE` — prevents WebGL1 `gl.RGBA8 === undefined` `INVALID_ENUM` crash!). `tex[0]` is initialized with non-zero deterministic RGBA seed bytes. Verified via `gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE`.
   - Pass `p` binds `fbo[writeIdx]` as draw target and `tex[1 - writeIdx]` on `TEXTURE0` (`uPrevTex`), then flips `writeIdx = 1 - writeIdx`. **Zero texture feedback loop UB**; creates a true cross-pass dependency exercising ALU, SFU (`sin/cos/dot`), L2 cache, and VRAM bandwidth.
3. **Shader Validation & Anti-Hoisting Workload (`C4`):**
   - Helper `compileAndLink(gl, vsSrc, fsSrc)` checks BOTH `gl.getShaderParameter(s, gl.COMPILE_STATUS)` and `gl.getProgramParameter(p, gl.LINK_STATUS)`. Failure aborts cleanly without entering `stopGpuBench` scoring (sets `fail` badge + error detail).
   - Fragment shader loop is strictly bounded `for (int i = 0; i < 1024; i++) { if (i >= uIterations) break; ... }` matching `GPU_MAX_ITERATIONS`.
   - Rotation angle is **pixel-dependent** (`float a = uTime * 0.03 + float(i) * 0.015 + p.z * 0.35;`) to prevent RDNA SALU / Blackwell UDP warp-uniform hoisting.
   - `uPrevTex` sample is folded with bounded coupling (`p += (prev.rgb - 0.5) * 0.08;`) — defeats dead-code elimination while preventing float overflow/NaN divergence across up to `256` passes.
4. **WebGL2 Double-Buffered `gl.fenceSync` + Validated `EXT_disjoint_timer_query_webgl2` (`C1`, `C2`, `C3`):**
   - **Zero-Bit Timer Guard (`C1`):** At init, obtain `rawExt = gl.getExtension('EXT_disjoint_timer_query_webgl2')` and validate `gl.getQuery(rawExt.TIME_ELAPSED_EXT, rawExt.QUERY_COUNTER_BITS_EXT) > 0`; if `<= 0` (broken VM/driver exposing 0 counter bits), disable timer queries (`timerExt = null`) so `0ns` never ramps UHD 600 to `W_max` and causes TDR! Discard any individual `timerNs <= 0`.
   - **Safe `GPU_DISJOINT_EXT` Drain & Query Cap (`C1`):** Maintain `inFlight = []` (`maxInFlight = 2`), `pendingTimerQueries = []` (hard cap: only create a new `WebGLQuery` when `pendingTimerQueries.length < 4` — zero `WebGLQuery` leaks!), `latestTimerGpuMs = null`, and `latestTimerAtMs = 0`. At the start of each `pump()` tick:
     1. Check `gl.getQueryParameter(pendingTimerQueries[0], gl.QUERY_RESULT_AVAILABLE)` on head first (only read disjoint when at least one query is ready).
     2. Read `const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT)` **once** per drain pass (reading clears the driver flag).
     3. If `disjoint === true`, `gl.deleteQuery(q)` and discard **all** `pendingTimerQueries` and invalidate `latestTimerGpuMs = null`.
     4. Otherwise harvest all available head queries (`timerNs > 0`), `gl.deleteQuery(q)`, and update `latestTimerGpuMs = timerNs / 1e6; latestTimerAtMs = now`. Consider `freshTimerGpuMs = (latestTimerGpuMs !== null && (now - latestTimerAtMs) <= 250) ? latestTimerGpuMs : null` (handles ANGLE/D3D11 1-tick query lag behind `fenceSync`).
   - **Non-Blocking Harvest + Immediate Refill (`C2`):**
     - Guard `if (gl.isContextLost())` at entry of `pump()`. Restore `gl.useProgram(stressProg)` and `gl.viewport(0, 0, fboW, fboH)` before issuing offscreen passes.
     - **`while (inFlight.length > 0)` harvest:** Poll head with `status = gl.clientWaitSync(inFlight[0].sync, 0, 0)` (0ns non-blocking). If `status === gl.WAIT_FAILED`, trigger context-lost abort cleanly. If `status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED`, pop `done = inFlight.shift()`, `gl.deleteSync(done.sync)`, increment `harvestedCount++`, accumulate `secFrames++` and `secWork += done.workload` for **every** harvested frame, and record `firstDone` / `completedFrameSeq++`.
     - If `harvestedCount > 0`:
       - Compute `wallFrameMs = prevCompletedAt ? (completedNow - prevCompletedAt) / harvestedCount : (completedNow - firstDone.submittedAt) / harvestedCount`, then set `prevCompletedAt = completedNow`.
       - **Clean Separation of Scaler vs TDR vs `1% Low FPS` (`C2`):**
         - Scaler input (`computeNextWorkload`): `scalerMs = freshTimerGpuMs ?? wallFrameMs` (pure hardware time when available, zero timer-sleep noise).
         - Severe freeze / TDR guard (`>500ms`): `tdrCheckMs = Math.max(freshTimerGpuMs ?? 0, wallFrameMs)` (catches both real GPU hangs and WDDM/OS stalls).
         - Soak `1% Low FPS` (`soakFrameTimesMs`, pushed strictly when `isLockedSoak === true` for each harvested frame): record hardware **`freshTimerGpuMs`** whenever fresh & non-disjoint AND `wallFrameMs <= 500` (prevents Windows `15.625ms` timer jitter from artificially degrading a steady `24ms` GPU's `1% Low FPS` by `-24%`); fall back to `wallFrameMs` ONLY if `freshTimerGpuMs === null` OR `wallFrameMs > 500`.
     - **Immediate Refill (`while (inFlight.length < 2)`):** Submit frames until `inFlight.length === 2` (eliminates half-filled bubbles after a 2-frame drain). For each frame: optionally `gl.beginQuery(TIME_ELAPSED_EXT, q)` (if `timerExt && pendingTimerQueries.length < 4`), execute `passes` ping-pong draws, `gl.endQuery(...)` + `pendingTimerQueries.push(q)`, update `lastFinalTexIdx = 1 - writeIdx`, create `sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)`, **immediately call `gl.flush()`**, and push `{ sync, submittedAt, iterations, passes, workload }` to `inFlight`. Schedule next tick via `gpuPumpTimerId = setTimeout(pump, 4)`.
   - **Throughput Normalization:** Every `dtSec = (now - lastSecMs) / 1000 >= 1.0`, record `workPerSec = secWork / dtSec` (soak-only).
   - **Deduplicated Display Blit (`rAF`, `C3`):** Direct `gpuAnimId = requestAnimationFrame(renderBlit)` (NO `setTimeout(0)` wrapper). **Skip** drawing to default FB whenever `lastFinalTexIdx === null || completedFrameSeq === lastBlittedSeq` (eliminates 240×/s redundant DrawingBuffer swaps / Viz back-pressure on 240Hz panels!). When new frame exists, bind default FB (`null`), set `viewport(0, 0, canvas.width, canvas.height)`, run `blitProg` on `tex[lastFinalTexIdx]`, unbind `TEXTURE0` (`gl.bindTexture(gl.TEXTURE_2D, null)`), and set `lastBlittedSeq = completedFrameSeq`.
5. **WebGL1 Fallback (`C3` — 30/60Hz Ramp Immunity + Zero Post-Lock `readPixels`):**
   - Direct `rAF` loop using the same fixed `1280×720` `gl.RGBA` ping-pong FBOs + `computeNextWorkload`.
   - **Isolated Ramp Probe:** During `!soakLocked && (now - lastScaleMs) >= 500`, measure real GPU execution time isolated from VSync via **pre-drain `gl.readPixels(0,0,1,1)` → `t0 = performance.now()` → draw `passes` → post-drain `gl.readPixels(0,0,1,1)` → `lastProbeGpuMs = performance.now() - t0`**, feeding **`lastProbeGpuMs`** (NEVER VSync-snapped `rafDeltaMs`) into `computeNextWorkload` (always updating `lastScaleMs = now`). This eliminates 30Hz `<1%` and 60Hz `54%` VSync ramp traps on WebGL1.
   - **Post-Lock Zero Stall:** Once `soakLocked === true`, **zero `gl.readPixels` calls ever occur** (use `gl.flush()` only).
6. **Thermal Peak Tracking, Concurrency, Early-Stop & Resource Hygiene (`H2`, `C7.3`):**
   - Reset BOTH `peakGpuTemp = null` and `peakSocTemp = null` at `startGpuBenchForSlot`; accumulate ONLY while `gpuRunning` (`peakGpuTemp` from `t.gpuTemp` when `activeIsDgpu`, `peakSocTemp` from `t.cpuTemp` when `!activeIsDgpu`). Pass `peakTemp: activeIsDgpu ? peakGpuTemp : peakSocTemp` and `isIgpuSoc: !activeIsDgpu` to `computeAdaptiveGpuScore`.
   - Monotonic `gpuRunToken++` checked at top of `pump`, `renderBlit`, `webglcontextlost`, and async callbacks.
   - `stopGpuBench` cancels `gpuAnimId`, `gpuPumpTimerId`, `gpuProgHideTimer`; removes `webglcontextlost` listener; deletes all in-flight syncs, pending queries, FBOs, textures, shaders, programs, and VBOs; clears `gpuFrameTimesMs = []`; sends `POST /api/gpu-stress-state { active: false }` and `flameLionAPI?.setStressActive?.(false)`.
   - **Early Stop / CPU-Kill Incomplete Rule:**
     - Manual STOP / tab-switch before `stability.complete` (`<6` soak samples) with no kill-switch, no context loss, no artifacts, and no software fallback → display `⏹ Stopped Early (Incomplete — run ≥25s to lock soak)` without posting a fake `100/100 PASS` or overwriting any prior completed result.
     - If `killSource === 'cpu'` stops a **dGPU Task 3** run before `stability.complete` (`<6` soak samples) and the dGPU itself has no fault (`peakGpuTemp < 85`, `contextLost === 0`, `tdrSpikes < 2`, `!artifactsFlagged`, `!softwareRenderer`), report `thermalAutoStop: true` to `cpuHeat` (never downgrading a worse existing `cpuHeat` fault) and mark the dGPU Task 3 run **`Stopped Early (CPU Overheated — GPU Incomplete)`** rather than posting a fake `100/100 PASS`.

### 4.2 True Task 2 VRAM Check (`public/app.js` + `public/gpu-logic.js`)

1. **Dynamic Sizing (Golden Rule):**
   - `chunkMB = 32` (`8 × 1024×1024 RGBA` textures).
   - dGPU (`detectedVramMB > 128`, preferring `nvidia-smi` `vramMB` over 32-bit-capped `AdapterRAM`): `targetMB = clamp(roundTo32(detectedVramMB * 0.25), 64, 1024)`.
   - iGPU: `targetMB = clamp(roundTo32((sharedVramGB * 1024) * 0.05), 64, 512)` (fallback `64MB`).
2. **Non-Compressible Deterministic Pattern (`vramPatternPixel` + Single 4MB Staging Buffer, `C5`):**
   - Reuse a **single `4 MB` (`1024×1024×4`) `Uint8Array`** staging buffer filled inline via a fast 32-bit `Math.imul` avalanche hash seeded by `(chunkIdx, texIdx, x, y)` → unique high-entropy RGB bytes per texel with **`A = 0xFF`** (zero 1GB JS heap OOM, zero Celeron UI freeze, 0% NVIDIA/AMD DCC & Intel CCS compressibility, catches address aliasing).
   - **Pass 2 (Inverted):** writes `(R ^ 0xFF, G ^ 0xFF, B ^ 0xFF, 0xFF)` to catch both stuck-at-0 and stuck-at-1 GDDR6 faults.
3. **Execution Flow (`C5` False-Fail Immunity):**
   - Mutually locks Task 1/2/3/Clear/Switch; refuses start if `gpuRunning`.
   - Offscreen `<canvas>` with slot-matched `powerPreference`, `webglcontextlost` handler, `gl.disable(gl.BLEND)`, and pixel-store hygiene:
     - `gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)`
     - `gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)`
     - `gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)`
     - `gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)`
   - **Software Renderer Guard (`C5`):** Query `UNMASKED_RENDERER_WEBGL` on the Task 2 context; if `isSoftwareRenderer(renderer)` is `true`, abort immediately and report `FAIL` (`Software Rasterizer Fallback — Cannot verify physical VRAM`) so SwiftShader/Basic Render Driver testing system RAM never gets a green `PASS`.
   - **Pre-Allocate Verification Pipeline BEFORE Step 1 (`C5`):** Allocate the `64×64` verification FBO (`internalFmt = isWebGL2 ? gl.RGBA8 : gl.RGBA`), passthrough shader program, and VBO **before** filling VRAM. Verification fragment shader MUST use **`precision highp float;`** and exact integer **`floor(gl_FragCoord.xy)`** (`0..63`) mapped to `(srcX + 0.5) / 1024.0` (exact IEEE-754 float32 since `1024 = 2^10`) — or `texelFetch(uTex, ivec2(srcX, srcY), 0)` in WebGL2 — NEVER interpolated `varying vUv` or `mediump float` (eliminates off-by-1 seam false FAIL!). Drain `gl.getError()` before Step 1.
   - **Step 1 (Async Simultaneous Upload + OOM Partial-Chunk Rollback):** Loop chunks `0..targetChunks-1`, uploading `8` `gl.NEAREST`/`CLAMP_TO_EDGE` textures per chunk, yielding `setTimeout(0)` per chunk with live UI progress. If `gl.OUT_OF_MEMORY` (or any fatal GL error) hits mid-chunk, **immediately delete all textures already created in that partial chunk** before breaking so Step 2 never reads back a partial/unallocated texture as a false `readbackMismatch`!
   - **Step 2 (Residency Draw + FBO `gl.readPixels` Verification):** Sample 4 distributed `32×32` quadrants per allocated texture into the pre-allocated `64×64` FBO, execute `gl.readPixels`, and byte-compare all 16,384 bytes against `vramPatternPixel(..., false)`.
   - **Step 3 (Inverted-Bit Verification + OOM Guard):** Overwrite up to 4 representative chunks (first, middle, last) with `inverted = true` via `texSubImage2D`. **Immediately check `gl.getError()` after `texSubImage2D`** — if `gl.OUT_OF_MEMORY` occurs after a quota-capped Step 1, skip verifying that un-updated texture instead of comparing stale Pass-1 bytes against inverted Pass-2 expected bytes! Otherwise re-run residency draw + `gl.readPixels` and verify exact inverted bytes.
   - **Step 4 (`finally`):** Delete all textures, FBO, program, shaders, VBO, remove listener, and call **`gl.getExtension('WEBGL_lose_context')?.loseContext()`** (also added to `detectActiveWebGLRenderer()`).
   - **Step 5:** Score via `evaluateVramCheckResult(...)` and report to `getSlotKeys(panelSlot, isDualGpu).vramKey`.

### 4.3 Backend Persistent Telemetry Worker, Optimus Pause, Task 3 CPU Stress & Scoring (`server/hardware.js`, `server/cpu-stress-worker.js`, `server/index.js`)

1. **Persistent Single PowerShell Telemetry Worker — Zero `si.*` PS Spawns on Windows (`H3`, `C7.1`, `C7.2`):**
   - **Zero `si.*` PS Storm on `win32`:** On Windows, `si.battery()` spawns 3 PS processes, `si.cpuTemperature()` spawns 1, and `si.mem()` spawns 1 (`Win32_PageFileUsage`). Therefore, on `win32`, `getLiveTelemetry()` MUST replace `si.mem()` with native `os.totalmem()` / `os.freemem()`, use lightweight CPU load (`os.cpus()` delta / `si.currentLoad()` which spawns 0 processes), and read `cpuTemp`, `cpuPowerW`, `dgpuTempC`, `batteryPercent`, `acConnected`, `isCharging`, `batteryChargeRateW`, `batteryDischargeRateW`, `batteryVoltageV`, and per-LUID PDH GPU loads **exclusively from the single persistent PS worker's non-blocking cached JSON snapshot** (with bounded crash auto-restart: max 3/min) — **ZERO `si.cpuTemperature()` / `si.battery()` / `si.mem()` calls on Windows!**
   - One background `spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true })` emits 1 JSON line every 2s over stdout (`<0.5%` CPU, zero CLR cold-starts). Stopped cleanly when all Socket.IO clients disconnect or on `server.close()`.
   - **Probe-Once Capability Cache:** Probes `nvidia-smi` absolute path (`PATH` / `System32` / `NVSMI`), `lhmNamespace` (`root\LibreHardwareMonitor` → `root\OpenHardwareMonitor`), `acpiTempSupported`, and PDH counter availability ONCE at startup/scan. Absent providers are never re-queried.
   - **Accurate AC-Drain Hardware Pin (`H3`):** Inside the persistent PS worker (throttled to 4s during stress / 6s idle), query `root\wmi` **`BatteryStatus`** for **`PowerOnline`** (ACPI `_PSR` hardware pin — stays `true` even while battery discharges under an undersized charger, unlike `Win32_Battery.BatteryStatus` which flips to `1` (`Discharging`) and causes `si.battery()` to report `acConnected = false`!), `Charging`, `Discharging`, `ChargeRate`, `DischargeRate`, `Voltage` (sanity-clamped `> 0 && < 500000` mW), paired with `Win32_Battery.EstimatedChargeRemaining` for `batteryPercent`.
   - **LHM/OHM Dual-AMD/Intel dGPU Temp Isolation (`C7.2`):** When `lhmNamespace` exists, join `Sensor.Parent === Hardware.Identifier` and require `isDiscreteGpu(Hardware.Name) === true` before emitting `dgpuTempC` so Dual-AMD (`780M + RX 7600S`) and Dual-Intel (`UHD + Arc`) never leak iGPU temp into `gpuTemp`.
   - **Layered Per-LUID PDH GPU Load Attribution (`C7.1` + `H3` — Zero D3cold Inversion):**
     - Computes Task Manager's exact `max(sum per engtype)` per LUID from `\GPU Engine(*)\Utilization Percentage` plus `\GPU Adapter Memory(*)\Dedicated Usage`.
     - **Primary (Boot-Cached Static DXGI Map):** At PS worker startup (once per boot, zero D3cold wakes during stress!), enumerate `AdapterLuid → { description, isDiscrete }` via DXGI `IDXGIFactory1::EnumAdapters1` P/Invoke (immutable per boot; never confuses a sleeping 0MB dGPU with an active 512MB iGPU).
     - **Fallback (if `Add-Type` / DXGI is blocked by WDAC/AppLocker):** Cache `knownDgpuLuid` whenever `nvidia-smi` is active (`dgpuLoad >= 15%`) or while awake (`Dedicated Usage > 512 MB`); otherwise while `gpuStressState.active`, attribute the highest-load LUID to the WebGL-verified active slot (`isDiscrete ? gpuLoad : igpuLoad`) and remaining LUIDs to the inactive slot (**never** assign `pdhData.total` to both).
2. **Optimus D3cold `nvidia-smi` Pause (`POST /api/gpu-stress-state`):**
   - Endpoint stores `{ active, slot, isDiscrete }` in `server/hardware.js` (reset on 0 clients & `/api/reset-all`).
   - `getNvidiaDgpuTelemetry()` uses `execFile(cachedNvidiaSmiPath, ..., { timeout: 2500, windowsHide: true })` and returns `[]` immediately (no process spawn!) when `!hasNvidiaSmi` OR `(gpuStressState.active && !gpuStressState.isDiscrete)`.
3. **Task 3 `PRIORITY_BELOW_NORMAL` CPU Stress Child (`server/cpu-stress-worker.js`, `H5`):**
   - Replaces `16ms/4ms` `worker_threads` with `child_process.fork(path.join(__dirname, 'cpu-stress-worker.js'), ..., { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, execArgv: [], windowsHide: true })` (works reliably inside packaged Electron ASAR!).
   - Inside `server/cpu-stress-worker.js`, when `reserveThreads > 0`, execute `try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}` **before** spawning `Math.max(1, logicalCores - safeReserve)` internal `worker_threads` (all burn threads inherit `BELOW_NORMAL_PRIORITY_CLASS` with zero PID race & safe Linux fallback). **Remove the legacy `Math.min(..., 128)` thread cap** (`hardware.js:1172`) per Golden Rule!
   - Burn threads run **100% continuous mixed FPU (`Math.sqrt`/multiply-add) + `Float64Array` memory-traffic burn** (light staggered `50ms/2ms` yield only when `logicalCores <= 2`). Windows instantly preempts `BELOW_NORMAL` for `NORMAL` WebGL threads → zero feeder starvation + full shared-heatpipe/charger stress!
   - `stopCpuThermalStress()` cancels `thermalStopTimer`, increments `thermalRunId`, kills child cleanly, and returns `{ running: false, ... }`.
4. **AC Power Drain, CPU `thermalAutoStop` & Backend Scoring (`server/hardware.js`, `server/index.js`, `H3`, `H4`, `H6`):**
   - `VALID_STRESS_TYPES` adds `'gpuCombinedIgpu'` and `'gpuCombinedDgpu'`, and `/api/stress-result` forwards `thermalAutoStop` alongside `thermalShutdown`/`sustainedTempC`/`peakTempC`/`clockDropPct`/`crash`/`wheaError`/`flags`.
   - Frontend triggers `acDrain` on either `≥2%` continuous drop on AC OR sustained `t.acConnected && !t.isCharging && t.batteryDischargeRateW >= 5` for `≥3` consecutive ticks (`≥6s`); resets baseline immediately whenever `!acConnected || !stressActive`; resets `acDrainReported` on Clear / Reset All.
   - Backend moves `hasAcDrain` **outside** `if (typeof data.battery.healthPercent === 'number')` so `hasBattery && healthPercent === null && hasAcDrain` scores Battery `85 (-15, Cap 85, warn)` instead of dropping to `na`.
   - **CPU `thermalAutoStop` vs `thermalShutdown` (`H4`):** Preserve `thermalShutdown: true` (`-50, Cap 40, Global ≤50`) for true hardware crash/shutdown & existing test #11; use **`thermalAutoStop: true`** (`-50, Cap 40`, NO Global Cap `≤50`, consistent with dGPU `≥92°C` & iGPU `≥98°C`) for our preventive `≥98°C` (2-tick) / `≥102°C` (instant) kill-switch in CPU Task 2 & Task 3 (`killSource: 'cpu'`). Make `thermalShutdown`, `thermalAutoStop`, and `sustainedTemp` tiers **mutually exclusive** in `hardware.js:364-390` (no `-80` double deduction); never let Task 3 `killSource: 'cpu'` downgrade a worse existing `cpuHeat` fault (`thermalShutdown`/`wheaError`); align `app.js:getThermalVerdict()` (`<80`/`80–89`/`90–94`/`95–97`/`≥98`) with `hardware.js`.
   - **Backend GPU Scoring & Pre-Flight Precedence (`H6`):** Uses `gpuLogic.isDiscreteGpu`, `gpuLogic.hasDualGpuControllers`, and `gpuLogic.mergeGpuTaskResults`; shallow-copies `[...deductions]` before pushing deductions; pushes VRAM fail/warn deductions into `gpuDeductions`. Exact pre-flight precedence:
     1. **`Code 43`** (`errorCode === 43`) → `-75, Cap 25, Global ≤50`
     2. **`Code 22`** (`errorCode === 22`) → `-15, Cap 85` (`"GPU Disabled in Device Manager — Enable & test to rule out hidden Code 43"`)
     3. **Other `errorCode > 0`** → `-15, Cap 85` (`"GPU Device Error Code X"`)
     4. **`Basic Display Adapter`** (`!code43Gpu && controllers.some(c => isBasicDisplayAdapter(c))` — fires **even when an iGPU is present**, catching uninstalled broken dGPU drivers!) → `-15, Cap 85` (`"Microsoft Basic Display Adapter — Missing GPU Driver / Possible Hidden Code 43"`).
   - CPU Task 2 sends `{ peakTempC, sustainedTempC, thermalAutoStop }` (last-30% sustained mean) and enforces `updateThermalKillState` (`≥98°C` 2-tick / `≥102°C` instant).

### 4.3B Power Telemetry & Stage 3 P0/P1 Hardware/Backend/Electron Hardening (`v3.5.0-rev2`)

1. **Power Telemetry Contract (Zero-Guess, Zero-Penalty `N/A`):**
   - Collects **battery discharge W** (`batteryDischargeW`), **battery charge W** (`batteryChargeW`), **AC state** (`acConnected`, `isCharging`, `isDischarging`), **AC drain** (`acDrain`), **GPU power W** (`gpuPowerW` via `nvidia-smi` + LHM/OHM GPU Power sensor), and **CPU package power W** (`cpuPowerW` via LHM/OHM).
   - Whenever any power sensor is unavailable on a system (e.g., desktop without battery, no LHM/OHM, or unsupported driver), emit `null` and display **`N/A`** — **never guessed, `0` penalty**.
2. **Stage 3 Carry-Forward Hardware / PS Worker Hardening (`server/hardware.js`, `#307`/`#308`/`#309`):**
   - **CIM-First GPU Counters:** Query `Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine` / `Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory` via CIM first; only fall back to `Get-Counter -ErrorAction SilentlyContinue` (NEVER `-ErrorAction Stop`).
   - **Pacing, Monotonic Sequences & Staleness Timeout:** Pace the persistent PS worker loop with a `System.Diagnostics.Stopwatch` (`2000ms` target), emit monotonic `seq` and `batSeq` counters, treat snapshots older than **`> 10000ms`** as stale (`null` / `N/A`), and clear cached snapshots on worker stop or restart-exhaustion.
   - **Stream & Encoding Safety:** Attach a `child.stdin.on('error', ...)` listener to prevent unhandled `EPIPE` crashes when the PS child exits early, and set `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)` (UTF-8 without BOM) inside the PS worker.
   - **LHM / OHM Sensor Filters & GPU Power:**
     - GPU temperature: exclude `Hot Spot`, `Junction`, `Memory`, `VRAM`, `VR`, and `SoC` sensors so only core GPU die temperature is reported.
     - CPU temperature: filter `$hw.type -match "Cpu"` and exclude `Distance`, `TjMax`, `DRAM`, and `Graphics` sensors.
     - GPU power: capture LHM/OHM GPU Power (`SensorType -eq "Power"` on `$isGpuHw`) as `gpuPowerW` fallback for non-NVIDIA GPUs.
   - **PDH Engine Type Regex:** Parse engine type using `engtype_(.+)$` so multi-word / indexed engine names (`Video Decode`, `Compute_0`) are never truncated.
   - **Battery Multi-Pack & Discharge Gating:** Gate `DischargeRate` on `isDischarging !== false`, explicitly export `isDischarging`, and sum/aggregate multi-battery arrays cleanly (e.g., dual-battery ThinkPads).
   - **Remove `>512MB` `knownDgpuLuid` Poisoning Latch:** Remove the legacy `Dedicated Usage > 512 MB` latch that could poison iGPU attribution; require `hwAdapters.length >= 2` plus clear load/memory separation before matching `nvidia-smi` to a LUID.
3. **Backend Server, CPU Worker & Scoring Hardening (`server/index.js`, `server/cpu-stress-worker.js`, `server/hardware.js`, `package.json`):**
   - **Socket.IO Disconnect Grace Timer:** Add a **6-second** disconnect grace timer in `server/index.js` before stopping the persistent PS worker or resetting `gpuStressState` (prevents page reload / brief reconnect churn).
   - **CPU Stress Worker (`server/cpu-stress-worker.js`) & ASAR Packaging:**
     - Pacing flag: `typeof cfg.paced === 'boolean' ? cfg.paced : (logicalCores <= 2 && lowPriority)`.
     - Increase `durationSec` maximum to **`1800`** (supports the **30 min** Task G preset).
     - Add `"asarUnpack": ["server/cpu-stress-worker.js"]` in `package.json`, strip `ELECTRON_NO_ASAR` when spawning, and provide an in-process `worker_threads` fallback if child fork fails.
   - **Backend `calculateOverallScore`:** Normalize `gpuStatus` to `'fail'` whenever stacked penalties drop `gpuScore < 55`, and merge **all Tasks A–G** per slot via `mergeGpuTaskResultsList()`.
4. **Electron Runtime Hardening (`electron/main.js`):**
   - `startServer(0)` fallback if preferred port `3456` hits `EADDRINUSE` TOCTOU race.
   - Monotonic sequence counter (`++pdfSeq`) on the temporary PDF HTML filename (`flamelion-pdf-${pid}-${Date.now()}-${++pdfSeq}.html`).
   - Guard dialog/IPC calls with `mainWindow || undefined` so closed-window races never throw.
   - Wrap `spawn(portableExe, ...)` inside `switch-gpu` in `try/catch` to handle launch errors cleanly without crashing the main process.

### 4.4 Electron Packaging, Lifecycle, Persistence & CI

| Component | Exact Implementation Contract |
|---|---|
| **`package.json`** | Add `build.portable: { "unpackDirName": false }`; add `"test": "node tests/scoring.test.js"`; remove `"TODO.md"` from `build.files`; update description (`7-Agent Dashboard`) & version (`3.5.0`); sync `package-lock.json`. |
| **`electron/main.js` Flags & Blocker** | Before `app.whenReady()`: append `disable-renderer-backgrounding`, `disable-background-timer-throttling`, `disable-backgrounding-occluded-windows`, `ignore-gpu-blocklist`. *(Do NOT append `disable-gpu-vsync` or `disable-frame-rate-limit` — offscreen `fenceSync` solves VSync cleanly without UI/mic tearing.)* Set `webPreferences.backgroundThrottling: false`. Add `set-stress-active` IPC toggling `powerSaveBlocker.start('prevent-display-sleep')`. |
| **`electron/preload.js`** | Expose `exportPdfReport`, `switchGpu`, and `setStressActive`. |
| **`switch-gpu` & Server Teardown** | `startServer` attaches `server.once('error', reject)` and returns `{ app, server, io, port, close }`. `findAvailablePort(3456)` retries preferred port `5 × 150ms` before falling back to `0`. `switch-gpu` releases `powerSaveBlocker`, calls `await activeServer.close()` (stopping CPU workers, PS worker, HTTP/Socket.IO), builds sanitized `nextArgs = (app.isPackaged ? [] : ['.']).concat(gpuFlag)`, spawns new instance, then exits. |
| **Session Persistence** | `POST /api/session` writes `${sessionFile}.${pid}.${Date.now()}.${++seq}.tmp`, retries `renameSync` 3× with `copyFileSync`+`unlinkSync` fallback on `EPERM`/`EBUSY`, cleans orphan `.tmp` in `finally`. Frontend uses **`keepalive: false`** on awaited `saveSessionState(true, { keepalive: false, reopenTab })` before `switch-gpu`, stores `reopenTab` inside `session.json`, gates `beforeunload` on `sessionRestored` (trimming graphs if >56 KiB for beacon), passes `shouldSave = false` during `restoreSessionState` forwarding all fields, and persists/restores rich `taskHtml` + `taskBreakdowns`. |
| **PDF 2MB Fix** | `export-pdf-report` writes `htmlContent` to `os.tmpdir()/flamelion-pdf-${pid}-${Date.now()}.html`, creates `pdfWin` with `{ offscreen: true, nodeIntegration: false, contextIsolation: true, sandbox: true }`, loads via `await pdfWin.loadFile(tmpHtml)`, and unlinks `tmpHtml` in `finally`. |
| **CI Workflow (`.github/workflows/build-portable.yml`)** | Upgrade to `actions/checkout@v6`, `actions/setup-node@v6` (`cache: 'npm'`), `actions/upload-artifact@v6` (`if-no-files-found: error`); add `permissions: { contents: read }`, `timeout-minutes: 20`; switch to `npm ci --no-audit --no-fund`; add `Test & Syntax Check` step (`node --check` + `npm test`) before `npm run build:win`. |

### 4.5 UI/UX, Graphs & PDF Architecture (`public/index.html`, `public/styles.css`, `public/app.js`)

1. **Task 3 Dedicated Progress Bars & Complete Button Locking:**
   - Add `#igpuTask3ProgWrap/#igpuTask3ProgBar` and `#dgpuTask3ProgWrap/#dgpuTask3ProgBar` inside Task 3 cards; route progress by `isCombined`; cancel hide timers on restart.
   - `setGpuDockLocked(locked, slotKey, mode)` locks duration pills, sibling Task 1/3 button, Task 2 VRAM button, Clear buttons, `⇄ Switch & Relaunch`, and mutually excludes CPU Task 2 vs GPU Task 3. Only the active task's `■ STOP` button can stop the active run.
   - Confirm before sidebar tab-switch aborts an active GPU test.
2. **Per-Slot Artifacts & Clean Clear/Rescan:**
   - `gpuArtifactsFlagged = { igpu: false, dgpu: false }`; `resetGpuArtifactsFlag(slotKey)` clears state, `.btn-flag-active`, and label on Clear/Rescan. Clear/Rescan also resets `gpuAutoStoppedReason`, thermal strip, `#gpuPhaseHud`, and `acDrainReported`/`#acDrainWarningBat`.
3. **Single-GPU vs Dual-GPU Clarity:**
   - Single-GPU Panel 1 dynamically renders `🚀 Discrete GPU · <model>` (if discrete) or `🔋 Built-in iGPU · <model>` + `🧹 Clear GPU`.
   - Dual-GPU hoists active panel to top via `.gpu-panel.active { order: -1; }`, renames `⇄ Switch` → **`⇄ Switch & Relaunch`**, and shows a subtle `"Test dGPU to lift Cap 80"` hint when dGPU is untested.
   - `#gpuRendererPill` uses `formatShortRenderer()` (raw string in `title`), prefixed with `Monitoring: 🔋 iGPU` / `🚀 dGPU`, and turns rose on software rasterizer fallback.
   - GPU Load tile: `latestGpuLoad >= 85` is green (`good`) including `100%`; subtitle `Target 85–100%`.
   - iGPU Temp tile & strip: labeled `CPU / SoC Die Temp` (`Kill-Switch ≥98°C`), fed from `cpuTemp` (never `nvidia-smi`).
4. **High-Contrast Graphs (Dark UI & Light PDF) & CSS Fixes:**
   - **Light PDF Palette:** FPS `#059669`, Frame Time `#7e22ce`, GPU/SoC Temp `#ea580c`, GPU Load `#0284c7`, CPU Temp `#e11d48`, CPU Load `#b45309` (all `≥ 4.5:1` readable on `#ffffff`).
   - Compact mini-card headers (`72°C · Peak 78°C`; `Avg 31 · Min 26` for FPS), `padL: 32` for mini SVGs, subtle dashed threshold guides (`85°C` / kill-temp on Temp; `22–45ms` target band on Frame Time).
   - iGPU graphs plot `SoC / CPU Die Temp (°C)` from `cpuTemp` (never sleeping dGPU temp); iGPU Task 3 omits duplicate CPU Temp chart (5 distinct charts) so no identical curve is rendered twice.
   - Tab 3 `.two-col`: `minmax(0, 0.85fr) minmax(0, 1.35fr)` above 1100px; Dark `.svg-graph-grid`: `repeat(auto-fit, minmax(220px, 1fr))`; Light PDF Task 3 grid: `3×2` with `break-inside: avoid` on `.svg-mini-card`.
   - CSS fixes: `.tab-guide` `background: var(--panel)`; `.gpu-canvas-wrap .gpu-canvas { margin: 0; }`; prune dead v2.1 CSS; PDF `tr { break-inside: avoid }` (not `table`).
5. **PDF Full Metrics & Aligned Guides:**
   - Persist full `detail`, `avgFps`, `avgFrameMs`, `peakTempC`, `stabilityPct`, `onePctLowFps`, `task1`, `task3` on `gpuSlotStatus[slotKey]` so PDF Section 2 prints full telemetry.
   - PDF Task 3 row renders **`Not Run`** until Task 3 has executed (never fake `"No AC Power Drain Detected"`), then displays Combined Stability %, Peak Temps, and explicit AC status (`AC Held Charge` vs `AC Power Drain -X%`).
   - Align PDF `badgeColor` to 4-tier Rating Guide (`≥85` `#059669`, `≥70` `#0284c7`, `≥55` `#d97706`, `<55`/blockers `#dc2626`).
   - Synchronize Task 1/3 footers, Tab 3 Guide, Rating Guide Modal, and Overview tooltip to `92°C` dGPU / `98°C` SoC, `Locked-Soak Throughput Drop`, decoupled `>500ms` freeze spikes, `Code 43 (-75/25)`, `Code 22 / Basic Adapter (-15/85)`, `Partial VRAM (-15/85)`, and `Software Fallback (-75/25)`.

---

## 5. Implementation Blueprint & QA Acceptance Criteria (54+ Automated Tests)

### 5.1 Stage 2 Parallel Execution Plan (Zero File-Collision Seams)

| Wave / Owner | Owned Files | Deliverables |
|---|---|---|
| **Stage 2A — `@code` (Core Engine + Backend)** | `public/gpu-logic.js` (new), `server/cpu-stress-worker.js` (new), `server/hardware.js`, `server/index.js`, `public/app.js` (GPU engine, VRAM check, telemetry/kill-switch, session/clear/merge, CPU Task 2 sync) | Shared UMD module, offscreen FBO + `gl.fenceSync` engine, WebGL1 fallback, true Task 2 VRAM readback, persistent PS telemetry worker + capability cache + Optimus `nvidia-smi` pause, `PRIORITY_BELOW_NORMAL` Task 3 CPU child, AC drain fixes, `gpuCombined*` merge, Code 22/43/Basic Adapter, Windows-safe `/api/session`. |
| **Stage 2B — `@auto` (Electron, Packaging & CI)** | `electron/main.js`, `electron/preload.js`, `package.json`, `package-lock.json`, `.github/workflows/build-portable.yml` | `unpackDirName: false`, `backgroundThrottling: false`, 4 Chromium flags, `set-stress-active` `powerSaveBlocker`, clean `server.close()` + port retry + sanitized `nextArgs` in `switch-gpu`, temp-file PDF `loadFile`, CI Actions v6 + `npm ci` + `npm test` gate. |
| **Stage 2C — `@design` (UI/UX, Graphs, PDF & CSS)** | `public/index.html`, `public/styles.css`, `public/app.js` *(coordinated sequential handoff after `@code` or clean graph/PDF/UI section)* | Load `<script src="gpu-logic.js">`, Task 3 progress bars, active panel hoisting, `⇄ Switch & Relaunch`, dynamic Single-dGPU header, Light PDF high-contrast graph palette, `3×2` PDF grid, compact headers, threshold guides, PDF full metrics + `Not Run` Task 3, aligned guides/footers/tooltips, CSS bug fixes. |
| **Stage 3 — `@reviewer` + `@gpu-expert` + `@hw-expert` (Mandatory QA Gate)** | `tests/scoring.test.js` | Expand suite from **27 → 59 automated tests**, verify `node --check` on all JS files, audit for leaks/races/Golden Rule compliance, and sign off. |
| **Stage 4 — Docs & Release Sync (`v3.5.0`)** | `AGENTS.md`, `TODO.md`, `ARCHITECTURE.md`, `DESIGN.md`, `README.md`, `USER_MANUAL_MM.md` | Sync all 6 docs to `v3.5.0` (manual `.exe` build only on explicit user request). |

### 5.2 QA Acceptance Criteria — 59 Automated Tests (`27 Existing + 32 New`)

All 27 existing tests in `tests/scoring.test.js` MUST remain 100% green, plus **32 new tests**:

1. **Suite 4 — `gpu-logic.js` Classification, Slots & Formatting (7 tests):**
   - `isDiscreteGpu`: vendor-only NVIDIA (`MX450`, `T1000`, `RTX A2000`), legacy mobile AMD (`Radeon 530`, `535`, `540X`, `R7 M445`, `HD 8670M`), Intel Arc discrete (`A30M`, `A370M`, `B50`, `B580`, `Arc Pro A60M`) → `true`.
   - `isDiscreteGpu` Windows `(TM)` / `(R)` trademark normalization: `"AMD Radeon(TM) RX 7600S"`, `"AMD Radeon(TM) Pro W6600M"`, `"AMD Radeon(TM) 530"`, `"Intel(R) Arc(TM) A370M Graphics"`, `"Intel(R) Arc(TM) A30M"` → `true`; `"AMD Radeon RX Vega 8"` / `"AMD Radeon(TM) RX Vega 10"` → `false` (while `"AMD Radeon RX Vega 56"` / `"64"` → `true`).
   - `isDiscreteGpu`: modern high-UMA APUs (`Radeon 780M`, `890M`, `8060S`, `Vega 8`), Intel integrated (`UHD 600`, `Iris Xe`, `Intel(R) Arc(TM) Graphics`, `Arc 140V`, `Arc 140T`), software renderers (`SwiftShader`, `Microsoft Basic Render Driver`, `llvmpipe`, `Standard VGA`) → `false` (Golden Rule: zero VRAM cutoff!).
   - `isSoftwareRenderer` (`SwiftShader`, `llvmpipe`, `Software Renderer`, `Standard VGA`) & `isBasicDisplayAdapter` detection accuracy.
   - `hasDualGpuControllers`: Dual-GPU Optimus/AMD/Arc (`true`), Single-dGPU MUX (`false`), Single-iGPU (`false`), iGPU + Software Adapter (`false`).
   - `getSlotKeys`: Dual-GPU `igpu`/`dgpu` isolation vs Single-GPU (`!isDualGpu`) canonical `'igpu'` mapping + full legacy/dgpu/acDrain `clearKeys`.
   - `formatShortRenderer`: strips ANGLE/D3D11/PCI-ID noise cleanly and labels SwiftShader as `(Software)`.

2. **Suite 5 — `computeAdaptiveGpuScore`, `updateThermalKillState` & `mergeGpuTaskResults` (10 tests):**
   - dGPU thermal curve aligned at `92°C`: `<75 (0)`, `75–84 (-5)`, `85–88 (-15/85)`, `89–91 (-30/65)`, `≥92 (-50/40)`.
   - iGPU/SoC thermal curve aligned at `98°C`: `80°C (0)` (no false penalty on normal APU!), `85–89 (-5)`, `90–94 (-15/85)`, `95–97 (-30/65)`, `≥98 (-50/40)`.
   - `killSource: 'cpu'` on cool `70°C` dGPU with `stabilityPct: 98`: `0` GPU thermal deduction, `flags.cpuThermalStop = true` (CPU never falsifies GPU fail!).
   - **`stabilityPct: null` guard (`100 - null` regression):** `computeAdaptiveGpuScore({ peakTemp: 70, isIgpuSoc: false, stabilityPct: null, autoStopped: true, killSource: 'cpu' })` returns `score: 100` with `0` deductions (proves `stabilityPct === null` never coerces to `dropPct = 100` / `-45 Cap 45`!).
   - `updateThermalKillState`: 1 tick at `92°C` GPU or `98°C` CPU does NOT trip; 2nd consecutive tick DOES trip; drop below threshold resets counter; instant 1-tick trip at `≥95°C` GPU / `≥102°C` CPU; `isDgpu: false` ignores `gpuTemp = 96°C`.
   - Decoupled `dropPct` & `tdrSpikes`: `1` spike = `0`, `3` spikes = `-15/Cap 85`, `5` spikes = `-45/Cap 45`; combined `25% drop + 5 spikes` keeps BOTH deductions (no `else if` shadowing).
   - `contextLost > 0` (`-50/Cap 35`), `artifactsFlagged` (`-70/Cap 20, flags.artifacts`), `softwareRenderer` (`-75/Cap 25, flags.softwareFallback`), multi-fault cap precedence & `[0, 100]` clamp.
   - `mergeGpuTaskResults`: Task 1 fail (`20, flags.artifacts`) + Task 3 pass (`95`) → `20 fail` preserving `flags.artifacts`, union caps/deductions, zero mutation of inputs.
   - `mergeGpuTaskResults`: Task 1 pass (`95`) + Task 3 warn (`68`) → `68 warn`; single non-null input returns clean clone.
   - `computeAdaptiveGpuScore`: `peakTemp: null` + `autoStopped: true` + `killSource: 'gpu'` → `-50 / Cap 40`.

3. **Suite 6 — Adaptive Ramp, Continuous Scaling, Stability & `1% Low FPS` (6 tests):**
   - `factorWorkload` continuity: crossing `1024 → 2 passes` and stepping down `2 → 1 pass` has zero 2×/4× jumps (`±1%` of requested `W`), and scales cleanly up to `GPU_MAX_PASSES = 256` (`W_max = 262144`).
   - Time-based EMA with 120ms input / 80ms dt clamp: single `600ms` OS stall from `33ms` stays `<55ms` (no false step-down); sustained `100ms` overload steps down cleanly.
   - `shouldLockSoak` one-way latch: locks at `15s` when `ema >= 22`, locks at `25s` cap even if `ema < 22`, NEVER unlocks once `true`.
   - Locked soak immutability: `computeNextWorkload` with `isLockedSoak: true` NEVER changes `iterations` or `passes` even on `effectiveFrameMs = 600ms` (records `tdrSpike: true` only).
   - `computeSoakStability`: `<6` samples (early STOP) returns `{ complete: false, stabilityPct: null }` (never fake `100%`); 35 locked-soak samples (60s test w/ 25s ramp) computes exact `tailAvg / baseAvg` stability.
   - `computeOnePercentLowFps`: returns `null` if `<20` frames; computes arithmetic mean of slowest 1% soak frames accurately.

4. **Suite 7 — Task 2 VRAM Verdicts & Backend GPU/CPU/Battery/Pre-Flight Scoring (5 tests):**
   - `evaluateVramCheckResult`: full pass; clean browser quota `oomReached` at `≥64MB` (`≥2` chunks, 0 errors) → `pass` with `browserQuotaCapped: true`; `64MB` target OOM at chunk 2 (`1/2` chunks) → `warn (-15/85)`; `0` chunks → `fail (-70/20/Global ≤50)`; `readbackMismatches > 0` → `fail`; `contextLost` → `fail`.
   - Backend `calculateOverallScore`: `gpuIgpu` fail (`20, artifacts`) + `gpuCombinedIgpu` pass (`95`) merges to `20 fail` + Global Cap `≤50` (and vice versa); Single-dGPU (`RTX 4060` only) scored via `gpuIgpu` OR `gpuDgpu` has `isDualGpu: false` and NO Cap 80.
   - Backend `calculateOverallScore`: VRAM `warn` pushes to `gpuDeductions` (`-15/85`, no global cap); Code 43 repeated calls do NOT duplicate deductions; pre-flight precedence `Code 43 (-75/25, Global ≤50)` → `Code 22 (-15/85)` → `Code 10 (-15/85)` → `Intel UHD + Microsoft Basic Display Adapter (-15/85)` (fires even when iGPU is present!).
   - Backend `calculateOverallScore`: CPU `thermalAutoStop: true` with `sustainedTempC: 99` deducts `-50, Cap 40` with **NO** `-80` double deduction and **NO** Global Cap `≤50` (whereas `thermalShutdown: true` retains Global Cap `≤50`).
   - Backend `calculateOverallScore`: `acDrain` warn with `hasBattery: true` and `healthPercent: null` STILL scores Battery `85 (-15, Cap 85)` instead of `na`.

5. **Suite 8 — Express API, Stress State, CPU Child Process & Session Integration (4 tests):**
   - `/api/stress-result` accepts `gpuCombinedIgpu`/`gpuCombinedDgpu`, retains all fields (`sustainedTempC`, `clockDropPct`, `thermalAutoStop`, `thermalShutdown`, `crash`, `wheaError`, `flags`, `deductions`), and `/api/stress-result/clear` isolates per-slot keys cleanly.
   - `/api/gpu-stress-state` toggles active iGPU/dGPU state and resets cleanly on `/api/reset-all`.
   - `/api/stress/cpu/start` (`reserveThreads: 2`, `PRIORITY_BELOW_NORMAL` child via `ELECTRON_RUN_AS_NODE`) + rapid `/api/stress/cpu/stop` terminates cleanly (`running: false`) with zero stale timer kill on immediate restart.
   - `/api/session` concurrent/repeated writes leave zero orphan `.tmp` files and preserve `reopenTab`, `gpuSlotStatus.detail`, `taskBreakdowns`, `savedStressResults`, and `sessionGraphs`; `startServer` `close()` shuts down cleanly.

### 5.3 Mandatory Release & Verification Checklist
- `node --check` passes on **all** `.js` files (`public/gpu-logic.js`, `public/app.js`, `server/hardware.js`, `server/cpu-stress-worker.js`, `server/index.js`, `electron/main.js`, `electron/preload.js`, `tests/scoring.test.js`).
- `npm test` passes **59/59** with zero warnings, zero dangling handles (process exits cleanly).
- Zero `>= 3072` VRAM cutoffs, zero `128` thread caps, and zero hardcoded spec limits remain anywhere in GPU/CPU classification or scoring.
- All 6 documentation files (`AGENTS.md`, `TODO.md`, `ARCHITECTURE.md`, `DESIGN.md`, `README.md`, `USER_MANUAL_MM.md`) synced to `v3.5.0`.
