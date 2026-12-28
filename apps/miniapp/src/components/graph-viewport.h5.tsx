import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import type { GraphViewportProps } from './graph-viewport'
import { clampPan } from '../lib/graph-layout'

export default function GraphViewport({ width, height, zoom, onZoom, children }: GraphViewportProps) {
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef({ x: 0, y: 0, panX: 0, panY: 0, distance: 0, zoom: 1 })
  const movedAt = useRef(0)
  useEffect(() => { setPan(previous => clampPan(previous, width, height, zoom)) }, [width, height, zoom])
  function start(event: PointerEvent<HTMLDivElement>) {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const [first, second] = [...pointers.current.values()]
    gesture.current = { x: first.x, y: first.y, panX: pan.x, panY: pan.y, distance: second ? Math.hypot(second.x - first.x, second.y - first.y) : 0, zoom }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const [first, second] = [...pointers.current.values()]
    const initial = gesture.current
    if (second && initial.distance) {
      onZoom(Math.max(1, Math.min(4, initial.zoom * Math.hypot(second.x - first.x, second.y - first.y) / initial.distance)))
    } else {
      const dx = first.x - initial.x, dy = first.y - initial.y
      if (Math.hypot(dx, dy) < 6) return
      setPan(clampPan({ x: initial.panX + dx, y: initial.panY + dy }, width, height, zoom))
    }
    movedAt.current = Date.now()
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId)
    const first = [...pointers.current.values()][0]
    if (first) gesture.current = { x: first.x, y: first.y, panX: pan.x, panY: pan.y, distance: 0, zoom }
  }
  return <div className='graph-viewport' style={{ width, height, touchAction: 'none' }} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    onClickCapture={event => { if (Date.now() - movedAt.current < 180) { event.stopPropagation(); event.preventDefault() } }}>
    <div className='graph-movable' style={{ width, height, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'center' }}>{children}</div>
  </div>
}
