// 패널 <-> 워커 계약. 설정 모양은 scripts/hook.mjs 의 DEFAULTS와 같다.
export type Agent = 'claude' | 'codex' | 'antigravity'
export type PairSettings = {
  mode: 'pair' | 'solo'
  implementer: { agent: Agent; model: string }
  /** 모델이 받는 값 그대로(`orca agent models`의 efforts: low…xhigh·max·ultra 등). */
  implementEffort: string
  autoVerify: boolean
  verifier: { agent: Agent; model: string }
  effort: string
  allowTests: boolean
  recipient: 'agent' | 'user'
  /** code = Git 변경이 있는 턴만, general = 모든 턴의 응답(변경이 있으면 diff 포함) */
  verifyScope: 'code' | 'general'
}
export type PairState = { root: string | null; name: string; settings: PairSettings }

/** efforts: 그 모델이 받는 추론 강도. 없으면 패널이 기본 4단계를 보인다. */
export type ModelOption = { value: string; label: string; efforts?: string[] }

export type SessionRow = { sessionId: string; title: string; updatedAt: number; running: boolean }

export type SkillOrigin = 'mine' | 'downloaded'
export type SkillRow = { name: string; description: string; auto: boolean; source: string; origin: SkillOrigin; from: string }
export type ChatRow = { orcaSessionId: string; title: string; state: string }

declare module 'orca' {
  interface PluginRequests {
    /** 포커스된 워크스페이스의 설정. */
    'pair.get': { output: PairState }
    /** 그 워크스페이스 설정을 저장한다. */
    'pair.set': { input: { root: string; settings: PairSettings }; output: PairState }
    /** 에이전트가 지금 쓸 수 있는 모델(`orca agent models`). */
    'models.list': { input: { agent: Agent }; output: { models: ModelOption[] } }
    /** 포커스된 워크스페이스의 Claude Code 과거 세션(최신순). */
    'sessions.list': { output: { sessions: SessionRow[] } }
    /** 세션을 복사(--fork-session)해 새 터미널 탭으로 연다. */
    'session.fork': { input: { sessionId: string }; output: { terminalId: string } }
    /** 내 Claude Code 스킬·명령(개인·프로젝트·플러그인). */
    'skills.list': { output: { skills: SkillRow[] } }
    /** 스킬 출처를 직접 지정(skill-origins.json에 저장). */
    'skill.setOrigin': { input: { name: string; origin: SkillOrigin }; output: { ok: true } }
    /** 포커스된 워크스페이스의 실행 중 Claude 세션(작업 중 먼저). */
    'chats.list': { output: { chats: ChatRow[] } }
    'chats.send': { input: { orcaSessionId: string; text: string }; output: { accepted: boolean; detail: string } }
    /** 고른 세션에 `/이름 인자`를 보낸다. */
    'skill.run': { input: { orcaSessionId: string; name: string; args?: string }; output: { accepted: boolean; detail: string } }
  }
}
