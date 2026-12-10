---
description: 지금 대화를 복사한 새 세션을 연다(Claude Code --fork-session). 원래 세션은 그대로.
---

Claude Code의 `--resume <세션ID> --fork-session`으로 지금 대화를 갈라친 새 세션을 연다. Bash로 한 번만 실행한다:

- `ORCA_CLI_COMMAND`가 있으면(Orca 안) 새 터미널 탭에서 연다:
  `"$ORCA_CLI_COMMAND" terminal create --worktree active --title "분할한 세션" --command "CLAUDE_CONFIG_DIR='${CLAUDE_CONFIG_DIR:-$HOME/.claude}' claude --resume $CLAUDE_CODE_SESSION_ID --fork-session" --focus --json`
- 없으면(Orca 밖) 실행하지 말고, 사용자가 다른 터미널에서 붙여 넣을 명령만 보여 준다:
  `claude --resume <CLAUDE_CODE_SESSION_ID 값> --fork-session` (현재 작업 폴더에서)

`CLAUDE_CODE_SESSION_ID`가 비어 있으면 실행하지 말고 「세션 ID를 찾지 못함」이라고만 보고한다.
결과는 한 줄로: 새 탭을 열었는지, 원래 세션은 그대로라는 것. 분할한 세션은 터미널(CLI) 화면으로 열린다는 것도 덧붙인다.
