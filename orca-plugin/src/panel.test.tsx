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
