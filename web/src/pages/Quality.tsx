import { Alert, Skeleton, Table, Tag } from 'antd'
import { useApi } from '../api'
import { PageHead, SeverityTag, Stat } from '../components'
import { pretty } from '../theme'

type Q = {
  report: { accuracy: Record<string, number>; cost: Record<string, any> } | null
  history: Record<string, Record<string, number>>
  mismatches: Record<string, any>[]
  edge_cases: Record<string, any>[]
}

const FIELDS = ['issue_type', 'feature', 'sport', 'severity', 'all_four_exact']

export default function Quality() {
  const { data, error, loading } = useApi<Q>('quality')
  if (loading) return <Skeleton active paragraph={{ rows: 10 }} />
  if (error || !data?.report) return <Alert type="error" showIcon title={error || 'No evaluation yet. Run the pipeline first.'} />
  const a = data.report.accuracy
  const c = data.report.cost

  const history = Object.entries(data.history).map(([version, v]) => ({ version, ...v }))
  const costs = Object.entries(c.usd_per_1000_reviews_by_model_at_list_price || {}).map(([model, usd]) => ({ model, usd: usd as number }))

  return (
    <>
      <PageHead title="Accuracy and cost"
        sub={<>The AI's tags compared with {a.n} hand labels. The labels are a first draft and still need a second person to check them.</>} />
      <div className="stats">
        <Stat value={`${a.issue_type}%`} label="Issue type correct" />
        <Stat value={`${a.feature}%`} label="Feature correct" />
        <Stat value={`${a.sport}%`} label="Sport correct" />
        <Stat value={`${a.severity}%`} label="Severity exact" note={`${a.severity_within_one_level}% within one level`} />
        <Stat value={`${a.all_four_exact}%`} label="All four exact" />
        <Stat value={`${a.actionable_vs_not}%`} label="Actionable or not" />
      </div>

      <div className="grid2">
        <div className="panel">
          <h2>Prompt versions</h2>
          <p className="panel-sub">Same {a.n} labels each time. v2 added Hinglish glosses, ordered severity rules and fraud handling.</p>
          <Table size="small" rowKey="version" pagination={false} dataSource={history}
            columns={[{ title: 'Version', dataIndex: 'version' },
              ...FIELDS.map(f => ({ title: pretty(f), dataIndex: f, align: 'right' as const, render: (v: number) => v != null ? `${v}%` : '' }))]} />
        </div>
        <div className="panel">
          <h2>Cost per 1,000 reviews</h2>
          <p className="panel-sub">{(c.tokens_per_1000_reviews.in / 1000).toFixed(0)}k input and {(c.tokens_per_1000_reviews.out / 1000).toFixed(0)}k output tokens per 1,000 reviews, about {c.pure_api_minutes_per_1000_reviews} minutes of API time. {c.note}</p>
          <Table size="small" rowKey="model" pagination={false} dataSource={costs}
            columns={[{ title: 'Model', dataIndex: 'model', render: (m: string) => <>{m}{m === c.model && <Tag bordered={false} color="green" style={{ marginLeft: 8 }}>Used</Tag>}</> },
              { title: 'USD at list price', dataIndex: 'usd', align: 'right', render: (v: number) => `$${v.toFixed(2)}` }]} />
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <h2>Where the AI disagreed with the labels</h2>
        <p className="panel-sub">{data.mismatches.length} of {a.n} reviews had at least one field wrong</p>
        <Table size="small" rowKey="review_id" pagination={{ pageSize: 6, hideOnSinglePage: true }} dataSource={data.mismatches} scroll={{ x: 900 }}
          columns={[
            { title: 'Review', dataIndex: 'text', render: t => <div className="quote" style={{ maxWidth: 420 }}>{t}</div> },
            { title: 'Wrong', dataIndex: 'wrong_fields', width: 150, render: (w: string) => w.split(',').map(x => <Tag key={x} bordered={false}>{pretty(x)}</Tag>) },
            { title: 'Label', width: 220, render: (_, m) => <Pair m={m} side="gold" /> },
            { title: 'AI', width: 220, render: (_, m) => <Pair m={m} side="ai" /> },
            { title: 'Note', dataIndex: 'gold_note', render: n => <span className="gist">{n}</span> },
          ]} />
      </div>

      <div className="panel">
        <h2>Hard cases</h2>
        <p className="panel-sub">Hindi, Hinglish, sarcasm, spam and prompt injection, written to test the failure modes</p>
        <Table size="small" rowKey="review_id" pagination={false} dataSource={data.edge_cases} scroll={{ x: 1000 }}
          columns={[
            { title: 'Case', dataIndex: 'case', width: 150, render: c => <b style={{ fontWeight: 600 }}>{c}</b> },
            { title: 'Review', dataIndex: 'text', render: (t, e) => <div style={{ maxWidth: 360 }}><div className="quote">{t}</div>{e.english_gist && <div className="gist">{e.english_gist}</div>}</div> },
            { title: 'AI result', width: 230, render: (_, e) => (
              <div style={{ display: 'grid', gap: 4 }}>
                <span>{pretty(e.issue_type)}</span>
                <SeverityTag value={e.severity} />
                <span>{e.is_spam && <Tag>Spam</Tag>}{e.sarcasm && <Tag color="purple">Sarcasm</Tag>}{e.injection_attempt && <Tag color="red">Injection</Tag>}</span>
              </div>) },
            { title: 'Draft reply', dataIndex: 'draft_reply', render: (d, e) => <div className="gist" style={{ maxWidth: 300 }}>{d || 'No reply'}{e.reply_has_link && <Tag color="red">Has link</Tag>}</div> },
          ]} />
      </div>
    </>
  )
}

function Pair({ m, side }: { m: Record<string, any>; side: 'gold' | 'ai' }) {
  const wrong = String(m.wrong_fields).split(',')
  return (
    <div style={{ display: 'grid', gap: 2, fontSize: 13 }}>
      {['issue_type', 'feature', 'sport'].map(f => (
        <span key={f} style={{ fontWeight: wrong.includes(f) ? 650 : 400, color: wrong.includes(f) ? undefined : 'var(--ink-3)' }}>{pretty(m[`${f}_${side}`])}</span>))}
      <SeverityTag value={m[`severity_${side}`]} />
    </div>
  )
}
