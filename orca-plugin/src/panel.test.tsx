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
  await view.slide({ label: '구현 추론 강도' }, 2) // low, medium, high, max → high
  assert.equal((saved as { settings: { implementEffort: string } } | null)?.settings.implementEffort, 'high')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('verifier effort lists what the model accepts (xhigh, ultra) and saves it', async () => {
  let saved: unknown = null
  const state = { root: '/repo/ws', name: 'ws', settings: { ...DEFAULTS, mode: 'pair' as const, verifier: { agent: 'codex' as const, model: 'gpt-6.3-astra' } } }
  const host = mockHost({
    requests: {
      'pair.get': () => state,
      'pair.set': (input) => ((saved = input), { ...state, settings: input.settings }),
      'models.list': ({ agent }) => ({ models: agent === 'codex' ? [{ value: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] }] : [] })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ label: '검증 모델' }), 'model select still drawn when options carry efforts')
  await view.slide({ label: '검증 추론 강도' }, 5) // low…max, ultra → ultra
  assert.equal((saved as { settings: { effort: string } } | null)?.settings.effort, 'ultra')
  assert.ok(view.find({ text: 'GPT-6.3-Astra' }) && view.find({ text: 'Ultra' }) && view.find({ text: '6/6' }), 'shows model, current step and position')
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

test('사용 범위 radio saves General scope', async () => {
  let saved: unknown = null
  const state = { root: '/repo/ws', name: 'ws', settings: { ...DEFAULTS, mode: 'pair' as const, autoVerify: true } }
  const host = mockHost({
    requests: {
      'pair.get': () => state,
      'pair.set': (input) => ((saved = input), { ...state, settings: input.settings })
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: '사용 범위' }, 'general')
  assert.equal((saved as { settings: { verifyScope: string } } | null)?.settings.verifyScope, 'general')
  assert.ok(view.find({ text: 'General: 질문 답변·문서·조사까지 모든 턴을 검증합니다(Git 밖 폴더 포함, 바뀐 코드가 있으면 함께). 턴마다 검증기를 불러 느리고 비용이 듭니다.' }), 'general hint drawn')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('model list comes from models.list', async () => {
  let saved = null as { settings: { verifier: { model: string } } } | null
  const st = { root: '/repo/ws', name: 'ws', settings: { ...DEFAULTS, mode: 'pair' as const, verifier: { agent: 'codex' as const, model: 'gpt-6.2-sol' } } }
  const requests = {
    'pair.get': () => st,
    'pair.set': (input: typeof saved) => ((saved = input), { ...st, settings: input!.settings }),
    'models.list': ({ agent }: { agent: string }) => ({ models: agent === 'codex' ? [{ value: 'gpt-9-new', label: 'GPT-9 New' }] : [] })
  }
  const view = await mount(panel, { host: mockHost({ requests } as never) })
  await view.select({ label: '검증 모델' }, 'gpt-9-new')
  assert.equal(saved?.settings.verifier.model, 'gpt-9-new')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
