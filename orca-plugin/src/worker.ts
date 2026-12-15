// 설정 파일을 읽고 쓴다. 훅(hook.mjs)이 같은 파일을 읽는다.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ChatRow, ModelOption, PairSettings, PairState, SessionRow, SkillRow, SkillOrigin } from './protocol'

export const SETTINGS_FILE = join(homedir(), '.claude/pair-mode/settings.json')

export const DEFAULTS: PairSettings = {
  mode: 'solo',
  implementer: { agent: 'claude', model: 'claude-sonnet-5-5' },
  implementEffort: 'medium',
  autoVerify: false,
  verifier: { agent: 'claude', model: 'claude-sonnet-5-5' },
  effort: 'medium',
  allowTests: false,
  recipient: 'agent',
  verifyScope: 'code'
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

/** CLI --worktree 선택자. 같은 경로에 폴더 워크스페이스가 여럿이면 path:는 selector_ambiguous로 실패하므로 ID를 쓴다. */
export function selectorFor(id: string, kind: string, path: string): string {
  if (id.includes('::')) return `id:${id}`
  if (id.startsWith('folder:')) return id
  if (kind === 'folder') return `folder:${id}`
  return `path:${path}`
}

async function focused(orca: OrcaWorkerApi): Promise<{ root: string | null; name: string; selector: string | null }> {
  const ctx = await orca.host.call('workspace.readContext')
  if (!ctx?.workspaceId) return { root: null, name: '', selector: null }
  const { workspaces } = await orca.host.call('workspace.list')
  const row = workspaces.find((w) => w.id === ctx.workspaceId)
  return { root: row?.path ?? null, name: ctx.displayName, selector: row ? selectorFor(row.id, row.kind, row.path) : null }
}

const ID_RE = /^[0-9a-f-]{36}$/i
const TERM_RE = /^term:\S+$/ // host API로만 전달(셸 아님) — 한글 경로가 든 pty id도 허용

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

/** Orca CLI는 실패해도 stdout에 JSON 오류를 낸다. 「Command failed」 대신 그 메시지를 올린다. */
function run(cmd: string, args: string[]): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: 30000 }, (err, stdout) => {
      if (!err) return resolve({ stdout })
      let msg = ''
      try {
        msg = JSON.parse(stdout)?.error?.message ?? ''
      } catch {
        // JSON 아님 — 원래 오류
      }
      reject(msg ? new Error(`${args.slice(0, 2).join(' ')}: ${msg}`) : err)
    })
  )
}

const cli = () => process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca'

/** 최소 YAML 머리말 파서: 한 줄 값과 `>`/`|` 접힌 값만. */
export function frontmatter(text: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const out: Record<string, string> = {}
  if (!m) return out
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(lines[i])
    if (!kv) continue
    let v = kv[2].trim()
    if (/^[>|][+-]?$/.test(v)) {
      const parts: string[] = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim())
      v = parts.join(' ')
    }
    out[kv[1]] = v.replace(/^(["'])(.*)\1$/, '$2')
  }
  return out
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

type Origins = { owners: string[]; mine: string[]; downloaded: string[] }
const ORIGINS_FILE = () => process.env.PAIR_MODE_SKILL_ORIGINS || join(homedir(), '.claude/pair-mode/skill-origins.json')

function readOrigins(): Origins {
  try {
    const o = JSON.parse(readFileSync(ORIGINS_FILE(), 'utf8'))
    return { owners: o.owners ?? [], mine: o.mine ?? [], downloaded: o.downloaded ?? [] }
  } catch {
    return { owners: [], mine: [], downloaded: [] }
  }
}

let npmRootCache: string | null = null
function omcSkillNames(): Set<string> {
  let root = process.env.PAIR_MODE_NPM_ROOT
  if (!root) {
    try {
      npmRootCache ??= execFileSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 5000 }).trim()
    } catch {
      npmRootCache = '/opt/homebrew/lib/node_modules'
    }
    root = npmRootCache
  }
  return new Set(listDir(join(root, 'oh-my-claude-sisyphus/skills')))
}

type Ctx = { agents: string; lock: Record<string, { source?: string }>; omc: Set<string>; origins: Origins }
type Cls = { origin: SkillOrigin; from: string }
const MINE: Cls = { origin: 'mine', from: '' }

function classifyLocal(dir: string, folder: string, text: string, c: Ctx): Cls {
  try {
    if (lstatSync(dir).isSymbolicLink()) {
      const real = realpathSync(dir)
      const inAgents = real.startsWith(realpathSync(join(c.agents, 'skills')))
      return { origin: 'downloaded', from: (inAgents && c.lock[folder]?.source) || real }
    }
  } catch {
    // 못 읽으면 다음 규칙
  }
  if (c.lock[folder]) return { origin: 'downloaded', from: c.lock[folder].source ?? '.skill-lock' }
  // 스킬 설치 도구가 ~/.agents/skills에 받아 둔 뒤 링크 대신 복사한 경우
  if (listDir(join(c.agents, 'skills')).includes(folder)) return { origin: 'downloaded', from: '~/.agents/skills' }
  // omc는 설치할 때 일부 스킬에 omc- 접두사를 붙인다(plan → omc-plan)
  if (c.omc.has(folder) || (folder.startsWith('omc-') && c.omc.has(folder.slice(4)))) return { origin: 'downloaded', from: 'oh-my-claudecode' }
  const author = frontmatter(text).author || /^\s+author:\s*["']?([^"'\n]+)/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '')?.[1]?.trim()
  if (author) return { origin: 'downloaded', from: author }
  if (listDir(dir).some((n) => n.startsWith('LICENSE'))) return { origin: 'downloaded', from: 'LICENSE 있음' }
  return MINE
}

function skillRow(text: string | null, fallback: string, prefix: string, command: boolean, source: string, cls: (t: string) => Cls, c: Ctx): SkillRow | null {
  if (text === null) return null
  const fm = frontmatter(text)
  if (fm['user-invocable'] === 'false') return null
  const name = `${prefix}${fm.name || fallback}`
  const k = c.origins.mine.includes(name) ? MINE : c.origins.downloaded.includes(name) ? { origin: 'downloaded' as const, from: '직접 지정' } : cls(text)
  return { name, description: fm.description ?? '', auto: !command && fm['disable-model-invocation'] !== 'true', source, ...k }
}

/** pluginCls가 있으면 플러그인(전부 같은 분류), 없으면 폴더별 규칙 1~4. */
function scanDir(base: string, prefix: string, source: string, cmdSource: string, c: Ctx, pluginCls?: Cls): SkillRow[] {
  const rows: (SkillRow | null)[] = []
  for (const d of listDir(join(base, 'skills'))) {
    const dir = join(base, 'skills', d)
    rows.push(skillRow(readText(join(dir, 'SKILL.md')), d, prefix, false, source, (t) => pluginCls ?? classifyLocal(dir, d, t, c), c))
  }
  for (const f of listDir(join(base, 'commands')).filter((n) => n.endsWith('.md'))) {
    const name = f.slice(0, -3)
    const author = (t: string): Cls => {
      const a = frontmatter(t).author
      return pluginCls ?? (a ? { origin: 'downloaded', from: a } : MINE)
    }
    rows.push(skillRow(readText(join(base, 'commands', f)), name, prefix, true, cmdSource, author, c))
  }
  return rows.filter((r): r is SkillRow => r !== null)
}

export function listSkills(home: string, root: string | null): SkillRow[] {
  const agents = process.env.PAIR_MODE_AGENTS_HOME || join(homedir(), '.agents')
  let lock: Ctx['lock'] = {}
  try {
    lock = JSON.parse(readText(join(agents, '.skill-lock.json')) ?? '{}').skills ?? {}
  } catch {
    // 깨진 잠금 파일 — 무시
  }
  const c: Ctx = { agents, lock, omc: omcSkillNames(), origins: readOrigins() }
  const all = scanDir(home, '', '개인', '명령', c)
  if (root) all.push(...scanDir(join(root, '.claude'), '', '프로젝트', '프로젝트', c))
  let enabled: Record<string, boolean> = {}
  let installed: Record<string, { installPath?: string }[]> = {}
  let markets: Record<string, { source?: { repo?: string } }> = {}
  try {
    const st = JSON.parse(readText(join(home, 'settings.json')) ?? '{}')
    enabled = st.enabledPlugins ?? {}
    markets = st.extraKnownMarketplaces ?? {}
    installed = JSON.parse(readText(join(home, 'plugins/installed_plugins.json')) ?? '{}').plugins ?? {}
  } catch {
    // 깨진 JSON — 플러그인 건너뜀
  }
  for (const [key, on] of Object.entries(enabled)) {
    const installPath = installed[key]?.[0]?.installPath
    if (on !== true || !installPath) continue
    const [plugin, market = ''] = key.split('@')
    const owner = markets[market]?.source?.repo?.split('/')[0]
    const cls: Cls = owner && c.origins.owners.includes(owner) ? MINE : { origin: 'downloaded', from: key }
    all.push(...scanDir(installPath, `${plugin}:`, plugin, plugin, c, cls))
  }
  const seen = new Set<string>()
  return all.filter((r) => !seen.has(r.name) && seen.add(r.name)).sort((a, b) => a.name.localeCompare(b.name))
}

/** `orca agent models --json` 출력에서 선택지만 뽑는다. */
export function parseModels(stdout: string): ModelOption[] {
  const models: { id: string; label?: string; efforts?: { value: string }[] }[] = JSON.parse(stdout)?.result?.models ?? []
  return models.map((m) => {
    const efforts = (m.efforts ?? []).map((e) => e.value)
    return efforts.length ? { value: m.id, label: m.label || m.id, efforts } : { value: m.id, label: m.label || m.id }
  })
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export default function activate(orca: OrcaWorkerApi): void {
  const file = process.env.PAIR_MODE_SETTINGS || SETTINGS_FILE
  orca.panels.handle('pair.get', async (): Promise<PairState> => {
    const f = await focused(orca)
    return { root: f.root, name: f.name, settings: settingsFor(f.root, file) }
  })
  orca.panels.handle('pair.set', async ({ root, settings }): Promise<PairState> => {
    save(root, settings, file)
    const f = await focused(orca)
    return { root, name: f.name, settings: settingsFor(root, file) }
  })

  const dirs = () => (process.env.PAIR_MODE_CONFIG_DIRS ? process.env.PAIR_MODE_CONFIG_DIRS.split(':') : defaultConfigDirs())
  const workspaceId = async (): Promise<string> => {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) throw new Error('워크스페이스를 먼저 여세요')
    return ctx.workspaceId
  }

  orca.panels.handle('models.list', async ({ agent }) => {
    const { stdout } = await run(cli(), ['agent', 'models', '--agent', agent, '--json'])
    return { models: parseModels(stdout) }
  })
  orca.panels.handle('sessions.list', async (): Promise<{ sessions: SessionRow[] }> => {
    const { sessions } = await orca.host.call('agent.listSessions', { workspaceId: await workspaceId(), limit: 30 })
    // Orca 프로필 projects가 ~/.claude/projects 링크면 같은 세션이 두 번 온다 → 세션 ID로 한 번만.
    const seen = new Set<string>()
    return {
      sessions: sessions
        .filter((x) => x.agent === 'claude' && !seen.has(x.sessionId) && seen.add(x.sessionId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((x) => ({ sessionId: x.sessionId, title: x.title, updatedAt: x.updatedAt, running: x.running }))
    }
  })

  orca.panels.handle('session.fork', async ({ sessionId }): Promise<{ terminalId: string }> => {
    if (!ID_RE.test(sessionId)) throw new Error('세션 ID 형식이 올바르지 않음')
    const dir = findConfigDir(sessionId, dirs())
    if (!dir) throw new Error('세션 기록을 찾지 못함')
    const command = `CLAUDE_CONFIG_DIR=${shq(dir)} claude --resume ${sessionId} --fork-session`
    return orca.host.call('terminal.create', { workspaceId: await workspaceId(), title: '분할한 세션', command })
  })

  orca.panels.handle('skills.list', async (): Promise<{ skills: SkillRow[] }> => {
    const { root } = await focused(orca)
    return { skills: listSkills(process.env.PAIR_MODE_CLAUDE_HOME || join(homedir(), '.claude'), root) }
  })

  orca.panels.handle('skill.setOrigin', async ({ name, origin }): Promise<{ ok: true }> => {
    if (!/^[\w:.-]+$/.test(name)) throw new Error('스킬 이름 형식이 올바르지 않음')
    if (origin !== 'mine' && origin !== 'downloaded') throw new Error('origin 값이 올바르지 않음')
    const o = readOrigins()
    o.mine = o.mine.filter((n) => n !== name)
    o.downloaded = o.downloaded.filter((n) => n !== name)
    o[origin].push(name)
    mkdirSync(dirname(ORIGINS_FILE()), { recursive: true })
    writeFileSync(ORIGINS_FILE(), JSON.stringify(o, null, 2))
    return { ok: true }
  })

  const CHAT_ORDER = ['working', 'waiting', 'blocked']
  orca.panels.handle('chats.list', async (): Promise<{ chats: ChatRow[] }> => {
    const { selector } = await focused(orca)
    if (!selector) return { chats: [] }
    const { stdout } = await run(cli(), ['agent', 'list', '--worktree', selector, '--json'])
    const parsed = JSON.parse(stdout) as { result?: { agents?: Record<string, unknown>[] }; agents?: Record<string, unknown>[] }
    const rows = parsed.result?.agents ?? parsed.agents ?? []
    const rank = (c: ChatRow) => (CHAT_ORDER.includes(c.state) ? 0 : 1)
    const chats = rows
      .filter((a) => a.agent === 'claude')
      .map((a) => ({ orcaSessionId: String(a.orcaSessionId ?? a.id), title: String(a.title ?? '채팅'), state: String(a.state ?? '') }))
      .sort((a, b) => rank(a) - rank(b))
    // Orca에 보고하지 않은 터미널 TUI는 agent list에 없다 → 터미널 목록을 뒤에 덧붙인다.
    try {
      const { terminals } = await orca.host.call('terminal.list', { workspaceId: await workspaceId() })
      for (const t of terminals) chats.push({ orcaSessionId: `term:${t.id}`, title: `터미널 · ${t.title || t.id.slice(0, 8)}`, state: 'terminal' })
    } catch {
      // terminal.list 실패 시 agent 행만
    }
    return { chats }
  })

  const send = async (orcaSessionId: string, text: string): Promise<{ accepted: boolean; detail: string }> => {
    const term = orcaSessionId.startsWith('term:')
    if (term ? !TERM_RE.test(orcaSessionId) : !ID_RE.test(orcaSessionId)) throw new Error('채팅 ID 형식이 올바르지 않음')
    if (!text || text.length > 2000 || /[\r\n]/.test(text)) throw new Error('메시지는 2000자 이하 한 줄이어야 함')
    try {
      if (term) {
        const { accepted } = await orca.host.call('terminal.sendText', { terminalId: orcaSessionId.slice(5), text, enter: true })
        return { accepted, detail: '' }
      }
      const { stdout } = await run(cli(), ['agent', 'send', orcaSessionId, text, '--json'])
      return { accepted: true, detail: stdout.trim().slice(0, 500) }
    } catch (e) {
      return { accepted: false, detail: (e as Error).message }
    }
  }
  orca.panels.handle('chats.send', ({ orcaSessionId, text }) => send(orcaSessionId, text))
  orca.panels.handle('skill.run', ({ orcaSessionId, name, args }) => {
    if (!/^[\w:.-]+$/.test(name)) throw new Error('스킬 이름 형식이 올바르지 않음')
    if (/[\r\n]/.test(args ?? '')) throw new Error('인자는 한 줄이어야 함')
    return send(orcaSessionId, `/${name}${args ? ` ${args}` : ''}`)
  })
}
