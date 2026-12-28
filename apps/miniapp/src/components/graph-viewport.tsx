import { MovableArea, MovableView } from '@tarojs/components'
import { useRef } from 'react'
import type { PropsWithChildren } from 'react'

export type GraphViewportProps = PropsWithChildren<{ width: number; height: number; zoom: number; onZoom: (zoom: number) => void }>

/** Native mini-program panning and pinch zoom. H5 uses its platform sibling. */
export default function GraphViewport({ width, height, zoom, onZoom, children }: GraphViewportProps) {
  const movedAt = useRef(0)
  return <MovableArea className='graph-viewport' style={{ width: `${width}px`, height: `${height}px` }} scaleArea>
    <MovableView className='graph-movable' style={{ width: `${width}px`, height: `${height}px` }} direction='all' scale scaleMin={1} scaleMax={4} scaleValue={zoom} animation={false}
      onChange={event => { if (event.detail.source) movedAt.current = Date.now() }}
      onScale={event => { movedAt.current = Date.now(); onZoom(event.detail.scale) }}
      onClick={event => { if (Date.now() - movedAt.current < 180) event.stopPropagation() }}>
      {children}
    </MovableView>
  </MovableArea>
}
