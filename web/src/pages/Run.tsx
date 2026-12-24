import { App, Alert, Button, Descriptions, Popconfirm, Space } from 'antd'
import { useEffect, useState } from 'react'
import { api, type Meta } from '../api'
import { PageHead } from '../components'

type Status = { running: boolean; log: string[]; source: string | null; at: string | null }

export default function Run({ meta, onChange }: { meta: Meta | null; onChange: () => void }) {
  const { message } = App.useApp()
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let stop = false
    const tick = () => api<Status>('run/status').then(s => { if (!stop) setStatus(s) }).catch(() => {})
    tick()
    const id = setInterval(tick, 3000)
    return () => { stop = true; clearInterval(id) }
  }, [])

  const running = status?.running ?? meta?.running

  const call = async (key: string, path: string, body?: object) => {
    setBusy(key)
    try {
      await api(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined })
      message.success(key === 'rank' ? 'Ranking updated' : 'Pipeline started')
      onChange()
    } catch (e) { message.error((e as Error).message) } finally { setBusy(null) }
  }

  const r = meta?.ranking as Record<string, any> | undefined
  return (
    <>
      <PageHead title="Run pipeline"
        sub="Re-rank uses the saved tags and costs nothing. Re-running the AI uses the saved reviews; a full run scrapes the Play Store again first. Runs use the server's API key and take a few minutes." />
      {running && <Alert style={{ marginBottom: 16 }} type="info" showIcon title="A run is in progress. Actions unlock when it finishes." />}
      <div className="grid2">
        <div className="panel">
          <h2>Actions</h2>
          <p className="panel-sub">Ranking weights live in config.yaml</p>
          <Space wrap>
            <Button type="primary" disabled={!!running} loading={busy === 'rank'} onClick={() => call('rank', 'rank')}>Re-rank</Button>
            <Popconfirm title="Re-run the AI on the saved reviews?" description="Uses the API key and takes a few minutes." okText="Re-run AI"
              onConfirm={() => call('rerun', 'run', { mode: 'rerun' })} disabled={!!running}>
              <Button disabled={!!running} loading={busy === 'rerun'}>Re-run AI</Button>
            </Popconfirm>
            <Popconfirm title="Scrape new reviews and re-run everything?" description="Pending reply decisions are kept." okText="Run full pipeline"
              onConfirm={() => call('full', 'run', { mode: 'full' })} disabled={!!running}>
              <Button disabled={!!running} loading={busy === 'full'}>Full run with new reviews</Button>
            </Popconfirm>
          </Space>
          {r && (
            <Descriptions size="small" column={1} style={{ marginTop: 18 }}
              items={[
                { key: 's', label: 'Severity weights', children: Object.entries(r.severity_weight).map(([k, v]) => `${k} ${v}`).join(', ') },
                { key: 'h', label: 'Recency half-life', children: `${r.recency_half_life_days} days` },
                { key: 'w', label: 'Source weights', children: `SD Live ${r.source_weight.sd_live}, similar apps ${r.source_weight.similar_app}` },
                { key: 'c', label: 'Competitor cap', children: `${r.competitor_cap}× SD Live pain` },
                { key: 'm', label: 'Eligible group', children: `${r.min_cluster_size}+ reviews, ${r.min_sd_live_reviews}+ from SD Live` },
              ]} />
          )}
        </div>
        <div className="panel">
          <h2>Run log</h2>
          <p className="panel-sub">{status?.source
            ? <>Latest run: <b style={{ fontWeight: 600 }}>{status.source}</b>, {running ? 'in progress' : `last written ${status.at}`}. Last 25 lines, refreshed every 3 seconds.</>
            : 'Last 25 lines, refreshed every 3 seconds'}</p>
          <div className="logbox" aria-live="polite">{status?.log.length ? status.log.join('\n') : 'No runs yet.'}</div>
        </div>
      </div>
    </>
  )
}
