import type { GraphEdge, GraphNode } from './types'

export type Point = { x: number; y: number }
export type PlacedNode = GraphNode & Point & { core: boolean }
export type PlacedEdge = GraphEdge & { points: Point[]; labelPoint: Point }
export type GraphLayout = { nodes: PlacedNode[]; edges: PlacedEdge[]; width: number; height: number }

/** A stable, chapter-local layout: future nodes never influence current positions. */
export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[], chapter: number, verticalStretch = 1.4): GraphLayout {
  const visible = nodes.filter(node => node.first_chapter <= chapter)
  const ids = new Set(visible.map(node => node.id))
  const links = edges.filter(edge => edge.first_chapter <= chapter && ids.has(edge.source) && ids.has(edge.target))
  if (!visible.length) return { nodes: [], edges: [], width: 1, height: 1 }
  const degrees = new Map(visible.map(node => [node.id, 0]))
  links.forEach(edge => { degrees.set(edge.source, degrees.get(edge.source)! + 1); degrees.set(edge.target, degrees.get(edge.target)! + 1) })
  const ranked = [...visible].sort((a, b) => degrees.get(b.id)! - degrees.get(a.id)! || a.first_chapter - b.first_chapter || a.id.localeCompare(b.id))
  const coreIds = new Set(ranked.slice(0, visible.length >= 12 ? 3 : visible.length >= 5 ? 2 : 1).map(node => node.id))
  const radius = Math.max(160, Math.sqrt(visible.length) * 75)
  const placed: PlacedNode[] = ranked.map((node, index) => {
    const angle = index * Math.PI * 2 / ranked.length - Math.PI / 2
    return { ...node, core: coreIds.has(node.id), x: ranked.length > 1 ? Math.cos(angle) * radius : 0, y: ranked.length > 1 ? Math.sin(angle) * radius : 0 }
  })
  const byId = new Map(placed.map((node, index) => [node.id, index]))
  // Bounded deterministic force relaxation, without a browser/canvas dependency.
  for (let iteration = 0; iteration < 180; iteration++) {
    const forces = placed.map(node => ({ x: -node.x * .012, y: -node.y * .012 }))
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const dx = placed[j].x - placed[i].x, dy = placed[j].y - placed[i].y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const force = 30000 / (distance * distance)
      forces[i].x -= dx / distance * force; forces[i].y -= dy / distance * force
      forces[j].x += dx / distance * force; forces[j].y += dy / distance * force
    }
    links.forEach(edge => {
      const i = byId.get(edge.source)!, j = byId.get(edge.target)!
      if (i === j) return
      const dx = placed[j].x - placed[i].x, dy = placed[j].y - placed[i].y
      const distance = Math.max(1, Math.hypot(dx, dy)), force = (distance - 195) * .035
      forces[i].x += dx / distance * force; forces[i].y += dy / distance * force
      forces[j].x -= dx / distance * force; forces[j].y -= dy / distance * force
    })
    const cooling = 1 - iteration / 220
    placed.forEach((node, index) => {
      node.x += Math.max(-12, Math.min(12, forces[index].x)) * cooling
      node.y += Math.max(-12, Math.min(12, forces[index].y)) * cooling
    })
  }
  // Spend the portrait viewport's spare height on separation between labels.
  placed.forEach(node => { node.y *= verticalStretch })
  const minX = Math.min(...placed.map(node => node.x)), minY = Math.min(...placed.map(node => node.y))
  placed.forEach(node => { node.x += 90 - minX; node.y += 100 - minY })
  const pairs = new Map<string, GraphEdge[]>()
  links.forEach(edge => {
    const key = JSON.stringify([edge.source, edge.target].sort())
    pairs.set(key, [...(pairs.get(key) || []), edge])
  })
  const routes: PlacedEdge[] = links.map(edge => {
    const source = placed[byId.get(edge.source)!], target = placed[byId.get(edge.target)!]
    const pair = pairs.get(JSON.stringify([edge.source, edge.target].sort()))!
    const lane = pair.findIndex(item => item.id === edge.id) - (pair.length - 1) / 2
    // Use a canonical direction so opposite-direction edges get distinct lanes.
    const start = edge.source < edge.target ? source : target, end = start === source ? target : source
    const length = Math.max(1, Math.hypot(end.x - start.x, end.y - start.y))
    const middle = { x: (source.x + target.x) / 2 - (end.y - start.y) / length * lane * 66, y: (source.y + target.y) / 2 + (end.x - start.x) / length * lane * 66 }
    if (source === target) {
      const lift = 76 + pair.findIndex(item => item.id === edge.id) * 36
      const points = [source, { x: source.x - 60, y: source.y - lift }, { x: source.x + 60, y: source.y - lift }, source]
      return { ...edge, points, labelPoint: { x: source.x, y: source.y - lift } }
    }
    return { ...edge, points: [source, middle, target], labelPoint: middle }
  })
  // Include all labels and multi-edge lanes in the fit bounds.
  const allPoints = [...placed, ...routes.flatMap(edge => edge.points)]
  const shiftX = Math.max(0, 80 - Math.min(...allPoints.map(point => point.x)))
  const shiftY = Math.max(0, 40 - Math.min(...allPoints.map(point => point.y)))
  const shifted = new Set<Point>()
  for (const point of [...allPoints, ...routes.map(edge => edge.labelPoint)]) {
    if (!shifted.has(point)) { point.x += shiftX; point.y += shiftY; shifted.add(point) }
  }
  return { nodes: placed, edges: routes, width: Math.max(...allPoints.map(point => point.x)) + 90, height: Math.max(...allPoints.map(point => point.y)) + 100 }
}

export function fitGraph(layout: GraphLayout, width: number, height: number) {
  const scale = Math.min(1.1, Math.max(1, width - 24) / layout.width, Math.max(1, height - 36) / layout.height)
  return { scale, x: (width - layout.width * scale) / 2, y: (height - layout.height * scale) / 2 }
}

/** Keep readable relationship labels away from character names and each other. */
export function arrangeGraphLabels(layout: GraphLayout, scale: number): PlacedEdge[] {
  type Rect = { x: number; y: number; width: number; height: number }
  const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const nodeRects = layout.nodes.flatMap(node => [
    { x: node.x - 42, y: node.y - 42, width: 84, height: 84 },
    { x: node.x - 75, y: node.y + 42, width: 150, height: Math.max(38, 31 / scale) },
  ])
  const occupied: Rect[] = []
  const resolved = new Map<string, PlacedEdge>()
  const fontSize = Math.max(12, 10 / scale), maxWidth = Math.max(132, 88 / scale)
  for (const edge of [...layout.edges].sort((a, b) => b.label.length - a.label.length)) {
    const textWidth = [...edge.label].reduce((sum, char) => sum + (/[\u0000-\u007f]/.test(char) ? .6 : 1) * fontSize, 0)
    const width = Math.min(maxWidth, textWidth + 18), height = Math.ceil(textWidth / (maxWidth - 18)) * fontSize * 1.5 + 14
    const start = edge.points[0], end = edge.points[edge.points.length - 1]
    const dx = end.x - start.x, dy = end.y - start.y, distance = Math.max(1, Math.hypot(dx, dy))
    let best = edge.labelPoint, bestScore = Infinity
    for (const along of [0, -.15, .15, -.25, .25]) for (const offset of [0, -14, 14, -28, 28, -42, 42]) {
      const point = { x: edge.labelPoint.x + dx * along - dy / distance * offset / scale, y: edge.labelPoint.y + dy * along + dx / distance * offset / scale }
      const rect = { x: point.x - width / 2, y: point.y - height / 2, width, height }
      const clipped = width * height - overlap(rect, { x: 4, y: 4, width: layout.width - 8, height: layout.height - 8 })
      const collisions = nodeRects.reduce((sum, node) => sum + overlap(rect, node), 0) * 5 + occupied.reduce((sum, other) => sum + overlap(rect, other), 0) * 3
      const score = collisions + clipped * 10 + (dx * dx + dy * dy) * along * along * .004 + offset * offset * .01
      if (score < bestScore) { best = point; bestScore = score }
    }
    occupied.push({ x: best.x - width / 2 - 3, y: best.y - height / 2 - 3, width: width + 6, height: height + 6 })
    resolved.set(edge.id, { ...edge, labelPoint: best, points: edge.source === edge.target ? edge.points : [start, best, end] })
  }
  return layout.edges.map(edge => resolved.get(edge.id)!)
}

export function clampPan(point: Point, width: number, height: number, scale: number): Point {
  const limitX = width * Math.max(0, scale - 1) / 2, limitY = height * Math.max(0, scale - 1) / 2
  return { x: Math.max(-limitX, Math.min(limitX, point.x)) || 0, y: Math.max(-limitY, Math.min(limitY, point.y)) || 0 }
}
