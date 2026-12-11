import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Coords } from './model.ts'

export type EditableMapPin = Coords & { id: string; label: string; color: string; text?: string; open: () => void }
export type PinLabels = { all: boolean; selected: string; select: (id: string) => void }

export function MapVisitPin({ pin, labels, style }: { pin: EditableMapPin; labels: PinLabels; style?: CSSProperties }) {
  const [hover, setHover] = useState(false)
  const press = useRef<() => void>(undefined)
  const touchAction = useRef<'show' | 'ignore'>(undefined)
  const revealed = labels.selected === pin.id
  useEffect(() => () => press.current?.(), [])
  return <button type="button" className="map-visit-pin" style={style} aria-label={`Editar ponto ${pin.label}`}
    data-show-label={labels.all || revealed || hover}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHover(true) }}
    onPointerLeave={() => setHover(false)}
    onPointerDown={event => {
      press.current?.()
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') {
        touchAction.current = undefined
        return
      }
      if (!event.isPrimary) { touchAction.current = 'ignore'; return }
      touchAction.current = 'show'
      const { pointerId, clientX, clientY } = event
      const stop = () => {
        window.clearTimeout(timer)
        window.removeEventListener('pointermove', move, true)
        window.removeEventListener('pointerdown', cancel, true)
        window.removeEventListener('pointerup', release, true)
        window.removeEventListener('pointercancel', cancel, true)
        press.current = undefined
      }
      const cancel = () => {
        touchAction.current = 'ignore'
        stop()
      }
      const move = (move: PointerEvent) => {
        if (move.pointerId === pointerId && Math.hypot(move.clientX - clientX, move.clientY - clientY) > 10) cancel()
      }
      const release = (release: PointerEvent) => { if (release.pointerId === pointerId) stop() }
      const timer = window.setTimeout(() => {
        cancel()
        labels.select('')
        pin.open()
      }, 500)
      press.current = stop
      window.addEventListener('pointermove', move, true)
      window.addEventListener('pointerdown', cancel, true)
      window.addEventListener('pointerup', release, true)
      window.addEventListener('pointercancel', cancel, true)
    }}
    onContextMenu={event => { if (touchAction.current) event.preventDefault() }}
    onClick={event => {
      event.stopPropagation()
      if (touchAction.current === 'ignore' && event.detail > 0) return
      if (touchAction.current === 'show' && event.detail > 0) labels.select(revealed ? '' : pin.id)
      else { labels.select(''); pin.open() }
    }}>
    <span className="map-visit-dot" style={{ backgroundColor: pin.color }} aria-hidden="true">{pin.text ?? '•'}</span>
    <span className="map-visit-name" aria-hidden="true">{pin.label}</span>
  </button>
}

export function MapPointName({ name, style }: { name: string; style?: CSSProperties }) {
  return <span className="map-visit-name map-point-name" style={style}>{name}</span>
}

export function GooglePinOverlay({ api, map, position, interactive = false, children }: {
  api: typeof google.maps; map: google.maps.Map; position: Coords; interactive?: boolean; children: ReactNode
}) {
  const host = useMemo(() => document.createElement('div'), [])
  const { lat, lng } = position
  useEffect(() => {
    host.style.position = 'absolute'
    const overlay = new api.OverlayView()
    overlay.onAdd = () => {
      overlay.getPanes()?.overlayMouseTarget.append(host)
      if (interactive) api.OverlayView.preventMapHitsFrom(host)
      else host.style.pointerEvents = 'none'
    }
    overlay.draw = () => {
      const position = overlay.getProjection()?.fromLatLngToDivPixel(new api.LatLng(lat, lng))
      if (position) {
        host.style.left = `${position.x}px`
        host.style.top = `${position.y}px`
      }
    }
    overlay.onRemove = () => host.remove()
    overlay.setMap(map)
    return () => overlay.setMap(null)
  }, [api, map, host, lat, lng, interactive])
  return createPortal(children, host)
}
