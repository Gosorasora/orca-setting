import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { findConfigDir } from './worker'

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

test('chats.send refuses a bad id without running anything', async () => {
  const worker = await mountWorker(main, { host: mockHost({ capabilities: ['workspace:read'], results: wsResults }) })
  await assert.rejects(worker.request('chats.send', { orcaSessionId: 'nope', text: 'x' }))
  await worker.deactivate()
})
