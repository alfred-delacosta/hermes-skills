#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const DEFAULT_MAX_UPLOAD_MB = 15;
const DEFAULT_TIMEOUT_MS = 60000;
const SUPPORTED_MSG = "Supported formats: JPEG, PNG, WebP, and PDF.";

const DOCUMENT_KINDS = new Set(["receipt", "acknowledgement", "eob", "statement", "other"]);
const PAYMENT_METHODS = new Set(["cash", "card", "check", "ach", "other", ""]);
const FUNDING_SOURCES = new Set(["personal", "hsa", "fsa", "insurance", "employer", "other", ""]);
const ENTRY_STATUSES = new Set(["draft", "needs_review", "complete"]);
const HSA_VALUES = new Set(["eligible", "not_eligible", "unsure"]);
const HSA_FILTER_VALUES = new Set(["eligible", "not_eligible", "unsure", "not_set", "null"]);
const BOOLEAN_FLAGS = new Set(["missing-receipt", "needs-review"]);
const LIST_ENTRIES_FLAGS = new Set([
  "tax-year", "category-id", "status", "hsa-eligibility", "missing-receipt", "needs-review",
  "amount-min-cents", "amount-max-cents", "date-from", "date-to", "payee", "payee-query",
  "member-id", "limit", "help",
]);

const HEIC_BRANDS = new Set([
  "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1",
]);

const KIND_TO_MIME = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

const EXT_TO_KIND = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
  ".pdf": "pdf",
  ".heic": "heic",
  ".heif": "heic",
};

class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

function redactSecrets(text, secrets) {
  let out = String(text || "");
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join("[REDACTED]");
    }
  }
  return out;
}

function normalizeEndpoints(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new CliError(
      "DEDUCTIONS_MCP_URL is not set. Set it to your Deduction Log MCP URL (for example http://<deduction-log-lan-ip>:3001/mcp).",
      2,
    );
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CliError(`DEDUCTIONS_MCP_URL is not a valid URL: ${trimmed}`, 2);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CliError("DEDUCTIONS_MCP_URL must use http:// or https://.", 2);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const mcpPath = cleanPath === "" ? "/mcp" : cleanPath;
  const mcpUrl = `${parsed.origin}${mcpPath}`;
  const healthUrl = `${parsed.origin}/health`;
  return { mcpUrl, healthUrl };
}

function requireToken() {
  const token = String(process.env.DEDUCTIONS_MCP_TOKEN || "").trim();
  if (!token) {
    throw new CliError(
      "DEDUCTIONS_MCP_TOKEN is not set. Set it to match MCP_AUTH_TOKEN on your Deduction Log server.",
      2,
    );
  }
  return token;
}

function getTimeoutMs() {
  const raw = process.env.DEDUCTIONS_TIMEOUT_MS;
  if (!raw) return DEFAULT_TIMEOUT_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1000 ? n : DEFAULT_TIMEOUT_MS;
}

function getMaxUploadMb() {
  const raw = process.env.DEDUCTIONS_MAX_UPLOAD_MB;
  if (!raw) return DEFAULT_MAX_UPLOAD_MB;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_UPLOAD_MB;
}

function sniffMagic(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "pdf";
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const major = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (HEIC_BRANDS.has(major)) return "heic";
    const limit = Math.min(buf.length, 64);
    for (let i = 16; i + 4 <= limit; i += 4) {
      const brand = buf.subarray(i, i + 4).toString("ascii").toLowerCase();
      if (HEIC_BRANDS.has(brand)) return "heic";
    }
  }
  return "unknown";
}

function kindForMime(mime) {
  const base = String(mime || "").split(";")[0].trim().toLowerCase();
  if (!base) return "";
  if (base === "image/jpeg" || base === "image/jpg" || base === "image/pjpeg") return "jpeg";
  if (base === "image/png") return "png";
  if (base === "image/webp") return "webp";
  if (base === "application/pdf") return "pdf";
  if (base === "image/heic" || base === "image/heif") return "heic";
  return "other";
}

function readAndValidateReceipt(filePath, overrideFilename, overrideMime) {
  if (!filePath || !String(filePath).trim()) {
    throw new CliError("--file <path> is required.", 2);
  }
  const resolved = path.resolve(String(filePath));
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new CliError(`Receipt file not found: ${filePath}`, 2);
  }
  if (!stat.isFile()) {
    throw new CliError(`Receipt path is not a regular file: ${filePath}`, 2);
  }
  if (stat.size === 0) {
    throw new CliError("Receipt file is empty.", 2);
  }
  const maxMb = getMaxUploadMb();
  const maxBytes = maxMb * 1024 * 1024;
  if (stat.size > maxBytes) {
    throw new CliError(
      `Receipt file (${(stat.size / (1024 * 1024)).toFixed(2)} MB) exceeds the ${maxMb} MB upload limit.`,
      2,
    );
  }

  const filename = path.basename(
    String(overrideFilename || path.basename(resolved)).trim().replace(/\\/g, "/"),
  );
  if (!filename || filename === "." || filename === "..") {
    throw new CliError("Receipt filename is invalid.", 2);
  }

  const ext = path.extname(filename).toLowerCase();
  if (ext === ".heic" || ext === ".heif") {
    throw new CliError(
      `HEIC/HEIF files are rejected by Deduction Log. Convert "${filename}" to JPEG first and retry. ${SUPPORTED_MSG}`,
      2,
    );
  }

  let bytes;
  try {
    bytes = fs.readFileSync(resolved);
  } catch (err) {
    throw new CliError(`Could not read receipt file: ${err instanceof Error ? err.message : String(err)}`, 2);
  }

  const sniffed = sniffMagic(bytes);
  if (sniffed === "heic") {
    throw new CliError(
      `HEIC/HEIF file detected by magic bytes. Deduction Log rejects HEIC. Convert "${filename}" to JPEG first and retry. ${SUPPORTED_MSG}`,
      2,
    );
  }
  if (!(sniffed in KIND_TO_MIME)) {
    throw new CliError(`Unsupported receipt file type. ${SUPPORTED_MSG}`, 2);
  }

  const extKind = EXT_TO_KIND[ext];
  if (extKind && extKind !== sniffed) {
    throw new CliError(
      `Receipt filename extension "${ext}" does not match file contents (${sniffed}). ${SUPPORTED_MSG}`,
      2,
    );
  }
  if (!extKind) {
    throw new CliError(
      `Receipt filename extension "${ext || "(none)"}" is not supported. ${SUPPORTED_MSG}`,
      2,
    );
  }

  const inferredMime = KIND_TO_MIME[sniffed];
  if (overrideMime && String(overrideMime).trim()) {
    const declaredKind = kindForMime(overrideMime);
    if (declaredKind === "heic") {
      throw new CliError(
        `HEIC/HEIF MIME type is rejected by Deduction Log. Convert to JPEG first and retry. ${SUPPORTED_MSG}`,
        2,
      );
    }
    if (declaredKind !== sniffed) {
      throw new CliError(
        `receiptMimeType "${overrideMime}" does not match file contents (${inferredMime}). ${SUPPORTED_MSG}`,
        2,
      );
    }
  }

  return {
    receiptBase64: bytes.toString("base64"),
    receiptFilename: filename,
    receiptMimeType: overrideMime ? String(overrideMime).trim() : inferredMime,
    byteSize: bytes.length,
  };
}

function parseSseMessages(rawText) {
  const messages = [];
  const blocks = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n\n");
  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined) continue;
    try {
      messages.push(JSON.parse(joined));
    } catch {
      // Ignore non-JSON SSE control frames
    }
  }
  return messages;
}

function extractRpcResponse(messages, requestId) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const exact = messages.find((m) => m && typeof m === "object" && m.id === requestId);
  if (exact) return exact;
  return messages.find((m) => m && typeof m === "object" && ("result" in m || "error" in m)) || messages[0];
}

function parseMcpToolResult(rpc) {
  if (!rpc || typeof rpc !== "object") {
    throw new CliError("MCP server returned an empty or invalid JSON-RPC response.");
  }
  if (rpc.error) {
    const code = rpc.error.code !== undefined ? ` (${rpc.error.code})` : "";
    const msg = rpc.error.message || "JSON-RPC error";
    throw new CliError(`MCP JSON-RPC error${code}: ${msg}`);
  }
  const result = rpc.result;
  if (!result || typeof result !== "object") {
    return result;
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n")
    .trim();

  if (result.isError === true) {
    throw new CliError(text || "MCP tool returned an error.");
  }
  if (!text) return result;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callMcpTool(mcpUrl, token, toolName, args) {
  const requestId = 1;
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: requestId,
    method: "tools/call",
    params: {
      name: toolName,
      arguments: args || {},
    },
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs());
  let res;
  try {
    res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body,
      signal: controller.signal,
    });
  } catch (err) {
    const reason = err && err.name === "AbortError"
      ? `Request timed out after ${getTimeoutMs()} ms`
      : (err instanceof Error ? err.message : String(err));
    throw new CliError(`Failed to reach Deduction Log MCP server at ${mcpUrl}: ${reason}`);
  } finally {
    clearTimeout(timer);
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const rawText = await res.text();

  if (res.status === 401) {
    throw new CliError(
      "Unauthorized (HTTP 401): check that DEDUCTIONS_MCP_TOKEN matches MCP_AUTH_TOKEN on the server.",
    );
  }
  if (res.status === 413) {
    throw new CliError(
      "Payload Too Large (HTTP 413): receipt exceeds the Deduction Log server upload limit.",
    );
  }
  if (!res.ok) {
    let detail = rawText.slice(0, 300).trim();
    try {
      const parsedErr = JSON.parse(rawText);
      if (parsedErr && parsedErr.error) {
        detail = typeof parsedErr.error === "string"
          ? parsedErr.error
          : (parsedErr.error.message || JSON.stringify(parsedErr.error));
      }
    } catch {
      // Keep raw slice
    }
    throw new CliError(`MCP server returned HTTP ${res.status}: ${detail || res.statusText}`);
  }

  let rpc;
  if (contentType.includes("text/event-stream")) {
    const messages = parseSseMessages(rawText);
    rpc = extractRpcResponse(messages, requestId);
    if (!rpc) {
      throw new CliError("MCP server returned an SSE stream with no JSON-RPC message.");
    }
  } else {
    try {
      const parsed = JSON.parse(rawText);
      rpc = Array.isArray(parsed) ? extractRpcResponse(parsed, requestId) : parsed;
    } catch {
      throw new CliError("MCP server returned a non-JSON response.");
    }
  }

  return parseMcpToolResult(rpc);
}

async function runHealth(healthUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs());
  let res;
  try {
    res = await fetch(healthUrl, { method: "GET", signal: controller.signal });
  } catch (err) {
    const reason = err && err.name === "AbortError"
      ? `Request timed out after ${getTimeoutMs()} ms`
      : (err instanceof Error ? err.message : String(err));
    throw new CliError(`Failed to reach Deduction Log health endpoint at ${healthUrl}: ${reason}`);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Keep text
  }
  if (!res.ok) {
    throw new CliError(`Health check failed with HTTP ${res.status} at ${healthUrl}.`);
  }
  return { ok: true, status: res.status, url: healthUrl, body };
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      throw new CliError(`Unexpected positional argument: ${arg}`, 2);
    }
    const key = arg.slice(2);
    if (key === "token" || key === "auth-token") {
      throw new CliError(
        "Do not pass tokens on the command line. Set the DEDUCTIONS_MCP_TOKEN environment variable instead.",
        2,
      );
    }
    if (key === "include-inactive" || key === "help") {
      flags[key] = true;
      continue;
    }
    if (BOOLEAN_FLAGS.has(key)) {
      // Accept a bare --flag (true) or --flag true|false.
      const next = argv[i + 1];
      if (next !== undefined && /^(true|false)$/i.test(next)) {
        flags[key] = next.toLowerCase() === "true";
        i += 1;
      } else if (next !== undefined && !next.startsWith("--")) {
        throw new CliError("--" + key + " accepts true or false, got " + JSON.stringify(next) + ".", 2);
      } else {
        flags[key] = true;
      }
      continue;
    }
    if (i + 1 >= argv.length) {
      throw new CliError(`Missing value for --${key}`, 2);
    }
    flags[key] = argv[i + 1];
    i += 1;
  }
  return flags;
}

function loadEntryPayload(flags) {
  let payload = {};
  if (flags["json-file"] && flags.json) {
    throw new CliError("Provide either --json or --json-file, not both.", 2);
  }
  if (flags["json-file"]) {
    const resolved = path.resolve(flags["json-file"]);
    let raw;
    try {
      raw = fs.readFileSync(resolved, "utf8");
    } catch {
      throw new CliError(`Could not read --json-file: ${flags["json-file"]}`, 2);
    }
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new CliError("Invalid JSON in --json-file.", 2);
    }
  } else if (flags.json) {
    try {
      payload = JSON.parse(flags.json);
    } catch {
      throw new CliError("Invalid JSON in --json.", 2);
    }
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new CliError("Entry payload must be a JSON object.", 2);
  }

  const out = { ...payload };
  if (flags["entry-date"] !== undefined) out.entryDate = flags["entry-date"];
  if (flags["payee-name"] !== undefined) out.payeeName = flags["payee-name"];
  if (flags["category-id"] !== undefined) out.categoryId = flags["category-id"];
  if (flags["amount-dollars"] !== undefined) out.amountDollars = flags["amount-dollars"];
  if (flags["amount-cents"] !== undefined) {
    const n = Number(flags["amount-cents"]);
    if (!Number.isInteger(n) || n < 0) {
      throw new CliError("--amount-cents must be a non-negative integer.", 2);
    }
    out.amountCents = n;
  }
  if (flags["member-id"] !== undefined) out.memberId = flags["member-id"];
  if (flags["payment-method"] !== undefined) out.paymentMethod = flags["payment-method"];
  if (flags["funding-source"] !== undefined) out.fundingSource = flags["funding-source"];
  if (flags.status !== undefined) out.status = flags.status;
  if (flags.notes !== undefined) out.notes = flags.notes;
  if (flags["payee-ein"] !== undefined) out.payeeEin = flags["payee-ein"];
  if (flags["tax-year"] !== undefined) {
    const yr = Number(flags["tax-year"]);
    if (!Number.isInteger(yr)) throw new CliError("--tax-year must be an integer.", 2);
    out.taxYear = yr;
  }
  if (flags.kind !== undefined) out.receiptKind = flags.kind;
  if (flags["hsa-eligibility"] !== undefined) {
    out.hsaEligibility = flags["hsa-eligibility"] === "null" ? null : flags["hsa-eligibility"];
  }

  return out;
}

function validateCreateEntryPayload(out) {
  if (!out.entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(out.entryDate).trim())) {
    throw new CliError("entryDate is required in YYYY-MM-DD format.", 2);
  }
  if (!out.payeeName || !String(out.payeeName).trim()) {
    throw new CliError("payeeName is required.", 2);
  }
  if (!out.categoryId || !String(out.categoryId).trim()) {
    throw new CliError("categoryId is required. Run list-categories first to get a valid ID.", 2);
  }

  const hasCents = out.amountCents !== undefined;
  const hasDollars = out.amountDollars !== undefined && String(out.amountDollars).trim() !== "";
  if (hasCents === hasDollars) {
    throw new CliError("Provide exactly one of amountCents or amountDollars.", 2);
  }
  if (hasCents && (!Number.isInteger(out.amountCents) || out.amountCents < 0)) {
    throw new CliError("amountCents must be a non-negative integer.", 2);
  }
  if (out.receiptKind !== undefined && !DOCUMENT_KINDS.has(out.receiptKind)) {
    throw new CliError(
      "Invalid receiptKind. Use receipt, acknowledgement, eob, statement, or other.",
      2,
    );
  }
  if (out.paymentMethod !== undefined && !PAYMENT_METHODS.has(out.paymentMethod)) {
    throw new CliError("Invalid paymentMethod. Use cash, card, check, ach, other, or empty string.", 2);
  }
  if (out.fundingSource !== undefined && !FUNDING_SOURCES.has(out.fundingSource)) {
    throw new CliError(
      "Invalid fundingSource. Use personal, hsa, fsa, insurance, employer, other, or empty string.",
      2,
    );
  }
  if (out.status !== undefined && !ENTRY_STATUSES.has(out.status)) {
    throw new CliError("Invalid status. Use draft, needs_review, or complete.", 2);
  }
  if (
    Object.prototype.hasOwnProperty.call(out, "hsaEligibility") &&
    out.hsaEligibility !== null &&
    !HSA_VALUES.has(out.hsaEligibility)
  ) {
    throw new CliError("Invalid hsaEligibility. Use eligible, not_eligible, unsure, or null.", 2);
  }
}

function parseIntFlag(flags, key, opts = {}) {
  const raw = String(flags[key]).trim();
  if (!/^-?\d+$/.test(raw)) {
    throw new CliError("--" + key + " must be an integer, got " + JSON.stringify(String(flags[key])) + ".", 2);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new CliError("--" + key + " is out of range.", 2);
  }
  if (opts.min !== undefined && n < opts.min) {
    throw new CliError("--" + key + " must be at least " + opts.min + ".", 2);
  }
  if (opts.max !== undefined && n > opts.max) {
    throw new CliError("--" + key + " must be at most " + opts.max + ".", 2);
  }
  return n;
}

function parseDateFlag(flags, key) {
  const raw = String(flags[key]).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) {
    throw new CliError("--" + key + " must be a date in YYYY-MM-DD format, got " + JSON.stringify(String(flags[key])) + ".", 2);
  }
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (
    d.getUTCFullYear() !== Number(m[1]) ||
    d.getUTCMonth() !== Number(m[2]) - 1 ||
    d.getUTCDate() !== Number(m[3])
  ) {
    throw new CliError("--" + key + " is not a real calendar date: " + JSON.stringify(raw) + ".", 2);
  }
  return raw;
}

function parseStringFlag(flags, key) {
  const raw = String(flags[key]).trim();
  if (!raw) throw new CliError("--" + key + " must not be empty.", 2);
  return raw;
}

function buildListEntriesArgs(flags) {
  for (const key of Object.keys(flags)) {
    if (!LIST_ENTRIES_FLAGS.has(key)) {
      throw new CliError("Unknown option for list-entries: --" + key + ". Run with --help to see supported options.", 2);
    }
  }
  if (flags.payee !== undefined && flags["payee-query"] !== undefined) {
    throw new CliError("Provide either --payee or --payee-query, not both.", 2);
  }
  const args = {};
  if (flags["tax-year"] !== undefined) args.taxYear = parseIntFlag(flags, "tax-year", { min: 1 });
  if (flags["category-id"] !== undefined) args.categoryId = parseStringFlag(flags, "category-id");
  if (flags.status !== undefined) {
    if (!ENTRY_STATUSES.has(flags.status)) {
      throw new CliError("Invalid --status. Use draft, needs_review, or complete.", 2);
    }
    args.status = flags.status;
  }
  if (flags["hsa-eligibility"] !== undefined) {
    const v = String(flags["hsa-eligibility"]).trim();
    if (!HSA_FILTER_VALUES.has(v)) {
      throw new CliError(
        "Invalid --hsa-eligibility. Use eligible, not_eligible, unsure, not_set, or null.",
        2,
      );
    }
    // "null" and "not_set" both mean entries with no HSA eligibility recorded.
    args.hsaEligibility = v === "null" ? null : v;
  }
  if (flags["missing-receipt"] !== undefined) args.missingReceipt = flags["missing-receipt"];
  if (flags["needs-review"] !== undefined) args.needsReview = flags["needs-review"];
  if (flags["amount-min-cents"] !== undefined) args.amountMinCents = parseIntFlag(flags, "amount-min-cents");
  if (flags["amount-max-cents"] !== undefined) args.amountMaxCents = parseIntFlag(flags, "amount-max-cents");
  if (
    args.amountMinCents !== undefined &&
    args.amountMaxCents !== undefined &&
    args.amountMinCents > args.amountMaxCents
  ) {
    throw new CliError("--amount-min-cents must not be greater than --amount-max-cents.", 2);
  }
  if (flags["date-from"] !== undefined) args.dateFrom = parseDateFlag(flags, "date-from");
  if (flags["date-to"] !== undefined) args.dateTo = parseDateFlag(flags, "date-to");
  if (args.dateFrom && args.dateTo && args.dateFrom > args.dateTo) {
    throw new CliError("--date-from must not be after --date-to.", 2);
  }
  const payeeFlag = flags.payee !== undefined ? "payee" : (flags["payee-query"] !== undefined ? "payee-query" : null);
  if (payeeFlag) args.payeeQuery = parseStringFlag(flags, payeeFlag);
  if (flags["member-id"] !== undefined) args.memberId = parseStringFlag(flags, "member-id");
  if (flags.limit !== undefined) args.limit = parseIntFlag(flags, "limit", { min: 1, max: 200 });
  return args;
}

// Format integer cents as a dollar string: 4250 -> "$42.50", 0 -> "$0.00", -1250 -> "-$12.50".
// Matches the *Formatted strings of the updated Deduction Log MCP server (no thousands separators).
function formatCentsAsDollars(cents) {
  if (cents === null || cents === undefined || cents === "") return "";
  const n = Number(cents);
  if (!Number.isFinite(n)) return "";
  const abs = (Math.abs(n) / 100).toFixed(2);
  return n < 0 ? "-$" + abs : "$" + abs;
}

function pickDollarString(entry, base) {
  for (const key of [base + "Formatted", base + "Dollars"]) {
    const v = entry[key];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return null;
}

function moneyField(entry, base) {
  const centsKey = base + "Cents";
  const hasCents = Object.prototype.hasOwnProperty.call(entry, centsKey);
  const cents = hasCents ? entry[centsKey] : undefined;
  const server = pickDollarString(entry, base);
  return {
    display: server !== null ? server : formatCentsAsDollars(cents),
    source: server !== null ? "server" : (hasCents ? "cents" : "none"),
  };
}

function formatListEntries(data, args) {
  let rows = data;
  if (rows && typeof rows === "object" && !Array.isArray(rows) && Array.isArray(rows.entries)) {
    rows = rows.entries;
  }
  if (!Array.isArray(rows)) {
    throw new CliError("deductions_list_entries returned an unexpected response shape (expected an array).");
  }
  const sources = new Set();
  const entries = rows.map((row) => {
    const e = row && typeof row === "object" ? row : {};
    const amount = moneyField(e, "amount");
    const reimbursed = moneyField(e, "reimbursed");
    const net = moneyField(e, "net");
    for (const m of [amount, reimbursed, net]) if (m.source !== "none") sources.add(m.source);
    const out = {
      id: e.id ?? null,
      entryDate: e.entryDate ?? "",
      taxYear: e.taxYear ?? null,
      payeeName: e.payeeName ?? "",
      categoryLabel: e.categoryLabel ?? "",
      categoryId: e.categoryId ?? null,
      amount: amount.display,
      reimbursed: reimbursed.display,
      net: net.display,
      amountCents: e.amountCents ?? null,
      reimbursedCents: e.reimbursedCents ?? null,
      netCents: e.netCents ?? null,
      status: e.status ?? "",
      hsaEligibility: e.hsaEligibility ?? null,
      receiptCount: e.receiptCount ?? null,
      memberId: e.memberId ?? null,
      paymentMethod: e.paymentMethod ?? "",
      fundingSource: e.fundingSource ?? "",
      reimbursedBy: e.reimbursedBy ?? "",
      reimbursedOn: e.reimbursedOn ?? "",
      payeeEin: e.payeeEin ?? "",
      notes: e.notes ?? "",
      details: e.details && typeof e.details === "object" ? e.details : {},
      createdAt: e.createdAt ?? "",
      updatedAt: e.updatedAt ?? "",
    };
    // Keep any extra fields the server returns (for example category flags) without overriding the formatted view.
    for (const [k, v] of Object.entries(e)) {
      if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = v;
    }
    return out;
  });

  const limit = args.limit === undefined ? 50 : args.limit;
  const notes = [];
  if (entries.length >= limit) {
    notes.push("Returned " + entries.length + " entries, which reaches the limit of " + limit + ". More entries may exist; narrow the filters or raise --limit (max 200).");
  }
  if (args.payeeQuery !== undefined && args.taxYear === undefined) {
    notes.push("The server only applies the payee search when taxYear is set, so a payee filter without --tax-year returns no entries. Add --tax-year.");
  }
  const dollarSource = sources.size === 0 ? "none" : (sources.size === 1 ? [...sources][0] : "mixed");
  const dollarText = {
    server: "from server formatted dollar fields",
    cents: "formatted locally from *Cents fields",
    mixed: "mixed: server formatted dollar fields where present, otherwise formatted locally from *Cents",
    none: "none",
  }[dollarSource];
  return {
    ok: true,
    tool: "deductions_list_entries",
    filters: args,
    count: entries.length,
    limit,
    dollarAmounts: dollarText,
    ...(notes.length ? { notes } : {}),
    entries,
  };
}

function usageText() {
  return [
    "Usage: node deductions_mcp.mjs <command> [options]",
    "",
    "Commands:",
    "  health",
    "  list-categories [--include-inactive]",
    "  list-members",
    "  create-entry --file <path> (--json <json> | --json-file <path> | field flags)",
    "               [--filename <name>] [--mime-type <mime>] [--kind <kind>]",
    "  attach-receipt --entry-id <id> --file <path>",
    "                 [--filename <name>] [--mime-type <mime>] [--kind <kind>]",
    "  list-entries [--tax-year <yyyy>] [--category-id <id>] [--status <draft|needs_review|complete>]",
    "               [--hsa-eligibility <eligible|not_eligible|unsure|not_set|null>]",
    "               [--missing-receipt [true|false]] [--needs-review [true|false]]",
    "               [--amount-min-cents <n>] [--amount-max-cents <n>]",
    "               [--date-from <YYYY-MM-DD>] [--date-to <YYYY-MM-DD>]",
    "               [--payee <text>] [--member-id <id>] [--limit <1-200>]",
    "",
    "Environment:",
    "  DEDUCTIONS_MCP_URL    Server URL, e.g. http://<deduction-log-lan-ip>:3001/mcp",
    "  DEDUCTIONS_MCP_TOKEN  Bearer token (required for all commands except health)",
  ].join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h" || args[0] === "help") {
    console.log(usageText());
    return;
  }

  const command = args[0];
  const flags = parseFlags(args.slice(1));
  if (flags.help) {
    console.log(usageText());
    return;
  }

  const { mcpUrl, healthUrl } = normalizeEndpoints(process.env.DEDUCTIONS_MCP_URL);

  if (command === "health") {
    const result = await runHealth(healthUrl);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const token = requireToken();

  if (command === "list-categories") {
    const toolArgs = flags["include-inactive"] ? { includeInactive: true } : {};
    const data = await callMcpTool(mcpUrl, token, "deductions_list_categories", toolArgs);
    console.log(JSON.stringify({ ok: true, tool: "deductions_list_categories", data }, null, 2));
    return;
  }

  if (command === "list-members") {
    const data = await callMcpTool(mcpUrl, token, "deductions_list_members", {});
    console.log(JSON.stringify({ ok: true, tool: "deductions_list_members", data }, null, 2));
    return;
  }

  if (command === "list-entries") {
    const toolArgs = buildListEntriesArgs(flags);
    const data = await callMcpTool(mcpUrl, token, "deductions_list_entries", toolArgs);
    console.log(JSON.stringify(formatListEntries(data, toolArgs), null, 2));
    return;
  }

  if (command === "create-entry") {
    const payload = loadEntryPayload(flags);
    validateCreateEntryPayload(payload);
    const receipt = readAndValidateReceipt(
      flags.file,
      flags.filename || payload.receiptFilename,
      flags["mime-type"] || payload.receiptMimeType,
    );
    const toolArgs = {
      ...payload,
      receiptBase64: receipt.receiptBase64,
      receiptFilename: receipt.receiptFilename,
      receiptMimeType: receipt.receiptMimeType,
    };
    const data = await callMcpTool(mcpUrl, token, "deductions_create_entry", toolArgs);
    console.log(
      JSON.stringify(
        {
          ok: true,
          tool: "deductions_create_entry",
          uploadedFile: {
            filename: receipt.receiptFilename,
            mimeType: receipt.receiptMimeType,
            byteSize: receipt.byteSize,
          },
          data,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === "attach-receipt") {
    const entryId = String(flags["entry-id"] || "").trim();
    if (!entryId) {
      throw new CliError("--entry-id <id> is required for attach-receipt.", 2);
    }
    if (flags.kind !== undefined && !DOCUMENT_KINDS.has(flags.kind)) {
      throw new CliError(
        "Invalid --kind. Use receipt, acknowledgement, eob, statement, or other.",
        2,
      );
    }
    const receipt = readAndValidateReceipt(flags.file, flags.filename, flags["mime-type"]);
    const toolArgs = {
      entryId,
      receiptBase64: receipt.receiptBase64,
      receiptFilename: receipt.receiptFilename,
      receiptMimeType: receipt.receiptMimeType,
      ...(flags.kind !== undefined ? { kind: flags.kind } : {}),
    };
    const data = await callMcpTool(mcpUrl, token, "deductions_attach_receipt", toolArgs);
    console.log(
      JSON.stringify(
        {
          ok: true,
          tool: "deductions_attach_receipt",
          uploadedFile: {
            filename: receipt.receiptFilename,
            mimeType: receipt.receiptMimeType,
            byteSize: receipt.byteSize,
          },
          data,
        },
        null,
        2,
      ),
    );
    return;
  }

  throw new CliError(`Unknown command: ${command}. Run with --help to see supported commands.`, 2);
}

main().catch((err) => {
  const token = process.env.DEDUCTIONS_MCP_TOKEN || "";
  const message = redactSecrets(err instanceof Error ? err.message : String(err), [token]);
  const exitCode = err instanceof CliError ? err.exitCode : 1;
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exit(exitCode);
});
