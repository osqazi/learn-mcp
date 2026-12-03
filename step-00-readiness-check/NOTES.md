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
| 1. Git and GitHub | Passed | Forked and cloned with GitHub Desktop; read the diff, committed the notes, and tagged that commit `step-00-done`; both the commit and the tag are visible on the fork's GitHub page. |
| 2. The terminal | Passed | `node v24.21.0`, `npm 11.19.0`, `git 2.55.0.windows.5`, `wrangler 4.170.0`. Set `$env:STOCKROOM_ENV = "dev"` and `echo` printed `dev`; a new window printed nothing, because a variable belongs to one process and is inherited only by what that process starts, while the new terminal was started by Windows. |
| 3. Reading TypeScript | Passed | Read `checkStock`. `2.5` fails `int()`, so it returns `{ ok: false, message: "sku and a positive whole quantity are required" }` and never calls `fetch`. `fetch` returns a Promise, so `await` waits for the Response; `res.json()` likewise. With `quantity: 3` and `onHand: 10` it returns `{ ok: true, message: "10 on hand" }`; with a 500 it returns `{ ok: false, message: "Stock service answered 500" }`. Nothing is thrown: recoverable problems come back as values. |
| 4. HTTP, JSON and APIs | Passed | `curl.exe -i https://api.github.com/repos/panaversity/learn-mcp` returned `HTTP/1.1 200 OK`, `Content-Type: application/json; charset=utf-8`, and `"default_branch": "main"`. A repo that doesn't exist would answer `404`. |
| 5. SQL basics | Passed | Predicted one row with `Karachi Foods | 500`. The `WHERE` clause removes the 50 before `GROUP BY`, so Lahore Traders drops out; Karachi Foods' 300 and 200 are summed. |
| 6. Keeping secrets safe | Passed | Read the `.dev.vars`, `.dev.vars.*` and `!.dev.vars.example` lines in `.gitignore`. Local values come from `.dev.vars`; production uses `wrangler secret put NEON_URL`, with the value held as a Cloudflare secret; `.dev.vars.example` is what gets committed. Passed on a retake. |
| 7. Working with Claude in a Claude project | Passed | Run in OpenCode with this session's working directory as the cloned fork, per permission to use OpenCode in place of the Claude app. The `build-mcp-server` skill was started and, asked which model fits a server Claude and ChatGPT reach over the internet, answered remote streamable HTTP on Cloudflare Workers: one hosted URL, no per-user install, central upgrades, and OAuth handled by the server; no files were edited to answer. Asked what the agent can reach, it listed shell commands and file access inside `D:\learn-mcp`, read-only git, and no Cloudflare, Neon or GitHub credentials. All commits and the tag were made by hand in GitHub Desktop. |

## Reflection

- **What I learned:** an environment variable belongs to one process and dies with it, a Worker reads `NEON_URL` from `.dev.vars` locally but from `wrangler secret put` once deployed, and well-written tool code returns `{ ok: false, message }` rather than throwing so the model can recover and try something else.
- **What was hard and how I got past it:** reading `checkStock`. I assumed it failed because `url` was empty and that a 404 threw an error. Tracing the function move by move showed that `2.5` fails the schema before any request is made, and that every failure comes back as a returned value. Separately, I put `step-00-done` on the wrong commit and had to delete it in both places and recreate it on the right one.
- **What I will learn next on my own:** how a minimal MCP server is built and deployed to Cloudflare Workers in Step 01, and how tools, resources and prompts differ once I use them in my own server.
