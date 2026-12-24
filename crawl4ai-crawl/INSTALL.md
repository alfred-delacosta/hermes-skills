# Install the crawl4ai-crawl skill in Hermes Agent (native Windows)

This skill runs Crawl4AI's `crwl` from your venv at `%USERPROFILE%\crawl4ai-venv`, asks which output you want,
saves the result to `%USERPROFILE%\hermes-crawl4ai-output\`, gives the text (or a preview plus the file path)
back to the agent, and always deactivates the venv.

## 1. Before you start

- Hermes Agent installed natively on Windows (the `install.ps1` script or the desktop package).
- Your venv already has Crawl4AI: `python -m venv crawl4ai-venv`, `pip install -U crawl4ai`, `crawl4ai-setup`.
- Git for Windows (Hermes needs it; its terminal tool runs commands through Git Bash).

## 2. Copy the skill folder

1. Download the `crawl4ai-crawl` folder from https://github.com/alfred-delacosta/hermes-skills (use Code, Download ZIP, then unzip, or clone the repo).
2. Copy the `crawl4ai-crawl` folder into your Hermes skills folder. For a standard native install that is:

   ```
   %LOCALAPPDATA%\hermes\skills\research\crawl4ai-crawl\
   ```

   so the main file ends up at `%LOCALAPPDATA%\hermes\skills\research\crawl4ai-crawl\SKILL.md`.
   The `research` category folder is optional; `%LOCALAPPDATA%\hermes\skills\crawl4ai-crawl\` also works.
   If you set `HERMES_HOME`, use `%HERMES_HOME%\skills\` instead.
3. Windows marks files from a downloaded zip as "from the internet". In PowerShell, clear that mark:

   ```powershell
   Get-ChildItem "$env:LOCALAPPDATA\hermes\skills\research\crawl4ai-crawl" -Recurse | Unblock-File
   ```

Other places Hermes reads skills from (per the docs): a trusted project's `.hermes\skills\` or `.agents\skills\`
folder, or any folder you list under `skills.external_dirs` in `config.yaml`.

## 3. Settings (optional)

Defaults: venv `%USERPROFILE%\crawl4ai-venv`, output `%USERPROFILE%\hermes-crawl4ai-output`. To change them:

```powershell
hermes config set skills.config.crawl4ai_crawl.venv_path "D:\envs\crawl4ai-venv"
hermes config set skills.config.crawl4ai_crawl.output_dir "D:\crawl-output"
```

(`hermes config migrate` also prompts for these.) The same defaults are marked `SETTING` at the top of
`scripts\crawl4ai_crawl.ps1`.

## 4. Use it

Start a new Hermes session (an open session is told about new skills on its next message; `/reload-skills`
refreshes slash commands). Then:

```
/crawl4ai-crawl https://example.com
```

Hermes asks which output you want (markdown, markdown-fit, all, json), runs the crawl, and replies with the
output file path, its size, and the text (whole text up to 20,000 characters, otherwise a 4,000 character
preview). You can also just say "crawl https://example.com with crawl4ai".

## 5. Quick first test

1. Manual test of the helper, from PowerShell, without Hermes:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\hermes\skills\research\crawl4ai-crawl\scripts\crawl4ai_crawl.ps1" -Url "https://example.com" -Format markdown
   ```

   Expect `status: ok`, `exit_code: 0`, `venv_deactivated: True` and an `output_file` under
   `%USERPROFILE%\hermes-crawl4ai-output\`.
2. Safety check: run the same command with `-Url "-v"` and with `-Url "file:///C:/Windows/win.ini"`. Both must
   end with `status: error` and a `Rejected:` message, and crwl must not run.
3. In Hermes: `hermes skills list` should show `crawl4ai-crawl`; then try `/crawl4ai-crawl https://example.com`.

## 6. Troubleshooting

- "running scripts is disabled": the helper is started with `-ExecutionPolicy Bypass` for its own process only.
  If you still see this, a Group Policy enforces the policy; ask whoever manages the PC.
- "crwl not found in the venv": run `pip install -U crawl4ai` and `crawl4ai-setup` inside the venv.
- `json` output fails: expected. It needs an extraction strategy (`-j` or `-e`), which this skill does not set.

## Not verified

- Not verified: the exact skills path for the MSIX desktop package. The docs say "platform default Hermes data
  directory"; check with `hermes doctor` or `hermes config show`.
- Not verified: whether Hermes asks you to approve the `powershell.exe -ExecutionPolicy Bypass` command.
- Not verified: how `${HERMES_SKILL_DIR}` is written on Windows (backslashes or forward slashes); the skill quotes it so both should work.
- Not verified: anything on a real Windows machine or in a real Hermes session. The helper was reviewed
  statically only, because PowerShell was not available on the build machine.
- WSL: if you run Hermes inside WSL2 instead, this skill is hidden there (`platforms: [windows]`), and a Windows
  venv cannot be activated from Linux bash. Calling `powershell.exe` through WSL interop might work but is Not verified.
