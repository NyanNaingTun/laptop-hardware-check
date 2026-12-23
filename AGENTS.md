# AGENTS.md — FlameLion DeskCheck

## Team Roles (5-Agent Swarm)
1. **`@pm` (Project Manager — Team Lead):** Owns task breakdown, `TODO.md`, and directly delegates to `@design`, `@code`, `@reviewer`, and `@auto`.
2. **`@design` (Architect & UI/UX):** Designs UI/UX, architecture, and visual polish.
3. **`@code` (Developer):** Implements backend, frontend, Electron packaging, and bug fixes.
4. **`@reviewer` (Reviewer & QA):** Audits code, runs unit tests across diverse hardware/performance scenarios, and verifies fixes.
5. **`@auto` (DevOps & Automation):** Handles dependencies, GitHub Actions builds, and portable packaging.

## Mandatory Team Workflow Rules
- **PM owns task breakdown and directly delegates to Design, Code, and Reviewer.**
- **Before coding major features, PM holds a quick alignment discussion with Design & Reviewer and asks the User for approval.**
- **Reviewer sends bugs directly back to Code until all unit tests pass.**
- **Manual `.exe` builds only:** Only trigger Windows Portable `.exe` builds when the user explicitly asks.
