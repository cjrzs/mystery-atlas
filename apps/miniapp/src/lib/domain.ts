import type { WorkbenchAnalysis } from './types'

/** A second client-side boundary protects against stale responses after chapter changes. */
export function visibleAnalysis(analysis: WorkbenchAnalysis, through: number): WorkbenchAnalysis {
  const nodes = analysis.graph.nodes.filter(node => node.first_chapter <= through)
  const ids = new Set(nodes.map(node => node.id))
  return {
    ...analysis,
    through_chapter: through,
    graph: {
      ...analysis.graph,
      through_chapter: through,
      nodes,
      edges: analysis.graph.edges.filter(edge => edge.first_chapter <= through && ids.has(edge.source) && ids.has(edge.target)),
    },
    evidence: analysis.evidence.filter(item => item.first_chapter <= through),
    chapters: analysis.chapters.filter(item => item.chapter <= through),
    timeline: analysis.timeline.filter(item => item.chapter <= through),
  }
}

export function chapterWithin(value: number, chapters: { number: number }[]): number {
  return chapters.some(chapter => chapter.number === value) ? value : chapters[0]?.number ?? 1
}

export function cookieFromResponse(cookies: string[], header: Record<string, unknown>): string | undefined {
  const raw = Object.entries(header).find(([key]) => key.toLowerCase() === 'set-cookie')?.[1]
  const all = [...cookies, ...(Array.isArray(raw) ? raw : raw ? [String(raw)] : [])]
  for (const cookie of all) {
    const match = String(cookie).match(/(?:^|,\s*)mystery_atlas_session=([^;]*)/)
    if (match) return match[1] ? `mystery_atlas_session=${match[1]}` : ''
  }
  return undefined
}

export function errorMessage(payload: unknown, fallback = '暂时无法连接，请稍后重试'): string {
  const detail = (payload as { detail?: unknown })?.detail
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object' && 'message' in detail) return String(detail.message)
  if (Array.isArray(detail)) return '请检查填写的内容，密码至少需要 8 位'
  return fallback
}
