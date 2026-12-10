---
description: 페어 모드 검증기로 지금 git diff를 수동 검증(PASS/REVISE)
argument-hint: [검증할 요청 설명]
---

워크스페이스 루트에서 Bash(timeout 600000)로 실행한다:

`node "$(cat "$HOME/.claude/pair-mode/hook-path")" verify "$ARGUMENTS"`

`~/.claude/pair-mode/hook-path` 파일이 없으면 실행하지 말고, 세션에서 메시지를 한 번 보내 달라고(훅이 첫 프롬프트에서 경로를 등록한다) 안내한다. 경로를 추측하지 않는다.

`$ARGUMENTS`가 비어 있으면 사용자의 가장 최근 요청을 한 줄로 적어 인자로 넘긴다.

결과 처리:
- `VERDICT: REVISE` — 지적마다 실제 코드와 대조해 확인하고, 타당한 것만 고친다(페어 모드가 켜져 있으면 지시대로 구현 담당에게 위임). 고친 지적과 기각한 지적(이유 포함)을 보고한다.
- `PASS` — 통과했다고 한 줄로 보고한다.
- `변경 없음`·`검증 불가`·`형식 이상`·`실패` — 그대로 한 줄로 보고하고 재시도하지 않는다.
