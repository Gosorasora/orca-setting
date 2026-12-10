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
test('세션 분할 section renders with new labels', async () => {
  const requests = {
    'pair.get': () => base,
    'sessions.list': () => ({ sessions: [{ sessionId: 's1', title: '첫 세션', updatedAt: 1, running: true }] })
  }
  const view = await mount(panel, { host: mockHost({ requests }) })
  assert.ok(view.find({ label: '현재 세션' }), '세션 선택 drawn')
  assert.ok(view.find({ text: '세션 분할하기' }), '분할 버튼 drawn')
  assert.ok(view.find({ text: '대화를 복사한 새 세션을 엽니다.' }), '설명 drawn')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
