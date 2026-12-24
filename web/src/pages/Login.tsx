import { Alert, Button, Form, Input } from 'antd'
import { useState } from 'react'
import { api, session, type Session } from '../api'

export default function Login({ onIn }: { onIn: (s: Session) => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (v: { user: string; password: string }) => {
    setBusy(true)
    setErr(null)
    try {
      const r = await api<Omit<Session, 'password'>>('login', { method: 'POST', body: JSON.stringify(v) })
      const s = { ...r, password: v.password }
      session.set(s)
      onIn(s)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <div className="login-card">
        <div className="brand" style={{ padding: 0, marginBottom: 22 }}>
          <div className="brand-mark" aria-hidden>SD</div>
          <div>
            <div className="brand-name" style={{ color: 'var(--ink)' }}>Review console</div>
            <div className="brand-sub" style={{ color: 'var(--ink-3)' }}>SD Live, Play Store</div>
          </div>
        </div>
        <h1 style={{ fontSize: 22, margin: '0 0 4px', fontWeight: 700 }}>Sign in</h1>
        <p className="muted" style={{ margin: '0 0 18px' }}>Product managers review problems and approve work. Developers see the approved backlog.</p>
        {err && <Alert type="error" showIcon title={err} style={{ marginBottom: 14 }} />}
        <Form layout="vertical" onFinish={submit} requiredMark={false}>
          <Form.Item name="user" label="Username" rules={[{ required: true, message: 'Enter your username' }]}>
            <Input autoFocus autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>Sign in</Button>
        </Form>
      </div>
    </div>
  )
}
