# Sources and Verification Status

## Verified Directly from `alfred-delacosta/my-deductions`

Checked on branch `main` at commit `6b184f3f96df56b4d0bf7ec3c8a2eaa0b7c23101` (PR #45, "Add a Streamable HTTP MCP server for Deduction Log"). For skill v1.1.0, `deductions_list_entries` was rechecked on `main` at `6f17412faeddad4a3c66597c6a0e3f02b77b720f`:

- `docs/MCP-SERVER.md`: endpoint, bearer auth, `GET /health`, Hermes attachment pattern, tool list, receipt types, 15 MB default cap, LAN guidance.
- `mcp/http-server.mjs`: stateless `StreamableHTTPServerTransport` (`sessionIdGenerator: undefined`, `enableJsonResponse: true`), HTTP 200 `{"ok":true}` on `GET /health`, HTTP 401 on bad/missing bearer token, HTTP 413 on payload too large.
- `mcp/auth.mjs`: `Authorization: Bearer <token>` constant-time SHA-256 comparison, `WWW-Authenticate: Bearer` on 401.
- `mcp/receipts.mjs`: strict base64 decoding, magic-byte sniffing, HEIC rejection, filename extension and MIME match enforcement, `amountCents` vs `amountDollars` mutual exclusion, date validation, `hsaEligibility` never inferred.
- `mcp/errors.mjs`: `isError: true` tool result format and secret-key stripping.
- `mcp/tools/read.mjs`: `deductions_list_categories` and `deductions_list_members` schemas and output fields; `deductions_list_entries` input schema, limit default 50 and max 200, and the payee search rule (rechecked for skill v1.1.0).
- `lib/services/entries.mjs`: `listEntries` filter behavior (net cents for amount range, payee search returns nothing without a tax year) and `mapEntry` output fields (only `amountCents`, `reimbursedCents`, `netCents` from `mapEntry`; dollar strings are added later by the read tool).
- `mcp/tools/write.mjs`: `deductions_create_entry` and `deductions_attach_receipt` schemas, enums, and defaults.

## Dollar String Fields

- `main` at commit `6f17412faeddad4a3c66597c6a0e3f02b77b720f` (merge of PR #46, "Add formatted dollar strings to MCP read tool amounts", merged 2026-12-18 11:00 AM ET), from branch `cursor/mcp-formatted-dollar-strings-20fe`: adds `amountFormatted`, `reimbursedFormatted`, and `netFormatted` to `deductions_list_entries`. The helper uses those strings when present and formats cents itself when absent.

## Hermes Agent Format

- Skill directory on Windows: `%LOCALAPPDATA%\hermes\skills\<category>\<name>\` (matched to existing installed Hermes skills `crawl4ai-crawl`, `playwright-chrome`, and `link-to-obsidian`).
- `${HERMES_SKILL_DIR}` expansion and `clarify` tool: matched to existing verified Hermes skills in this workspace.
- Not verified in this build: live execution inside Hermes Agent on Windows, Git Bash path quoting inside Windows Hermes, and live uploads or list-entries calls against the LAN Deduction Log server.
