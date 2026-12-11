// node --test scripts/hook.test.mjs
// 테스트가 실제 ~/.claude/pair-mode를 건드리지 않게 PAIR_MODE_HOME을 임시 폴더로 돌린다.
process.env.PAIR_MODE_HOME = mkdtempSync(join(tmpdir(), 'pm-home-'))
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AGY_VERIFY, DEFAULTS, lastAssistantText, loadSettings, promptContext, stopResult, verdictOf, verifierCommand, verifierPrompt } from './hook.mjs'

test('settings: workspace overrides default, missing file = DEFAULTS', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'pm-')), 's.json')
  assert.deepEqual(loadSettings('/x', f), DEFAULTS)
  writeFileSync(f, JSON.stringify({ default: { effort: 'high' }, workspaces: { '/x': { mode: 'pair' } } }))
  const s = loadSettings('/x', f)
  assert.equal(s.mode, 'pair')
  assert.equal(s.effort, 'high')
  assert.equal(loadSettings('/y', f).mode, 'solo')
})

test('prompt context only in pair mode, names implementer', () => {
  assert.equal(promptContext(DEFAULTS), null)
  const c = promptContext({ ...DEFAULTS, mode: 'pair', implementer: { agent: 'codex', model: 'gpt-6.2-sol' } })
  assert.match(c, /codex exec -m gpt-6\.2-sol/)
  assert.match(promptContext({ ...DEFAULTS, mode: 'pair' }), /model "sonnet"/)
  assert.match(promptContext({ ...DEFAULTS, mode: 'pair', implementEffort: 'max', implementer: { agent: 'codex', model: 'gpt-6.2-sol' } }), /model_reasoning_effort="max"/)
  assert.match(promptContext({ ...DEFAULTS, mode: 'pair', implementEffort: 'high' }), /effort "high"/)
})

test('stop result: the last verdict wins (PASS then REVISE = REVISE)', () => {
  assert.equal(stopResult(DEFAULTS, 'verdict: pass\nVERDICT: REVISE').decision, 'block')
  assert.deepEqual(stopResult(DEFAULTS, 'VERDICT: REVISE\nVERDICT: PASS'), {
    systemMessage: '자동 검증 통과 (claude · claude-sonnet-5-5)'
  })
})

test('verdictOf picks the last verdict even when the rule text is echoed first', () => {
  const text = 'VERDICT: PASS 또는 REVISE 규칙\n...\nVERDICT: REVISE\na.js:1: 버그.'
  assert.equal(verdictOf(text), 'REVISE')
  assert.equal(stopResult(DEFAULTS, text).decision, 'block')
  assert.equal(verdictOf('없음'), null)
})

test('codex verifier is always read-only, even with allowTests', () => {
  const [cmd, args] = verifierCommand({ ...DEFAULTS, allowTests: true, verifier: { agent: 'codex', model: 'm' } })
  assert.equal(cmd, 'codex')
  assert.ok(args.join(' ').includes('-s read-only'))
  assert.ok(!args.includes('workspace-write'))
  assert.equal(verifierCommand(DEFAULTS)[0], 'claude')
  assert.ok(verifierCommand(DEFAULTS)[1].join(' ').includes('{"disableAllHooks":true}'), 'user hooks must not run in the verifier')
})

test('codex delegation command closes stdin', () => {
  assert.match(promptContext({ ...DEFAULTS, mode: 'pair', implementer: { agent: 'codex', model: 'm' } }), /<\/dev\/null/)
})

test('manual verify: no diff and non-git dir never reach a verifier', (t) => {
  const hook = join(import.meta.dirname, 'hook.mjs')
  const run = (cwd) => spawnSync('node', [hook, 'verify', '요청'], { cwd, encoding: 'utf8', env: process.env }).stdout
  const repo = mkdtempSync(join(tmpdir(), 'pm-'))
  const plain = mkdtempSync(join(tmpdir(), 'pm-'))
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(plain, { recursive: true, force: true }) })
  const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
  git('init'); writeFileSync(join(repo, 'a.txt'), 'x'); git('add', '.'); git('commit', '-m', 'i')
  assert.match(run(repo), /변경 없음/)
  assert.match(run(plain), /검증 불가/)
})

const reviseReport = 'VERDICT: REVISE\na.js:3: null 접근. 값 확인 추가.'
const findings = '[자동 검증 · claude · claude-sonnet-5-5] 지적 사항:\na.js:3: null 접근. 값 확인 추가.'

test('stop result: REVISE blocks with findings and the retry instruction', () => {
  assert.deepEqual(stopResult(DEFAULTS, reviseReport), {
    decision: 'block',
    reason: `${findings}\n\n실제 문제면 고치고, 아니면 왜 아닌지 짧게 답하라. (자동 회송은 이번 1회뿐)`
  })
})

test('stop result: REVISE goes to the user as a system message', () => {
  assert.deepEqual(stopResult({ ...DEFAULTS, recipient: 'user' }, reviseReport), { systemMessage: findings })
})

test('stop result: a missing verdict reports a format error with a bounded excerpt', () => {
  assert.deepEqual(stopResult(DEFAULTS, 'x'.repeat(501)), {
    systemMessage: `자동 검증 결과 형식 이상: ${'x'.repeat(500)}`
  })
  assert.deepEqual(stopResult(DEFAULTS, ''), { systemMessage: '자동 검증 결과 형식 이상: ' })
})

test('lastAssistantText reads the last assistant entry and only its text blocks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pm-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'transcript.jsonl')
  const assistant = (...content) => ({ type: 'assistant', message: { content } })
  const text = (value) => ({ type: 'text', text: value })
  const lines = [
    assistant(text('이전 답변')),
    assistant(text('최종 답변'), { type: 'tool_use', text: '무시' }, text('자세한 내용')),
    { type: 'user', message: { content: [text('사용자 메시지')] } }
  ]
  writeFileSync(path, `${lines.map(line => JSON.stringify(line)).join('\n')}\n`)
  assert.equal(lastAssistantText(path), '최종 답변\n자세한 내용')
  writeFileSync(path, JSON.stringify(assistant(text('가'.repeat(4001)))))
  assert.equal(lastAssistantText(path), '가'.repeat(4000))
  assert.equal(lastAssistantText(join(dir, 'missing.jsonl')), '')
})

test('prompt 훅이 실행 중인 hook.mjs의 절대 경로를 hook-path에 기록한다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pm-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const hook = join(import.meta.dirname, 'hook.mjs')
  spawnSync('node', [hook, 'prompt'], { input: '{}', encoding: 'utf8', env: { ...process.env, PAIR_MODE_HOME: home } })
  assert.equal(readFileSync(join(home, 'hook-path'), 'utf8'), hook)
})

test('general scope: answer-only prompt without diff, diff appended when code changed', () => {
  const g = verifierPrompt(DEFAULTS, '질문', '답', '', '', true)
  assert.match(g, /응답 검증기/)
  assert.match(g, /최종 응답:\n답$/)
  assert.ok(!g.includes('```diff'))
  const gd = verifierPrompt(DEFAULTS, '질문', '답', ' M a.js', 'diff --git a', true)
  assert.match(gd, /```diff\ndiff --git a\n```$/)
  assert.match(verifierPrompt(DEFAULTS, 'q', 'r', '', '', false), /코드 검증기[\s\S]*```diff/)
  assert.equal(DEFAULTS.verifyScope, 'code')
})

test('antigravity: verifier is read-only (even with allowTests), prompt as -p= argument; implementer runs sandboxed', () => {
  const s = { ...DEFAULTS, allowTests: true, verifier: { agent: 'antigravity', model: 'gemini-4-hydrogen' }, effort: 'high' }
  const [cmd, args] = verifierCommand(s, '프롬프트 --mode x')
  assert.equal(cmd, 'agy')
  assert.deepEqual(args.slice(0, 6), ['--settings', AGY_VERIFY, '--model', 'gemini-4-hydrogen', '--effort', 'high'])
  assert.deepEqual(JSON.parse(AGY_VERIFY).permissions.deny, ['write_file(*)', 'command(*)', 'mcp(*)'])
  assert.equal(args.at(-1), '-p=프롬프트 --mode x')
  const c = promptContext({ ...DEFAULTS, mode: 'pair', implementer: { agent: 'antigravity', model: 'gemini-4-hydrogen' } })
  assert.match(c, /agy --mode accept-edits --sandbox --settings '\{"permissions":\{"allow":\["command\(\*\)"\]\}\}' --model gemini-4-hydrogen --effort medium -p=/)
})
