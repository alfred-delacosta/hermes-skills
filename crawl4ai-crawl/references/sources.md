# Sources (all checked 2026-11-18)

Repository snapshots read on that date:
- NousResearch/hermes-agent, main at commit 52811481bc07b18b073790cd2a168a832c92acd7
- unclecode/crawl4ai, main at commit bf0c7925e21992af972039672fecd8e85163b575

## Hermes Agent

| Fact used in this skill | Source |
| --- | --- |
| SKILL.md needs YAML frontmatter with `name` and `description`; optional `version`, `author`, `license`, `platforms`, `metadata.hermes.tags`, `related_skills`, `requires_toolsets`, `requires_tools`, `fallback_for_*`, `config`, `required_environment_variables`. Suggested sections: When to Use, Quick Reference, Procedure, Pitfalls, Verification. | https://hermes-agent.nousresearch.com/docs/developer-guide/creating-skills and raw `website/docs/developer-guide/creating-skills.md` |
| Folder layout: `SKILL.md` (required) plus optional `references/`, `templates/`, `scripts/`, `examples/`, `assets/`; skills may sit in a category folder such as `research/<skill>/`. | https://hermes-agent.nousresearch.com/docs/user-guide/features/skills (Skill Directory Structure) |
| Skill name rule: lowercase, starts with a letter or digit, then letters, digits, `.`, `_`, `-`; at most 64 characters (`VALID_NAME_RE`, `MAX_NAME_LENGTH`). Description at most 1024 characters; `/learn` house standard is 60 characters or less. | `tools/skill_manager_tool.py` lines 105 to 120; skills docs (`/learn` section) |
| `platforms: [windows]` hides the skill on other operating systems. | creating-skills docs, Platform-Specific Skills |
| `metadata.hermes.config` settings are stored under `skills.config` in config.yaml and injected into context when the skill loads; set with `hermes config set skills.config.<key> <value>`. | creating-skills docs, Config Settings |
| Skills live in the profile skills folder (`~/.hermes/skills/` on POSIX). Project skills: `<repo>/.hermes/skills/` or `<repo>/.agents/skills/`, only after `hermes skills trust`. Extra folders via `skills.external_dirs`. Precedence: project, local, create_dir, external_dirs. | skills docs (Project-Local Skills, External Skill Directories, Precedence) |
| Native Windows data folder is `%LOCALAPPDATA%\hermes\` and holds "user configuration, credentials, sessions, plugins, skills, and logs". `HERMES_HOME` can move it. | https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/windows-native.md ; https://hermes-agent.nousresearch.com/docs/getting-started/installation (Install layout table) |
| Hermes runs natively on Windows 10 and 11 (Tier 1), no WSL needed; WSL2 is an alternative with data in `~/.hermes`. | windows-native.md; https://hermes-agent.nousresearch.com/docs/getting-started/platform-support |
| On native Windows the `terminal` tool runs commands through Git Bash, not PowerShell or cmd. MSYS path conversion is disabled for native programs, so pass `C:/...` style paths. | windows-native.md ("How Hermes runs shell commands on Windows"); `agent/prompt_builder.py` `_WINDOWS_BASH_SHELL_HINT`; `tools/environments/local.py` |
| An opt-in `terminal.shell: pwsh` exists only as an open pull request, not a release. | https://github.com/NousResearch/hermes-agent/pull/85027 ; issue #36929 |
| Every installed skill is a slash command (`/skill-name args`); the agent loads skills with `skills_list` and `skill_view`. | skills docs (Using Skills, Progressive Disclosure) |
| `${HERMES_SKILL_DIR}` in SKILL.md is replaced with the skill's absolute folder. | creating-skills docs (Referencing bundled scripts) |
| The `clarify` tool asks the user questions: up to 4 choices plus an automatic "Other", first choice labelled Recommended; outcome can be `timed_out` or `undelivered`. | `website/docs/reference/tools-reference.md`; `tools/clarify_tool.py` (`MAX_CHOICES = 4`) |
| `write_file` creates parent folders and refuses to overwrite an existing file that was not read first (hence a new request file name each run). | `tools/file_tools.py` write_file schema |
| Terminal output default cap 50,000 characters (`tool_output.max_bytes`); default terminal timeout 180 seconds; `read_file` default cap 100,000 characters. | `tools/tool_output_limits.py`; `tools/terminal_tool.py` line 926; `tools/file_tools.py` line 53 |

## Crawl4AI CLI (`crwl`)

| Fact | Source |
| --- | --- |
| `crwl` entry point is `crawl4ai.cli:main`. | `pyproject.toml` `[project.scripts]` |
| `crwl <url>` is forwarded to `crwl crawl <url>` (main() inserts `crawl` when the first argument is not a subcommand). | `crawl4ai/cli.py` `main()` |
| `-o/--output` choices: `all`, `json`, `markdown`, `md`, `markdown-fit`, `md-fit`; default `all`. `json` needs `-j` or `-e`, otherwise a UsageError. | `crawl4ai/cli.py` line 1024 and the check before `run_crawler`; docs Output Formats |
| Meanings: all = full crawl result with metadata; json = extracted structured data; markdown/md = raw markdown; markdown-fit/md-fit = filtered markdown. | https://docs.crawl4ai.com/core/cli/ (Output Formats) |
| `-O/--output-file PATH` writes output to a file (default stdout). Exists on `crwl crawl`, which `crwl <url>` reaches. | `crawl4ai/cli.py` line 1025 |
| `-bc/--bypass-cache` bypasses the cache; `-v/--verbose` verbose output; also `-q` (LLM question), `-B`, `-C`, `-b`, `-c`, `-e`, `-s`, `-j`, `-f`, `--deep-crawl`, `--max-pages`, `-p/--profile`. | `crawl4ai/cli.py` lines 1016 to 1032; docs Basic Usage |
| Errors become `click.ClickException` (exit code 1, message on stderr). | `crawl4ai/cli.py` end of `crawl_cmd` |
| The Crawl4AI Cloud banner goes to stderr; `CRAWL4AI_NO_CLOUD_NOTICE=1` turns it off. | `crawl4ai/cloud_notice.py` docstring |

## PowerShell and venv behavior (general knowledge, not re-checked against a live Windows machine)

- Python venv `Scripts\Activate.ps1` defines a global `deactivate` function.
- `-ExecutionPolicy Bypass` on `powershell.exe` applies to that process only and is overridden by a Group Policy setting.
