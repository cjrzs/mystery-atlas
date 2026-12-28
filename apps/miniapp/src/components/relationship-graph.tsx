import { useEffect, useMemo, useState } from 'react'
import Taro, { useResize } from '@tarojs/taro'
import { Button, Text, View } from '@tarojs/components'
import type { GraphEdge, GraphNode } from '../lib/types'
import { arrangeGraphLabels, fitGraph, layoutGraph } from '../lib/graph-layout'
import { graphStatusName, relationCategory, relationKindName } from '../../../web/src/lib/graph-labels'
import GraphViewport from './graph-viewport'
import { Icon, Sheet } from './ui'

type Selection = { type: 'node' | 'edge'; id: string } | null
const edgeColors: Record<string, string> = { family: '#6274aa', conflict: '#b45042', crime: '#b45042', testimony: '#8a6f28', suspicion: '#8a5d9b', romantic: '#9a5d79', professional: '#5369a5', financial: '#9d791e', medical: '#5369a5', legal: '#6f6288' }
const groupColors: Record<string, [string, string]> = { investigator: ['#d9f1ec', '#087e6d'], victim: ['#f2e6e3', '#9b4a3c'], family: ['#e9edf8', '#5369a5'], staff: ['#f7efd8', '#9d791e'], outsider: ['#ece9f3', '#6f6288'] }

export function RelationshipGraph({ nodes, edges, chapter }: { nodes: GraphNode[]; edges: GraphEdge[]; chapter: number }) {
  const [size, setSize] = useState({ width: 340, height: 420 })
  const [zoom, setZoom] = useState(1)
  const [reset, setReset] = useState(0)
  const [selection, setSelection] = useState<Selection>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [peopleOpen, setPeopleOpen] = useState(false)
  const stretch = Math.min(1.4, Math.max(.75, (size.height - 60) / size.width * 1.2))
  const layout = useMemo(() => layoutGraph(nodes, edges, chapter, stretch), [nodes, edges, chapter, stretch])
  const fit = fitGraph(layout, size.width, size.height - 60)
  const drawnEdges = useMemo(() => arrangeGraphLabels(layout, fit.scale), [layout, fit.scale])
  function measure() {
    void Taro.nextTick(() => {
      Taro.createSelectorQuery().select('#relationship-stage').boundingClientRect(rect => {
        if (rect && !Array.isArray(rect) && rect.width && rect.height) setSize({ width: rect.width, height: rect.height })
      }).exec()
    })
  }
  useEffect(measure, [])
  useResize(measure)
  const selectedNode = selection?.type === 'node' ? layout.nodes.find(node => node.id === selection.id) : undefined
  const selectedEdge = selection?.type === 'edge' ? layout.edges.find(edge => edge.id === selection.id) : undefined
  const neighbors = new Set(selectedNode ? layout.edges.filter(edge => edge.source === selectedNode.id || edge.target === selectedNode.id).flatMap(edge => [edge.source, edge.target]) : [])
  if (selectedNode) neighbors.add(selectedNode.id)
  const name = (id: string) => layout.nodes.find(node => node.id === id)?.name || '未知人物'
  function select(type: 'node' | 'edge', id: string) { setSelection({ type, id }); setPeopleOpen(false); setDetailsOpen(true) }
  function restore() { setZoom(1); setReset(value => value + 1); setSelection(null) }
  function edgeDetail(edge: GraphEdge) {
    return <View className='graph-relation-detail' key={edge.id}>
      <Text className='graph-relation-title'>{name(edge.source)} · {edge.label} · {name(edge.target)}</Text>
      <View className='graph-detail-meta'><Text className={`evidence-state ${edge.status === 'confirmed' ? '' : 'uncertain'}`}>{graphStatusName(edge.status)}</Text><Text className='small muted'>{relationKindName(edge.kind)} · 第 {edge.first_chapter} 章</Text></View>
      <Text className='small muted block'>原文证据</Text><Text selectable className='graph-evidence'>{edge.evidence || '当前章节暂未提供原文证据。'}</Text>
    </View>
  }
  return <View className='relationship-graph'>
    <View className='graph-heading'><View><Text className='section-title'>人物关系图</Text><Text className='small muted block'>{layout.nodes.length} 位人物 · {layout.edges.length} 条关系</Text></View><Button className='graph-index-button' onClick={() => setPeopleOpen(true)}><Icon name='people' size={17} /><Text>找人物</Text></Button></View>
    <Text className='graph-instruction'>点人物看详情，点连线标签看证据</Text>
    <View className='graph-stage' id='relationship-stage' ariaLabel='人物节点关系图'>
      <GraphViewport key={reset} width={size.width} height={size.height} zoom={zoom} onZoom={setZoom}>
        <View className='graph-drawing' style={{ width: `${layout.width}px`, height: `${layout.height}px`, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})` }}>
          {drawnEdges.map(edge => {
            const color = edgeColors[relationCategory(edge.kind)] || '#188675'
            const muted = selectedNode && edge.source !== selectedNode.id && edge.target !== selectedNode.id
            const active = selectedEdge?.id === edge.id
            return <View key={edge.id} className={`graph-edge ${muted ? 'graph-muted' : ''}`}>
              {edge.points.slice(1).map((point, index) => {
                const from = edge.points[index], dx = point.x - from.x, dy = point.y - from.y
                return <View key={index} className='graph-line' style={{ left: `${from.x}px`, top: `${from.y}px`, width: `${Math.hypot(dx, dy)}px`, borderTopColor: color, borderTopWidth: `${active ? 3 : 1.7}px`, borderTopStyle: edge.status === 'confirmed' ? 'solid' : edge.status === 'inferred' ? 'dashed' : 'dotted', transform: `rotate(${Math.atan2(dy, dx)}rad)` }} />
              })}
              <Button className={`graph-edge-label ${active ? 'selected' : ''}`} style={{ left: `${edge.labelPoint.x}px`, top: `${edge.labelPoint.y}px`, color, fontSize: `${Math.max(12, 10 / fit.scale)}px`, maxWidth: `${Math.max(132, 88 / fit.scale)}px` }} ariaLabel={`${name(edge.source)}与${name(edge.target)}：${edge.label}，${graphStatusName(edge.status)}`} onClick={() => select('edge', edge.id)}>{edge.label}</Button>
            </View>
          })}
          {layout.nodes.map(node => {
            const colors = groupColors[node.group] || ['#eef1f3', '#64748b']
            return <Button key={node.id} className={`graph-node ${node.core ? 'core' : ''} ${selectedNode?.id === node.id ? 'selected' : ''} ${selectedNode && !neighbors.has(node.id) ? 'graph-muted' : ''}`} style={{ left: `${node.x}px`, top: `${node.y}px` }} ariaLabel={`查看人物：${node.name}`} onClick={() => select('node', node.id)}>
              <View className='graph-node-circle' style={{ backgroundColor: colors[0], borderColor: colors[1], color: colors[1] }}><Icon name='userActive' size={node.core ? 28 : 23} /></View>
              <Text className='graph-node-name' style={{ fontSize: `${Math.max(14, 11 / fit.scale)}px` }}>{node.name}</Text>
            </Button>
          })}
        </View>
      </GraphViewport>
      {!layout.edges.length && <Text className='graph-no-edges'>本章人物已出现，关系尚未明确</Text>}
      <View className='graph-controls'><Button ariaLabel='缩小关系图' disabled={zoom <= 1 || undefined} onClick={() => setZoom(value => Math.max(1, value - .35))}>缩小</Button><Text>{Math.round(zoom * 100)}%</Text><Button ariaLabel='放大关系图' disabled={zoom >= 4 || undefined} onClick={() => setZoom(value => Math.min(4, value + .35))}>放大</Button><Button className='graph-fit' onClick={restore}><Icon name='refresh' size={14} /><Text>全图</Text></Button></View>
    </View>
    <View className='graph-legend'><View><View className='legend-line' /><Text>已确认</Text></View><View><View className='legend-line inferred' /><Text>推测</Text></View><View><View className='legend-line disputed' /><Text>存疑</Text></View><Text className='graph-gesture-hint'>拖动 · 双指缩放</Text></View>
    {detailsOpen && (selectedNode || selectedEdge) && <Sheet scrollable title={selectedNode?.name || '关系与证据'} onClose={() => setDetailsOpen(false)}>
      {selectedNode ? <><View className='graph-detail-meta'><Text className='tag'>{selectedNode.role || '故事人物'}</Text><Text className='small muted'>首次出现于第 {selectedNode.first_chapter} 章</Text></View><Text className='graph-person-description'>{selectedNode.description || '当前章节暂无补充信息。'}</Text><Text className='graph-detail-heading'>与 TA 有关的关系</Text>{layout.edges.filter(edge => edge.source === selectedNode.id || edge.target === selectedNode.id).map(edgeDetail)}{!layout.edges.some(edge => edge.source === selectedNode.id || edge.target === selectedNode.id) && <Text className='small muted'>当前章节还没有明确的关系。</Text>}</> : selectedEdge && edgeDetail(selectedEdge)}
    </Sheet>}
    {peopleOpen && <Sheet scrollable title='找人物' onClose={() => setPeopleOpen(false)}><Text className='small muted block'>仅列出当前章节已出现的人物。</Text>{layout.nodes.map(node => <Button className='graph-person-row' key={node.id} onClick={() => select('node', node.id)}><Icon name='userActive' size={19} /><View className='flex-one'><Text>{node.name}</Text><Text className='small muted block'>{node.role}</Text></View><Icon name='chevron' size={16} /></Button>)}</Sheet>}
  </View>
}
