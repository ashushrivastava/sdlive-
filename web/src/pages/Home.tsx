import { App, Alert, Button, Checkbox, Input, Popconfirm, Progress, Segmented, Skeleton, Space, Switch, Table, Tag } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, useApi } from '../api'
import { PageHead, SeverityTag, SourceTag, Stars, Stat } from '../components'
import { APP_LABEL, C, pretty } from '../theme'
import { ProblemCard } from '../singles'

type Raw = { review_id: string; app: string; source: string; rating: number; date: string; text: string; words: number
  triage: 'routine' | 'analyse'; triage_reason: string; template_dup_count: number }
type Res = { review_id: string; source: string; app: string; rating: number; date: string; text: string; english_gist?: string
  language?: string; issue_type: string; feature: string; sport: string; severity: string; needs_reply: boolean
  is_spam: boolean; sarcasm: boolean; injection_attempt: boolean; needs_human_check: boolean; problem?: string; tagged_by: string }
type Prog = { status: string; step: string; batch_size?: number; total?: number; routine?: number; to_analyse: number
  analysed: number; batches_done?: number; batches_total?: number; log: string[]; message?: string; updated?: string }
type WS = { options: { fetch_options: number[]; competitor_options: number[]; batch_options: number[]; default_batch: number
    routine_min_rating: number; routine_max_words: number; risk_words: string[] }
  similar_apps: string[]; fetched: { at: string; sd: number; apps: string[]; per_app: number } | null
  progress: Prog | null; running: boolean; raw: Raw[]; results: Res[] }

const SEV = ['critical', 'high', 'medium', 'low', 'none']
const urgent = (r?: Res) => !!r && (r.severity === 'critical' || r.severity === 'high' || r.injection_attempt ||
  (r.needs_reply && r.source === 'sd_live' && r.severity === 'medium'))

export default function Home({ onChange }: { onChange: () => void }) {
  const { message } = App.useApp()
  const { data, error, loading, setData } = useApi<WS>('workspace')
  const [sd, setSd] = useState(100)
  const [withApps, setWithApps] = useState(false)
  const [apps, setApps] = useState<string[]>([])
  const [perApp, setPerApp] = useState(25)
  const [batch, setBatch] = useState(10)
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState('all')
  const [q, setQ] = useState('')

  useEffect(() => { if (data && !apps.length) setApps(data.similar_apps.slice(0, 2)) }, [data]) // eslint-disable-line
  useEffect(() => { if (data?.options.default_batch) setBatch(data.options.default_batch) }, [data?.options.default_batch])

  // live progress while a run is going
  const running = !!data?.running || data?.progress?.status === 'running'
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => api<WS>('workspace').then(d => {
      setData(d)
      if (!d.running && d.progress?.status !== 'running') { onChange(); message.success('Pipeline finished') }
    }).catch(() => {}), 2500)
    return () => clearInterval(id)
  }, [running]) // eslint-disable-line

  const byId = useMemo(() => Object.fromEntries((data?.results || []).map(r => [r.review_id, r])), [data?.results])
  const raw = data?.raw || []
  const routine = raw.filter(r => r.triage === 'routine').length
  const toAnalyse = raw.length - routine
  const calls = Math.ceil(toAnalyse / batch)
  const attention = raw.filter(r => urgent(byId[r.review_id]))

  const shown = raw.filter(r => {
    const t = byId[r.review_id]
    const ok = view === 'all' || (view === 'attention' && urgent(t)) || (view === 'routine' && r.triage === 'routine') ||
      (view === 'ai' && t?.tagged_by === 'ai') || (view === 'waiting' && r.triage === 'analyse' && !t)
    return ok && (!q || r.text?.toLowerCase().includes(q.toLowerCase()))
  })

  const doFetch = async () => {
    setBusy('fetch')
    try {
      const d = await api<WS>('workspace/fetch', { method: 'POST', body: JSON.stringify({ sd, apps: withApps ? apps : [], per_app: perApp }) })
      setData(d); setView('all')
      message.success(`Fetched ${d.raw.length} reviews`)
    } catch (e) { message.error((e as Error).message) } finally { setBusy(null) }
  }
  const doRun = async () => {
    setBusy('run')
    try {
      await api('workspace/run', { method: 'POST', body: JSON.stringify({ batch }) })
      setData(await api<WS>('workspace'))
    } catch (e) { message.error((e as Error).message) } finally { setBusy(null) }
  }
  const doStop = async () => {
    await api('workspace/stop', { method: 'POST' })
    message.info('Stopping after the current batch')
  }

  if (loading && !data) return <Skeleton active paragraph={{ rows: 10 }} />
  if (error) return <Alert type="error" showIcon title={error} />
  if (!data) return null
  const p = data.progress

  return (
    <>
      <PageHead title="Home"
        sub="Fetch the newest Play Store reviews, see which ones need the AI, then analyse them in small batches. Short reviews with no warning words are sorted without the AI, so no tokens are spent on them." />

      <div className="grid2">
        <div className="panel">
          <h2>1. Fetch reviews</h2>
          <p className="panel-sub">{data.fetched ? `Last fetch ${data.fetched.at.replace('T', ' ')}: ${data.fetched.sd} SD Live${data.fetched.apps.length ? `, ${data.fetched.per_app} each from ${data.fetched.apps.length} similar apps` : ''}` : 'Nothing fetched yet'}</p>
          <div className="formrow"><span className="formlabel">Newest SD Live reviews</span>
            <Segmented value={sd} onChange={v => setSd(v as number)} options={data.options.fetch_options.map(n => ({ value: n, label: `Last ${n}` }))} />
          </div>
          <div className="formrow"><span className="formlabel">Similar apps</span>
            <Space size={8}><Switch checked={withApps} onChange={setWithApps} /> {withApps ? 'Included, low-rated reviews only' : 'Not included'}</Space>
          </div>
          {withApps && <>
            <div className="formrow"><span className="formlabel">Which apps</span>
              <Checkbox.Group value={apps} onChange={v => setApps(v as string[])}
                options={data.similar_apps.map(a => ({ value: a, label: APP_LABEL[a] || a }))} />
            </div>
            <div className="formrow"><span className="formlabel">Per app</span>
              <Segmented value={perApp} onChange={v => setPerApp(v as number)} options={data.options.competitor_options.map(n => ({ value: n, label: `${n}` }))} />
            </div>
          </>}
          <Button type="primary" onClick={doFetch} loading={busy === 'fetch'} disabled={running || (withApps && !apps.length)} style={{ marginTop: 6 }}>
            Fetch reviews
          </Button>
          {busy === 'fetch' && <span className="muted" style={{ marginLeft: 12 }}>Reading the Play Store, this takes up to a minute</span>}
        </div>

        <div className="panel">
          <h2>2. Run the pipeline</h2>
          <p className="panel-sub">Tags each review, groups the problems, ranks the top 5 and drafts replies. It replaces the current analysis; the previous one is saved and reply decisions are kept.</p>
          <div className="formrow"><span className="formlabel">Reviews per AI call</span>
            <Segmented value={batch} onChange={v => setBatch(v as number)} disabled={running}
              options={data.options.batch_options.map(n => ({ value: n, label: `${n}` }))} />
          </div>
          <p className="muted" style={{ margin: '4px 0 12px' }}>
            {raw.length ? <>{routine} routine reviews skip the AI. {toAnalyse} go to the AI in about {calls} call{calls === 1 ? '' : 's'}, plus 2 to 3 calls to group and draft replies.</> : 'Fetch reviews first.'}
          </p>
          <Space>
            <Popconfirm title="Run the pipeline on these reviews?" description="The current analysis is replaced; a copy is kept." okText="Run pipeline"
              onConfirm={doRun} disabled={running || !raw.length}>
              <Button type="primary" disabled={running || !raw.length} loading={busy === 'run'}>Run pipeline</Button>
            </Popconfirm>
            {running && <Button onClick={doStop}>Stop after this batch</Button>}
          </Space>
          {p && (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <b style={{ fontWeight: 600 }}>{p.step}</b>
                <span className="muted">{p.analysed} of {p.to_analyse} analysed{p.batches_total ? `, batch ${p.batches_done} of ${p.batches_total}` : ''}</span>
              </div>
              <Progress percent={p.to_analyse ? Math.round((p.analysed / p.to_analyse) * 100) : p.status === 'done' ? 100 : 0}
                status={p.status === 'failed' ? 'exception' : p.status === 'running' ? 'active' : 'normal'} showInfo={false} strokeColor={C.brand} />
              {p.message && <Alert type={p.status === 'failed' ? 'error' : 'warning'} showIcon title={p.message} style={{ margin: '8px 0' }} />}
              <div className="logbox" style={{ maxHeight: 140 }}>{p.log.join('\n') || 'Starting'}</div>
              {p.status === 'done' && <div style={{ marginTop: 10 }}><Link to="/decisions">See the top 5 actions</Link>{'  '}<Link to="/replies" style={{ marginLeft: 16 }}>Review reply drafts</Link></div>}
            </div>
          )}
        </div>
      </div>

      <TriageRules o={data.options} />

      {raw.length > 0 && (
        <>
          <div className="stats">
            <Stat value={raw.length} label="Reviews fetched" note={`${raw.filter(r => r.source === 'sd_live').length} SD Live`} />
            <Stat value={routine} label="Routine, no AI needed" note={`${data.options.routine_min_rating}+ stars, short, no risk words`} />
            <Stat value={toAnalyse} label="Sent to the AI" />
            <Stat value={data.results.filter(r => r.tagged_by === 'ai').length} label="Analysed so far" />
            <Stat value={<span style={{ color: attention.length ? '#b3261e' : undefined }}>{attention.length}</span>} label="Need attention" note="Critical, high, or need a reply" />
          </div>

          <div className="filters">
            <Segmented value={view} onChange={v => setView(v as string)} options={[
              { value: 'all', label: `All (${raw.length})` },
              { value: 'attention', label: `Needs attention (${attention.length})` },
              { value: 'ai', label: 'Analysed by AI' },
              { value: 'routine', label: `Routine (${routine})` },
              { value: 'waiting', label: 'Waiting' },
            ]} />
            <Input.Search placeholder="Search text" allowClear style={{ width: 220, marginLeft: 'auto' }} onChange={e => setQ(e.target.value)} />
          </div>
          <Table<Raw> size="middle" rowKey="review_id" dataSource={shown} pagination={{ pageSize: 15, showSizeChanger: true }} scroll={{ x: 980 }}
            columns={[
              { title: 'Review', dataIndex: 'text', render: (t, r) => {
                const x = byId[r.review_id]
                return <div style={{ maxWidth: 520 }}><div className="quote">{t || <span className="muted">(no text)</span>}</div>
                  {x?.english_gist && x.english_gist !== t && <div className="gist">{x.english_gist}</div>}
                  {x?.problem && <div className="gist">Problem: {x.problem}</div>}</div>
              } },
              { title: 'Source', width: 120, render: (_, r) => <SourceTag source={r.source} app={r.app} /> },
              { title: 'Stars', dataIndex: 'rating', width: 70, render: n => <Stars n={n} /> },
              { title: 'Triage', width: 170, render: (_, r) => r.triage === 'routine'
                ? <div><Tag bordered={false}>Routine</Tag><div className="gist">{r.triage_reason}</div></div>
                : <div><Tag bordered={false} color="green">AI</Tag><div className="gist">{r.triage_reason}</div></div> },
              { title: 'Result', width: 190, render: (_, r) => {
                const x = byId[r.review_id]
                if (!x) return <span className="muted">{r.triage === 'routine' ? 'Tagged by rule on run' : running ? 'Waiting' : 'Not run yet'}</span>
                return <div style={{ display: 'grid', gap: 3 }}><SeverityTag value={x.severity} /><span style={{ fontSize: 13 }}>{pretty(x.issue_type)}</span>
                  <span>{x.needs_reply && x.source === 'sd_live' && <Tag color="blue" bordered={false}>Reply</Tag>}{x.injection_attempt && <Tag color="red">Injection</Tag>}{x.sarcasm && <Tag color="purple">Sarcasm</Tag>}{x.is_spam && <Tag>Spam</Tag>}</span></div>
              } },
              { title: 'Date', dataIndex: 'date', width: 105 },
            ]} />

          {data.results.length > 0 && <Problems results={data.results} />}
          {data.results.length > 0 && <Charts results={data.results} />}
        </>
      )}
    </>
  )
}

function TriageRules({ o }: { o: WS['options'] }) {
  return (
    <details className="panel rules">
      <summary><b>How reviews are sorted before the AI</b> <span className="muted">Which reviews skip the AI, and why</span></summary>
      <p>A review skips the AI and is tagged by rule only if <b>all three</b> are true:</p>
      <ol>
        <li>It is rated <b>{o.routine_min_rating} or 5 stars</b>. Every 1 to {o.routine_min_rating - 1} star review goes to the AI, however short, so "bad app" at 1 star is always read.</li>
        <li>It has <b>{o.routine_max_words} words or fewer</b>, like "nice app" or "super".</li>
        <li>It contains <b>none of these warning words</b>: {o.risk_words.join(', ')}. So "worst" or "ads" at 5 stars still goes to the AI.</li>
      </ol>
      <p className="muted" style={{ marginBottom: 0 }}>Routine reviews are tagged as praise with no severity. They can't name a problem in so few words, so the AI would add nothing but cost.
        The rules live in config.yaml under workspace.</p>
    </details>
  )
}

function Problems({ results }: { results: Res[] }) {
  const order = ['critical', 'high', 'medium', 'low', 'none']
  const found = results.filter(r => r.tagged_by === 'ai' && !['praise', 'spam_irrelevant'].includes(r.issue_type) && (r.problem || '').trim())
    .sort((a, b) => Number(b.source === 'sd_live') - Number(a.source === 'sd_live') || order.indexOf(a.severity) - order.indexOf(b.severity))
  const sd = found.filter(r => r.source === 'sd_live').length
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h2>Every problem found ({found.length})</h2>
      <p className="panel-sub">{sd} from SD Live, {found.length - sd} from similar apps. Each one is listed, even if only one review mentions it. SD Live first, worst first.</p>
      {found.length ? <div style={{ display: 'grid', gap: 10 }}>
        {found.map(r => <ProblemCard key={r.review_id} title={r.problem || pretty(r.issue_type)} r={{ ...r, date: r.date || '' } as never} />)}
      </div> : <p className="muted">The AI found no problems in this batch: the reviews it read were praise or spam.</p>}
    </div>
  )
}

function Charts({ results }: { results: Res[] }) {
  const sev = SEV.map(s => ({ name: pretty(s), sd: results.filter(r => r.severity === s && r.source === 'sd_live').length,
    sim: results.filter(r => r.severity === s && r.source !== 'sd_live').length })).filter(d => d.sd + d.sim)
  const types: Record<string, { sd: number; sim: number }> = {}
  results.filter(r => r.tagged_by === 'ai' && !['praise', 'spam_irrelevant'].includes(r.issue_type)).forEach(r => {
    const t = (types[r.issue_type] ||= { sd: 0, sim: 0 })
    r.source === 'sd_live' ? t.sd++ : t.sim++
  })
  const issues = Object.entries(types).map(([k, v]) => ({ name: pretty(k), ...v })).sort((a, b) => b.sd + b.sim - a.sd - a.sim)
  const legend = <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} formatter={v => <span style={{ color: C.ink2 }}>{v}</span>} />
  return (
    <div className="grid2" style={{ marginTop: 20 }}>
      <div className="panel">
        <h2>Severity of this batch</h2>
        <p className="panel-sub">All analysed reviews, including routine ones tagged by rule</p>
        <div style={{ height: 240 }}><ResponsiveContainer>
          <BarChart data={sev} margin={{ left: -12, right: 8 }}>
            <CartesianGrid vertical={false} stroke="#eef1ef" />
            <XAxis dataKey="name" tick={{ fontSize: 12, fill: C.ink }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 12, fill: C.ink2 }} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip cursor={{ fill: '#f2f6f4' }} />{legend}
            <Bar dataKey="sd" name="SD Live" fill={C.sdLive} radius={[4, 4, 0, 0]} />
            <Bar dataKey="sim" name="Similar apps" fill={C.similar} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer></div>
      </div>
      <div className="panel">
        <h2>Problems found by the AI</h2>
        <p className="panel-sub">Issue types, praise and spam left out</p>
        <div style={{ height: Math.max(240, issues.length * 30) }}><ResponsiveContainer>
          <BarChart data={issues} layout="vertical" margin={{ left: 8, right: 16 }} barCategoryGap={6}>
            <CartesianGrid horizontal={false} stroke="#eef1ef" />
            <XAxis type="number" tick={{ fontSize: 12, fill: C.ink2 }} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 12, fill: C.ink }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: '#f2f6f4' }} />{legend}
            <Bar dataKey="sd" name="SD Live" stackId="a" fill={C.sdLive} stroke="#fff" strokeWidth={1} />
            <Bar dataKey="sim" name="Similar apps" stackId="a" fill={C.similar} radius={[0, 4, 4, 0]} stroke="#fff" strokeWidth={1} />
          </BarChart>
        </ResponsiveContainer></div>
      </div>
    </div>
  )
}
