---
name: deduction-log
description: Log receipts, attach receipt files, and list logged deductions with filters on the self-hosted Deduction Log MCP server without pasting base64 through chat context
version: 1.1.0
metadata:
  hermes:
    tags: [deduction-log, receipts, finance, mcp, windows]
    requires_toolsets: [terminal]
---

# Deduction Log Receipt Upload

Logs a deduction entry with a receipt file, attaches a receipt file to an existing entry, or lists logged deductions with filters, by calling the self-hosted Deduction Log Streamable HTTP MCP server through a local Node helper script.

## When to Use

- The user attaches a receipt image (JPEG, PNG, WebP) or PDF in Hermes chat and asks to log a deduction or record an expense.
- The user attaches a receipt file and asks to attach it to an existing Deduction Log entry by entry ID.
- The user asks to see, list, find, or total logged deductions or entries, for example by tax year, category, status, payee, date range, or missing receipts.
- The user runs `/deduction-log`.

## Required Environment Variables

The helper reads two environment variables and never hardcodes or prints them:

- `DEDUCTIONS_MCP_URL`: server URL such as `http://<deduction-log-lan-ip>:3001/mcp` (or base URL `http://<host>:3001`).
- `DEDUCTIONS_MCP_TOKEN`: bearer token matching `MCP_AUTH_TOKEN` on the Deduction Log server (not needed for `health`).

If either variable is missing, stop and tell the user to set it before retrying. Never ask the user to paste the token into chat, and never print or log the token.

## Rules

1. **Never paste base64 into context.** Always pass `--file <path>` to `scripts/deductions_mcp.mjs`. The helper reads the file, validates it, base64-encodes it out of band, and posts to the MCP server.
2. **Reject HEIC/HEIF before upload.** Deduction Log only accepts JPEG, PNG, WebP, and PDF. If the attached file is `.heic` or `.heif` (or the helper reports HEIC), remind the user to convert it to JPEG first and retry.
3. **Never guess category or member IDs.** Run `list-categories` and `list-members` first and pick real IDs from the returned list.
4. **Never auto-decide `hsaEligibility`.** The user decides HSA eligibility per purchase. If the chosen category has `hsaFieldEnabled: true` or the receipt looks medical or HSA-related, ask the user with `clarify` (options: `eligible`, `not_eligible`, `unsure`, or omit). If the user did not specify it, omit `hsaEligibility`.
5. **Never invent receipt fields.** Read date, payee, and amount from the attached image or PDF. If any required field (`entryDate`, `payeeName`, amount, or category) is missing or unreadable, ask the user before creating the entry.
6. **Verify before claiming.** Only report an entry or attachment as saved when the helper exits 0 and returns the created entry or document ID.

## Workflow: Create an Entry with a Receipt

1. **Check the attachment path and format.**
   - Confirm you have the local path to the attached file.
   - If the extension is `.heic` or `.heif`, stop and tell the user to convert it to JPEG first.
2. **Check server health if unsure it is reachable:**
   ```bash
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" health
   ```
3. **Fetch real categories and household members:**
   ```bash
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-categories
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-members
   ```
4. **Extract and verify fields from the receipt:**
   - Required: `entryDate` (`YYYY-MM-DD`), `payeeName`, `categoryId` (from `list-categories`), and exactly one of `amountDollars` or `amountCents`.
   - Optional: `memberId` (omit to use the default member), `paymentMethod`, `fundingSource`, `receiptKind` (default `receipt`), `status` (default `complete`), `notes`, `taxYear`, `payeeEin`, `reimbursedCents`, `reimbursedBy`, `reimbursedOn`, `details`.
   - Check `hsaEligibility` against Rule 4: never infer it.
   - See `references/mcp-tools.md` for exact allowed enum values and field names.
5. **Create the entry out of band:**
   ```bash
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" create-entry \
     --file "<path-to-receipt>" \
     --json '{"entryDate":"2026-03-24","payeeName":"Example Clinic","categoryId":"<real-id>","amountDollars":"45.00"}'
   ```
   On Windows Git Bash, forward slashes work cleanly in `--file` and `--json-file`. For complex notes or details, write a small temp JSON file and pass `--json-file <path>`, then delete the temp file.
6. **Report the result concisely:** entry ID, document ID, date, payee, amount, category label, and status returned by the server.

## Workflow: Attach a Receipt to an Existing Entry

1. Confirm the target `entryId` and local receipt file path (reject `.heic`/`.heif` first).
2. Run:
   ```bash
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" attach-receipt \
     --entry-id "<entry-id>" \
     --file "<path-to-receipt>" \
     --kind receipt
   ```
   Optional `--kind`: `receipt` (default), `acknowledgement`, `eob`, `statement`, or `other`.
3. Report the returned `entryId`, `documentId`, filename, content type, and byte size.

## Workflow: List Logged Deductions

1. Run `list-entries` with only the filters the user asked for:
   ```bash
   node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-entries --tax-year 2026 --status needs_review
   ```
   Filter flags (all optional, combine freely):
   - `--tax-year <yyyy>`, `--category-id <id>` (real ID from `list-categories`), `--member-id <id>` (real ID from `list-members`)
   - `--status draft|needs_review|complete`
   - `--hsa-eligibility eligible|not_eligible|unsure|not_set|null` (a read filter only; `not_set` and `null` both mean not recorded)
   - `--missing-receipt` and `--needs-review` (bare flag means true; add `false` to turn off)
   - `--amount-min-cents <n>` and `--amount-max-cents <n>` (integer cents, applied to the net amount after reimbursements)
   - `--date-from <YYYY-MM-DD>` and `--date-to <YYYY-MM-DD>`
   - `--payee <text>` (case-insensitive payee name match; the server only applies it together with `--tax-year`)
   - `--limit <1-200>` (server default 50)
2. Read the JSON output: `count`, the `filters` sent, `dollarAmounts` (says whether dollars came from the server or were formatted locally), optional `notes`, and `entries`. Each entry has `id`, `entryDate`, `taxYear`, `payeeName`, `categoryLabel`, `amount`, `reimbursed`, `net` (dollar strings such as `$42.50` or `-$12.50`), the matching `*Cents` integers, `status`, `hsaEligibility`, `receiptCount`, and `notes`.
3. Report results concisely: count, then one line per entry with date, payee, amount, category, and status. If `notes` says the limit was reached, say more entries may exist and offer to narrow the filters or raise `--limit`. Use `id` when the user wants to attach a receipt to an entry.
4. Listing never changes data. Do not treat a listed `hsaEligibility` of `null` or `unsure` as a decision, and never change it unless the user asks.

## Troubleshooting

- **HTTP 401 Unauthorized**: `DEDUCTIONS_MCP_TOKEN` does not match `MCP_AUTH_TOKEN` on the server.
- **HTTP 413 Payload Too Large**: receipt exceeds the server's `MAX_UPLOAD_MB` limit (default 15 MB).
- **Connection refused or timeout**: check that `npm run mcp` is running on the Deduction Log host, `MCP_HOST` binds the LAN interface, and the firewall allows Hermes's LAN IP.
- **Extension or MIME mismatch**: the file bytes must match the filename extension (for example, a PNG renamed to `.jpg` is rejected).
