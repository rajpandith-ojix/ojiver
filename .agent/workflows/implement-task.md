---
description: Implement one Ojiver task with traceable verification and handoff
---

# Implement an Ojiver Task

1. Read `AGENTS.md`, `README.md`, the PRD, relevant architecture/security documents, accepted ADRs, and planning files.
2. Identify the exact task ID in `docs/planning/task-tracker.md`.
3. Confirm dependencies and acceptance criteria. If missing or conflicting, stop and ask the Project Architect/owner.
4. Change the task status to `In Progress` and record the assigned agent.
5. Inspect the existing repository and runtime before assuming file names, commands, versions, or host capabilities.
6. Implement the smallest change that satisfies the task.
7. Add or update automated tests, including relevant negative/security cases.
8. Run tests and record exact commands and results. Never claim an unrun test passed.
9. Review for secrets, privilege escalation, cross-developer access, port collisions, cleanup failures, and partial provisioning.
10. Update relevant architecture/API/data docs.
11. Update the task status and add a session-log entry with files changed, verification, blockers, and follow-ups.
12. Report task ID, status, summary, files, tests, evidence, risks, and handoff notes.
