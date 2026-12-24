<#
.SYNOPSIS
  Crawl one URL with the Crawl4AI "crwl" CLI inside a Python venv, then always deactivate.
  Helper for the Hermes skill "crawl4ai-crawl". Works in Windows PowerShell 5.1 and PowerShell 7.

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File crawl4ai_crawl.ps1 -UrlFile %USERPROFILE%\hermes-crawl4ai-output\request-url-1234.txt -Format markdown

  Safety rules this script enforces:
  - The URL is never placed in a command string. It is passed to crwl as one separate argument.
  - The URL must be http or https, 2048 characters or less, with no spaces or control characters,
    and only characters that RFC 3986 allows. A URL that starts with "-" is always rejected,
    because crwl would read it as an option.
  - The format must be one of the documented crwl -o choices (allow-list below).
  - deactivate runs in a finally block, so it runs even when crwl fails.
#>
param(
    [string]$Url,                      # The URL, if the caller passes it directly.
    [string]$UrlFile,                  # Preferred: a text file holding only the URL (no shell quoting involved).
    [string]$Format = 'markdown',
    # ===== SETTING: path to the Crawl4AI venv. Default is %USERPROFILE%\crawl4ai-venv. Change it here or pass -VenvPath. =====
    [string]$VenvPath = (Join-Path $env:USERPROFILE 'crawl4ai-venv'),
    # ===== SETTING: folder for saved output. Default is %USERPROFILE%\hermes-crawl4ai-output =====
    [string]$OutputDir = (Join-Path $env:USERPROFILE 'hermes-crawl4ai-output'),
    [int]$InlineMaxChars = 20000,      # Return the whole text inline when it is at most this many characters.
    [int]$PreviewChars = 4000,         # Otherwise return only this many leading characters as a preview.
    [switch]$BypassCache               # Adds crwl --bypass-cache.
)

$ErrorActionPreference = 'Stop'
$AllowedFormats = @('all', 'json', 'markdown', 'md', 'markdown-fit', 'md-fit')  # From crawl4ai/cli.py --output choices.
$r = [ordered]@{ status = 'error'; message = ''; url = ''; format = $Format; exit_code = ''
                 venv_activated = $false; venv_deactivated = $false; output_file = ''; output_bytes = 0
                 output_chars = 0; inline = 'none'; stdout_log = ''; stderr_log = ''; stderr_tail = '' }
$content = $null
$code = 2   # Script exit code: 0 ok, 2 bad input, 3 venv or crwl missing, 4 crwl failed, 5 no output.

function Write-Result {
    # Plain "key: value" lines between markers so the calling agent can read them easily.
    Write-Output 'CRAWL4AI_RESULT_BEGIN'
    foreach ($k in $r.Keys) { Write-Output ("{0}: {1}" -f $k, $r[$k]) }
    Write-Output 'CRAWL4AI_RESULT_END'
    if ($null -ne $content) { Write-Output 'CRAWL4AI_CONTENT_BEGIN'; Write-Output $content; Write-Output 'CRAWL4AI_CONTENT_END' }
}

try {
    # ---- 1. Get the URL (from the file if given) ----
    if ($UrlFile) {
        if (-not (Test-Path -LiteralPath $UrlFile -PathType Leaf)) { throw "URL file not found: $UrlFile" }
        $Url = [IO.File]::ReadAllText($UrlFile).TrimEnd("`r", "`n")   # Drop only a trailing newline.
        $name = Split-Path -Leaf $UrlFile
        # One-shot request files are removed after reading so they never pile up or get reused.
        if ($name -like 'request-url-*.txt') { Remove-Item -LiteralPath $UrlFile -Force }
    }

    # ---- 2. Validate the URL ----
    if ([string]::IsNullOrEmpty($Url)) { throw 'No URL given.' }
    if ($Url.StartsWith('-')) { throw 'Rejected: URL starts with "-" and would be read as a crwl option.' }
    if ($Url.Length -gt 2048) { throw 'Rejected: URL is longer than 2048 characters.' }
    if ($Url -match '[\x00-\x20\x7F]') { throw 'Rejected: URL contains a space, newline or other control character.' }
    # Only characters RFC 3986 allows. This blocks quotes, backticks, pipes, <, >, backslash, braces and non-ASCII.
    if ($Url -notmatch '^[A-Za-z0-9._~:/?#\[\]@!$&''()*+,;=%-]+$') { throw 'Rejected: URL has characters a URL may not contain unencoded.' }
    if ($Url -notmatch '^(?i)https?://') { throw 'Rejected: only http:// and https:// URLs are allowed.' }
    $uri = $null
    if (-not [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$uri)) { throw 'Rejected: URL could not be parsed.' }
    if ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https') { throw 'Rejected: only http and https are allowed.' }
    if ([string]::IsNullOrEmpty($uri.Host)) { throw 'Rejected: URL has no host.' }
    if ($uri.UserInfo) { throw 'Rejected: URL contains a user name or password. Remove it; secrets are never sent or stored.' }
    $r.url = $Url

    # ---- 3. Validate the format against the allow-list ----
    if ($AllowedFormats -notcontains $Format) { throw ("Rejected format '{0}'. Allowed: {1}" -f $Format, ($AllowedFormats -join ', ')) }

    # ---- 4. Prepare a safe, timestamped output file name ----
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    $safeHost = ($uri.Host -replace '[^A-Za-z0-9.-]', '_')
    if ($safeHost.Length -gt 60) { $safeHost = $safeHost.Substring(0, 60) }
    $ext = 'md'; if ($Format -eq 'all' -or $Format -eq 'json') { $ext = 'json' }
    $base = Join-Path $OutputDir ("crawl-{0}-{1}-{2}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $safeHost, $Format)
    $outFile = "$base.$ext"; $r.stdout_log = "$base.stdout.txt"; $r.stderr_log = "$base.stderr.txt"

    # ---- 5. Activate the venv (dot-source so it changes this process only) ----
    $code = 3
    $activate = Join-Path $VenvPath 'Scripts\Activate.ps1'
    if (-not (Test-Path -LiteralPath $activate)) { throw "Venv activate script not found: $activate (check the VenvPath setting)" }
    . $activate
    $r.venv_activated = $true
    if (-not (Get-Command crwl -ErrorAction SilentlyContinue)) { throw 'crwl not found in the venv. Run: pip install -U crawl4ai, then crawl4ai-setup.' }

    # ---- 6. Run crwl <url> -o <format> -O <file>. Arguments are an array, never one joined string. ----
    $crwlArgs = @($Url, '-o', $Format, '-O', $outFile)
    if ($BypassCache) { $crwlArgs += '--bypass-cache' }
    $env:CRAWL4AI_NO_CLOUD_NOTICE = '1'      # Hides the Crawl4AI Cloud banner for this process only.
    $ErrorActionPreference = 'Continue'      # Native stderr must not abort the script.
    $out = New-Object System.Collections.Generic.List[string]; $err = New-Object System.Collections.Generic.List[string]
    foreach ($line in (& crwl @crwlArgs 2>&1)) {
        if ($line -is [System.Management.Automation.ErrorRecord]) { $err.Add($line.Exception.Message) } else { $out.Add([string]$line) }
    }
    $r.exit_code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    [IO.File]::WriteAllLines($r.stdout_log, $out); [IO.File]::WriteAllLines($r.stderr_log, $err)
    $tail = ($err | Select-Object -Last 40) -join "`n"
    if ($tail.Length -gt 4000) { $tail = $tail.Substring($tail.Length - 4000) }
    $r.stderr_tail = $tail -replace "`r?`n", ' | '

    # ---- 7. Check the result and decide what to return inline ----
    if ($r.exit_code -ne 0) { $code = 4; throw "crwl exited with code $($r.exit_code). See stderr_tail and stderr_log." }
    if (-not (Test-Path -LiteralPath $outFile)) { $code = 5; throw 'crwl reported success but wrote no output file.' }
    $text = [IO.File]::ReadAllText($outFile)
    $r.output_file = $outFile; $r.output_bytes = (Get-Item -LiteralPath $outFile).Length; $r.output_chars = $text.Length
    if ($text.Length -le $InlineMaxChars) { $content = $text; $r.inline = 'full' }
    else { $PreviewChars = [Math]::Min($PreviewChars, $text.Length); $content = $text.Substring(0, $PreviewChars); $r.inline = "preview (first $PreviewChars of $($text.Length) chars; read output_file for the rest)" }
    $r.status = 'ok'; $r.message = 'Crawl finished.'; $code = 0
}
catch {
    $r.message = $_.Exception.Message
}
finally {
    # ---- 8. Always deactivate. The venv's Activate.ps1 defines a global "deactivate" function. ----
    if ($r.venv_activated -and (Get-Command deactivate -ErrorAction SilentlyContinue)) {
        try { deactivate; $r.venv_deactivated = $true } catch { $r.message += " (deactivate failed: $($_.Exception.Message))" }
    }
    Write-Result
}
exit $code
