import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { findConfigDir, selectorFor } from './worker'

test('reads defaults for the focused workspace and saves per path', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pm-')), 'settings.json')
  process.env.PAIR_MODE_SETTINGS = file
  const host = mockHost({
    capabilities: ['workspace:read'],
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'b', displayName: 'ws', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'ws', path: '/repo/ws', branch: 'b', hostId: null }], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host })
  const got = await worker.request('pair.get')
  assert.equal(got.root, '/repo/ws')
  assert.equal(got.settings.mode, 'solo')
  await worker.request('pair.set', { root: '/repo/ws', settings: { ...got.settings, mode: 'pair', autoVerify: true } })
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.workspaces['/repo/ws'].mode, 'pair')
  assert.equal((await worker.request('pair.get')).settings.autoVerify, true)
  await worker.deactivate()
})

const ID1 = '11111111-1111-1111-1111-111111111111'
const ID2 = '22222222-2222-2222-2222-222222222222'
const wsResults = {
  'workspace.readContext': { workspaceId: 'w1', branch: 'b', displayName: 'ws', terminals: [] },
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'ws', path: '/repo/ws', branch: 'b', hostId: null }], truncated: false }
}
const sess = (sessionId: string, agent: string, updatedAt: number, running = false) => ({ sessionId, agent, title: `t${updatedAt}`, workspaceId: 'w1', hostId: 'local', branch: null, createdAt: null, updatedAt, messageCount: 1, totalTokens: 1, running })

test('sessions.list keeps claude only, newest first', async () => {
  const host = mockHost({
    capabilities: ['workspace:read', 'history:read'],
    results: { ...wsResults, 'agent.listSessions': { sessions: [sess(ID1, 'claude', 1), sess('x', 'codex', 9), sess(ID2, 'claude', 5, true)], truncated: false } }
  })
  const worker = await mountWorker(main, { host })
  const { sessions } = await worker.request('sessions.list')
  assert.deepEqual(sessions.map((s) => s.sessionId), [ID2, ID1])
  assert.equal(sessions[0].running, true)
  await worker.deactivate()
})

test('findConfigDir finds the dir holding the transcript', () => {
  const a = mkdtempSync(join(tmpdir(), 'cfg-'))
  const b = mkdtempSync(join(tmpdir(), 'cfg-'))
  mkdirSync(join(b, 'projects/x'), { recursive: true })
  writeFileSync(join(b, 'projects/x', `${ID1}.jsonl`), '')
  assert.equal(findConfigDir(ID1, [a, b]), b)
  assert.equal(findConfigDir(ID2, [a, b]), null)
})

test('session.fork builds the command; refuses bad id and missing transcript', async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg'-"))
  mkdirSync(join(dir, 'projects/x'), { recursive: true })
  writeFileSync(join(dir, 'projects/x', `${ID1}.jsonl`), '')
  process.env.PAIR_MODE_CONFIG_DIRS = dir
  const host = mockHost({
    capabilities: ['workspace:read', 'terminal:send'],
    results: { ...wsResults, 'terminal.create': { terminalId: 't1' } }
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('session.fork', { sessionId: ID1 }), { terminalId: 't1' })
  await assert.rejects(worker.request('session.fork', { sessionId: 'x; echo pwned' }))
  await assert.rejects(worker.request('session.fork', { sessionId: ID2 }), /세션 기록을 찾지 못함/)
  const calls = host.calls.filter((c) => c.method === 'terminal.create')
  assert.equal(calls.length, 1)
  const cmd = (calls[0].params as { command: string }).command
  assert.equal(cmd, `CLAUDE_CONFIG_DIR='${dir.replace(/'/g, `'\\''`)}' claude --resume ${ID1} --fork-session`)
  delete process.env.PAIR_MODE_CONFIG_DIRS
  await worker.deactivate()
})

const isolate = () => {
  const t = mkdtempSync(join(tmpdir(), 'iso-'))
  process.env.PAIR_MODE_AGENTS_HOME = join(t, 'agents')
  process.env.PAIR_MODE_NPM_ROOT = join(t, 'npm')
  process.env.PAIR_MODE_SKILL_ORIGINS = join(t, 'pm/skill-origins.json')
  return t
}
const put = (f: string, t: string) => (mkdirSync(join(f, '..'), { recursive: true }), writeFileSync(f, t))
test('skills.list merges personal, project, plugin skills and commands', async () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  put(join(home, 'skills/auto-one/SKILL.md'), '---\nname: auto-one\ndescription: >\n  첫째 줄\n  둘째 줄\n---\nbody')
  put(join(home, 'skills/manual-one/SKILL.md'), '---\ndescription: "수동"\ndisable-model-invocation: true\n---\n')
  put(join(home, 'skills/hidden/SKILL.md'), '---\nuser-invocable: false\n---\n')
  put(join(home, 'commands/cmd.md'), '---\ndescription: c\n---\n')
  const inst = join(home, 'cache/pl')
  put(join(inst, 'skills/ps/SKILL.md'), '---\ndescription: p\n---\n')
  put(join(inst, 'commands/pc.md'), 'no frontmatter')
  put(join(home, 'settings.json'), JSON.stringify({ enabledPlugins: { 'pl@mk': true, 'off@mk': false } }))
  put(join(home, 'plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'pl@mk': [{ installPath: inst }], 'off@mk': [{ installPath: inst }] } }))
  process.env.PAIR_MODE_CLAUDE_HOME = home
  isolate()
  const host = mockHost({ capabilities: ['workspace:read'], results: wsResults })
  const worker = await mountWorker(main, { host })
  const { skills } = await worker.request('skills.list')
  const by = Object.fromEntries(skills.map((s) => [s.name, s]))
  assert.deepEqual(Object.keys(by).sort(), ['auto-one', 'cmd', 'manual-one', 'pl:pc', 'pl:ps'])
  assert.deepEqual(by['auto-one'], { name: 'auto-one', description: '첫째 줄 둘째 줄', auto: true, source: '개인', origin: 'mine', from: '' })
  assert.equal(by['manual-one'].auto, false)
  assert.equal(by['cmd'].source, '명령')
  assert.equal(by['pl:ps'].source, 'pl')
  assert.equal(by['pl:pc'].auto, false)
  delete process.env.PAIR_MODE_CLAUDE_HOME
  await worker.deactivate()
})

test('skill.run sends "/name args" through the CLI; rejects bad name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-'))
  const out = join(dir, 'out.txt')
  const bin = join(dir, 'orca')
  writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > '${out}'\necho '{}'\n`, { mode: 0o755 })
  process.env.ORCA_CLI_COMMAND = bin
  const host = mockHost({ capabilities: ['workspace:read', 'terminal:send'], results: wsResults })
  const worker = await mountWorker(main, { host })
  const r = await worker.request('skill.run', { orcaSessionId: ID1, name: 'pl:verify', args: 'a b' })
  assert.equal(r.accepted, true)
  assert.equal(readFileSync(out, 'utf8'), `agent\nsend\n${ID1}\n/pl:verify a b\n--json\n`)
  await assert.rejects(worker.request('skill.run', { orcaSessionId: ID1, name: 'x; rm' }))
  await assert.rejects(worker.request('skill.run', { orcaSessionId: ID1, name: 'ok', args: 'a\nb' }))
  delete process.env.ORCA_CLI_COMMAND
  await worker.deactivate()
})

test('chats.list appends terminals; skill.run to term: id uses terminal.sendText', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-'))
  const bin = join(dir, 'orca')
  writeFileSync(bin, `#!/bin/sh\necho '{"agents":[{"agent":"claude","id":"${ID1}","title":"A","state":"idle"}]}'\n`, { mode: 0o755 })
  process.env.ORCA_CLI_COMMAND = bin
  const host = mockHost({
    capabilities: ['workspace:read', 'terminal:send'],
    results: { ...wsResults, 'terminal.list': { terminals: [{ id: 'h1', title: 'notion' }, { id: 'abcdef123456' }], truncated: false }, 'terminal.sendText': { accepted: true } }
  })
  const worker = await mountWorker(main, { host })
  const { chats } = await worker.request('chats.list')
  assert.deepEqual(chats.map((c) => [c.orcaSessionId, c.title, c.state]), [
    [ID1, 'A', 'idle'],
    ['term:h1', '터미널 · notion', 'terminal'],
    ['term:abcdef123456', '터미널 · abcdef12', 'terminal']
  ])
  const r = await worker.request('skill.run', { orcaSessionId: 'term:h1', name: 'pl:verify', args: 'a b' })
  assert.deepEqual(r, { accepted: true, detail: '' })
  const c = host.calls.filter((x) => x.method === 'terminal.sendText')
  assert.deepEqual(c[0].params, { terminalId: 'h1', text: '/pl:verify a b', enter: true })
  await assert.rejects(worker.request('chats.send', { orcaSessionId: 'term:x; rm', text: 'hi' }))
  delete process.env.ORCA_CLI_COMMAND
  await worker.deactivate()
})

test('skill origin rules 1-6 and override file', async () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  const t = isolate()
  const agents = process.env.PAIR_MODE_AGENTS_HOME as string
  const sk = (d: string, extra = '') => put(join(home, 'skills', d, 'SKILL.md'), `---\ndescription: x\n${extra}---\n`)
  // 1: symlink into agents (with lock source) and symlink elsewhere
  put(join(agents, 'skills/linked/SKILL.md'), '---\ndescription: x\n---\n')
  put(join(agents, '.skill-lock.json'), JSON.stringify({ version: 1, skills: { linked: { source: 'owner/repo' }, locked: { source: 'a/b' } } }))
  mkdirSync(join(home, 'skills'), { recursive: true })
  symlinkSync(join(agents, 'skills/linked'), join(home, 'skills/linked'))
  put(join(t, 'elsewhere/SKILL.md'), '---\ndescription: x\n---\n')
  symlinkSync(join(t, 'elsewhere'), join(home, 'skills/ext'))
  sk('locked') // 2
  put(join(t, 'npm/oh-my-claude-sisyphus/skills/omcish/SKILL.md'), '') // 3
  sk('omcish')
  sk('authored', 'author: Someone\n') // 4
  sk('nested', 'metadata:\n  author: Nest\n')
  sk('licensed')
  put(join(home, 'skills/licensed/LICENSE.txt'), 'MIT')
  sk('plain') // 6
  sk('forced-down'); sk('forced-mine', 'author: X\n')
  mkdirSync(join(home, 'skills/.trash'), { recursive: true }) // no SKILL.md
  // 5: plugins
  const pa = join(t, 'pa'), pb = join(t, 'pb')
  put(join(pa, 'skills/s/SKILL.md'), '---\ndescription: x\n---\n')
  put(join(pb, 'skills/s/SKILL.md'), '---\ndescription: x\n---\n')
  put(join(home, 'settings.json'), JSON.stringify({ enabledPlugins: { 'pa@ma': true, 'pb@mb': true }, extraKnownMarketplaces: { ma: { source: { repo: 'me/market' } }, mb: { source: { repo: 'them/market' } } } }))
  put(join(home, 'plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'pa@ma': [{ installPath: pa }], 'pb@mb': [{ installPath: pb }] } }))
  put(process.env.PAIR_MODE_SKILL_ORIGINS as string, JSON.stringify({ owners: ['me'], mine: ['forced-mine'], downloaded: ['forced-down'] }))
  process.env.PAIR_MODE_CLAUDE_HOME = home
  const worker = await mountWorker(main, { host: mockHost({ capabilities: ['workspace:read'], results: wsResults }) })
  const by = Object.fromEntries((await worker.request('skills.list')).skills.map((s) => [s.name, `${s.origin}:${s.from}`]))
  assert.deepEqual(by, {
    authored: 'downloaded:Someone', ext: `downloaded:${realpathSync(join(t, 'elsewhere'))}`, 'forced-down': 'downloaded:직접 지정', 'forced-mine': 'mine:',
    licensed: 'downloaded:LICENSE 있음', linked: 'downloaded:owner/repo', locked: 'downloaded:a/b', nested: 'downloaded:Nest', omcish: 'downloaded:oh-my-claudecode',
    'pa:s': 'mine:', 'pb:s': 'downloaded:pb@mb', plain: 'mine:'
  })
  await worker.request('skill.setOrigin', { name: 'plain', origin: 'downloaded' })
  await worker.request('skill.setOrigin', { name: 'forced-down', origin: 'mine' })
  const saved = JSON.parse(readFileSync(process.env.PAIR_MODE_SKILL_ORIGINS as string, 'utf8'))
  assert.deepEqual(saved, { owners: ['me'], mine: ['forced-mine', 'forced-down'], downloaded: ['plain'] })
  await assert.rejects(worker.request('skill.setOrigin', { name: 'a b', origin: 'mine' }))
  for (const k of ['PAIR_MODE_CLAUDE_HOME', 'PAIR_MODE_AGENTS_HOME', 'PAIR_MODE_NPM_ROOT', 'PAIR_MODE_SKILL_ORIGINS']) delete process.env[k]
  await worker.deactivate()
})

test('selectorFor: exact ids beat path (same-path folder workspaces are ambiguous)', () => {
  assert.equal(selectorFor('repo1::/a/b', 'worktree', '/a/b'), 'id:repo1::/a/b')
  assert.equal(selectorFor('folder:f1', 'folder', '/a'), 'folder:f1')
  assert.equal(selectorFor('f1', 'folder', '/a'), 'folder:f1')
  assert.equal(selectorFor('w1', 'worktree', '/a'), 'path:/a')
})

test('chats.list passes the exact workspace selector and surfaces CLI JSON errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-'))
  const bin = join(dir, 'orca')
  const argsFile = join(dir, 'args')
  writeFileSync(bin, `#!/bin/sh\necho "$@" > ${argsFile}\necho '{"ok":false,"error":{"message":"More than one workspace matches"}}'\nexit 1\n`, { mode: 0o755 })
  process.env.ORCA_CLI_COMMAND = bin
  const host = mockHost({
    capabilities: ['workspace:read', 'terminal:send'],
    results: {
      'workspace.readContext': { workspaceId: 'folder:f2', branch: '', displayName: 'krjp', terminals: [] },
      'workspace.list': { workspaces: [
        { id: 'folder:f1', kind: 'folder', name: 'a', path: '/same', branch: null, hostId: null },
        { id: 'folder:f2', kind: 'folder', name: 'krjp', path: '/same', branch: null, hostId: null }
      ], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('chats.list'), /agent list: More than one workspace matches/)
  assert.equal(readFileSync(argsFile, 'utf8').trim(), 'agent list --worktree folder:f2 --json')
  delete process.env.ORCA_CLI_COMMAND
  await worker.deactivate()
})

test('parseModels reads orca agent models --json', () => {
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map((value) => ({ value, label: value }))
  const out = JSON.stringify({ ok: true, result: { agent: 'codex', models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', efforts }, { id: 'x', efforts: [] }] } })
  assert.deepEqual(main.parseModels(out), [
    { value: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
    { value: 'x', label: 'x' }
  ])
})
