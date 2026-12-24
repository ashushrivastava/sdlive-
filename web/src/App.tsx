import {
  AuditOutlined, BarChartOutlined, CheckSquareOutlined, DatabaseOutlined, FileSearchOutlined, HomeOutlined,
  LogoutOutlined, MenuOutlined, PlayCircleOutlined, ProjectOutlined, TrophyOutlined,
} from '@ant-design/icons'
import { Alert, Button, Layout, Menu, Spin } from 'antd'
import { useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { session, useApi, type Meta, type Role, type Session } from './api'
import Board from './pages/Board'
import Decisions from './pages/Decisions'
import Home from './pages/Home'
import Login from './pages/Login'
import Overview from './pages/Overview'
import Quality from './pages/Quality'
import RawReviews from './pages/RawReviews'
import Replies from './pages/Replies'
import Reviews from './pages/Reviews'
import Run from './pages/Run'

type NavItem = { key: string; icon: ReactNode; label: string; roles: Role[] }
const STAFF: Role[] = ['admin', 'pm']
const NAV: NavItem[] = [
  { key: '/home', icon: <HomeOutlined />, label: 'Home', roles: STAFF },
  { key: '/decisions', icon: <TrophyOutlined />, label: 'Top 5 actions', roles: STAFF },
  { key: '/board', icon: <ProjectOutlined />, label: 'Backlog board', roles: ['admin', 'pm', 'dev'] },
  { key: '/overview', icon: <BarChartOutlined />, label: 'Overview', roles: STAFF },
  { key: '/reviews', icon: <FileSearchOutlined />, label: 'Tagged reviews', roles: STAFF },
  { key: '/raw', icon: <DatabaseOutlined />, label: 'Raw reviews', roles: STAFF },
  { key: '/replies', icon: <CheckSquareOutlined />, label: 'Reply approval', roles: STAFF },
  { key: '/quality', icon: <AuditOutlined />, label: 'Accuracy and cost', roles: STAFF },
  { key: '/run', icon: <PlayCircleOutlined />, label: 'Run pipeline', roles: ['admin'] },
]

export default function App() {
  const [me, setMe] = useState<Session | null>(session.get)
  if (!me) return <Login onIn={setMe} />
  return <Shell me={me} onOut={() => { session.clear(); setMe(null) }} />
}

function Shell({ me, onOut }: { me: Session; onOut: () => void }) {
  const nav = useNavigate()
  const loc = useLocation()
  const { data: meta, error, reload } = useApi<Meta>('meta')
  const items = NAV.filter(n => n.roles.includes(me.role))
  const home = me.role === 'dev' ? '/board' : '/home'
  const selected = items.find(n => loc.pathname.startsWith(n.key))?.key || home
  const [narrow, setNarrow] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const page = (key: string, el: ReactNode) =>
    items.some(n => n.key === key) ? el : <Navigate to={home} replace />

  return (
    <Layout className="shell">
      <Layout.Sider width={232} breakpoint="lg" collapsedWidth={0} className="sider" trigger={null}
        collapsed={collapsed} onBreakpoint={b => { setNarrow(b); setCollapsed(b) }}>
        <div className="brand">
          <div className="brand-mark" aria-hidden>SD</div>
          <div>
            <div className="brand-name">Review console</div>
            <div className="brand-sub">SD Live, Play Store</div>
          </div>
        </div>
        <Menu theme="dark" mode="inline" selectedKeys={[selected]} items={items.map(({ roles: _r, ...i }) => i)}
          onClick={e => { nav(e.key); if (narrow) setCollapsed(true) }} />
        <div className="sider-foot">Replies are drafts only. Nothing here posts to the Play Store.</div>
      </Layout.Sider>
      <Layout>
        <Layout.Header className="topbar">
          {narrow && <Button type="text" icon={<MenuOutlined />} aria-label="Menu" onClick={() => setCollapsed(!collapsed)} style={{ marginRight: 12 }} />}
          {meta && me.role !== 'dev' ? (
            <dl className="ctx">
              <div><dt>Analysed</dt><dd>{meta.reviews_analysed} of {meta.reviews_pulled.toLocaleString()} pulled</dd></div>
              <div><dt>Newest SD Live review</dt><dd>{meta.latest_review || 'none'}</dd></div>
              <div><dt>Updated</dt><dd>{meta.last_analysis?.replace('T', ' ') || 'not run'}</dd></div>
              {meta.running && <div className="ctx-running"><Spin size="small" /> Pipeline running</div>}
            </dl>
          ) : <span />}
          <div className="who">
            <span><b>{me.user}</b> <span className="muted">{me.label}</span></span>
            <Button size="small" icon={<LogoutOutlined />} onClick={onOut}>Sign out</Button>
          </div>
        </Layout.Header>
        <Layout.Content className="content">
          {error && <Alert type="error" showIcon title="Can't reach the API" description={error} style={{ marginBottom: 16 }} />}
          <Routes>
            <Route path="/" element={<Navigate to={home} replace />} />
            <Route path="/home" element={page('/home', <Home onChange={reload} />)} />
            <Route path="/decisions" element={page('/decisions', <Decisions role={me.role} />)} />
            <Route path="/board" element={page('/board', <Board me={me} />)} />
            <Route path="/overview" element={page('/overview', <Overview />)} />
            <Route path="/reviews" element={page('/reviews', <Reviews />)} />
            <Route path="/raw" element={page('/raw', <RawReviews />)} />
            <Route path="/replies" element={page('/replies', <Replies />)} />
            <Route path="/quality" element={page('/quality', <Quality />)} />
            <Route path="/run" element={page('/run', <Run meta={meta} onChange={reload} />)} />
            <Route path="*" element={<Navigate to={home} replace />} />
          </Routes>
        </Layout.Content>
      </Layout>
    </Layout>
  )
}
