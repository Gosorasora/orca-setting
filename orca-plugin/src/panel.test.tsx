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
  await view.toggle({ label: '세션 분할' })
  assert.ok(view.find({ label: '현재 세션' }), '세션 선택 drawn')
  assert.ok(view.find({ text: '세션 분할하기' }), '분할 버튼 drawn')
  assert.ok(view.find({ text: '대화를 복사한 새 세션을 엽니다.' }), '설명 drawn')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('스킬 section renders 자동/수동 labels', async () => {
  const requests = {
    'pair.get': () => base,
    'skills.list': () => ({ skills: [{ name: 'a', description: 'd', auto: true, source: '개인', origin: 'mine' as const, from: '' }, { name: 'b', description: 'e', auto: false, source: '명령', origin: 'mine' as const, from: '' }] }),
    'chats.list': () => ({ chats: [{ orcaSessionId: 'x', title: '채팅', state: 'working' }] })
  }
  const view = await mount(panel, { host: mockHost({ requests }) })
  await view.toggle({ label: '스킬' })
  assert.ok(view.find({ label: '스킬' }), '스킬 선택 drawn')
  assert.ok(view.find({ label: '분류' }), '분류 drawn')
  assert.ok(view.find({ label: '보낼 세션' }), '세션 선택 drawn')
  assert.ok(view.find({ text: '실행' }), '실행 버튼 drawn')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('검증 범위 section saves General scope', async () => {
  let saved: unknown = null
  const state = { root: '/repo/ws', name: 'ws', settings: { ...DEFAULTS, mode: 'pair' as const, autoVerify: true } }
  const host = mockHost({
    requests: {
      'pair.get': () => state,
      'pair.set': (input) => ((saved = input), { ...state, settings: input.settings })
    }
  })
  const view = await mount(panel, { host })
  await view.toggle({ label: '검증 범위' })
  await view.select({ label: '범위' }, 'general')
  assert.equal((saved as { settings: { verifyScope: string } } | null)?.settings.verifyScope, 'general')
  assert.ok(view.find({ text: '모든 턴의 응답을 점검해 오류를 메인에게 1회 돌려보냅니다.' }), 'general hint drawn')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
