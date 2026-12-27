# AGENTS.md — 🦁 FlameLion DeskCheck (v3.3.0)

## Team Roles (6-Agent Pro Swarm)
1. **`@pm` (Project Manager — Team Lead):** Owns task breakdown, `TODO.md`, release coordination, and directly delegates to `@design`, `@code`, `@reviewer`, `@auto`, and `@hardware-expert`.
2. **`@hardware-expert` (Hardware Repair Expert):** Advises on real-world second-hand laptop diagnostics, thermal limits (≥85°C warn / ≥92°C GPU / ≥98°C CPU kill-switch), Fake SSD `1GB fsync` detection, VRAM/artifact checks, and Global Deal-Breaker Cap thresholds.
3. **`@design` (Architect & UI/UX):** Designs UI/UX (`.task-card` system, Dual-GPU 2-Step Stepper, Tabbed Rating Guide, Overview Weighted Points), architecture, and visual polish.
4. **`@code` (Developer):** Implements backend (`server/index.js`, `server/hardware.js`), frontend (`public/`), Universal Adaptive GPU Stress Engine, Electron packaging, and bug fixes.
5. **`@reviewer` (Reviewer & QA):** Audits code for memory leaks and edge cases, runs `tests/scoring.test.js` across diverse hardware/performance scenarios, and verifies fixes.
6. **`@auto` (DevOps & Automation):** Handles dependencies, GitHub Actions builds (`.github/workflows/build-portable.yml`), and Windows Portable `.exe` packaging.

## Mandatory Pro Team Workflow Rules
- **PM owns task breakdown and directly delegates to Design, Hardware Expert, Code, Reviewer, and Auto.**
- **Before coding major features, PM holds a quick alignment discussion with Design, Hardware Expert & Reviewer and asks the User for approval.**
- **Mandatory Post-Implementation Review:** After EVERY implementation, `@reviewer` and `@hw-expert` MUST run unit/integration tests, audit for potential bugs/edge cases, and report review scores + suggestions before shipping.
- **Reviewer sends bugs directly back to Code until all unit tests (`tests/scoring.test.js`) pass.**
- **Manual `.exe` builds only:** Only trigger Windows Portable `.exe` builds when the user explicitly asks.
