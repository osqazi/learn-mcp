# Step 00 notes

Setup check for the CCDV-F Bootcamp, recorded before any step work started.

## Tool versions

Checked on 2026-12-02 from the repo root.

| Tool | Version | Status |
| --- | --- | --- |
| Node.js | v24.21.0 | Installed, newer than v24 |
| npm | 11.19.0 | Installed |
| git | 2.55.0.windows.5 | Installed |
| Wrangler | 4.170.0 | Runs through `npx` (not installed globally) |

On this machine, plain `npm` and `npx` fail in PowerShell because the `.ps1` shims are blocked by the execution policy. `npm.cmd` and `npx.cmd` work, so the versions above were read that way. Use the `.cmd` form, run commands in `cmd.exe` or Git Bash, or allow signed local scripts for the current user.

## Readiness checks

The seven checks below are copied from this step's `README.md`, at commit `434a904`. Answers are still to be filled in.

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | | |
| 2. The terminal | | |
| 3. Reading TypeScript | | |
| 4. HTTP, JSON and APIs | | |
| 5. SQL basics | | |
| 6. Keeping secrets safe | | |
| 7. Working with Claude in a Claude project | | |
