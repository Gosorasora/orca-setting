// 「자동 검증 설정」 패널: 포커스된 워크스페이스의 페어 모드 설정을 고른다.
import { atom, Box, Button, Callout, Collapsible, env, Field, Image, on, plugin, RadioGroup, read, Row, Select, Separator, set, Stack, Switch, Text, type PanelContext } from 'orca'
import type { Agent, PairSettings, PairState, SessionRow } from './protocol'

const MODELS: Record<Agent, { value: string; label: string }[]> = {
  // ponytail: 고정 목록. 새 모델이 나오면 `orca agent models --agent <id>` 보고 추가.
  claude: [
    { value: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
  ],
  codex: [
    { value: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { value: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1-Terra (화면·컴퓨터 조작용)' },
    { value: 'gpt-6-astra', label: 'GPT-6-Astra' },
    { value: 'gpt-6-sol', label: 'GPT-6-Sol' },
    { value: 'gpt-6-luna', label: 'GPT-6-Luna' },
    { value: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' }
  ]
}
const DEFAULT_MODELS: Record<Agent, string> = {
  claude: 'claude-sonnet-5-5',
  codex: 'gpt-6.2-sol'
}
const AGENTS = [
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'Codex (ChatGPT)' }
]

const state = atom<PairState | null>(null)
const error = atom<string | null>(null)

const sessions = atom<SessionRow[]>([])
const sessionId = atom('')
const forked = atom<string | null>(null)
const toolErr = atom<string | null>(null)

const guard = async (fn: () => Promise<void>) => {
  try {
    set(toolErr, null)
    await fn()
  } catch (e) {
    set(toolErr, String(e))
  }
}

async function refreshTools(): Promise<void> {
  await guard(async () => {
    const { sessions: rows } = await plugin.request('sessions.list')
    set(sessions, rows)
    if (!rows.some((r) => r.sessionId === read(sessionId))) set(sessionId, rows[0]?.sessionId ?? '')
  })
}

const fork = () =>
  guard(async () => {
    await plugin.request('session.fork', { sessionId: read(sessionId) })
    set(forked, '분할한 세션을 새 터미널 탭으로 열었습니다.')
  })

const trunc = (t: string) => (t.length > 40 ? `${t.slice(0, 40)}…` : t)

function Tools() {
  const rows = read(sessions)
  const te = read(toolErr)
  return (
    <Stack gap="sm">
      <Select
        label="현재 세션"
        value={read(sessionId)}
        options={rows.map((r) => ({ value: r.sessionId, label: `${trunc(r.title)}${r.running ? ' · 실행 중' : ''}` }))}
        placeholder="세션 없음"
        onChange={(v) => set(sessionId, v)}
      />
      <Button disabled={!read(sessionId)} onPress={fork}>세션 분할하기</Button>
      {read(forked) ? <Text tone="success" size="sm">{read(forked)}</Text> : null}
      <Text muted size="xs">대화를 복사한 새 세션을 엽니다.</Text>
      {te ? <Callout tone="danger" title="세션 분할 오류">{te}</Callout> : null}
    </Stack>
  )
}

async function refresh(): Promise<void> {
  try {
    set(state, await plugin.request('pair.get'))
  } catch (e) {
    set(error, String(e))
  }
}

async function change(patch: Partial<PairSettings>): Promise<void> {
  const cur = read(state)
  if (!cur?.root) return
  set(state, { ...cur, settings: { ...cur.settings, ...patch } }) // 바로 반영, 저장은 뒤에서
  try {
    set(state, await plugin.request('pair.set', { root: cur.root, settings: { ...cur.settings, ...patch } }))
    set(error, null)
  } catch (e) {
    set(error, String(e))
  }
}

const pickAgent = (agent: string) => ({ agent: agent as Agent, model: DEFAULT_MODELS[agent as Agent] })

function agentLogo(agent: Agent) {
  const src = agent === 'claude' ? 'assets/claude.png' : env.theme.colorScheme === 'dark' ? 'assets/openai-dark.png' : 'assets/openai-light.png'
  return (
    <Box width={16} height={16} shrink={false}>
      <Image src={src} alt={agent === 'claude' ? 'Claude' : 'ChatGPT'} size="full" fit="contain" />
    </Box>
  )
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    on('workspace.changed', () => {
      set(forked, null)
      void refresh()
      void refreshTools()
    })
  )
  void refresh()
  void refreshTools()
}

export default function Panel() {
  const st = read(state)
  const err = read(error)
  if (!st) return <Text muted>불러오는 중…</Text>
  if (!st.root) return <Callout tone="warning" title="워크스페이스를 먼저 여세요">Git 워크스페이스가 포커스돼야 설정할 수 있습니다.</Callout>
  const s = st.settings
  const pair = s.mode === 'pair'
  return (
    <Stack gap="md">
      <Collapsible title="세션 분할" defaultOpen>
        <Tools />
      </Collapsible>
      <Separator />
      <Text muted size="xs">
        {st.name} — 이 워크스페이스의 Claude Code 세션(채팅·터미널)에 적용. 다음 메시지부터 반영.
      </Text>
      <RadioGroup
        label="모드"
        orientation="horizontal"
        value={s.mode}
        options={[
          { value: 'pair', label: '페어' },
          { value: 'solo', label: '단독' }
        ]}
        onChange={(v) => change({ mode: v as PairSettings['mode'] })}
      />
      <Text muted size="xs">페어: 메인(이 세션의 Claude)은 지휘·검토만, 코드 편집은 구현 담당에게 맡김. 단독: 메인이 혼자 다 함.</Text>
      {pair ? (
        <>
        <Field label="구현 담당" description="메인(오케스트레이터)은 조사·설계·검토만 하고 코드 편집은 여기에 위임">
          <Row gap="xs" align="center">
            {agentLogo(s.implementer.agent)}
            <Select label="구현 에이전트" labelHidden value={s.implementer.agent} options={AGENTS} onChange={(v) => change({ implementer: pickAgent(v) })} />
            <Select label="구현 모델" labelHidden value={s.implementer.model} options={MODELS[s.implementer.agent]} onChange={(v) => change({ implementer: { ...s.implementer, model: v } })} />
          </Row>
        </Field>
        <RadioGroup
          label="구현 추론 강도"
          orientation="horizontal"
          value={s.implementEffort}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Med' },
            { value: 'high', label: 'High' },
            { value: 'max', label: 'Max' }
          ]}
          onChange={(v) => change({ implementEffort: v as PairSettings['implementEffort'] })}
        />
        </>
      ) : null}
      <Separator />
      <Switch label={s.autoVerify ? '자동 검증: 켜짐' : '자동 검증: 꺼짐 (수동)'} checked={s.autoVerify} disabled={!pair} onChange={(v) => change({ autoVerify: v })} />
      <Text muted size="xs">메인의 답이 끝날 때 그 사이 코드가 바뀌었으면 검증기가 바뀐 부분을 점검해 버그만 지적합니다(메인에게 1회 회송). 코드가 안 바뀐 턴은 건너뜁니다.</Text>
      <Field label="검증기">
        <Row gap="xs" align="center">
          {agentLogo(s.verifier.agent)}
          <Select label="검증 에이전트" labelHidden value={s.verifier.agent} options={AGENTS} disabled={!pair} onChange={(v) => change({ verifier: pickAgent(v) })} />
          <Select label="검증 모델" labelHidden value={s.verifier.model} options={MODELS[s.verifier.agent]} disabled={!pair} onChange={(v) => change({ verifier: { ...s.verifier, model: v } })} />
        </Row>
      </Field>
      <RadioGroup
        label="검증 추론 강도"
        orientation="horizontal"
        value={s.effort}
        disabled={!pair}
        options={[
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Med' },
          { value: 'high', label: 'High' },
          { value: 'max', label: 'Max' }
        ]}
        onChange={(v) => change({ effort: v as PairSettings['effort'] })}
      />
      <Switch label="테스트 실행 허용" checked={s.allowTests} disabled={!pair} onChange={(v) => change({ allowTests: v })} />
      <Text muted size="xs">검증할 때 코드만 읽지 않고 테스트(npm test 등)도 직접 돌려 봅니다. 빠른 단위 테스트가 있는 레포면 켜고, 테스트가 DB·외부 서비스에 닿는 레포면 끄세요.</Text>
      <RadioGroup
        label="수신 대상"
        orientation="horizontal"
        value={s.recipient}
        disabled={!pair}
        options={[
          { value: 'agent', label: '메인 에이전트 (자동 회송)' },
          { value: 'user', label: '나에게만 표시' }
        ]}
        onChange={(v) => change({ recipient: v as PairSettings['recipient'] })}
      />
      <Text muted size="xs">메인 에이전트: 지적을 메인에게 돌려보내 고치게 함. 나에게만: 화면에만 표시.</Text>
      {err ? <Callout tone="danger" title="저장 실패">{err}</Callout> : null}
    </Stack>
  )
}
