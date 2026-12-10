// 설정 파일을 읽고 쓴다. 훅(hook.mjs)이 같은 파일을 읽는다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { PairSettings, PairState } from './protocol'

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
}
