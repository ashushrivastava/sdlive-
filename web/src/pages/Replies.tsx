import { App, Alert, Button, Empty, Input, Segmented, Space, Tag } from 'antd'
import { useState } from 'react'
import { api, session, useApi, type Reply } from '../api'
import { PageHead, SeverityTag, Stars, Stat } from '../components'
import { pretty } from '../theme'

const STATUS: Record<string, { color: string; label: string }> = {
  pending: { color: 'default', label: 'Waiting for review' },
  approved: { color: 'green', label: 'Approved' },
  edited: { color: 'blue', label: 'Approved with edits' },
  rejected: { color: 'red', label: 'Rejected' },
}

export default function Replies() {
  const { data, error, loading, setData } = useApi<Reply[]>('replies')
  const [filter, setFilter] = useState('pending')
  const [name, setName] = useState(() => localStorage.getItem('approverName') || session.get()?.user || '')
  const rows = data || []
  const count = (s: string) => rows.filter(r => r.status === s).length
  const shown = rows.filter(r => filter === 'all' || (filter === 'done' ? r.status !== 'pending' : r.status === filter))

  const saveName = (v: string) => { setName(v); localStorage.setItem('approverName', v) }
  const update = (r: Reply) => setData(rows.map(x => (x.review_id === r.review_id ? r : x)))

  return (
    <>
      <PageHead title="Reply approval"
        sub="The AI drafts a reply for SD Live reviews that are 3 stars or less, or medium severity and up. A person approves, edits or rejects each one. Approved replies are saved to replies.csv only; nothing is posted to the Play Store." />
      {error && <Alert type="error" showIcon title={error} />}
      <div className="stats">
        <Stat value={count('pending')} label="Waiting for review" />
        <Stat value={count('approved')} label="Approved as drafted" />
        <Stat value={count('edited')} label="Approved with edits" />
        <Stat value={count('rejected')} label="Rejected" />
      </div>
      <div className="filters">
        <Segmented value={filter} onChange={v => setFilter(v as string)}
          options={[{ value: 'pending', label: `Waiting (${count('pending')})` }, { value: 'done', label: 'Decided' }, { value: 'all', label: 'All' }]} />
        <Input style={{ width: 240, marginLeft: 'auto' }} placeholder="Your name (recorded with each decision)" value={name} onChange={e => saveName(e.target.value)} />
      </div>
      {!loading && !shown.length && <Empty description={filter === 'pending' ? 'All drafts have a decision.' : 'No replies here.'} />}
      <div style={{ display: 'grid', gap: 12 }}>
        {shown.map(r => <ReplyCard key={r.review_id} r={r} approver={name} onSaved={update} />)}
      </div>
    </>
  )
}

function ReplyCard({ r, approver, onSaved }: { r: Reply; approver: string; onSaved: (r: Reply) => void }) {
  const { message } = App.useApp()
  const [text, setText] = useState(r.final_reply || r.draft)
  const [busy, setBusy] = useState<string | null>(null)
  const escalate = r.escalate === true || r.escalate === 'True' || r.escalate === 'true'
  const st = STATUS[r.status] || STATUS.pending

  const decide = async (decision: 'approve' | 'reject') => {
    if (!approver.trim()) { message.warning('Add your name at the top so the decision is recorded.'); return }
    setBusy(decision)
    try {
      const res = await api<Reply>(`replies/${r.review_id}`, { method: 'POST', body: JSON.stringify({ decision, text, approver }) })
      onSaved(res)
      message.success(decision === 'reject' ? 'Draft rejected' : res.status === 'edited' ? 'Approved with your edits' : 'Approved')
    } catch (e) { message.error((e as Error).message) } finally { setBusy(null) }
  }

  return (
    <div className="panel" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.1fr)', gap: 20 }}>
      <div>
        <Space size={10} wrap style={{ marginBottom: 8 }}>
          <Stars n={r.rating} /><SeverityTag value={r.severity} /><span className="muted">{pretty(r.issue_type)}</span>
          <Tag bordered={false} color={st.color}>{st.label}</Tag>
        </Space>
        <div className="quote">{r.review}</div>
        {escalate && <Alert style={{ marginTop: 12 }} type="warning" showIcon title="Escalate to support or trust and safety"
          description={r.approver_note || 'The AI flagged this review for a person to follow up.'} />}
        {r.decided_by && <div className="gist" style={{ marginTop: 10 }}>Decided by {r.decided_by} on {r.decided_at.replace('T', ' ')}</div>}
      </div>
      <div>
        <Input.TextArea value={text} onChange={e => setText(e.target.value)} autoSize={{ minRows: 3, maxRows: 8 }} aria-label="Reply text" />
        <Space style={{ marginTop: 10 }}>
          <Button type="primary" loading={busy === 'approve'} onClick={() => decide('approve')}>
            {text.trim() !== r.draft.trim() ? 'Approve with edits' : 'Approve'}
          </Button>
          <Button danger loading={busy === 'reject'} onClick={() => decide('reject')}>Reject</Button>
          {text !== r.draft && <Button type="link" onClick={() => setText(r.draft)}>Reset to draft</Button>}
        </Space>
      </div>
    </div>
  )
}
