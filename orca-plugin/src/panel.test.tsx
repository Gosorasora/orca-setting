import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { DEFAULTS } from './worker'

test('pair mode shows implementer effort and saves it', async () => {
  let saved: unknown = null
  const state = { root: '/repo/ws', name: 'ws', settings: { ...DEFAULTS, mode: 'pair' as const } }
  const host = mockHost({
    requests: {
      'pair.get': () => state,
      'pair.set': (input) => ((saved = input), { ...state, settings: input.settings })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ label: '구현 추론 강도' }), 'implementer effort radio drawn')
  await view.select({ label: '구현 추론 강도' }, 'high')
  assert.equal((saved as { settings: { implementEffort: string } } | null)?.settings.implementEffort, 'high')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

const base = { root: '/repo/ws', name: 'ws', settings: DEFAULTS }
const toolRequests = (verdict: 'PASS' | 'REVISE' | null) => ({
  'pair.get': () => base,
  'sessions.list': () => ({ sessions: [{ sessionId: 's1', title: '첫 세션', updatedAt: 1, running: true }] }),
  'verify.last': () => (verdict ? { output: `VERDICT: ${verdict}\n- 문제`, verdict, at: 1 } : null),
  'chats.list': () => ({ chats: [{ orcaSessionId: 'c1', title: '메인', state: 'done' }] })
})

test('세션 도구 section renders; send button only on REVISE', async () => {
  for (const [verdict, shown] of [['REVISE', true], ['PASS', false], [null, false]] as const) {
    const view = await mount(panel, { host: mockHost({ requests: toolRequests(verdict) }) })
    assert.ok(view.find({ label: '갈라칠 세션' }), '세션 선택 drawn')
    assert.ok(view.find({ text: '지금 검증' }), '검증 버튼 drawn')
    assert.equal(!!view.find({ text: '메인에게 수정 지시 보내기' }), shown, `verdict=${verdict}`)
    assert.deepEqual(view.errors, [])
    await view.unmount()
  }
})
