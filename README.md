# claude-pair-mode

Claude Code용 **페어 모드** 플러그인과 Orca 설정 패널.

- 메인 Claude는 오케스트레이터: 조사·설계·판단·검토는 직접, 코드 구현은 구현 담당(Claude 또는 Codex)에게 위임합니다.
- 자동 검증: 턴이 끝났을 때 변경(diff)이 있으면 읽기 전용 검증기가 `VERDICT: PASS` / `VERDICT: REVISE`를 내고, REVISE면 메인에게 1회만 회송합니다.
- `/verify`: 지금 git diff를 수동으로 검증합니다.
- `/fork-session`: 지금 대화를 복사한 새 세션을 엽니다(원래 세션은 그대로).
- Orca 패널: 워크스페이스별로 모드·모델·검증 옵션을 고르고, 현재 세션을 복사한 새 세션으로 분할하는 사이드바. 수동 검증은 패널이 아니라 `/verify`로 합니다.

## 요구 사항

- `claude` CLI, Node 20 이상
- (선택) `codex` CLI — Codex를 구현 담당이나 검증기로 쓸 때
- (선택) Orca — 설정 패널을 쓸 때

## 설치

### Claude Code

```
/plugin marketplace add Gosorasora/claude-pair-mode
/plugin install pair-mode@gosorasora-pair-mode
```

로컬 사본으로 설치하려면 첫 줄을 `/plugin marketplace add ~/dev/claude-pair-mode`로 바꿉니다.
설치 후 세션에서 메시지를 한 번 보내면 훅이 자기 경로를 `~/.claude/pair-mode/hook-path`에 등록하고, `/verify`가 그 경로를 씁니다.

### Orca 패널

```
orca plugin install <경로-또는-git-주소>/orca-plugin
```

설치할 때 승인이 필요하며, 요청하는 접근 권한은 다음과 같습니다.

- 신뢰 워커 실행(trusted-worker): 설정 파일(`~/.claude/pair-mode/settings.json`)을 읽고 쓰기 위해
- `workspace:read`: 현재 워크스페이스 경로를 알기 위해
- `history:read`: 세션 분할할 세션 목록을 보여 주기 위해
- `terminal:send`: 분할한 세션을 새 터미널 탭으로 열기 위해

패널의 「스킬」 절은 내 스킬·명령(`~/.claude`, 프로젝트 `.claude`, 켜 둔 플러그인)을 자동/수동 표시와 함께 보여 주고, 고른 실행 중 Claude 세션에 `/이름 인자`를 보냅니다(Orca CLI `agent send`).

## 설정

위치: `~/.claude/pair-mode/settings.json` (패널이 씁니다). 워크스페이스 경로별로 저장하고, 없으면 `default`를 씁니다.

| 항목 | 뜻 |
|---|---|
| `mode` | `pair`(오케스트레이터 + 위임) 또는 `solo`(끔) |
| `implementer` | 구현 담당 `{agent: claude\|codex, model}` |
| `implementEffort` | 구현 담당의 추론 강도 `low\|medium\|high\|max` |
| `autoVerify` | 턴이 끝날 때 자동 검증 여부(pair 모드에서만) |
| `verifier` | 검증기 `{agent, model}` |
| `effort` | 검증기의 추론 강도 |
| `allowTests` | 검증기가 테스트 명령(npm test, jest, tsc, pytest)을 돌려도 되는지 |
| `recipient` | `agent`는 메인에 회송, `user`는 사용자에게만 표시 |

예:

```json
{ "default": { "mode": "pair", "autoVerify": true },
  "workspaces": { "/path/to/repo": { "implementer": { "agent": "codex", "model": "<모델>" } } } }
```

## 안전

- 검증기는 읽기 전용입니다. 파일 편집 도구(Write·Edit)는 막고 git 조회 명령만 허용합니다.
- Codex 검증기는 `allowTests`와 무관하게 항상 `-s read-only`로 돕니다.
- 테스트 실행은 허용 목록(`npm test`, `npm run test`, `npx jest`, `npx tsc`, `pytest`)만, `allowTests`를 켰을 때만 허용합니다.
- 검증기 자식 프로세스는 `PAIR_MODE_VERIFIER`로 훅 재귀를 막고, 자동 회송은 턴당 1회뿐입니다.

## 개발

```
node --test scripts/hook.test.mjs
orca plugin test ./orca-plugin
```

테스트는 `PAIR_MODE_HOME`을 임시 폴더로 돌려 실제 `~/.claude/pair-mode`를 건드리지 않습니다.

## 라이선스·참고

MIT. 검증 규칙은 Bridge(github.com/TAEW00KIM/bridge, MIT)의 페어 모드 규칙을 참고했습니다.
