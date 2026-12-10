# 에이전트 설정 (Agent Settings)

[한국어](README.md) | [English](README.en.md)

**Orca용 Claude Code 페어 모드와 세션 도구.** 워크스페이스별로 「누가 구현하고, 누가 검증하는가」를 사이드바에서 고릅니다.

<!-- 스크린샷: docs/screenshots/panel-dark.png, panel-light.png (Orca 창을 숨긴 상태에서 `orca plugin shot . --scenario readme`로 생성) -->

## 왜 만들었나

- 메인 Claude Code는 **지휘자**입니다. 조사·설계·판단·검토는 직접 하고, 코드 구현은 Claude 또는 Codex 구현 담당에게 위임합니다.
- 턴이 끝나면 **다른 모델**이 변경(diff)을 읽기 전용으로 검증해 `VERDICT: PASS` / `VERDICT: REVISE`를 냅니다. REVISE면 메인에게 1회만 돌려보냅니다.
- 이 모든 설정을 Orca 사이드바 패널 하나에서 워크스페이스별로 바꿉니다.
- [Bridge](https://github.com/TAEW00KIM/bridge)의 페어 모드·교차 검증 아이디어에서 출발했습니다.

## 기능과 담당

| 패널 항목 | 하는 일 | 실제로 처리하는 곳 |
|---|---|---|
| 모드 | 페어(위임) / 단독(끔) | Orca 패널이 저장, UserPromptSubmit 훅이 읽음 |
| 구현 담당 + 추론 강도 | 코드 구현을 맡길 에이전트·모델·강도 | UserPromptSubmit 훅이 메인에 「구현은 위임」 지시를 붙임 |
| 자동 검증 | 코드가 바뀐 턴 끝에 자동 검증 | Claude Code Stop 훅 |
| 검증기 + 추론 강도 | 검증을 맡길 에이전트·모델·강도 | Stop 훅이 읽기 전용 자식 프로세스로 실행 |
| 테스트 실행 허용 | 검증기가 테스트 명령을 돌려도 되는지 | Stop 훅 (허용 목록만) |
| 수신 대상 | REVISE를 메인에 회송할지, 나에게만 보일지 | Stop 훅 |
| 수동 검증 | 지금 diff 검증 | `/verify` 명령 |
| 세션 분할 | 지금 대화를 복사한 새 세션을 새 터미널 탭으로 | 패널 워커 → `claude --fork-session` (`/fork-session` 명령도 있음) |
| 스킬 | 내 스킬·명령을 자동/수동, 내가 만든 것/다운로드로 분류해 보고, 고른 세션에 `/이름 인자` 전송 | 패널 워커 → `orca agent send` |

## 동작 흐름

```mermaid
sequenceDiagram
  actor U as 사용자
  participant M as 메인 Claude
  participant I as 구현 담당
  participant H as Stop 훅
  participant V as 검증기
  U->>M: 요청 (UserPromptSubmit 훅이 위임 지시 추가)
  M->>I: 코드 구현 위임
  I-->>M: 변경 완료
  M-->>H: 턴 종료
  H->>V: git diff 검증 (읽기 전용)
  V-->>H: PASS 또는 REVISE
  H-->>M: REVISE면 1회만 회송
  M->>I: 수정 위임
```

## 설치

> 비공개 레포라 초대받은 GitHub 계정으로 로그인돼 있어야 받을 수 있습니다(`gh auth login` 또는 git credential).

**(a) Orca 패널**

```
orca plugin install https://github.com/Gosorasora/orca-setting/tree/main/orca-plugin
```

설치할 때 승인할 권한: 신뢰 워커(설정 파일 읽기·쓰기), `workspace:read`(워크스페이스 경로), `history:read`(세션 목록), `terminal:send`(분할한 세션을 새 탭으로 열기).

**(b) Claude Code 플러그인** (훅, `/verify`, `/fork-session`)

```
claude plugin marketplace add Gosorasora/orca-setting
claude plugin install pair-mode@orca-setting
```

설치 후 세션에서 메시지를 한 번 보내면 훅이 자기 경로를 `~/.claude/pair-mode/hook-path`에 등록하고, `/verify`가 그 경로를 씁니다. 패널만 쓰면 설정은 저장되지만 동작은 (b)가 있어야 합니다.

## 요구 사항

- Orca 1.4.259 이상
- Claude Code (`claude` CLI), Node 20 이상
- (선택) `codex` CLI: Codex를 구현 담당이나 검증기로 쓸 때

## 설정 파일

- `~/.claude/pair-mode/settings.json`: 패널이 씁니다. 워크스페이스 경로별로 저장하고, 없으면 `default`를 씁니다.
- `~/.claude/pair-mode/skill-origins.json`: 스킬을 「내가 만든 것 / 다운로드」로 직접 지정한 기록.

```json
{ "default": { "mode": "pair", "autoVerify": true },
  "workspaces": { "/path/to/repo": { "implementer": { "agent": "codex", "model": "<모델>" } } } }
```

항목: `mode`, `implementer`, `implementEffort`, `autoVerify`, `verifier`, `effort`, `allowTests`, `recipient`.

## 검증기 명령과 안전

- Claude 검증기: 읽기 전용 도구만 허용(Write·Edit 차단, git 조회 명령만).
- Codex 검증기: 항상 `-s read-only`.
- 테스트 실행은 `allowTests`를 켰을 때만, 허용 목록(`npm test`, `npm run test`, `npx jest`, `npx tsc`, `pytest`)만.
- 검증기 자식 프로세스는 `PAIR_MODE_VERIFIER`로 훅 재귀를 막고, 자동 회송은 턴당 1회뿐입니다.

## 한계와 알려진 점

- 모델 목록은 패널에 고정돼 있습니다. 새 모델은 `orca-plugin/src/panel.tsx`의 `MODELS`에 추가하세요.
- 자동 검증은 코드가 바뀐 턴에만 돌고, 회송은 1회입니다.
- 스킬 분류는 휴리스틱입니다. 틀리면 패널의 「내가 만든 스킬」 스위치로 고칩니다.
- `orca agent send`와 세션 분할은 Orca CLI가 `/Applications/Orca.app`에 있다고 가정합니다(`ORCA_CLI_COMMAND`로 바꿀 수 있음).

## 개발

```
node --test scripts/hook.test.mjs
orca plugin test ./orca-plugin
```

테스트는 `PAIR_MODE_HOME`을 임시 폴더로 돌려 실제 설정을 건드리지 않습니다.

## 크레딧·라이선스

[Bridge](https://github.com/TAEW00KIM/bridge)(MIT)에서 영감을 받았습니다. MIT 라이선스.
