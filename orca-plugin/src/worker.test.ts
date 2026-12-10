import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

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
