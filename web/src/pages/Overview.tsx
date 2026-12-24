import { Alert, Empty, Skeleton } from 'antd'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApi } from '../api'
import { PageHead, Stat } from '../components'
import { C, pretty } from '../theme'

type Ov = {
  ready: boolean
  sd_live: { pulled: number; five_star_share: number; short_share: number; template_reviews: number; rating_mix: Record<string, number>; first: string; last: string }
  analysed: number; by_source: Record<string, number>; sd_live_specific_problems: number
  issue_by_source: Record<string, Record<string, number>>; severity_by_source: Record<string, Record<string, number>>
  language: Record<string, number>; flags: Record<string, number>
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'none']

export default function Overview() {
  const { data, error, loading } = useApi<Ov>('overview')
  if (loading) return <Skeleton active paragraph={{ rows: 8 }} />
  if (error) return <Alert type="error" showIcon title={error} />
  if (!data?.ready) return <Empty description="No analysis yet. Run the pipeline first." />

  const sd = data.sd_live
  const issues = Object.entries(data.issue_by_source)
    .map(([k, v]) => ({ name: pretty(k), sd: v.sd_live || 0, sim: v.similar_app || 0 }))
    .sort((a, b) => b.sd + b.sim - (a.sd + a.sim))
  const sev = SEV_ORDER.filter(s => data.severity_by_source[s])
    .map(s => ({ name: pretty(s), sd: data.severity_by_source[s].sd_live || 0, sim: data.severity_by_source[s].similar_app || 0 }))
  const ratings = ['1', '2', '3', '4', '5'].map(r => ({ name: `${r} star`, sd: sd.rating_mix[r] || 0 }))

  return (
    <>
      <PageHead title="Overview"
        sub={<>SD Live has few written complaints: most reviews are short 5-star posts. To find real problems we kept every SD Live review of 4 stars or less, sampled the detailed 5-star ones, and added low-rated reviews of similar apps as a cross-check.</>} />
      <div className="stats">
        <Stat value={sd.pulled.toLocaleString()} label="SD Live reviews pulled" note={`${sd.first} to ${sd.last}`} />
        <Stat value={pct(sd.five_star_share)} label="Are 5 stars" />
        <Stat value={pct(sd.short_share)} label="Are 3 words or fewer" />
        <Stat value={data.analysed} label="Reviews sent to AI" note={`${data.by_source.sd_live || 0} SD Live, ${data.by_source.similar_app || 0} similar apps`} />
        <Stat value={data.sd_live_specific_problems} label="SD Live reviews with a specific problem" />
        <Stat value={sd.template_reviews} label="Copy-paste template reviews" note="Same text from 3 or more accounts" />
      </div>

      <div className="grid2">
        <ChartPanel title="Issues by type" sub="Praise and spam left out" height={Math.max(260, issues.length * 30)}>
          <BarChart data={issues} layout="vertical" margin={{ left: 8, right: 16 }} barCategoryGap={6}>
            <CartesianGrid horizontal={false} stroke="#eef1ef" />
            <XAxis type="number" tick={{ fontSize: 12, fill: C.ink2 }} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 12, fill: C.ink }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: '#f2f6f4' }} />
            <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} formatter={v => <span style={{ color: C.ink2 }}>{v}</span>} />
            <Bar dataKey="sd" name="SD Live" stackId="a" fill={C.sdLive} stroke="#fff" strokeWidth={1} />
            <Bar dataKey="sim" name="Similar apps" stackId="a" fill={C.similar} radius={[0, 4, 4, 0]} stroke="#fff" strokeWidth={1} />
          </BarChart>
        </ChartPanel>
        <div style={{ display: 'grid', gap: 16 }}>
          <ChartPanel title="Severity" sub="Assigned by the AI using the rules in config.yaml" height={220}>
            <BarChart data={sev} margin={{ left: -12, right: 8 }}>
              <CartesianGrid vertical={false} stroke="#eef1ef" />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: C.ink }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 12, fill: C.ink2 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip cursor={{ fill: '#f2f6f4' }} />
              <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} formatter={v => <span style={{ color: C.ink2 }}>{v}</span>} />
              <Bar dataKey="sd" name="SD Live" fill={C.sdLive} radius={[4, 4, 0, 0]} />
              <Bar dataKey="sim" name="Similar apps" fill={C.similar} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartPanel>
          <ChartPanel title="SD Live star ratings" sub="All pulled SD Live reviews" height={200}>
            <BarChart data={ratings} margin={{ left: -4, right: 8 }}>
              <CartesianGrid vertical={false} stroke="#eef1ef" />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: C.ink }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 12, fill: C.ink2 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip cursor={{ fill: '#f2f6f4' }} />
              <Bar dataKey="sd" name="SD Live reviews" fill={C.sdLive} radius={[4, 4, 0, 0]} label={{ position: 'top', fontSize: 11, fill: C.ink2 }} />
            </BarChart>
          </ChartPanel>
        </div>
      </div>

      <div className="grid2">
        <div className="panel">
          <h2>Languages</h2>
          <p className="panel-sub">Detected per review; Hinglish is Hindi written in Latin script</p>
          <div className="stats" style={{ marginBottom: 0 }}>
            {Object.entries(data.language).map(([k, v]) => <Stat key={k} value={v} label={pretty(k)} />)}
          </div>
        </div>
        <div className="panel">
          <h2>Flags for a human</h2>
          <p className="panel-sub">These reviews are kept out of replies or marked for review</p>
          <div className="stats" style={{ marginBottom: 0 }}>
            <Stat value={data.flags.spam} label="Spam" />
            <Stat value={data.flags.sarcasm} label="Sarcasm" />
            <Stat value={data.flags.injection} label="Prompt injection" />
            <Stat value={data.flags.human_check} label="Low confidence" />
          </div>
        </div>
      </div>
    </>
  )
}

function ChartPanel({ title, sub, height, children }: { title: string; sub: string; height: number; children: React.ReactElement }) {
  return (
    <div className="panel">
      <h2>{title}</h2>
      <p className="panel-sub">{sub}</p>
      <div style={{ height }}><ResponsiveContainer>{children}</ResponsiveContainer></div>
    </div>
  )
}
