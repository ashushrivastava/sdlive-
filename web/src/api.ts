import { useCallback, useEffect, useState } from 'react'

export type Review = {
  review_id: string; source: string; app: string; rating: number; date: string; text: string
  language?: string; english_gist?: string; issue_type?: string; feature?: string; sport?: string
  severity?: string; is_spam?: boolean; sarcasm?: boolean; injection_attempt?: boolean; confidence?: number
  needs_human_check?: boolean; problem?: string; cluster_id?: string; weight?: number
}

export type RawReview = {
  review_id: string; app: string; source: string; rating: number; date: string; text: string; words: number
  thumbs_up: number; app_version: string; template_dup_count: number; sent_to_ai: boolean
}

export type Action = {
  rank: number; cluster_id: string; name: string; action: string; reviews: number; score: number
  sd_live_pain: number; competitor_pain: number; competitor_pain_used: number; sd_live_reviews: number
  similar_app_reviews: number; worst_severity: string; severity_mix: Record<string, number>
  avg_rating: number; latest: string; features: string[]; sports: string[]; review_ids: string[]
  why: string; share_of_pain: number; dominant_issue: string
}

export type Reply = {
  review_id: string; rating: number; issue_type: string; severity: string; cluster_id: string; review: string
  draft: string; escalate: boolean | string; approver_note: string; status: string; final_reply: string
  decided_by: string; decided_at: string
}

export type Meta = {
  provider: string; model: string; primary_app: string; similar_apps: string[]; latest_review: string
  reviews_pulled: number; reviews_analysed: number; last_analysis: string | null; running: boolean
  ranking: Record<string, unknown>
}

export type Role = 'admin' | 'pm' | 'dev'
export type Session = { user: string; password: string; role: Role; label: string }

// Simple sign-in: the three fixed accounts are checked by the server on every request.
export const session = {
  get: (): Session | null => JSON.parse(localStorage.getItem('session') || 'null'),
  set: (s: Session) => localStorage.setItem('session', JSON.stringify(s)),
  clear: () => localStorage.removeItem('session'),
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const s = session.get()
  const res = await fetch(`/api/${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(s ? { 'X-User': s.user, 'X-Password': s.password } : {}),
      ...(init?.headers || {}),
    },
  })
  if (res.status === 401 && path !== 'login') { session.clear(); location.reload() }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try { msg = (await res.json()).detail || msg } catch { /* keep status text */ }
    throw new Error(msg)
  }
  return res.json()
}

export function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const load = useCallback(() => {
    setLoading(true)
    api<T>(path).then(d => { setData(d); setError(null) }).catch(e => setError(e.message)).finally(() => setLoading(false))
  }, [path])
  useEffect(load, [load])
  return { data, error, loading, reload: load, setData }
}

export type BacklogItem = {
  id: string; title: string; problem: string; cluster_id: string; severity: string; score: number
  review_ids: string[]; priority: string; pm_notes: string; acceptance_criteria: string; rejection_criteria: string
  status: string; evidence: Review[]; created_by: string; created_at: string; updated_at: string
  comments: { at: string; by: string; role: Role; text: string }[]
  history: { at: string; by: string; what: string }[]
}
