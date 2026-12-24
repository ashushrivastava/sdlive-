import { Alert, Button, Empty, Skeleton, Table, Tag } from 'antd'
import { useMemo, useState } from 'react'
import { useApi, type Action, type BacklogItem, type Review, type Role } from '../api'
import { PageHead, PainBar, SeverityTag, SourceTag, Stars } from '../components'
import { pretty } from '../theme'
import { NewItemModal, STATUS_LABEL } from './Board'
import { SingleReports, type Single } from '../singles'

type Resp = { top: Action[]; evidence: Review[]; groups: Record<string, unknown>[]; ranking: Record<string, any>; singles: Single[] }

export default function Decisions({ role }: { role: Role }) {
  const { data, error, loading } = useApi<Resp>('actions')
  const backlog = useApi<{ items: BacklogItem[] }>('backlog')
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState<Action | null>(null)
  const onBoard = (cid: string) => backlog.data?.items.find(i => i.cluster_id === cid && i.status !== 'rejected')

  const byId = useMemo(() => Object.fromEntries((data?.evidence || []).map(e => [e.review_id, e])), [data])
  const max = useMemo(() => Math.max(1, ...(data?.top || []).map(a => a.sd_live_pain + a.competitor_pain_used)), [data])

  if (loading) return <Skeleton active paragraph={{ rows: 10 }} />
  if (error) return <Alert type="error" showIcon title={error} />
  if (!data?.top.length && !data?.singles?.length) return <Empty description="No SD Live problems in the latest run. Fetch more reviews on Home and run again." />
  if (!data) return null
  const addSingle = (s: Single) => setAdding({
    cluster_id: s.cluster_id, name: s.name, action: s.action, worst_severity: s.worst_severity, score: s.score,
    review_ids: s.reviews.map(r => r.review_id),
  } as Action)

  const r = data.ranking
  return (
    <>
      <PageHead
        title="Top 5 product actions"
        sub={<>Ranked by a fixed formula, not by the AI. Each review's pain is severity × recency × star rating × source.
          Similar-app reviews only confirm a problem: they count at {r.source_weight?.similar_app}× and never more than
          {' '}{r.competitor_cap}× the SD Live pain. Click a row to see its reviews.</>}
        extra={
          <div className="legend">
            <span><i style={{ background: 'var(--sd)' }} />SD Live pain</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg, var(--sim) 0 3px, #c9d5f3 3px 6px)' }} />Similar-app pain counted</span>
          </div>
        }
      />
      {!data.top.length && <Alert type="info" showIcon style={{ marginBottom: 16 }}
        title="No problem has 2 or more reviews yet, so nothing is ranked. The single reports below are every problem found." />}
      <div className="board" style={{ display: data.top.length ? undefined : 'none' }}>
        {data.top.map(a => {
          const isOpen = open === a.cluster_id
          const ev = a.review_ids.map(id => byId[id]).filter(Boolean)
          return (
            <div key={a.cluster_id} className="board-row" aria-expanded={isOpen} role="button" tabIndex={0}
              onClick={() => setOpen(isOpen ? null : a.cluster_id)}
              onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen(isOpen ? null : a.cluster_id))}>
              <div className="board-rank">{a.rank}</div>
              <div>
                <div className="board-namerow">
                  <h3 className="board-name">{a.name}</h3>
                  {role !== 'dev' && (onBoard(a.cluster_id)
                    ? <Tag bordered={false} color="green">{onBoard(a.cluster_id)!.id}: {STATUS_LABEL[onBoard(a.cluster_id)!.status]}</Tag>
                    : <Button size="small" onClick={e => { e.stopPropagation(); setAdding(a) }}>Add to backlog</Button>)}
                </div>
                <p className="board-action">{a.action}</p>
                <div className="board-meta">
                  <SeverityTag value={a.worst_severity} />
                  <span>{a.sd_live_reviews} SD Live review{a.sd_live_reviews === 1 ? '' : 's'}</span>
                  {a.similar_app_reviews > 0 && <span>{a.similar_app_reviews} from similar apps</span>}
                  <span>Avg {a.avg_rating.toFixed(1)} stars</span>
                  <span>Latest {a.latest}</span>
                  <span>{pretty(a.dominant_issue)}</span>
                </div>
              </div>
              <div className="board-score">
                <div className="board-score-num"><b>{a.score.toFixed(1)}</b><span>{a.share_of_pain}% of eligible pain</span></div>
                <PainBar sd={a.sd_live_pain} comp={a.competitor_pain_used} max={max} />
              </div>
              {isOpen && (
                <div className="board-detail" onClick={e => e.stopPropagation()}>
                  <div className="why"><b>Why it ranks here. </b>{a.why}</div>
                  <Table<Review> size="small" rowKey="review_id" scroll={{ x: 820 }} pagination={ev.length > 8 ? { pageSize: 8 } : false}
                    dataSource={ev.sort((x, y) => Number(y.source === 'sd_live') - Number(x.source === 'sd_live') || (y.weight || 0) - (x.weight || 0))}
                    columns={[
                      { title: 'Review', dataIndex: 'text', render: (t, row) => (
                        <div><div className="quote">{t}</div>{row.english_gist && row.english_gist !== t && <div className="gist">{row.english_gist}</div>}</div>) },
                      { title: 'Source', width: 130, render: (_, row) => <SourceTag source={row.source} app={row.app} /> },
                      { title: 'Stars', dataIndex: 'rating', width: 70, render: n => <Stars n={n} /> },
                      { title: 'Severity', dataIndex: 'severity', width: 110, render: s => <SeverityTag value={s} /> },
                      { title: 'Pain', dataIndex: 'weight', width: 70, align: 'right', render: w => w?.toFixed(2) },
                      { title: 'Date', dataIndex: 'date', width: 110 },
                    ]} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      <SingleReports items={data.singles || []} onAdd={role !== 'dev' ? addSingle : undefined} onBoard={onBoard} />
      <GroupsTable groups={data.groups} />
      <NewItemModal open={!!adding} onClose={() => setAdding(null)} onCreated={() => { setAdding(null); backlog.reload() }}
        preset={adding ? {
          title: adding.name, problem: adding.action, cluster_id: adding.cluster_id, severity: adding.worst_severity,
          score: adding.score, review_ids: adding.review_ids,
          priority: adding.worst_severity === 'critical' ? 'P0' : adding.worst_severity === 'high' ? 'P1' : 'P2',
        } : undefined} />
    </>
  )
}

function GroupsTable({ groups }: { groups: Record<string, any>[] }) {
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h2>All groups</h2>
      <p className="panel-sub">Every group the AI formed, with its score. Ineligible groups are praise, spam or vague feedback, or have no SD Live review.</p>
      <Table size="small" rowKey="cluster_id" dataSource={groups} pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: 'Group', dataIndex: 'name', render: (n, g) => <><div style={{ fontWeight: 550 }}>{n}</div><div className="gist">{g.action}</div></> },
          { title: 'Reviews', dataIndex: 'reviews', width: 80, align: 'right', sorter: (a, b) => a.reviews - b.reviews },
          { title: 'SD Live', dataIndex: 'sd_live_reviews', width: 80, align: 'right' },
          { title: 'Similar', dataIndex: 'similar_app_reviews', width: 80, align: 'right' },
          { title: 'Worst', dataIndex: 'worst_severity', width: 110, render: s => <SeverityTag value={s} /> },
          { title: 'Score', dataIndex: 'score', width: 80, align: 'right', defaultSortOrder: 'descend', sorter: (a, b) => a.score - b.score, render: s => s.toFixed(2) },
          { title: 'Eligible', dataIndex: 'eligible', width: 90, render: e => e ? <Tag color="green" bordered={false}>Yes</Tag> : <Tag bordered={false}>No</Tag> },
        ]} />
    </div>
  )
}
