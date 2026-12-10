// 설정 파일을 읽고 쓴다. 훅(hook.mjs)이 같은 파일을 읽는다.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ChatRow, PairSettings, PairState, SessionRow, VerifyResult } from './protocol'

export const SETTINGS_FILE = join(homedir(), '.claude/pair-mode/settings.json')

export const DEFAULTS: PairSettings = {
  mode: 'solo',
  implementer: { agent: 'claude', model: 'claude-sonnet-5-5' },
  implementEffort: 'medium',
  autoVerify: false,
  verifier: { agent: 'claude', model: 'claude-sonnet-5-5' },
  effort: 'medium',
  allowTests: false,
  recipient: 'agent'
}

type FileShape = { default?: Partial<PairSettings>; workspaces?: Record<string, Partial<PairSettings>> }

function readAll(file: string): FileShape {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as FileShape
  } catch {
    return {}
  }
}

export function settingsFor(root: string | null, file = SETTINGS_FILE): PairSettings {
  const all = readAll(file)
  return { ...DEFAULTS, ...all.default, ...(root ? all.workspaces?.[root] : undefined) }
}

export function save(root: string, settings: PairSettings, file = SETTINGS_FILE): void {
  const all = readAll(file)
  all.workspaces = { ...all.workspaces, [root]: settings }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(all, null, 2))
}

async function focused(orca: OrcaWorkerApi): Promise<{ root: string | null; name: string }> {
  const ctx = await orca.host.call('workspace.readContext')
  if (!ctx?.workspaceId) return { root: null, name: '' }
  const { workspaces } = await orca.host.call('workspace.list')
  const row = workspaces.find((w) => w.id === ctx.workspaceId)
  return { root: row?.path ?? null, name: ctx.displayName }
}

const ID_RE = /^[0-9a-f-]{36}$/i

/** sessionId의 대화 기록(projects/<아무거나>/<id>.jsonl)이 있는 첫 Claude 설정 폴더. */
export function findConfigDir(sessionId: string, candidates: string[]): string | null {
  for (const dir of candidates) {
    try {
      const projects = join(dir, 'projects')
      if (readdirSync(projects).some((p) => existsSync(join(projects, p, `${sessionId}.jsonl`)))) return dir
    } catch {
      // 폴더 없음 — 다음 후보
    }
  }
  return null
}

export function defaultConfigDirs(): string[] {
  const profiles = join(homedir(), 'Library/Application Support/orca/claude-profiles')
  let rest: string[] = []
  try {
    rest = readdirSync(profiles).map((n) => join(profiles, n, 'home'))
  } catch {
    // 프로필 없음
  }
  return [join(homedir(), '.claude'), ...rest]
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

function run(cmd: string, args: string[], opts: { cwd?: string; timeout?: number; env?: Record<string, string | undefined> } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { ...opts, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })))
  )
}

const cli = () => process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca'

export default function activate(orca: OrcaWorkerApi): void {
  const file = process.env.PAIR_MODE_SETTINGS || SETTINGS_FILE
  orca.panels.handle('pair.get', async (): Promise<PairState> => {
    const f = await focused(orca)
    return { ...f, settings: settingsFor(f.root, file) }
  })
  orca.panels.handle('pair.set', async ({ root, settings }): Promise<PairState> => {
    save(root, settings, file)
    const f = await focused(orca)
    return { ...f, root, settings: settingsFor(root, file) }
  })

  const dirs = () => (process.env.PAIR_MODE_CONFIG_DIRS ? process.env.PAIR_MODE_CONFIG_DIRS.split(':') : defaultConfigDirs())
  const workspaceId = async (): Promise<string> => {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) throw new Error('워크스페이스를 먼저 여세요')
    return ctx.workspaceId
  }

  orca.panels.handle('sessions.list', async (): Promise<{ sessions: SessionRow[] }> => {
    const { sessions } = await orca.host.call('agent.listSessions', { workspaceId: await workspaceId(), limit: 15 })
    return {
      sessions: sessions
        .filter((x) => x.agent === 'claude')
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((x) => ({ sessionId: x.sessionId, title: x.title, updatedAt: x.updatedAt, running: x.running }))
    }
  })

  orca.panels.handle('session.fork', async ({ sessionId }): Promise<{ terminalId: string }> => {
    if (!ID_RE.test(sessionId)) throw new Error('세션 ID 형식이 올바르지 않음')
    const dir = findConfigDir(sessionId, dirs())
    if (!dir) throw new Error('세션 기록을 찾지 못함')
    const command = `CLAUDE_CONFIG_DIR=${shq(dir)} claude --resume ${sessionId} --fork-session`
    return orca.host.call('terminal.create', { workspaceId: await workspaceId(), title: '갈라친 세션', command })
  })

  let verifying = false
  orca.panels.handle('verify.last', async (): Promise<VerifyResult | null> => ((await orca.storage.get('lastVerify')) as VerifyResult | null) ?? null)
  orca.panels.handle('verify.start', async ({ request }): Promise<{ started: true }> => {
    if (verifying) throw new Error('이미 검증 중')
    const hookFile = process.env.PAIR_MODE_HOOK_PATH_FILE || join(homedir(), '.claude/pair-mode/hook-path')
    let hookPath = ''
    try {
      hookPath = readFileSync(hookFile, 'utf8').trim()
    } catch {
      // 아래에서 처리
    }
    if (!hookPath) throw new Error('훅 경로 없음: Claude Code 세션에서 메시지를 한 번 보내 주세요')
    const { root } = await focused(orca)
    if (!root) throw new Error('워크스페이스를 먼저 여세요')
    verifying = true
    const finish = (output: string) => {
      const verdict = (/VERDICT: (PASS|REVISE)/.exec(output.split('\n', 1)[0]) ?? [])[1] as VerifyResult['verdict'] | undefined
      const result: VerifyResult = { output, verdict: verdict ?? null, at: Date.now() }
      verifying = false
      void orca.storage.set('lastVerify', result).catch(() => undefined)
      orca.panels.post('verify.done', result)
    }
    const args = [hookPath, 'verify', ...(request?.trim() ? [request.trim()] : [])]
    // Orca 워커의 execPath가 Electron일 수 있어 Node 모드로 강제(진짜 node면 무시됨)
    run(process.execPath, args, { cwd: root, timeout: 600000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).then(
      ({ stdout }) => finish(stdout),
      (e: Error) => finish(`error: ${e.message}`)
    )
    return { started: true }
  })

  orca.panels.handle('chats.list', async (): Promise<{ chats: ChatRow[] }> => {
    const { root } = await focused(orca)
    if (!root) return { chats: [] }
    const { stdout } = await run(cli(), ['agent', 'list', '--worktree', `path:${root}`, '--json'])
    const parsed = JSON.parse(stdout) as { result?: { agents?: Record<string, unknown>[] }; agents?: Record<string, unknown>[] }
    const rows = parsed.result?.agents ?? parsed.agents ?? []
    return {
      chats: rows
        .filter((a) => a.kind === 'chat' && a.agent === 'claude')
        .map((a) => ({ orcaSessionId: String(a.orcaSessionId ?? a.id), title: String(a.title ?? '채팅'), state: String(a.state ?? '') }))
    }
  })

  orca.panels.handle('chats.send', async ({ orcaSessionId, text }): Promise<{ accepted: boolean; detail: string }> => {
    if (!ID_RE.test(orcaSessionId)) throw new Error('채팅 ID 형식이 올바르지 않음')
    try {
      const { stdout } = await run(cli(), ['agent', 'send', orcaSessionId, text, '--json'])
      return { accepted: true, detail: stdout.trim().slice(0, 500) }
    } catch (e) {
      return { accepted: false, detail: (e as Error).message }
    }
  })
}
