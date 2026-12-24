import { Button, Tag } from 'antd'
import { SeverityTag, SourceTag, Stars } from './components'
import { pretty } from './theme'

export type SingleReview = {
  review_id: string; source: string; app: string; rating: number; date: string; severity: string; issue_type: string
  feature: string; sport: string; language?: string; text: string; english_gist?: string; problem?: string; app_version?: string
}
export type Single = { cluster_id: string; name: string; action: string; score: number; worst_severity: string
  dominant_issue: string; reviews: SingleReview[] }

/** One card per problem, with everything known about the review behind it. */
export function ProblemCard({ title, action, r, extra }: { title: string; action?: string; r: SingleReview; extra?: React.ReactNode }) {
  return (
    <div className="pcard">
      <div className="pcard-head">
        <div>
          <div className="pcard-title">{title}</div>
          {action && <div className="gist" style={{ fontSize: 13 }}>{action}</div>}
        </div>
        {extra}
      </div>
      <div className="quote" style={{ margin: '8px 0 4px' }}>{r.text}</div>
      {r.english_gist && r.english_gist !== r.text && <div className="gist">In English: {r.english_gist}</div>}
      <dl className="pcard-facts">
        <div><dt>Severity</dt><dd><SeverityTag value={r.severity} /></dd></div>
        <div><dt>Issue</dt><dd>{pretty(r.issue_type)}</dd></div>
        <div><dt>Feature</dt><dd>{pretty(r.feature)}</dd></div>
        <div><dt>Sport</dt><dd>{pretty(r.sport)}</dd></div>
        <div><dt>Source</dt><dd><SourceTag source={r.source} app={r.app} /></dd></div>
        <div><dt>Rating</dt><dd><Stars n={r.rating} /></dd></div>
        <div><dt>Date</dt><dd>{r.date}</dd></div>
        {r.app_version && <div><dt>App version</dt><dd>{r.app_version}</dd></div>}
        {r.language && r.language !== 'english' && r.language !== 'unknown' && <div><dt>Language</dt><dd>{pretty(r.language)}</dd></div>}
      </dl>
    </div>
  )
}

export function SingleReports({ items, onAdd, onBoard }: {
  items: Single[]; onAdd?: (s: Single) => void; onBoard?: (cid: string) => { id: string } | undefined
}) {
  if (!items.length) return null
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h2>Single reports ({items.length})</h2>
      <p className="panel-sub">Problems only one SD Live review mentions. Too thin to rank in the top 5, but listed so nothing is missed.</p>
      <div style={{ display: 'grid', gap: 10 }}>
        {items.map(s => {
          const b = onBoard?.(s.cluster_id)
          return s.reviews.map(r => (
            <ProblemCard key={r.review_id} title={s.name} action={s.action} r={r}
              extra={onAdd && (b ? <Tag bordered={false} color="green">{b.id} on backlog</Tag>
                : <Button size="small" onClick={() => onAdd(s)}>Add to backlog</Button>)} />
          ))
        })}
      </div>
    </div>
  )
}
