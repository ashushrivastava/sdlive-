import { DownloadOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Segmented, Select, Space, Switch, Table, Tag } from 'antd'
import { useMemo, useState } from 'react'
import { useApi, type RawReview } from '../api'
import { PageHead, SourceTag, Stars } from '../components'
import { downloadCsv } from '../csv'
import { APP_LABEL } from '../theme'

export default function RawReviews() {
  const { data, error, loading } = useApi<RawReview[]>('raw-reviews')
  const [q, setQ] = useState('')
  const [apps, setApps] = useState<string[]>(['com.sportsdunia_app'])
  const [stars, setStars] = useState<number[]>([])
  const [sent, setSent] = useState<'all' | 'sent' | 'not'>('all')
  const [hideShort, setHideShort] = useState(false)
  const rows = data || []

  const shown = useMemo(() => rows.filter(r =>
    (!apps.length || apps.includes(r.app)) &&
    (!stars.length || stars.includes(r.rating)) &&
    (sent === 'all' || (sent === 'sent') === r.sent_to_ai) &&
    (!hideShort || r.words > 3) &&
    (!q || r.text?.toLowerCase().includes(q.toLowerCase()))
  ), [rows, q, apps, stars, sent, hideShort])

  return (
    <>
      <PageHead title="Raw reviews"
        sub="Exactly as scraped from the public Play Store, before any AI. Reviewer names are removed; each review has an anonymous ID. Use this to check what the AI saw and what it skipped." />
      {error && <Alert type="error" showIcon title={error} />}
      <div className="filters">
        <Input.Search placeholder="Search text" allowClear style={{ width: 240 }} onChange={e => setQ(e.target.value)} />
        <Select mode="multiple" allowClear placeholder="All apps" style={{ minWidth: 200 }} value={apps} onChange={setApps} maxTagCount="responsive"
          options={Object.entries(APP_LABEL).map(([value, label]) => ({ value, label }))} />
        <Select mode="multiple" allowClear placeholder="Any rating" style={{ minWidth: 140 }} value={stars} onChange={setStars}
          options={[1, 2, 3, 4, 5].map(n => ({ value: n, label: `${n} star` }))} />
        <Segmented value={sent} onChange={v => setSent(v as typeof sent)}
          options={[{ value: 'all', label: 'All' }, { value: 'sent', label: 'Sent to AI' }, { value: 'not', label: 'Not sent' }]} />
        <Space size={6}><Switch size="small" checked={hideShort} onChange={setHideShort} /> Hide 3 words or fewer</Space>
        <span className="muted" style={{ marginLeft: 'auto' }}>{shown.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
        <Button icon={<DownloadOutlined />} onClick={() => downloadCsv('raw_reviews.csv', shown)}>Download CSV</Button>
      </div>
      <Table<RawReview> size="middle" rowKey="review_id" loading={loading} dataSource={shown}
        pagination={{ pageSize: 25, showSizeChanger: true }} scroll={{ x: 900 }}
        columns={[
          { title: 'Review', dataIndex: 'text', render: (t, r) => (
            <div style={{ maxWidth: 560 }}>
              <div className="quote">{t}</div>
              {r.template_dup_count >= 3 && <Tag style={{ marginTop: 4 }} color="orange">Same text from {r.template_dup_count} accounts</Tag>}
            </div>) },
          { title: 'App', width: 120, render: (_, r) => <SourceTag source={r.source} app={r.app} /> },
          { title: 'Stars', dataIndex: 'rating', width: 70, render: n => <Stars n={n} />, sorter: (a, b) => a.rating - b.rating },
          { title: 'Date', dataIndex: 'date', width: 110, sorter: (a, b) => a.date.localeCompare(b.date) },
          { title: 'Version', dataIndex: 'app_version', width: 90, render: v => v || <span className="muted">n/a</span> },
          { title: 'Helpful', dataIndex: 'thumbs_up', width: 80, align: 'right', sorter: (a, b) => a.thumbs_up - b.thumbs_up },
          { title: 'AI', dataIndex: 'sent_to_ai', width: 80, render: s => s ? <Tag color="green" bordered={false}>Sent</Tag> : <span className="muted">No</span> },
        ]} />
    </>
  )
}
