import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineCheck } from 'orca/testing'

// 실제 Orca CLI 대신 빈 채팅 목록을 돌려주는 가짜.
const fake = join(mkdtempSync(join(tmpdir(), 'pm-cli-')), 'orca')
writeFileSync(fake, '#!/bin/sh\necho \'{"result":{"agents":[]}}\'\n')
chmodSync(fake, 0o755)
process.env.ORCA_CLI_COMMAND = fake

const ws = {
  'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'my-ws', terminals: [] },
  'agent.listSessions': { sessions: [], truncated: false },
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'my-ws', path: '/repo/my-ws', branch: 'main', hostId: null }], truncated: false }
}
export default defineCheck({
  solo: { capabilities: ['workspace:read', 'history:read', 'storage:own'], results: ws },
  noWorkspace: { capabilities: ['workspace:read'], results: { 'workspace.readContext': null } }
})
