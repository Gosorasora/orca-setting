#!/usr/bin/env node
// 페어 모드 훅. Claude Code가 `node hook.mjs prompt|stop`으로 부른다(stdin = 훅 입력 JSON).
// 설정은 Orca 「에이전트 설정」 패널이 settings.json에 쓴다(워크스페이스 경로별, 없으면 default).
//   prompt: 페어 모드면 「오케스트레이터 — 구현은 위임」 지시를 붙인다.
//   stop:   페어 + 자동 검증이면 읽기 전용 검증기를 돌려 지적이 있으면 1회 회송(decision:block).
//           verifyScope code = 프롬프트 제출 시점과 Git 상태가 달라진 턴만 diff 검증.
//           verifyScope general = 모든 턴의 최종 응답 검증(Git 밖 폴더 포함, 바뀐 diff가 있으면 함께).
//           검증기 자식 프로세스는 PAIR_MODE_VERIFIER로 재귀 차단.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 설정·상태는 플러그인 폴더 밖 고정 위치에 둔다(플러그인 업데이트에도 유지). 테스트는 PAIR_MODE_HOME으로 바꾼다.
const DATA_DIR = process.env.PAIR_MODE_HOME || join(homedir(), '.claude', 'pair-mode')
export const SETTINGS_FILE = join(DATA_DIR, 'settings.json')
const STATE_DIR = join(DATA_DIR, 'state')
export const hookPathFile = () => join(DATA_DIR, 'hook-path')
const MAX_DIFF = 150_000
const MAX_CONTEXT = 4_000

export const DEFAULTS = {
  mode: 'solo', // pair | solo
  implementer: { agent: 'claude', model: 'claude-sonnet-5-5' },
  implementEffort: 'medium', // 모델이 받는 값(orca agent models 의 efforts)
  autoVerify: false,
  verifier: { agent: 'claude', model: 'claude-sonnet-5-5' },
  effort: 'medium', // 모델이 받는 값(orca agent models 의 efforts)
  allowTests: false,
  recipient: 'agent', // agent = 메인 에이전트에 회송 | user = 사용자에게만 표시
  verifyScope: 'code' // code = Git 변경 턴만 | general = 모든 턴의 응답
}

const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 64 << 20, ...opts })

export function loadSettings(root, file = SETTINGS_FILE) {
  let all = {}
  try { all = JSON.parse(readFileSync(file, 'utf8')) } catch {}
  return { ...DEFAULTS, ...(all.default || {}), ...((all.workspaces || {})[root] || {}) }
}

function gitRoot(cwd) {
  try { return sh('git', ['-C', cwd, 'rev-parse', '--show-toplevel']).trim() } catch { return null }
}

function snapshot(root) {
  const status = sh('git', ['-C', root, 'status', '--short'])
  const diff = sh('git', ['-C', root, 'diff', 'HEAD', '--no-color'])
  return `${status}\n${diff}`
}

export function lastAssistantText(path) {
  try {
    const lines = readFileSync(path, 'utf8').split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      let entry
      try { entry = JSON.parse(lines[i]) } catch { continue }
      if (entry?.type !== 'assistant') continue
      return entry.message.content
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
        .slice(0, MAX_CONTEXT)
    }
  } catch {}
  return ''
}

const claudeAlias = (model) => (/opus/.test(model) ? 'opus' : /haiku/.test(model) ? 'haiku' : /fable/.test(model) ? 'fable' : 'sonnet')

export function promptContext(s) {
  if (s.mode !== 'pair') return null
  const { agent, model } = s.implementer
  const how =
    agent === 'codex'
      ? `Bash로 \`codex exec -m ${model} -s workspace-write -c model_reasoning_effort="${s.implementEffort}" -C <작업 폴더> "<구현 지시>" </dev/null\`를 돌려(입력을 닫지 않으면 백그라운드에서 멈춤) Codex에게 맡긴다.`
      : agent === 'antigravity'
      ? `작업 폴더에서 Bash로 \`agy --mode accept-edits --sandbox --settings '${AGY_IMPLEMENT}' --model ${model} --effort ${s.implementEffort} -p="<구현 지시>" </dev/null\`를 돌려 Antigravity에게 맡긴다(-p=에 지시를 붙여 쓴다. 띄우면 다음 플래그를 지시로 읽는다).`
      : `Agent 도구(subagent_type executor, model "${claudeAlias(model)}", effort "${s.implementEffort}")에게 맡긴다.`
  return [
    `[페어 모드] 너는 오케스트레이터다. 조사·설계·판단·검토는 직접 하고, 코드 구현(파일 편집)은 직접 하지 말고 구현 담당(${agent} · ${model} · ${s.implementEffort})에게 위임한다.`,
    `위임 방법: ${how} 지시에는 목표·대상 파일·완료 조건을 담고, 결과 diff는 직접 읽어 확인한다.`,
    `한 줄 수정 같은 사소한 편집은 직접 해도 된다.`
  ].join('\n')
}

export function verifierPrompt(s, request, result, status, diff, general = false) {
  const head = general
    ? [
        '너는 응답 검증기다. 사용자의 원래 요청과 에이전트의 최종 응답을 보고 응답을 검증하라. 파일을 수정하지 마라.',
        '점검: 요청에 실제로 답했는가, 빠뜨린 요청이 있는가, 사실·수치·경로·명령이 틀리지 않았는가(필요하면 파일을 읽어 대조), 위험하거나 되돌릴 수 없는 지시를 확인 없이 했는가. 코드 변경이 함께 있으면 그 diff도 같은 기준으로 본다.'
      ]
    : ['너는 코드 검증기다. 원래 요청과 구현 결과를 바탕으로 Git 변경 사항을 검증하라. 파일을 수정하지 마라.']
  const lines = [
    ...head,
    s.allowTests ? '필요하면 관련 테스트를 실행해도 된다(파일 수정·커밋·배포 금지).' : '테스트·빌드 명령은 실행하지 마라.',
    '첫 줄에는 반드시 `VERDICT: PASS` 또는 `VERDICT: REVISE`를 출력하라.',
    general
      ? '실제 사실 오류·요청 누락·동작 깨짐·보안 위반이 있을 때만 REVISE를 선택하라. 문체·사소한 개선 제안은 PASS로 처리하라.'
      : '실제 버그·동작 깨짐·치명적 오류·보안 위반이 있을 때만 REVISE를 선택하라. 사소한 스타일 문제나 개선 제안은 PASS로 처리하라.',
    general ? '핵심 근거만 `위치: 문제. 고칠 방법.` 형식으로 한 줄씩 한국어로 작성하라.' : '핵심 근거만 `path:line: 문제. 고칠 방법.` 형식으로 한 줄씩 한국어로 작성하라.',
    '',
    '원래 요청:',
    request,
    '',
    general ? '최종 응답:' : '구현 결과:',
    result
  ]
  if (general && !diff.trim()) return lines.join('\n')
  return [
    ...lines,
    '',
    'git status --short:',
    status,
    '',
    '```diff',
    diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n... (잘림)` : diff,
    '```'
  ].join('\n')
}

// Antigravity 권한(agy settings.permissions). 헤드리스 agy는 허용 규칙 없는 명령을 자동 거부하고,
// deny command(*)는 개별 allow보다 우선해 「허용 목록만 실행」을 표현할 수 없다.
//   구현: Codex workspace-write처럼 샌드박스 안(홈 쓰기 차단) 명령 전부 허용.
//   검증: Codex read-only처럼 allowTests와 무관하게 항상 읽기 전용 — 파일 읽기만, 쓰기·명령·MCP 거부.
//   (plan 모드는 편집은 안 하지만 파일을 읽지 않고 계획서만 써서 쓰지 않는다.)
const AGY_IMPLEMENT = '{"permissions":{"allow":["command(*)"]}}'
export const AGY_VERIFY = '{"permissions":{"deny":["write_file(*)","command(*)","mcp(*)"]}}'

// 검증기 명령. codex·antigravity는 allowTests와 무관하게 항상 읽기 전용.
// agy -p는 stdin을 읽지 않아 프롬프트를 인자로 넘긴다(prompt 인자: 최대 MAX_DIFF+α ≈ 160KB, macOS ARG_MAX 1MB 안).
export function verifierCommand(s, prompt = '') {
  if (s.verifier.agent === 'antigravity') {
    return ['agy', ['--settings', AGY_VERIFY, '--model', s.verifier.model, '--effort', s.effort, '--print-timeout', '530s', `-p=${prompt}`]]
  }
  if (s.verifier.agent === 'codex') {
    return ['codex', ['exec', '-m', s.verifier.model, '-s', 'read-only',
      '-c', `model_reasoning_effort="${s.effort}"`, '--skip-git-repo-check', '-']]
  }
  // 사용자 전역 훅(Stop 훅 등)이 검증기 세션에서 돌면 회송 답이 검증 결과를 덮는다 → 검증기에서는 훅을 끈다.
  const args = ['-p', '--model', s.verifier.model, '--effort', s.effort, '--settings', '{"disableAllHooks":true}',
    '--permission-mode', 'dontAsk', '--disallowedTools', 'Write,Edit,NotebookEdit',
    '--allowedTools', 'Read', 'Glob', 'Grep', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)']
  if (s.allowTests) args.push('Bash(npm test:*)', 'Bash(npm run test:*)', 'Bash(npx jest:*)', 'Bash(npx tsc:*)', 'Bash(pytest:*)')
  return ['claude', args]
}

function runVerifier(s, root, prompt) {
  const env = { ...process.env, PAIR_MODE_VERIFIER: '1' }
  const [cmd, args] = verifierCommand(s, prompt)
  return sh(cmd, args, { cwd: root, env, input: s.verifier.agent === 'antigravity' ? '' : prompt, timeout: 540_000 })
}

// 검증기가 규칙 문구를 먼저 따라 쓰는 경우가 있어 마지막 VERDICT를 채택한다.
export function verdictOf(text) {
  const all = [...text.matchAll(/VERDICT:\s*(PASS|REVISE)/gi)]
  return all.length ? all.at(-1)[1].toUpperCase() : null
}

// Git short status는 빈 줄 없이 출력된다. 그 다음 빈 줄부터 diff가 시작된다.
function splitSnapshot(current) {
  const separator = current.search(/^$/m)
  return { status: current.slice(0, separator), diff: current.slice(separator + 1) }
}

async function verifyManual() {
  const root = gitRoot(process.cwd())
  if (!root) return console.log('검증 불가: git 저장소가 아님')
  const s = loadSettings(root)
  const current = snapshot(root)
  if (!current.trim()) return console.log('변경 없음: 검증할 diff가 없습니다.')
  const request = process.argv.slice(3).join(' ').trim() || '(요청 미제공 — diff만 보고 판단)'
  const { status, diff } = splitSnapshot(current)
  let report
  try { report = runVerifier(s, root, verifierPrompt(s, request, '(수동 검증 — 메인 보고 없음)', status, diff)) } catch (e) {
    return console.log(`자동 검증 실패: ${String(e.message || e).slice(0, 300)}`)
  }
  const text = report.trim()
  console.log(`[수동 검증 · ${s.verifier.agent} · ${s.verifier.model}] VERDICT: ${verdictOf(text) ?? '형식 이상'}\n\n${text.replace(/^.*VERDICT:\s*(?:PASS|REVISE).*\n?/gim, '').trim()}`)
}

export function stopResult(s, report) {
  const text = report.trim()
  const who = `${s.verifier.agent} · ${s.verifier.model}`
  const verdict = verdictOf(text)
  if (!verdict) return { systemMessage: `자동 검증 결과 형식 이상: ${text.slice(0, 500)}` }
  if (verdict === 'PASS') return { systemMessage: `자동 검증 통과 (${who})` }
  const findings = text.replace(/^.*VERDICT:\s*(?:PASS|REVISE).*\n?/gim, '').trim()
  const body = `[자동 검증 · ${who}] 지적 사항:\n${findings}`
  if (s.recipient === 'user') return { systemMessage: body }
  return { decision: 'block', reason: `${body}\n\n실제 문제면 고치고, 아니면 왜 아닌지 짧게 답하라. (자동 회송은 이번 1회뿐)` }
}

// /verify 같은 명령이 훅 위치를 알 수 있게, 실행 중인 hook.mjs의 절대 경로를 기록한다.
function registerHookPath() {
  try {
    const file = hookPathFile()
    const me = fileURLToPath(import.meta.url)
    let cur = ''
    try { cur = readFileSync(file, 'utf8') } catch {}
    if (cur === me) return
    mkdirSync(DATA_DIR, { recursive: true })
    writeFileSync(file, me)
  } catch {}
}

async function main() {
  registerHookPath()
  if (process.env.PAIR_MODE_VERIFIER) return
  const kind = process.argv[2]
  if (kind === 'verify') return verifyManual() // stdin 읽지 않음, state 미기록
  let input = {}
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch {}
  const cwd = input.cwd || process.cwd()
  const root = gitRoot(cwd)
  // Git 밖 폴더 워크스페이스는 패널이 폴더 경로로 저장한다 → 그 경로로 찾는다.
  const s = loadSettings(root ?? cwd)
  const general = s.verifyScope === 'general'
  const verifying = s.mode === 'pair' && s.autoVerify && (root || general)
  const stateFile = join(STATE_DIR, `${input.session_id || 'nosession'}.json`)
  const hash = (text) => createHash('sha1').update(text).digest('hex')

  if (kind === 'prompt') {
    const ctx = promptContext(s)
    if (ctx) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: ctx } }))
    if (verifying) {
      const start = hash(root ? snapshot(root) : '')
      const prompt = typeof input.prompt === 'string' ? input.prompt.slice(0, MAX_CONTEXT) : ''
      mkdirSync(STATE_DIR, { recursive: true })
      writeFileSync(stateFile, JSON.stringify({ start, prompt, at: Date.now() }))
    }
    return
  }
  if (kind !== 'stop' || !verifying) return
  if (input.stop_hook_active) return // 회송받은 턴: 1회 제한

  const current = root ? snapshot(root) : ''
  const start = hash(current)
  let state
  try { state = JSON.parse(readFileSync(stateFile, 'utf8')) } catch {}
  const changed = state?.start ? state.start !== start : Boolean(current.trim())
  if (!general && !changed) return

  const result = (input.last_assistant_message || lastAssistantText(input.transcript_path)).slice(0, MAX_CONTEXT)
  if (general && !changed && !result.trim()) return // 응답도 변경도 없는 턴
  const { status, diff } = changed ? splitSnapshot(current) : { status: '', diff: '' }
  const request = state?.prompt ?? ''
  const prompt = verifierPrompt(s, request, result, status, diff, general)
  mkdirSync(STATE_DIR, { recursive: true })
  writeFileSync(stateFile, JSON.stringify({ start, prompt: request, at: Date.now() }))

  let report
  try { report = runVerifier(s, root ?? cwd, prompt) } catch (e) {
    process.stdout.write(JSON.stringify({ systemMessage: `자동 검증 실패: ${String(e.message || e).slice(0, 300)}` }))
    return
  }
  process.stdout.write(JSON.stringify(stopResult(s, report)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
