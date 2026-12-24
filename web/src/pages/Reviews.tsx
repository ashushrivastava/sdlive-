import { Alert, Button, Input, Select, Space, Switch, Table, Tag, Tooltip } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import { useMemo, useState } from 'react'
import { useApi, type Review } from '../api'
import { LangTag, PageHead, SeverityTag, SourceTag, Stars } from '../components'
import { pretty } from '../theme'
import { downloadCsv } from '../csv'

const uniq = (rows: Review[], k: keyof Review) =>
  [...new Set(rows.map(r => r[k]).filter(Boolean) as string[])].sort().map(v => ({ value: v, label: pretty(v) }))

export default function Reviews() {
  const { data, error, loading } = useApi<Review[]>('reviews')
  const [q, setQ] = useState('')
  const [f, setF] = useState<Record<string, string[]>>({})
  const [flagged, setFlagged] = useState(false)
  const rows = data || []

  const shown = useMemo(() => rows.filter(r =>
    (!q || `${r.text} ${r.english_gist} ${r.problem}`.toLowerCase().includes(q.toLowerCase())) &&
    Object.entries(f).every(([k, vs]) => !vs.length || vs.includes(String(r[k as keyof Review]))) &&
    (!flagged || r.needs_human_check || r.is_spam || r.sarcasm || r.injection_attempt)
  ), [rows, q, f, flagged])

  const sel = (k: keyof Review, ph: string) => (
    <Select mode="multiple" allowClear placeholder={ph} style={{ minWidth: 170 }} maxTagCount="responsive"
      options={k === 'source' ? [{ value: 'sd_live', label: 'SD Live' }, { value: 'similar_app', label: 'Similar apps' }] : uniq(rows, k)}
      value={f[k as string] || []} onChange={v => setF({ ...f, [k]: v })} />
  )

  return (
    <>
      <PageHead title="Tagged reviews"
        sub="Every review the AI tagged, with its issue type, feature, sport and severity. Reviewer names were removed before anything was sent to the AI." />
      {error && <Alert type="error" showIcon title={error} />}
      <div className="filters">
        <Input.Search placeholder="Search text" allowClear style={{ width: 240 }} onChange={e => setQ(e.target.value)} />
        {sel('source', 'Source')}
        {sel('issue_type', 'Issue type')}
        {sel('feature', 'Feature')}
        {sel('sport', 'Sport')}
        {sel('severity', 'Severity')}
        <Space size={6}><Switch size="small" checked={flagged} onChange={setFlagged} /> Flagged only</Space>
        <span className="muted" style={{ marginLeft: 'auto' }}>{shown.length} of {rows.length}</span>
        <Button icon={<DownloadOutlined />} onClick={() => downloadCsv('tagged_reviews.csv', shown)}>Download CSV</Button>
      </div>
      <Table<Review> size="middle" rowKey="review_id" loading={loading} dataSource={shown}
        pagination={{ pageSize: 25, showSizeChanger: true }} scroll={{ x: 1100 }}
        columns={[
          { title: 'Review', dataIndex: 'text', render: (t, r) => (
            <div style={{ maxWidth: 520 }}>
              <div className="quote">{t}</div>
              {r.english_gist && r.english_gist !== t && <div className="gist">{r.english_gist}</div>}
              <Space size={4} style={{ marginTop: 4 }} wrap>
                <LangTag v={r.language} />
                {r.is_spam && <Tag color="default">Spam</Tag>}
                {r.sarcasm && <Tag color="purple">Sarcasm</Tag>}
                {r.injection_attempt && <Tag color="red">Prompt injection</Tag>}
                {r.needs_human_check && <Tooltip title={`AI confidence ${r.confidence}`}><Tag color="orange">Check</Tag></Tooltip>}
              </Space>
            </div>) },
          { title: 'Source', width: 120, render: (_, r) => <SourceTag source={r.source} app={r.app} /> },
          { title: 'Stars', dataIndex: 'rating', width: 70, sorter: (a, b) => a.rating - b.rating, render: n => <Stars n={n} /> },
          { title: 'Issue', dataIndex: 'issue_type', width: 160, render: pretty },
          { title: 'Feature', dataIndex: 'feature', width: 140, render: pretty },
          { title: 'Sport', dataIndex: 'sport', width: 100, render: pretty },
          { title: 'Severity', dataIndex: 'severity', width: 110, render: s => <SeverityTag value={s} />,
            sorter: (a, b) => ['none', 'low', 'medium', 'high', 'critical'].indexOf(a.severity || 'none') - ['none', 'low', 'medium', 'high', 'critical'].indexOf(b.severity || 'none') },
          { title: 'Group', dataIndex: 'cluster_id', width: 80 },
          { title: 'Date', dataIndex: 'date', width: 110, sorter: (a, b) => a.date.localeCompare(b.date), defaultSortOrder: 'descend' },
        ]} />
    </>
  )
}
