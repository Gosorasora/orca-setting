# Agent Settings

[한국어](README.md) | [English](README.en.md)

**Claude Code pair mode and session tools for Orca.** Pick, per workspace and from the sidebar, who implements and who verifies.

<!-- Screenshots: docs/screenshots/panel-dark.png, panel-light.png (generate with `orca plugin shot . --scenario readme` while the Orca window is hidden) -->

## Why

- The main Claude Code session is the **conductor**: it researches, designs, decides and reviews, and delegates code writing to an implementer (Claude or Codex).
- When a turn ends, a **different model** reviews the diff read-only and answers `VERDICT: PASS` or `VERDICT: REVISE`. On REVISE the main session gets it back exactly once.
- All of this is configured per workspace from one Orca sidebar panel.
- Inspired by the pair mode and cross-verification ideas of [Bridge](https://github.com/TAEW00KIM/bridge).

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

> The repo is private: you must be signed in (`gh auth login` or a git credential) with a GitHub account that was invited.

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

## Requirements

- Orca 1.4.259 or later
- Claude Code (`claude` CLI), Node 20+
- Optional: `codex` CLI, to use Codex as implementer or verifier

## Files

- `~/.claude/pair-mode/settings.json`: written by the panel, per workspace path, falling back to `default`.
- `~/.claude/pair-mode/skill-origins.json`: your manual "mine / downloaded" skill overrides.

Keys: `mode`, `implementer`, `implementEffort`, `autoVerify`, `verifier`, `effort`, `allowTests`, `recipient`.

## Verifier commands and safety

- Claude verifier: read-only tools only (Write/Edit blocked, git read commands only).
- Codex verifier: always `-s read-only`.
- Tests run only when `allowTests` is on, and only from an allowlist (`npm test`, `npm run test`, `npx jest`, `npx tsc`, `pytest`).
- The verifier child sets `PAIR_MODE_VERIFIER` to prevent hook recursion; automatic send-back happens once per turn.

## Limitations

- The model list is hardcoded in the panel (`MODELS` in `orca-plugin/src/panel.tsx`).
- Auto verification runs only on turns that changed code; send-back is once.
- Skill classification is heuristic; fix it with the panel's "my skill" switch.
- Session split and `orca agent send` assume the Orca CLI at `/Applications/Orca.app` (override with `ORCA_CLI_COMMAND`).

## Development

```
node --test scripts/hook.test.mjs
orca plugin test ./orca-plugin
```

## Credits and license

Inspired by [Bridge](https://github.com/TAEW00KIM/bridge) (MIT). MIT licensed.
