import { defineCheck } from 'orca/testing'

const ws = {
  'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'my-ws', terminals: [] },
  'agent.listSessions': { sessions: [], truncated: false },
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'my-ws', path: '/repo/my-ws', branch: 'main', hostId: null }], truncated: false }
}
const readme = {
  ...ws,
  'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'my-app', terminals: [] },
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'my-app', path: '/repo/my-app', branch: 'main', hostId: null }], truncated: false },
  'agent.listSessions': {
    sessions: [
      { sessionId: '11111111-1111-1111-1111-111111111111', title: '결제 API 리팩터링', updatedAt: 1760000000000, running: true },
      { sessionId: '33333333-3333-3333-3333-333333333333', title: '로그인 오류 수정', updatedAt: 1759990000000, running: false }
    ],
    truncated: false
  }
}
export default defineCheck({
  readme: { capabilities: ['workspace:read', 'history:read'], results: readme },
  solo: { capabilities: ['workspace:read', 'history:read'], results: ws },
  noWorkspace: { capabilities: ['workspace:read'], results: { 'workspace.readContext': null } }
})
