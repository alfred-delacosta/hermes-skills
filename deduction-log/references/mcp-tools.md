# Deduction Log MCP Tools Reference

Verified against `alfred-delacosta/my-deductions` on `main` (commit `6f17412`, which includes PR #46 formatted dollar strings; the input schemas are unchanged since `6b184f3`).

## Transport and Auth

- Endpoint: `POST http://<host>:3001/mcp` (stateless Streamable HTTP, JSON response enabled; SSE `text/event-stream` also parsed by the helper).
- Required headers on `/mcp`:
  - `Authorization: Bearer <token>`
  - `Content-Type: application/json`
  - `Accept: application/json, text/event-stream`
- Health check: `GET http://<host>:3001/health` returns HTTP 200 `{"ok":true}` with no bearer token required.
- Stateless behavior: the server creates a fresh transport and MCP server instance per HTTP request, so `tools/call` works directly without a separate `initialize` call.

## Receipt Upload Rules

- Allowed formats: JPEG (`.jpg`, `.jpeg`, `image/jpeg`), PNG (`.png`, `image/png`), WebP (`.webp`, `image/webp`), and PDF (`.pdf`, `application/pdf`).
- Rejected formats: HEIC/HEIF, SVG, ZIP, and any file whose extension or `receiptMimeType` does not match its magic bytes.
- Size cap: `MAX_UPLOAD_MB` on the server (default 15 MB).
- Atomic failure: a failed `deductions_create_entry` writes no entry row, no document row, and no vault file.

## Tool 1: `deductions_list_categories`

Helper command: `node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-categories [--include-inactive]`

- Optional input: `includeInactive` (boolean, default false).
- Returns array of objects with fields:
  - `id`, `key`, `label`, `groupLabel`, `reportGroup`
  - `receiptRequired` (boolean)
  - `hsaFieldEnabled` (boolean)
  - `isSensitive` (boolean)
  - `active` (boolean)

## Tool 2: `deductions_list_members`

Helper command: `node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-members`

- Inputs: none (`{}`).
- Returns array of objects: `id`, `label`, `isDefault` (boolean). Omit `memberId` on create to use the default member.

## Tool 3: `deductions_create_entry`

Helper command:
`node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" create-entry --file <path> --json '<json>'`
(or `--json-file <path>`, or individual flags such as `--entry-date`, `--payee-name`, `--category-id`, `--amount-dollars`, `--amount-cents`, `--member-id`, `--payment-method`, `--funding-source`, `--status`, `--notes`, `--tax-year`, `--payee-ein`, `--kind`, `--hsa-eligibility`).

Required fields:
- `receiptBase64` (populated automatically by `--file`)
- `receiptFilename` (populated automatically by `--file`, optional `--filename` override)
- `entryDate`: string in `YYYY-MM-DD` format
- `payeeName`: non-empty string
- `categoryId`: valid category ID from `deductions_list_categories`
- Exactly one of:
  - `amountCents`: non-negative integer (for example `4500` for $45.00)
  - `amountDollars`: string or number (for example `"45.00"` or `45`)

Optional fields:
- `receiptMimeType`: inferred automatically from magic bytes by `--file`
- `receiptKind`: `receipt` (default) | `acknowledgement` | `eob` | `statement` | `other`
- `taxYear`: integer (2000 to 2100); defaults to year derived from `entryDate`
- `memberId`: valid member ID from `deductions_list_members`
- `paymentMethod`: `cash` | `card` | `check` | `ach` | `other` | `""`
- `fundingSource`: `personal` | `hsa` | `fsa` | `insurance` | `employer` | `other` | `""`
- `reimbursedCents`: non-negative integer
- `reimbursedBy`: string
- `reimbursedOn`: string (`YYYY-MM-DD`)
- `hsaEligibility`: `eligible` | `not_eligible` | `unsure` | `null` (never auto-decide; omit unless the user explicitly chooses)
- `status`: `draft` | `needs_review` | `complete` (default `complete`)
- `payeeEin`: string
- `details`: JSON object
- `notes`: string

## Tool 4: `deductions_attach_receipt`

Helper command:
`node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" attach-receipt --entry-id <id> --file <path> [--kind <kind>]`

Required fields:
- `entryId`: existing entry ID
- `receiptBase64` (populated automatically by `--file`)
- `receiptFilename` (populated automatically by `--file`)

Optional fields:
- `receiptMimeType`: inferred automatically from magic bytes by `--file`
- `kind`: `receipt` (default) | `acknowledgement` | `eob` | `statement` | `other`

## Tool 5: `deductions_list_entries`

Helper command:
`node "${HERMES_SKILL_DIR}/scripts/deductions_mcp.mjs" list-entries [filter flags]`

Read-only tool. All inputs are optional:

| Server input | Type | Helper flag | Notes |
| --- | --- | --- | --- |
| `taxYear` | integer | `--tax-year <yyyy>` | Filters by tax year. |
| `categoryId` | string | `--category-id <id>` | Category ID from `deductions_list_categories`. |
| `status` | `draft` \| `needs_review` \| `complete` | `--status <value>` | |
| `hsaEligibility` | `eligible` \| `not_eligible` \| `unsure` \| `not_set` \| `null` | `--hsa-eligibility <value>` | `not_set` and `null` match entries with no HSA eligibility recorded. Read filter only. |
| `missingReceipt` | boolean | `--missing-receipt [true\|false]` | True means the category requires a receipt and the entry has no live documents. |
| `needsReview` | boolean | `--needs-review [true\|false]` | True means draft or needs_review, or HSA-funded or HSA group with eligibility unsure or not set. |
| `amountMinCents` | integer | `--amount-min-cents <n>` | Applied to net cents (amount minus reimbursed). |
| `amountMaxCents` | integer | `--amount-max-cents <n>` | Applied to net cents (amount minus reimbursed). |
| `dateFrom` | string | `--date-from <YYYY-MM-DD>` | Inclusive. |
| `dateTo` | string | `--date-to <YYYY-MM-DD>` | Inclusive. |
| `payeeQuery` | string | `--payee <text>` (alias `--payee-query`) | Case-insensitive payee name match. The server only applies it when `taxYear` is set; otherwise it returns no entries. |
| `memberId` | string | `--member-id <id>` | Applied after the query. |
| `limit` | integer 1 to 200 | `--limit <n>` | Default 50, maximum 200. No offset or page parameter exists. |

Server behavior: results are ordered by `entry_date` descending, then `created_at` descending, and cut to `limit`. `missingReceipt` and `needsReview` only filter when true.

Response: an array of entries. Each entry has `id`, `householdId`, `memberId`, `entryDate`, `taxYear`, `amountCents`, `reimbursedCents`, `netCents`, `payeeName`, `payeeKey`, `payeeEin`, `categoryId`, `categoryLabel`, `paymentMethod`, `fundingSource`, `reimbursedBy`, `reimbursedOn`, `hsaEligibility`, `status`, `details`, `notes`, `receiptCount`, `categoryHsaFieldEnabled`, `categoryHsaNote`, `categoryIsSensitive`, `categoryReceiptRequired`, `categoryFieldSchema`, `createdAt`, `updatedAt`.

Dollar formatting:
- On `main` at `6f17412` (PR #46), `deductions_list_entries` returns `amountFormatted`, `reimbursedFormatted`, and `netFormatted` beside the cent fields, for example `"$45.00"`, `"$0.00"`, and `"-$12.50"`, with no thousands separators.
- On older servers (`main` at `6b184f3` and earlier), entries carry only the integer cent fields.
- The helper shows `amount`, `reimbursed`, and `net` dollar strings. It uses the server's `<base>Formatted` string when present and non-empty (or a string `<base>Dollars` field), and otherwise formats `<base>Cents` itself in the same style. It keeps the original cent fields and any server formatted fields.

Helper output:
```json
{
  "ok": true,
  "tool": "deductions_list_entries",
  "filters": { "taxYear": 2026 },
  "count": 1,
  "limit": 50,
  "dollarAmounts": "formatted locally from *Cents fields",
  "entries": [
    { "id": "<entry-id>", "entryDate": "2026-03-24", "payeeName": "Example Clinic", "amount": "$42.50", "reimbursed": "$0.00", "net": "$42.50", "amountCents": 4250, "status": "complete" }
  ]
}
```
When the returned count reaches the limit, `notes` says more entries may exist.

Helper validation (exit 2, no server call): non-integer numbers, `limit` outside 1 to 200, booleans other than true or false, unknown status or HSA filter values, dates not in `YYYY-MM-DD` or not real calendar dates, a minimum above the maximum, a start date after the end date, and unknown options.
