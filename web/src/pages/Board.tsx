import { PlusOutlined } from '@ant-design/icons'
import { App, Alert, Button, Drawer, Empty, Form, Input, Modal, Popconfirm, Segmented, Skeleton, Space, Table, Tag, Timeline } from 'antd'
import { useState } from 'react'
import { api, useApi, type BacklogItem, type Role, type Session } from '../api'
import { PageHead, SeverityTag, SourceTag, Stars } from '../components'

const COLUMNS: { key: string; label: string; hint: string }[] = [
  { key: 'draft', label: 'Draft', hint: 'PM is writing it up' },
  { key: 'approved', label: 'Approved for dev', hint: 'Ready to pick up' },
  { key: 'in_progress', label: 'In progress', hint: 'Dev is working on it' },
  { key: 'done', label: 'Done, to check', hint: 'PM checks the criteria' },
  { key: 'accepted', label: 'Accepted', hint: 'Meets the acceptance criteria' },
  { key: 'rejected', label: 'Rejected', hint: 'Not doing this' },
]
const DEV_COLS = ['approved', 'in_progress', 'done', 'accepted']
const PRIORITY: Record<string, string> = { P0: 'red', P1: 'orange', P2: 'blue', P3: 'default' }
export const STATUS_LABEL = Object.fromEntries(COLUMNS.map(c => [c.key, c.label]))

type Resp = { items: BacklogItem[]; role: Role }

export default function Board({ me }: { me: Session }) {
  const { data, error, loading, reload, setData } = useApi<Resp>('backlog')
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const staff = me.role !== 'dev'
  const items = data?.items || []
  const cols = COLUMNS.filter(c => staff || DEV_COLS.includes(c.key))
  const current = items.find(i => i.id === open) || null
  const saved = (it: BacklogItem) => setData({ ...(data as Resp), items: items.map(i => (i.id === it.id ? it : i)) })

  if (loading && !data) return <Skeleton active paragraph={{ rows: 8 }} />
  return (
    <>
      <PageHead title="Backlog board"
        sub={staff
          ? 'Turn ranked problems into work. Write the notes and acceptance criteria, approve the item for developers, then accept or send back what they complete.'
          : 'Work the product manager has approved. Read the notes and acceptance criteria, then move the item along and mark it completed.'}
        extra={staff && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New item</Button>} />
      {error && <Alert type="error" showIcon title={error} />}
      <div className="kanban" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(220px, 1fr))` }}>
        {cols.map(c => {
          const list = items.filter(i => i.status === c.key)
          return (
            <section key={c.key} className="kcol" aria-label={c.label}>
              <header><b>{c.label}</b><span className="kcount">{list.length}</span></header>
              <p className="khint">{c.hint}</p>
              {list.map(i => (
                <button key={i.id} className="kcard" onClick={() => setOpen(i.id)}>
                  <div className="kcard-top"><span className="mono-id">{i.id}</span><Tag bordered={false} color={PRIORITY[i.priority]}>{i.priority}</Tag></div>
                  <div className="kcard-title">{i.title}</div>
                  <div className="kcard-meta">
                    {i.severity && <SeverityTag value={i.severity} />}
                    {i.comments.length > 0 && <span className="muted">{i.comments.length} comment{i.comments.length === 1 ? '' : 's'}</span>}
                  </div>
                </button>
              ))}
            </section>
          )
        })}
      </div>
      {!items.length && !loading && <Empty style={{ marginTop: 24 }} description={staff ? 'No items yet. Add one from Top 5 actions or with New item.' : 'Nothing approved for development yet.'} />}
      {me.role === 'admin' && items.length > 0 && <Activity items={items} />}
      <ItemDrawer item={current} me={me} onClose={() => setOpen(null)} onSaved={saved} onDeleted={() => { setOpen(null); reload() }} />
      <NewItemModal open={creating} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); reload() }} />
    </>
  )
}

function Activity({ items }: { items: BacklogItem[] }) {
  const rows = items.flatMap(i => [
    ...i.history.map(h => ({ at: h.at, by: h.by, id: i.id, title: i.title, what: h.what })),
    ...i.comments.map(c => ({ at: c.at, by: c.by, id: i.id, title: i.title, what: `Comment: ${c.text}` })),
  ]).map((r, n) => ({ ...r, n }))
    .sort((a, b) => b.at.localeCompare(a.at) || b.n - a.n)  // newest first; same second keeps write order
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h2>Activity</h2>
      <p className="panel-sub">Everything product managers and developers did on the board. Only admins see this.</p>
      <Table size="small" rowKey="n" dataSource={rows} pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: 'When', dataIndex: 'at', width: 160, render: (t: string) => t.replace('T', ' ') },
          { title: 'Who', dataIndex: 'by', width: 90 },
          { title: 'Item', width: 260, render: (_, r) => <><span className="mono-id">{r.id}</span> {r.title}</> },
          { title: 'What', dataIndex: 'what' },
        ]} />
    </div>
  )
}

/** Moves each role can make from each status (mirrors the server rules). */
function moves(role: Role, status: string): { to: string; label: string; primary?: boolean; needsComment?: boolean }[] {
  if (role === 'dev') return ({
    approved: [{ to: 'in_progress', label: 'Start work', primary: true }],
    in_progress: [{ to: 'done', label: 'Mark completed', primary: true }, { to: 'approved', label: 'Move back to to-do' }],
    done: [{ to: 'in_progress', label: 'Reopen' }],
  } as Record<string, ReturnType<typeof moves>>)[status] || []
  return ({
    draft: [{ to: 'approved', label: 'Approve for dev', primary: true }, { to: 'rejected', label: 'Reject' }],
    approved: [{ to: 'draft', label: 'Back to draft' }, { to: 'rejected', label: 'Reject' }],
    in_progress: [{ to: 'approved', label: 'Move back to to-do' }],
    done: [{ to: 'accepted', label: 'Accept', primary: true }, { to: 'approved', label: 'Send back to dev', needsComment: true }],
    accepted: [{ to: 'done', label: 'Undo accept' }],
    rejected: [{ to: 'draft', label: 'Reopen as draft' }],
  } as Record<string, ReturnType<typeof moves>>)[status] || []
}

function ItemDrawer({ item, me, onClose, onSaved, onDeleted }: {
  item: BacklogItem | null; me: Session; onClose: () => void; onSaved: (i: BacklogItem) => void; onDeleted: () => void
}) {
  const { message } = App.useApp()
  const [comment, setComment] = useState('')
  const [edit, setEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form] = Form.useForm()
  const staff = me.role !== 'dev'
  if (!item) return <Drawer open={false} />

  const patch = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true)
    try {
      const it = await api<BacklogItem>(`backlog/${item.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      onSaved(it); message.success(ok); setComment(''); setEdit(false)
    } catch (e) { message.error((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async () => {
    try { await api(`backlog/${item.id}`, { method: 'DELETE' }); message.success('Deleted'); onDeleted() }
    catch (e) { message.error((e as Error).message) }
  }

  return (
    <Drawer open={!!item} onClose={() => { setEdit(false); onClose() }} width={640} destroyOnHidden
      title={<span><span className="mono-id">{item.id}</span> {item.title}</span>}
      extra={staff && !edit && <Button onClick={() => { form.setFieldsValue(item); setEdit(true) }}>Edit</Button>}>
      <Space wrap style={{ marginBottom: 14 }}>
        <Tag bordered={false} color="green">{STATUS_LABEL[item.status]}</Tag>
        <Tag bordered={false} color={PRIORITY[item.priority]}>{item.priority}</Tag>
        {item.severity && <SeverityTag value={item.severity} />}
        {item.cluster_id && <span className="muted">Group {item.cluster_id}, score {item.score?.toFixed?.(1)}</span>}
      </Space>

      {edit ? (
        <Form form={form} layout="vertical" onFinish={v => patch(v, 'Saved')}>
          <ItemFields />
          <Space><Button type="primary" htmlType="submit" loading={busy}>Save changes</Button><Button onClick={() => setEdit(false)}>Cancel</Button></Space>
        </Form>
      ) : (
        <>
          <Field label="Problem and proposed action" text={item.problem} />
          <Field label="Product manager notes" text={item.pm_notes} />
          <Field label="Acceptance criteria" text={item.acceptance_criteria} box="accept" />
          <Field label="Rejection criteria" text={item.rejection_criteria} box="reject" />
        </>
      )}

      <div className="drawer-actions">
        {moves(me.role, item.status).map(m => (
          <Button key={m.to} type={m.primary ? 'primary' : 'default'} loading={busy}
            onClick={() => m.needsComment && !comment.trim()
              ? message.warning('Write in the comment box what is missing, then send it back.')
              : patch({ status: m.to, comment: comment || undefined }, `Moved to ${STATUS_LABEL[m.to].toLowerCase()}`)}>
            {m.label}
          </Button>
        ))}
        {me.role === 'admin' && <Popconfirm title="Delete this item?" okText="Delete" onConfirm={remove}><Button danger type="text">Delete</Button></Popconfirm>}
      </div>

      <h3 className="drawer-h">Comments</h3>
      {item.comments.length ? (
        <div className="comments">
          {item.comments.map((c, i) => (
            <div key={i} className={`comment comment-${c.role}`}>
              <div className="comment-head"><b>{c.by}</b> <span className="muted">{c.role === 'pm' ? 'Product manager' : c.role === 'dev' ? 'Developer' : 'Admin'}, {c.at.replace('T', ' ')}</span></div>
              <div>{c.text}</div>
            </div>
          ))}
        </div>
      ) : <p className="muted">No comments yet.</p>}
      <Input.TextArea value={comment} onChange={e => setComment(e.target.value)} autoSize={{ minRows: 2, maxRows: 6 }}
        placeholder={staff ? 'Comment for the developer' : 'Comment for the product manager'} style={{ marginTop: 8 }} />
      <Button style={{ marginTop: 8 }} disabled={!comment.trim()} loading={busy} onClick={() => patch({ comment }, 'Comment added')}>Add comment</Button>

      {item.evidence?.length > 0 && <>
        <h3 className="drawer-h">Reviews behind this item</h3>
        <Table size="small" rowKey="review_id" pagination={item.evidence.length > 5 ? { pageSize: 5 } : false} dataSource={item.evidence}
          columns={[
            { title: 'Review', dataIndex: 'text', render: (t, r) => <><div className="quote">{t}</div>{r.english_gist && r.english_gist !== t && <div className="gist">{r.english_gist}</div>}</> },
            { title: 'Source', width: 110, render: (_, r) => <SourceTag source={r.source} app={r.app} /> },
            { title: 'Stars', dataIndex: 'rating', width: 60, render: n => <Stars n={n} /> },
          ]} />
      </>}

      {staff && <>
        <h3 className="drawer-h">History</h3>
        <Timeline items={[...item.history].reverse().map(h => ({ content: <><b>{h.by}</b> {h.what.toLowerCase()} <span className="muted">{h.at.replace('T', ' ')}</span></> }))} />
      </>}
    </Drawer>
  )
}

function Field({ label, text, box }: { label: string; text: string; box?: 'accept' | 'reject' }) {
  return (
    <div className={`field ${box ? `field-${box}` : ''}`}>
      <div className="field-label">{label}</div>
      <div className="field-text">{text?.trim() || <span className="muted">Not written yet</span>}</div>
    </div>
  )
}

function ItemFields({ withStatus }: { withStatus?: boolean }) {
  return (
    <>
      <Form.Item name="title" label="Title" rules={[{ required: true, message: 'Give the item a title' }]}><Input /></Form.Item>
      <Form.Item name="problem" label="Problem and proposed action"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      <Form.Item name="pm_notes" label="Product manager notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} placeholder="Context, decisions, links to designs" /></Form.Item>
      <Form.Item name="acceptance_criteria" label="Acceptance criteria"><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} placeholder={'One per line, for example:\nScore updates within 5 seconds of the ball during IPL\nNo full-screen ad while a match is live'} /></Form.Item>
      <Form.Item name="rejection_criteria" label="Rejection criteria"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} placeholder="When the PM will send it back" /></Form.Item>
      <Space size={16}>
        <Form.Item name="priority" label="Priority"><Segmented options={['P0', 'P1', 'P2', 'P3']} /></Form.Item>
        {withStatus && <Form.Item name="status" label="Save as"><Segmented options={[{ value: 'draft', label: 'Draft' }, { value: 'approved', label: 'Approved for dev' }]} /></Form.Item>}
      </Space>
    </>
  )
}

export function NewItemModal({ open, onClose, onCreated, preset }: {
  open: boolean; onClose: () => void; onCreated: (i: BacklogItem) => void
  preset?: Partial<BacklogItem>
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const [busy, setBusy] = useState(false)
  const submit = async (v: Record<string, unknown>) => {
    setBusy(true)
    try {
      const it = await api<BacklogItem>('backlog', { method: 'POST', body: JSON.stringify({ ...preset, ...v }) })
      message.success(`${it.id} added to the backlog`); form.resetFields(); onCreated(it)
    } catch (e) { message.error((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onCancel={onClose} title="Add to backlog" footer={null} width={620} destroyOnHidden
      afterOpenChange={o => o && form.setFieldsValue({ priority: 'P2', status: 'draft', ...preset })}>
      <Form form={form} layout="vertical" onFinish={submit} style={{ marginTop: 12 }}>
        <ItemFields withStatus />
        <Space><Button type="primary" htmlType="submit" loading={busy}>Add to backlog</Button><Button onClick={onClose}>Cancel</Button></Space>
      </Form>
    </Modal>
  )
}

