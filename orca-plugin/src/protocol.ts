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

declare module 'orca' {
  interface PluginRequests {
    /** 포커스된 워크스페이스의 설정. */
    'pair.get': { output: PairState }
    /** 그 워크스페이스 설정을 저장한다. */
    'pair.set': { input: { root: string; settings: PairSettings }; output: PairState }
  }
}
