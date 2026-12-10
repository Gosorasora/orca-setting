// 패널 <-> 워커 계약. 설정 모양은 scripts/hook.mjs 의 DEFAULTS와 같다.
export type Agent = 'claude' | 'codex'
export type PairSettings = {
  mode: 'pair' | 'solo'
  implementer: { agent: Agent; model: string }
  implementEffort: 'low' | 'medium' | 'high' | 'max'
  autoVerify: boolean
  verifier: { agent: Agent; model: string }
  effort: 'low' | 'medium' | 'high' | 'max'
  allowTests: boolean
  recipient: 'agent' | 'user'
}
export type PairState = { root: string | null; name: string; settings: PairSettings }

export type SessionRow = { sessionId: string; title: string; updatedAt: number; running: boolean }
export type VerifyResult = { output: string; verdict: 'PASS' | 'REVISE' | null; at: number }
export type ChatRow = { orcaSessionId: string; title: string; state: string }

declare module 'orca' {
  interface PluginRequests {
    /** 포커스된 워크스페이스의 설정. */
    'pair.get': { output: PairState }
    /** 그 워크스페이스 설정을 저장한다. */
    'pair.set': { input: { root: string; settings: PairSettings }; output: PairState }
    /** 포커스된 워크스페이스의 Claude Code 과거 세션(최신순). */
    'sessions.list': { output: { sessions: SessionRow[] } }
    /** 세션을 복사(--fork-session)해 새 터미널 탭으로 연다. */
    'session.fork': { input: { sessionId: string }; output: { terminalId: string } }
    /** 수동 검증을 백그라운드로 시작. 끝나면 verify.done 이벤트. */
    'verify.start': { input: { request?: string }; output: { started: true } }
    /** 마지막 수동 검증 결과. */
    'verify.last': { output: VerifyResult | null }
    /** 이 워크스페이스의 Orca 채팅(Claude). */
    'chats.list': { output: { chats: ChatRow[] } }
    /** 채팅 에이전트에게 메시지를 보낸다. */
    'chats.send': { input: { orcaSessionId: string; text: string }; output: { accepted: boolean; detail: string } }
  }
  interface PluginPanelEvents {
    'verify.done': VerifyResult
  }
}
