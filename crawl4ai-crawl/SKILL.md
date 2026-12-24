---
name: crawl4ai-crawl
description: Crawl a URL with Crawl4AI crwl from a Windows venv
version: 1.0.0
platforms: [windows]
metadata:
  hermes:
    tags: [crawl4ai, crawling, web, windows]
    requires_toolsets: [terminal]
    config:
      - key: crawl4ai_crawl.venv_path
        description: "SETTING: folder of the Crawl4AI Python venv (holds Scripts\\Activate.ps1)"
        default: '%USERPROFILE%\crawl4ai-venv'
        prompt: "Path to the Crawl4AI venv"
      - key: crawl4ai_crawl.output_dir
        description: "SETTING: folder where crawl output files are saved"
        default: '%USERPROFILE%\hermes-crawl4ai-output'
        prompt: "Folder for Crawl4AI output files"
---

# Crawl4AI crawl (Windows venv)

Crawls one web page with the Crawl4AI `crwl` CLI that lives in a Python venv on this Windows
machine. It activates the venv, runs `crwl <url> -o <format>`, saves the output to a file,
returns the file path, the size and the text (or a preview) to you, and always deactivates the venv.

## When to Use

- The user asks to crawl, scrape or fetch a page "with crawl4ai" or "with crwl", or runs `/crawl4ai-crawl <url>`.
- Another agent or skill needs a page's content as markdown or as the full Crawl4AI JSON result.
- Do not use it for logged-in pages that need passwords, cookies or tokens.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `crawl4ai_crawl.venv_path` | `%USERPROFILE%\crawl4ai-venv` | Venv that has crawl4ai installed |
| `crawl4ai_crawl.output_dir` | `%USERPROFILE%\hermes-crawl4ai-output` | Where output files go |

Hermes shows the configured values when this skill loads. If none are shown, use the defaults.
Change them with `hermes config set skills.config.crawl4ai_crawl.venv_path <path>`.
The helper script has the same defaults, marked `SETTING`, near its top.

## Quick Reference

| Format (`-o`) | Meaning |
| --- | --- |
| `markdown` (alias `md`) | Raw markdown of the page. Best default for reading. |
| `markdown-fit` (alias `md-fit`) | Filtered, shorter markdown with boilerplate pruned. |
| `all` | Full crawl result as JSON (markdown, links, media, metadata). Largest output. |
| `json` | Extracted structured data only. Needs an extraction strategy (`-j` or `-e`), which this skill does not set, so crwl will refuse it. Offer it, but warn. |

These are exactly the choices in `crawl4ai/cli.py` (`--output`). Sources: `references/sources.md`.

## Procedure

1. **Get the URL.** Take it from the user's message. If there is none, ask with `clarify` (open-ended, no choices): "Which URL should I crawl?"
2. **Pre-check the URL yourself before any command.** Refuse and tell the user if it:
   - does not start with `http://` or `https://` (so `file:`, `ftp:`, `javascript:` and others are refused),
   - starts with `-` (WARNING: a URL starting with `-` must always be rejected, because crwl would read it as an option),
   - contains spaces, newlines, tabs, quotes (`"` or `'`), backticks, `|`, `<`, `>`, `\`, `{`, `}` or non-ASCII characters (ask for the percent-encoded form instead),
   - is longer than 2048 characters, or contains `user:password@`.
   The helper repeats every one of these checks, so a URL that slips past you is still refused.
3. **Ask for the format.** Call `clarify` with one question:
   - question: "Which Crawl4AI output do you want? markdown = raw page markdown; markdown-fit = filtered, shorter markdown; all = full crawl result as JSON; json = extracted data only (needs an extraction strategy, so it will fail here). md and md-fit are aliases."
   - choices, in this order: `markdown`, `markdown-fit`, `all`, `json`.
   Map the answer to one of `all`, `json`, `markdown`, `md`, `markdown-fit`, `md-fit`. If the user types anything else, ask again. Never pass any other value.
   If `clarify` is unavailable (cron, API), use `markdown` and say so in your reply.
4. **Hand the URL over in a file, not on the command line.** Use `write_file` to write only the URL (one line) to
   `<output_dir>/request-url-<random digits>.txt`, using forward slashes, for example
   `<output_dir>/request-url-48213.txt` (the configured output folder, default `%USERPROFILE%/hermes-crawl4ai-output`). Use a new random number each time.
   This way the URL never passes through bash or PowerShell parsing. The helper deletes the file after reading it.
5. **Run the helper with the `terminal` tool.** On native Windows that tool runs Git Bash, so call Windows PowerShell like this
   (single quotes around every path; set the terminal `timeout` to 300 seconds, crawls can be slow):

   ```bash
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${HERMES_SKILL_DIR}/scripts/crawl4ai_crawl.ps1' -UrlFile '<output_dir>/request-url-48213.txt' -Format 'markdown' -VenvPath '<venv_path>' -OutputDir '<output_dir>'
   ```

   Add `-BypassCache` only if the user asks for a fresh copy. `-ExecutionPolicy Bypass` applies to this one
   PowerShell process only; it is needed because `Activate.ps1` is a script and the default policy can block it.
   `<venv_path>` and `<output_dir>` are the configured settings, with the defaults above if none are configured.
   Never paste the URL into this command. Only if `write_file` is unavailable: pass `-Url 'https://...'` instead of
   `-UrlFile`, and only after step 2 confirmed the URL has no `'`.
6. **Read the result block** printed between `CRAWL4AI_RESULT_BEGIN` and `CRAWL4AI_RESULT_END`:
   `status`, `message`, `exit_code` (crwl's exit code), `output_file`, `output_bytes`, `output_chars`, `inline`,
   `venv_activated`, `venv_deactivated`, `stdout_log`, `stderr_log`, `stderr_tail`.
   The page text follows between `CRAWL4AI_CONTENT_BEGIN` and `CRAWL4AI_CONTENT_END`.
7. **Return it to the caller.** Always report the `output_file` path and `output_bytes`. Then:
   - `inline: full` means the whole output is inline (20,000 characters or less). Use it directly.
   - `inline: preview ...` means only the first 4,000 characters are inline. Read the rest with `read_file` on `output_file` (page through it with offsets) only when the task needs it.
   - `status: error` means report `message`, `exit_code` and `stderr_tail` to the user, and do not retry with a different URL or format without asking.

### Why 20,000 characters

Hermes truncates `terminal` output above about 50,000 characters by default (`tool_output.max_bytes`), and a
crawled page can be far larger. 20,000 characters (about 5,000 tokens) stays well under that limit and keeps your
context small. Bigger pages stay complete on disk; `read_file` returns up to 100,000 characters per call by default.
The helper flags `-InlineMaxChars` and `-PreviewChars` change these numbers.

## Pitfalls

- **Venv not found:** `message` names the missing `Scripts\Activate.ps1`. Check the venv_path setting.
- **crwl not found:** crawl4ai is not installed in that venv. Tell the user to run `pip install -U crawl4ai` and `crawl4ai-setup` inside it.
- **Execution policy:** if `message` mentions running scripts being disabled even with `-ExecutionPolicy Bypass`, a Group Policy is enforcing a stricter policy. Tell the user; do not try to change policy yourself.
- **json format fails:** expected without `-j` or `-e`. Suggest `all` or `markdown`.
- **Timeout:** if the terminal call times out, the PowerShell process is killed. The venv was only active inside that process, so nothing stays activated. Report the timeout.
- **Path style:** Git Bash does not convert paths for native programs. Use `C:/...` or single-quoted `C:\...` paths, never `/c/...`, for anything passed to `powershell.exe`.
- **Secrets:** never put API keys, cookies or passwords in the URL or arguments. The helper refuses `user:password@` URLs. Output file names use only the host, never the path or query, but the `all` output contains the full URL, so avoid URLs that carry tokens.
- Not verified: whether Hermes asks for approval before running `powershell.exe -ExecutionPolicy Bypass`. If it asks, the user approves it.
- Not verified: the exact form of `${HERMES_SKILL_DIR}` on Windows (backslashes or forward slashes). Single quotes make both work.

## Verification

- `status: ok`, `exit_code: 0`, `venv_deactivated: True`, and `output_file` exists with `output_bytes` above 0.
- On failure, `venv_deactivated` must still be `True` whenever `venv_activated` is `True`.
