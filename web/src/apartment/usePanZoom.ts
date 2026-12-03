import { useCallback, useEffect, useRef, useState } from 'react'

export interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Shared pan/zoom for the apartment drawings.  The SVG keeps its natural
 * aspect ratio; the initial viewBox contains the whole drawing, so the paper
 * is letterboxed inside the stage until the user zooms in.
 */
export function usePanZoom(
  contentWidth: number,
  contentHeight: number,
  resetKey: string,
) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<{
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
    scale: number
  } | null>(null)
  const movedRef = useRef(false)
  const [viewBox, setViewBox] = useState<ViewBox>({
    x: 0,
    y: 0,
    width: contentWidth,
    height: contentHeight,
  })

  const reset = useCallback(() => {
    setViewBox({
      x: 0,
      y: 0,
      width: contentWidth,
      height: contentHeight,
    })
  }, [contentHeight, contentWidth])

  useEffect(() => {
    reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  const constrain = useCallback(
    (view: ViewBox): ViewBox => {
      let x = view.x
      let y = view.y
      if (view.width >= contentWidth) {
        x = (contentWidth - view.width) / 2
      } else {
        x = clamp(x, 0, contentWidth - view.width)
      }
      if (view.height >= contentHeight) {
        y = (contentHeight - view.height) / 2
      } else {
        y = clamp(y, 0, contentHeight - view.height)
      }
      return { x, y, width: view.width, height: view.height }
    },
    [contentHeight, contentWidth],
  )

  const scaleFor = useCallback(() => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return 1
    return Math.min(rect.width / viewBox.width, rect.height / viewBox.height)
  }, [viewBox.height, viewBox.width])

  const zoomAt = useCallback(
    (factor: number, anchorX: number, anchorY: number) => {
      setViewBox((current) => {
        const maxWidth = contentWidth
        const minWidth = contentWidth * 0.12
        const width = clamp(current.width * factor, minWidth, maxWidth)
        const ratio = width / current.width
        const height = current.height * ratio
        return constrain({
          x: anchorX - (anchorX - current.x) * ratio,
          y: anchorY - (anchorY - current.y) * ratio,
          width,
          height,
        })
      })
    },
    [constrain, contentWidth],
  )

  const zoomBy = useCallback(
    (factor: number) => {
      zoomAt(
        factor,
        viewBox.x + viewBox.width / 2,
        viewBox.y + viewBox.height / 2,
      )
    },
    [viewBox, zoomAt],
  )

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handler = (event: WheelEvent) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const scale = Math.min(
        rect.width / viewBox.width,
        rect.height / viewBox.height,
      )
      const offsetX = (rect.width - viewBox.width * scale) / 2
      const offsetY = (rect.height - viewBox.height * scale) / 2
      const anchorX =
        viewBox.x + (event.clientX - rect.left - offsetX) / scale
      const anchorY =
        viewBox.y + (event.clientY - rect.top - offsetY) / scale
      zoomAt(event.deltaY > 0 ? 1.12 : 0.89, anchorX, anchorY)
    }
    svg.addEventListener('wheel', handler, { passive: false })
    return () => svg.removeEventListener('wheel', handler)
  }, [viewBox, zoomAt])

  const onPointerDown = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      if (event.button !== 0) return
      movedRef.current = false
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        originX: viewBox.x,
        originY: viewBox.y,
        moved: false,
        scale: scaleFor(),
      }
    },
    [scaleFor, viewBox.x, viewBox.y],
  )

  const onPointerMove = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current
      if (!drag) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.moved) {
        if (Math.abs(dx) + Math.abs(dy) <= 3) return
        drag.moved = true
        movedRef.current = true
        // Capture only once the gesture is clearly a drag.  Capturing on
        // pointerdown would retarget the subsequent click to the SVG and
        // swallow clicks on apartments and residents.
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      setViewBox((current) =>
        constrain({
          ...current,
          x: drag.originX - dx / drag.scale,
          y: drag.originY - dy / drag.scale,
        }),
      )
    },
    [constrain],
  )

  const onPointerUp = useCallback(
    (event?: React.PointerEvent<SVGSVGElement>) => {
      if (dragRef.current) movedRef.current = dragRef.current.moved
      dragRef.current = null
      if (event && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    },
    [],
  )

  const zoomPercent = Math.round((contentWidth / viewBox.width) * 100)

  return {
    stageRef,
    svgRef,
    viewBox,
    zoomPercent,
    zoomBy,
    reset,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    movedRef,
  }
}
