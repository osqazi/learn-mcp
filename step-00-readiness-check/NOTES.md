# Step 00 notes

## Tool versions

Checked on 2026-12-02 from the repo root.

| Tool | Version |
| --- | --- |
| Node.js | v24.21.0 |
| npm | 11.19.0 |
| git | 2.55.0.windows.5 |
| Wrangler | 4.170.0 |

Node.js is newer than version 24, so it meets the requirement. Wrangler was not installed globally; `npx` fetched it on first use.

In `cmd.exe` all four commands ran as typed. In PowerShell, plain `npm` and `npx` fail here because the `.ps1` shims are blocked by the execution policy; `npm.cmd` and `npx.cmd` work instead.

## Readiness checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | | |
| 2. The terminal | Passed | `node v24.21.0`, `npm 11.19.0`, `git 2.55.0.windows.5`, `wrangler 4.170.0`. Set `$env:STOCKROOM_ENV = "dev"` and `echo` printed `dev`; a new window printed nothing, because a variable belongs to one process and is inherited only by what that process starts, while the new terminal was started by Windows. |
| 3. Reading TypeScript | | |
| 4. HTTP, JSON and APIs | Passed | `curl.exe -i https://api.github.com/repos/panaversity/learn-mcp` returned `HTTP/1.1 200 OK`, `Content-Type: application/json; charset=utf-8`, and `"default_branch": "main"`. A repo that doesn't exist would answer `404`. |
| 5. SQL basics | | |
| 6. Keeping secrets safe | Not yet | Read the `.dev.vars`, `.dev.vars.*` and `!.dev.vars.example` lines in `.gitignore`. Answered `.env` for local and "environment variables" for production; the mechanism is `.dev.vars` locally and `wrangler secret put` in production. Rotate-first on a leaked key was correct. |
| 7. Working with Claude in a Claude project | | |
