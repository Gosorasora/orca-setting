# Agent Settings

[한국어](README.md) | [English](README.en.md)

**Claude Code pair mode and session tools for Orca.** Pick, per workspace and from the sidebar, who implements and who verifies.


## Why

- The main Claude Code session is the **conductor**: it researches, designs, decides and reviews, and delegates code writing to an implementer (Claude, Codex or Antigravity).
- When a turn ends, a **different model** reviews the diff read-only and answers `VERDICT: PASS` or `VERDICT: REVISE`. On REVISE the main session gets it back exactly once.
- All of this is configured per workspace from one Orca sidebar panel.

## What does what

| Panel item | What it does | Handled by |
|---|---|---|
| Mode | Pair (delegate) / Solo (off) | Panel saves it, UserPromptSubmit hook reads it |
| Implementer + effort | Agent, model and effort for coding | UserPromptSubmit hook adds a "delegate implementation" instruction |
| Auto verify | Verify automatically at the end of a turn with changes | Claude Code Stop hook |
| Verifier + effort | Agent, model and effort for verification | Stop hook, as a read-only child process |
| Allow tests | Lets the verifier run test commands | Stop hook (allowlist only) |
| Recipient | Send REVISE back to main, or show it to you only | Stop hook |
| Manual verify | Verify the current diff now | `/verify` command |
| Session split | Open a copy of the current conversation in a new terminal tab | Panel worker -> `claude --fork-session` (also `/fork-session`) |
| Skills | Browse your skills/commands (auto/manual, mine/downloaded) and send `/name args` to a chosen session | Panel worker -> `orca agent send` |

## Flow

```mermaid
sequenceDiagram
  actor U as User
  participant M as Main Claude
  participant I as Implementer
  participant H as Stop hook
  participant V as Verifier
  U->>M: Request (UserPromptSubmit hook adds delegation rule)
  M->>I: Delegate implementation
  I-->>M: Changes done
  M-->>H: Turn ends
  H->>V: Verify git diff (read-only)
  V-->>H: PASS or REVISE
  H-->>M: On REVISE, sent back once
  M->>I: Delegate the fix
```

## Install


**(a) Orca panel**

```
orca plugin install https://github.com/Gosorasora/orca-setting/tree/main/orca-plugin
```

Permissions you approve: trusted worker (reads/writes the settings file), `workspace:read`, `history:read` (session list), `terminal:send` (open the split session in a new tab).

**(b) Claude Code plugin** (hooks, `/verify`, `/fork-session`)

```
claude plugin marketplace add Gosorasora/orca-setting
claude plugin install pair-mode@orca-setting
```

After install, send one message in a session: the hook registers its path in `~/.claude/pair-mode/hook-path`, which `/verify` uses. The panel alone only stores settings; (b) is what acts on them.

**(c) If you got a zip link** (no GitHub account needed)

```
unzip orca-setting.zip -d ~
orca plugin install ~/orca-setting/orca-plugin
claude plugin marketplace add ~/orca-setting
claude plugin install pair-mode@orca-setting
```

## Usage (setting up agents in Orca)

1. Open the "에이전트 설정" (Agent Settings) panel in Orca's right sidebar. The current workspace name is shown at the top; settings are saved per workspace and apply from the next message.
2. **Mode**: "페어" (pair) makes the main Claude research, design and review only, delegating code edits to the implementer. "단독" (solo) lets the main session do everything.
3. **Implementer / effort**: pick the agent (Claude, Codex or Antigravity), model and effort that writes the code; the effort list is whatever Orca reports for that model (e.g. Low–Ultra and Persistent for GPT-6.3-Astra).
4. **Auto verify**: when on, the verifier checks the changed code at the end of every turn that changed code. When off, type `/verify` in the chat whenever you want a check.
   - **Usage scope** (right under Mode): "Coding" checks only turns that changed Git state (default). "General" checks the final answer of every turn — questions, docs, research — also in non-Git folder workspaces, with the diff when code changed. It calls the verifier every turn, so it is slower and costs more.
5. **Verifier / effort**: preferably a different model from the implementer (e.g. Claude implements, Codex verifies).
6. **Allow tests**: lets the verifier run tests too. Turn on for repos with fast unit tests only; off if tests touch databases or external services.
7. **Recipient**: "메인 에이전트" sends REVISE findings back to the main session once so it fixes them; "나에게만 표시" only shows them on screen.
8. **Session split** (collapsed): pick a session and press "세션 분할하기" to open a copy of that conversation in a new terminal tab. The original stays as is.
9. **Skills** (collapsed): filter by mine / downloaded / all, pick a skill and press "실행" to send `/name extra` to the chosen session. "자동" skills can be triggered just by asking; "수동" ones only run as `/name`.

## Requirements

- Orca 1.4.259 or later
- Claude Code (`claude` CLI), Node 20+
- Optional: `codex` CLI, to use Codex as implementer or verifier
- Optional: `agy` CLI, to use Antigravity (Gemini) as implementer or verifier

## Files

- `~/.claude/pair-mode/settings.json`: written by the panel, per workspace path, falling back to `default`.
- `~/.claude/pair-mode/skill-origins.json`: your manual "mine / downloaded" skill overrides.

Keys: `mode`, `implementer`, `implementEffort`, `autoVerify`, `verifier`, `effort`, `allowTests`, `recipient`, `verifyScope` (`code`|`general`).

Non-Git folder workspaces are keyed by the folder path.

## Verifier commands and safety

- Claude verifier: read-only tools only (Write/Edit blocked, git read commands only).
- Codex verifier: always `-s read-only`.
- Antigravity verifier: always read-only like Codex (regardless of `allowTests`): it reads files, while writes, shell commands and MCP are denied by permission rules. agy cannot express "only these commands", so it does not run tests. The prompt goes as an argument because `agy -p` does not read stdin.
- Antigravity implementer: edits and runs commands inside `--sandbox`, like Codex `workspace-write` (writes to the home folder are blocked).
- Tests run only when `allowTests` is on, and only from an allowlist (`npm test`, `npm run test`, `npx jest`, `npx tsc`, `pytest`).
- The verifier child sets `PAIR_MODE_VERIFIER` to prevent hook recursion; automatic send-back happens once per turn.

## Limitations

- The panel loads model choices from `orca agent models --agent <id>` when it opens, so new models appear as soon as Orca knows them. If the CLI fails it falls back to `MODELS` in `orca-plugin/src/panel.tsx`.
- Auto verification runs only on turns that changed code; send-back is once.
- Skill classification is heuristic; fix it with the panel's "my skill" switch.
- Session split and `orca agent send` assume the Orca CLI at `/Applications/Orca.app` (override with `ORCA_CLI_COMMAND`).

## Development

```
node --test scripts/hook.test.mjs
orca plugin test ./orca-plugin
```
