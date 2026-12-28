import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampPan, fitGraph, layoutGraph } from '../src/lib/graph-layout'
import { demoAnalysis } from '../src/lib/demo'

const { nodes, edges } = demoAnalysis.graph
test('future characters and invalid endpoints cannot leak into graph geometry', () => {
  const first = layoutGraph(nodes, [...edges, { ...edges[0], id: 'invalid', target: 'missing', first_chapter: 1 }], 1)
  assert.equal(first.nodes.length, 2)
  assert.equal(first.edges.length, 0)
  const snapshot = JSON.stringify(demoAnalysis)
  layoutGraph(nodes, edges, 2)
  assert.deepEqual(first, layoutGraph(nodes.filter(node => node.first_chapter <= 1), [], 1))
  assert.equal(JSON.stringify(demoAnalysis), snapshot, 'layout never mutates API data')
})
test('multiple relationships, including reversed endpoints, get separate visible labels', () => {
  const original = edges[0]
  const layout = layoutGraph(nodes, [original, { ...original, id: 'reverse', source: original.target, target: original.source }], 2)
  assert.notDeepEqual(layout.edges[0].labelPoint, layout.edges[1].labelPoint)
  assert.equal(layout.edges[0].points[0].x, layout.nodes.find(node => node.id === original.source)!.x)
})
test('empty, singleton, disconnected and self-loop graphs have finite bounds', () => {
  const variants = [layoutGraph([], [], 1), layoutGraph([nodes[0]], [], 1), layoutGraph(nodes, [], 3), layoutGraph(nodes, [{ ...edges[0], source: nodes[0].id, target: nodes[0].id }], 3)]
  for (const layout of variants) {
    assert.ok(Number.isFinite(layout.width) && layout.width > 0)
    assert.ok(Number.isFinite(layout.height) && layout.height > 0)
    const fit = fitGraph(layout, 288, 350)
    assert.ok(fit.scale > 0 && Number.isFinite(fit.scale))
    assert.ok(fit.x >= 0 && fit.y >= 0)
    for (const node of layout.nodes) assert.ok(node.x >= 72 && node.y >= 36 && node.x < layout.width && node.y < layout.height)
  }
})
test('zooming out clamps panning so the graph cannot be lost off screen', () => {
  assert.deepEqual(clampPan({ x: 400, y: -900 }, 350, 400, 2), { x: 175, y: -200 })
  assert.deepEqual(clampPan({ x: 400, y: -900 }, 350, 400, 1), { x: 0, y: 0 })
})
