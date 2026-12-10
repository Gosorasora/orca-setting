import { defineCheck } from 'orca/testing'

const ws = {
  'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'my-ws', terminals: [] },
  'agent.listSessions': { sessions: [], truncated: false },
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'my-ws', path: '/repo/my-ws', branch: 'main', hostId: null }], truncated: false }
}
export default defineCheck({
  solo: { capabilities: ['workspace:read', 'history:read'], results: ws },
  noWorkspace: { capabilities: ['workspace:read'], results: { 'workspace.readContext': null } }
})
