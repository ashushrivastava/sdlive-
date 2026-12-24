import { Tag, Tooltip, Typography } from 'antd'
import type { ReactNode } from 'react'
import { APP_LABEL, C, SEVERITY, SOURCE_LABEL } from './theme'

export function SeverityTag({ value }: { value?: string }) {
  const s = SEVERITY[value || 'none'] || SEVERITY.none
  return (
    <span className="sev" style={{ color: s.color, background: s.wash }}>
      <span className="sev-dot" style={{ background: s.color }} />
      {s.label}
    </span>
  )
}

export function SourceTag({ source, app }: { source: string; app?: string }) {
  const label = source === 'similar_app' && app ? APP_LABEL[app] || app : SOURCE_LABEL[source] || source
  const color = source === 'sd_live' ? C.sdLive : source === 'similar_app' ? C.similar : C.ink3
  return (
    <span className="src">
      <span className="src-swatch" style={{ background: color }} />
      {label}
    </span>
  )
}

export function Stars({ n }: { n: number }) {
  return (
    <span className="stars" aria-label={`${n} star${n === 1 ? '' : 's'}`}>
      <b>{n}</b>
      <span style={{ color: C.ink3 }}>/5</span>
    </span>
  )
}

/** Score bar split into SD Live pain (solid) and the counted share of competitor pain (hatched). */
export function PainBar({ sd, comp, max }: { sd: number; comp: number; max: number }) {
  const w = (v: number) => `${Math.max(0, (v / max) * 100)}%`
  return (
    <Tooltip title={`SD Live pain ${sd.toFixed(2)} + similar-app pain counted ${comp.toFixed(2)}`}>
      <div className="painbar" role="img" aria-label={`Score ${(sd + comp).toFixed(2)}`}>
        <div className="painbar-sd" style={{ width: w(sd) }} />
        {comp > 0 && <div className="painbar-comp" style={{ width: w(comp) }} />}
      </div>
    </Tooltip>
  )
}

export function PageHead({ title, sub, extra }: { title: string; sub?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {sub && <Typography.Paragraph className="pagehead-sub">{sub}</Typography.Paragraph>}
      </div>
      {extra}
    </div>
  )
}

export function Stat({ value, label, note }: { value: ReactNode; label: string; note?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  )
}

export const LangTag = ({ v }: { v?: string }) =>
  v && v !== 'english' ? <Tag bordered={false}>{v}</Tag> : null
