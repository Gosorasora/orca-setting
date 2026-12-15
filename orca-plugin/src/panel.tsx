// 「에이전트 설정」 패널: 포커스된 워크스페이스의 페어 모드 설정을 고른다.
import { atom, Badge, Box, Button, Callout, Collapsible, env, Field, Image, Input, on, plugin, RadioGroup, read, Row, Select, Separator, set, Slider, Stack, Switch, Text, type PanelContext } from 'orca'
import type { Agent, ModelOption, PairSettings, PairState, ChatRow, SessionRow, SkillOrigin, SkillRow } from './protocol'

const MODELS: Record<Agent, ModelOption[]> = {
  // 대체 목록. 패널이 열리면 `orca agent models`로 받아온 목록으로 바뀐다.
  claude: [
    { value: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
  ],
  codex: [
    { value: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { value: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1-Terra (화면·컴퓨터 조작용)' },
    { value: 'gpt-6-astra', label: 'GPT-6-Astra' },
    { value: 'gpt-6-sol', label: 'GPT-6-Sol' },
    { value: 'gpt-6-luna', label: 'GPT-6-Luna' },
    { value: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' }
  ],
  antigravity: [{ value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }]
}
const DEFAULT_MODELS: Record<Agent, string> = {
  claude: 'claude-sonnet-5-5',
  codex: 'gpt-6.3-astra',
  antigravity: 'gemini-4-hydrogen'
}
const AGENTS = [
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'Codex (ChatGPT)' },
  { value: 'antigravity', label: 'Antigravity (Gemini)' }
]

const models = atom<Record<Agent, ModelOption[]>>(MODELS)
const state = atom<PairState | null>(null)
const error = atom<string | null>(null)

const sessions = atom<SessionRow[]>([])
const sessionId = atom('')
const forked = atom<string | null>(null)
const toolErr = atom<string | null>(null)

const skills = atom<SkillRow[]>([])
const skillName = atom('')
const skillFilter = atom<'mine' | 'downloaded' | 'all'>('mine')
const skillArgs = atom('')
const chats = atom<ChatRow[]>([])
const chatId = atom('')
const skillResult = atom<{ ok: boolean; text: string } | null>(null)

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
  await guard(async () => {
    const { skills: sk } = await plugin.request('skills.list')
    set(skills, sk)
    const f = read(skillFilter)
    const vis = sk.filter((r) => f === 'all' || r.origin === f)
    if (!vis.some((r) => r.name === read(skillName))) set(skillName, vis[0]?.name ?? '')
    const { chats: cs } = await plugin.request('chats.list')
    set(chats, cs)
    if (!cs.some((r) => r.orcaSessionId === read(chatId))) set(chatId, cs[0]?.orcaSessionId ?? '')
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
    </Stack>
  )
}

const runSkill = () =>
  guard(async () => {
    const r = await plugin.request('skill.run', { orcaSessionId: read(chatId), name: read(skillName), args: read(skillArgs) })
    set(skillResult, { ok: r.accepted, text: r.accepted ? '세션에 보냈습니다.' : `보내지 못했습니다: ${r.detail}` })
  })

const setOrigin = (name: string, origin: SkillOrigin) =>
  guard(async () => {
    await plugin.request('skill.setOrigin', { name, origin })
    const sk = (await plugin.request('skills.list')).skills
    set(skills, sk)
    const f = read(skillFilter)
    set(skillName, sk.find((r) => (f === 'all' || r.origin === f) && r.name === name)?.name ?? sk.find((r) => f === 'all' || r.origin === f)?.name ?? '')
  })

function Skills() {
  const all = read(skills)
  const f = read(skillFilter)
  const n = (o: SkillOrigin) => all.filter((r) => r.origin === o).length
  const rows = f === 'all' ? all : all.filter((r) => r.origin === f)
  const sel = rows.find((r) => r.name === read(skillName))
  const desc = sel?.description ?? ''
  const res = read(skillResult)
  return (
    <Stack gap="sm">
      <RadioGroup
        label="분류"
        orientation="horizontal"
        value={f}
        options={[
          { value: 'mine', label: `내가 만든 것 (${n('mine')})` },
          { value: 'downloaded', label: `다운로드 (${n('downloaded')})` },
          { value: 'all', label: '전체' }
        ]}
        onChange={(v) => {
          set(skillFilter, v as 'mine' | 'downloaded' | 'all')
          set(skillName, all.find((r) => v === 'all' || r.origin === v)?.name ?? '')
        }}
      />
      <Select
        label="스킬"
        value={sel?.name ?? ''}
        options={rows.map((r) => ({ value: r.name, label: `${r.name} · ${r.auto ? '자동' : '수동'}` }))}
        placeholder="스킬 없음"
        onChange={(v) => (set(skillName, v), set(skillResult, null))}
      />
      {sel ? <Text muted size="xs">{`${desc.length > 200 ? `${desc.slice(0, 200)}…` : desc} (${sel.source})`}</Text> : null}
      {sel?.origin === 'downloaded' ? <Text muted size="xs">{`출처: ${sel.from}`}</Text> : null}
      {sel ? <Switch label="내가 만든 스킬" checked={sel.origin === 'mine'} onChange={(v) => setOrigin(sel.name, v ? 'mine' : 'downloaded')} /> : null}
      <Field label="추가 지시 (선택)">
        <Input label="추가 지시 (선택)" labelHidden value={read(skillArgs)} onChange={(v) => set(skillArgs, v)} />
      </Field>
      <Text muted size="xs">스킬 이름 뒤에 붙여 보낼 말입니다. 예: 「오늘 것만」을 적으면 /이름 오늘 것만 으로 보냅니다. 비워 두면 이름만 보냅니다.</Text>
      <Select
        label="보낼 세션"
        value={read(chatId)}
        options={read(chats).map((c) => ({ value: c.orcaSessionId, label: `${trunc(c.title)} · ${c.state}` }))}
        placeholder="세션 없음"
        onChange={(v) => set(chatId, v)}
      />
      <Button disabled={!sel || !read(chatId)} onPress={runSkill}>실행</Button>
      {res ? <Text tone={res.ok ? 'success' : 'danger'} size="sm">{res.text}</Text> : null}
      <Text muted size="xs">자동: 말로 요청해도 Claude가 알아서 씁니다. 수동: /이름 으로만 실행됩니다. 실행은 고른 세션에 /이름 을 보냅니다.</Text>
    </Stack>
  )
}

async function refreshModels(): Promise<void> {
  for (const agent of Object.keys(MODELS) as Agent[]) {
    try {
      const { models: list } = await plugin.request('models.list', { agent })
      if (list.length) set(models, { ...read(models), [agent]: list })
    } catch {
      // CLI 없음·실패: 대체 목록 유지
    }
  }
}

/** 저장된 모델이 목록에서 빠져도 선택값이 비지 않게 붙여 둔다. */
function modelOptions(agent: Agent, current: string): ModelOption[] {
  // Select는 value·label 말고 다른 키가 있으면 옵션을 버린다 → efforts는 떼고 넘긴다.
  const list = read(models)[agent].map(({ value, label }) => ({ value, label }))
  return list.some((m) => m.value === current) ? list : [...list, { value: current, label: `${current} (목록에 없음)` }]
}

const EFFORTS = ['low', 'medium', 'high', 'max']
const EFFORT_LABELS: Record<string, string> = { low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHigh', max: 'Max', ultra: 'Ultra', persistent: 'Pers' }

const modelLabel = (agent: Agent, model: string) => read(models)[agent].find((m) => m.value === model)?.label ?? model

/** 추론 강도 슬라이더. 위에 「모델 · 지금 단계」, 아래에 단계 눈금을 두고 지금 칸을 강조해 어디인지 보이게 한다. */
function EffortSlider(p: { label: string; model: string; options: ModelOption[]; value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const i = Math.max(0, p.options.findIndex((o) => o.value === p.value))
  return (
    <Field label={p.label}>
      <Row gap="xs" align="center">
        <Text weight="semibold">{p.model}</Text>
        <Badge tone="accent">{p.options[i]?.label}</Badge>
        <Text muted size="xs">{`${i + 1}/${p.options.length}`}</Text>
      </Row>
      <Slider label={p.label} labelHidden min={0} max={p.options.length - 1} step={1} value={i} disabled={p.disabled}
        onChange={(n) => p.options[n] && p.onChange(p.options[n].value)} />
      <Row justify="between">
        {p.options.map((o, n) => (
          <Text key={o.value} size="xs" muted={n !== i} tone={n === i ? 'accent' : undefined} weight={n === i ? 'semibold' : 'regular'}>
            {o.label}
          </Text>
        ))}
      </Row>
    </Field>
  )
}

/** 그 모델이 받는 추론 강도. 목록에 없으면 기본 4단계, 저장값이 빠지면 붙여 둔다. */
export function effortOptions(agent: Agent, model: string, current: string): ModelOption[] {
  const list = read(models)[agent].find((m) => m.value === model)?.efforts ?? EFFORTS
  const values = list.includes(current) ? list : [...list, current]
  return values.map((v) => ({ value: v, label: (EFFORT_LABELS[v] ?? v) + (list.includes(v) ? '' : ' (지원 안 함)') }))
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
  if (agent === 'antigravity') return null // ponytail: 로고 파일 없음, 필요하면 assets/에 추가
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
  void refreshModels()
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
      <Text muted size="xs">{st.name}</Text>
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
      <RadioGroup
        label="사용 범위"
        orientation="horizontal"
        value={s.verifyScope}
        disabled={!pair}
        options={[
          { value: 'general', label: 'General' },
          { value: 'code', label: 'Coding' }
        ]}
        onChange={(v) => change({ verifyScope: v as PairSettings['verifyScope'] })}
      />
      <Text muted size="xs">
        {s.verifyScope === 'general'
          ? 'General: 질문 답변·문서·조사까지 모든 턴을 검증합니다(Git 밖 폴더 포함, 바뀐 코드가 있으면 함께). 턴마다 검증기를 불러 느리고 비용이 듭니다.'
          : 'Coding: 코드가 바뀐 턴만 diff를 검증합니다.'}
      </Text>
      {pair ? (
        <>
        <Field label="구현 담당" description="메인(오케스트레이터)은 조사·설계·검토만 하고 코드 편집은 여기에 위임">
          <Row gap="xs" align="center">
            {agentLogo(s.implementer.agent)}
            <Select label="구현 에이전트" labelHidden value={s.implementer.agent} options={AGENTS} onChange={(v) => change({ implementer: pickAgent(v) })} />
            <Select label="구현 모델" labelHidden value={s.implementer.model} options={modelOptions(s.implementer.agent, s.implementer.model)} onChange={(v) => change({ implementer: { ...s.implementer, model: v } })} />
          </Row>
        </Field>
        <EffortSlider
          label="구현 추론 강도"
          model={modelLabel(s.implementer.agent, s.implementer.model)}
          value={s.implementEffort}
          options={effortOptions(s.implementer.agent, s.implementer.model, s.implementEffort)}
          onChange={(v) => change({ implementEffort: v })}
        />
        </>
      ) : null}
      <Separator />
      <Switch label={s.autoVerify ? '자동 검증: 켜짐' : '자동 검증: 꺼짐 (수동)'} checked={s.autoVerify} disabled={!pair} onChange={(v) => change({ autoVerify: v })} />
      <Text muted size="xs">턴이 끝나면 검증기가 「사용 범위」대로 점검하고, 문제가 있으면 메인에게 1회 돌려보냅니다.</Text>
      <Field label="검증기">
        <Row gap="xs" align="center">
          {agentLogo(s.verifier.agent)}
          <Select label="검증 에이전트" labelHidden value={s.verifier.agent} options={AGENTS} disabled={!pair} onChange={(v) => change({ verifier: pickAgent(v) })} />
          <Select label="검증 모델" labelHidden value={s.verifier.model} options={modelOptions(s.verifier.agent, s.verifier.model)} disabled={!pair} onChange={(v) => change({ verifier: { ...s.verifier, model: v } })} />
        </Row>
      </Field>
      <EffortSlider
        label="검증 추론 강도"
        model={modelLabel(s.verifier.agent, s.verifier.model)}
        value={s.effort}
        disabled={!pair}
        options={effortOptions(s.verifier.agent, s.verifier.model, s.effort)}
        onChange={(v) => change({ effort: v })}
      />
      <Switch label="테스트 실행 허용" checked={s.allowTests} disabled={!pair} onChange={(v) => change({ allowTests: v })} />
      <Text muted size="xs">검증할 때 코드만 읽지 않고 테스트(npm test 등)도 직접 돌려 봅니다.</Text>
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
      {err ? <Callout tone="danger" title="저장 실패">{err}</Callout> : null}
      <Separator />
      <Collapsible title="세션 분할">
        <Tools />
      </Collapsible>
      <Collapsible title="스킬">
        <Skills />
      </Collapsible>
      {read(toolErr) ? <Callout tone="danger" title="오류">{read(toolErr)}</Callout> : null}
    </Stack>
  )
}
