import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { EyeOff, LocateFixed, MapPin, Maximize, Minimize, Minus, Plus, Route as RouteIcon } from 'lucide-react'
import { browserKey, loadMaps, type Computed } from './google.ts'
import { GooglePinOverlay, MapPointName, MapVisitPin, type EditableMapPin, type PinLabels } from './MapVisitPin.tsx'
import { currentOpenRoute, openRouteFingerprint, type Coords, type Route } from './model.ts'
import { needsRoadCalculation, openRouteKey } from './openrouteservice.ts'

export const mapColors = ['#0b9d83', '#5177d7', '#9b5bca', '#b96d18', '#ce5572', '#38862e']
const homeMapColors = ['#d76210', '#748a9e', '#92766a', '#7c829b', '#6d958a', '#a2758d']
type Pin = Coords & { label: string; color: string; text: string; id?: string; open?: () => void }
const editablePin = (pin: Pin): pin is Pin & EditableMapPin => !!(pin.id && pin.open)
type Marker = { coords: Coords; label: string; color?: string; text?: string; id?: string; open?: () => void }
type Line = { points: Coords[]; color: string; schematic: boolean }
type MapData = { lines: Line[]; pins: Pin[]; points: Coords[] }
type MapCamera = { zoom: number; offset: [number, number] }
type MapOffset = MapCamera['offset']
type DesktopPinchEvent = Event & { clientX?: number; clientY?: number; scale: number }
const fittedCamera: MapCamera = { zoom: 1, offset: [0, 0] }
const maxTileZoom = 19
const maxViewZoom = 22
const pixelScale = (level: number) => 256 * 2 ** level / 360

function pointerOffset(canvas: HTMLCanvasElement, clientX?: number, clientY?: number): MapOffset {
  const rect = canvas.getBoundingClientRect()
  return [clientX === undefined ? 0 : clientX - rect.left - rect.width / 2,
    clientY === undefined ? 0 : clientY - rect.top - rect.height / 2]
}

function pinchPosition(touches: Touch[], canvas: HTMLCanvasElement) {
  const first = touches[0], second = touches[1]
  return {
    center: pointerOffset(canvas, (first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2),
    distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
  }
}

function anchoredZoom(camera: MapCamera, zoomLimit: number, factor: number, start: MapOffset, end = start): MapCamera {
  const initial = Math.min(camera.zoom, zoomLimit)
  const zoom = Math.min(zoomLimit, Math.max(0.25, initial * factor))
  const ratio = zoom / initial
  const [x, y] = camera.offset
  return { zoom, offset: [end[0] - (start[0] - x) * ratio, end[1] - (start[1] - y) * ratio] }
}

function getData(routes: Route[], calculated?: Computed, colors = mapColors, path?: { coords: Coords[]; road?: boolean }): MapData {
  const lines: Line[] = path ? [{ points: path.coords, color: colors[0], schematic: !path.road }] : []
  const pins: Pin[] = []
  for (const [routeIndex, route] of routes.entries()) {
    const color = colors[routeIndex % colors.length]
    const routePoints = [route.origin, ...route.waypoints, route.destination]
    const result = routes.length === 1 ? calculated : undefined
    const estimate = currentOpenRoute(route)
    const tracks = result?.path.length ? [result.path]
      : estimate ? [estimate.path] : route.tracks.filter(track => track.length > 1)
    for (const track of tracks) lines.push({ points: track, color, schematic: false })
    const coords = routePoints.map((point, index) => result?.markers[index] ?? point.coords)
    if (!tracks.length && coords.filter(Boolean).length > 1) {
      lines.push({ points: coords.filter((point): point is Coords => !!point), color, schematic: true })
    }
    coords.forEach((point, index) => {
      if (!point) return
      const last = index === coords.length - 1
      pins.push({ ...point, color: index === 0 ? '#138052' : last ? '#c83645' : color,
        text: index === 0 ? 'P' : last ? 'D' : String(index),
        label: routePoints[index].label.trim() || (index === 0 ? 'Partida' : last ? 'Destino' : `Ponto ${index}`) })
    })
  }
  return { lines, pins, points: [...lines.flatMap(line => line.points), ...pins] }
}

function OfflineMap({ data, camera, setCamera, tilesEnabled, preview, expanded, viewZoomLimit, labels, toggleNames }: {
  data: MapData; camera: MapCamera; setCamera: Dispatch<SetStateAction<MapCamera>>
  tilesEnabled: boolean; preview: boolean; expanded: boolean
  viewZoomLimit: RefObject<number>
  labels: PinLabels
  toggleNames: () => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number; offset: MapCamera['offset']; moved: boolean } | null>(null)
  const { zoom, offset } = camera
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const canvas = ref.current!
    const observer = new ResizeObserver(() => {
      setSize({ width: canvas.clientWidth, height: canvas.clientHeight })
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => { setVisible(entry.isIntersecting) })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  const showTiles = tilesEnabled && visible
  const hasEditablePins = data.pins.some(pin => pin.open)
  const { width, height } = size
  const bounds = useMemo(() => {
    if (!data.points.length) return
    const firstLng = data.points[0].lng
    const worldX = (lng: number) => ((((lng - firstLng + 180) % 360) + 360) % 360) - 180
    const worldY = (lat: number) => Math.log(Math.tan(Math.PI / 4 +
      Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 360)) * 180 / Math.PI
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const point of data.points) {
      const x = worldX(point.lng), y = worldY(point.lat)
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    return { worldX, worldY, firstLng, minX, maxX, minY, maxY }
  }, [data.points])
  const view = useMemo(() => {
    if (!bounds || !width || !height) return
    const { worldX, worldY, firstLng, minX, maxX, minY, maxY } = bounds
    const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2
    const x = width / 2 + offset[0], y = height / 2 + offset[1]
    const padding = preview ? 36 : hasEditablePins ? 144 : 104
    const fit = Math.min(Math.max(1, width - padding) / Math.max(maxX - minX, 0.00001),
      Math.max(1, height - padding) / Math.max(maxY - minY, 0.00001))
    const initial = minX === maxX && minY === maxY ? pixelScale(14) : Math.min(fit, pixelScale(maxTileZoom))
    const zoomLimit = pixelScale(maxViewZoom) / initial
    const scale = initial * Math.min(zoom, zoomLimit)
    return {
      project: (point: Coords): [number, number] => [
        x + (worldX(point.lng) - centerX) * scale,
        y - (worldY(point.lat) - centerY) * scale,
      ],
      left: x - (firstLng + centerX + 180) * scale,
      top: y - (180 - centerY) * scale,
      worldSize: 360 * scale,
      zoomLimit,
    }
  }, [bounds, hasEditablePins, height, width, offset, preview, zoom])
  const zoomLimit = view?.zoomLimit ?? 1
  const latestView = useRef({ camera, zoomLimit })
  useLayoutEffect(() => {
    latestView.current = { camera, zoomLimit }
    viewZoomLimit.current = zoomLimit
  }, [camera, zoomLimit, viewZoomLimit])
  const interactive = !preview && !!bounds
  useEffect(() => {
    if (!interactive) return
    const canvas = ref.current!
    const surface = surfaceRef.current!
    const touchesInMap = (event: TouchEvent) => Array.from(event.touches).filter(touch => surface.contains(touch.target as Node))
    let touchStart: { position: ReturnType<typeof pinchPosition>; camera: MapCamera; zoomLimit: number } | undefined
    let desktopStart: { center: MapOffset; camera: MapCamera; zoomLimit: number } | undefined
    // Leave single-finger scrolling to the browser and claim the gesture when a second finger joins.
    const begin = (event: TouchEvent, touches = touchesInMap(event)) => {
      if (touches.length < 2) { touchStart = undefined; return }
      if (event.cancelable) event.preventDefault()
      drag.current = null
      touchStart = { position: pinchPosition(touches, canvas), ...latestView.current }
    }
    const move = (event: TouchEvent) => {
      const touches = touchesInMap(event)
      if (touches.length < 2) return
      if (event.cancelable) event.preventDefault()
      if (!touchStart) { begin(event, touches); return }
      const position = pinchPosition(touches, canvas)
      setCamera(anchoredZoom(touchStart.camera, touchStart.zoomLimit, position.distance / touchStart.position.distance,
        touchStart.position.center, position.center))
    }
    const wheel = (event: WheelEvent) => {
      if ((!expanded && !event.ctrlKey) || !event.deltaY) return
      if (event.cancelable) event.preventDefault()
      if (desktopStart || touchStart) return
      const center = pointerOffset(canvas, event.clientX, event.clientY)
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1)
      const factor = Math.exp(Math.max(-0.7, Math.min(0.7, -pixels * (event.ctrlKey ? 0.012 : 0.0025))))
      setCamera(current => anchoredZoom(current, latestView.current.zoomLimit, factor, center))
    }
    // Safari on Mac reports trackpad pinches as gesture events.
    const beginDesktop = (event: Event) => {
      if (event.cancelable) event.preventDefault()
      const { clientX, clientY } = event as DesktopPinchEvent
      if (!touchStart) desktopStart = { center: pointerOffset(canvas, clientX, clientY), ...latestView.current }
    }
    const moveDesktop = (event: Event) => {
      if (event.cancelable) event.preventDefault()
      const { scale } = event as DesktopPinchEvent
      if (desktopStart && !touchStart && Number.isFinite(scale) && scale > 0) {
        setCamera(anchoredZoom(desktopStart.camera, desktopStart.zoomLimit, scale, desktopStart.center))
      }
    }
    const endDesktop = () => { desktopStart = undefined }
    const cancel = () => { touchStart = undefined; drag.current = null }
    surface.addEventListener('touchstart', begin, { passive: false })
    surface.addEventListener('touchmove', move, { passive: false })
    surface.addEventListener('touchend', begin, { passive: false })
    surface.addEventListener('touchcancel', cancel)
    surface.addEventListener('wheel', wheel, { passive: false })
    surface.addEventListener('gesturestart', beginDesktop, { passive: false })
    surface.addEventListener('gesturechange', moveDesktop, { passive: false })
    surface.addEventListener('gestureend', endDesktop)
    return () => {
      surface.removeEventListener('touchstart', begin)
      surface.removeEventListener('touchmove', move)
      surface.removeEventListener('touchend', begin)
      surface.removeEventListener('touchcancel', cancel)
      surface.removeEventListener('wheel', wheel)
      surface.removeEventListener('gesturestart', beginDesktop)
      surface.removeEventListener('gesturechange', moveDesktop)
      surface.removeEventListener('gestureend', endDesktop)
    }
  }, [expanded, interactive, setCamera])
  const tiles: { id: string; url: string; left: number; top: number; size: number }[] = []
  if (showTiles && view) {
    const level = Math.max(0, Math.min(maxTileZoom, Math.floor(Math.log2(view.worldSize / 256))))
    const count = 2 ** level, tileSize = view.worldSize / count
    const firstRow = Math.max(0, Math.floor(-view.top / tileSize))
    const lastRow = Math.min(count, Math.ceil((height - view.top) / tileSize))
    const firstCol = Math.floor(-view.left / tileSize)
    const lastCol = Math.ceil((width - view.left) / tileSize)
    for (let row = firstRow; row < lastRow; row++) {
      for (let col = firstCol; col < lastCol; col++) {
        const wrapped = ((col % count) + count) % count
        tiles.push({ id: `${level}/${col}/${row}`, url: `https://tile.openstreetmap.org/${level}/${wrapped}/${row}.png`,
          left: view.left + col * tileSize, top: view.top + row * tileSize, size: tileSize })
      }
    }
  }
  useEffect(() => {
    const canvas = ref.current!
    const ratio = devicePixelRatio || 1
    canvas.width = width * ratio
    canvas.height = height * ratio
    const ctx = canvas.getContext('2d')
    if (!ctx || !view) return
    ctx.scale(ratio, ratio)
    const { project } = view
    for (const line of data.lines) {
      ctx.beginPath()
      line.points.forEach((point, index) => index ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)))
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.setLineDash(line.schematic ? [6, 8] : [])
      if (showTiles) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 7
        ctx.stroke()
      }
      ctx.strokeStyle = line.color
      ctx.lineWidth = 4
      ctx.stroke()
    }
    ctx.setLineDash([])
    for (const pin of data.pins) {
      if (editablePin(pin)) continue
      const [x, y] = project(pin)
      ctx.beginPath()
      ctx.arc(x, y, 12, 0, Math.PI * 2)
      ctx.fillStyle = pin.color
      ctx.fill()
      ctx.strokeStyle = 'white'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.fillStyle = 'white'
      ctx.font = 'bold 11px system-ui'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(pin.text, x, y + 0.5)
    }
  }, [data, height, showTiles, view, width])
  return <div className="offline-map" ref={surfaceRef}>
    {tiles.length > 0 && <div className="map-tiles" aria-hidden="true">
      {tiles.map(tile => <img key={tile.id} src={tile.url} alt="" draggable={false} decoding="async"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ left: tile.left, top: tile.top, width: tile.size, height: tile.size }}
        onError={event => { event.currentTarget.hidden = true }} />)}
    </div>}
    <canvas ref={ref} className="offline-canvas" role="img" aria-label="Traçado e pontos do percurso"
      onPointerDown={event => {
        if (!interactive || drag.current || !event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offset, moved: false }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (start?.pointerId !== event.pointerId) return
        const dx = event.clientX - start.x, dy = event.clientY - start.y
        if (Math.hypot(dx, dy) > 5) start.moved = true
        if (!start.moved) return
        const offset: MapCamera['offset'] = [start.offset[0] + dx, start.offset[1] + dy]
        setCamera(current => ({ ...current, offset }))
      }}
      onPointerUp={event => {
        const start = drag.current
        if (start?.pointerId !== event.pointerId || start.moved || !view ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return
        const rect = event.currentTarget.getBoundingClientRect()
        const onPin = data.pins.some(pin => {
          const [x, y] = view.project(pin)
          return Math.hypot(event.clientX - rect.left - x, event.clientY - rect.top - y) <= 13
        })
        if (!onPin) toggleNames()
      }}
      onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) drag.current = null }} />
    {view && data.pins.map((pin, index) => {
      const editable = editablePin(pin)
      if (!editable && !labels.all) return null
      const [x, y] = view.project(pin)
      if (x < 0 || y < 0 || x >= width || y >= height) return null
      return editable ? <MapVisitPin key={pin.id} pin={pin} style={{ left: x, top: y }} labels={labels} />
        : <MapPointName key={index} name={pin.label} style={{ left: x, top: y }} />
    })}
  </div>
}

export function MapPanel({ routes, markers, calculated, located, enabled, fullscreen = true, preview, pathPreview, onCalculate, autoCalculate = false, home }: {
  routes: Route[]; calculated?: Computed; located?: Coords & { label: string }; enabled: boolean; fullscreen?: boolean
  markers?: Marker[]
  preview?: { label: string; open: () => void }
  pathPreview?: { coords: Coords[]; summary: string; road?: boolean }
  onCalculate?: (routes: Route[]) => Promise<void>
  autoCalculate?: boolean
  home?: { details?: ReactNode }
}) {
  const colors = home ? homeMapColors : mapColors
  const savedPins = useMemo(() => markers?.map(({ coords, color, text, ...marker }) =>
    ({ ...coords, ...marker, color: color ?? '#b9520b', text: text ?? '•' })) ?? [], [markers])
  const data = useMemo(() => {
    const data = getData(routes, calculated, colors, pathPreview)
    data.pins.push(...savedPins)
    data.points.push(...savedPins)
    if (located) {
      data.pins.push({ ...located, color: '#1468bc', text: '•' })
      data.points.push(located)
    }
    return data
  }, [routes, calculated, located, colors, savedPins, pathPreview])
  const offline = useMemo(() => {
    if (!calculated && !located) return data
    const base = getData(routes, undefined, colors, pathPreview)
    return { ...base, pins: [...base.pins, ...savedPins], points: [...base.points, ...savedPins] }
  }, [routes, calculated, located, data, colors, savedPins, pathPreview])
  const ref = useRef<HTMLDivElement>(null)
  const map = useRef<google.maps.Map | null>(null)
  const viewZoomLimit = useRef(1)
  const overlays = useRef<(google.maps.Marker | google.maps.Polyline)[]>([])
  const maps = useRef<typeof google.maps | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [satellite, setSatellite] = useState(false)
  const [camera, setCamera] = useState(fittedCamera)
  const [expanded, setExpanded] = useState(false)
  const [selectedPin, selectPin] = useState('')
  const [showNames, setShowNames] = useState(false)
  const labels = { all: showNames, selected: selectedPin, select: selectPin }
  const toggleNames = useCallback(() => { selectPin(''); setShowNames(showing => !showing) }, [])
  const [routing, setRouting] = useState(false)
  const [routingError, setRoutingError] = useState('')
  const autoAttempt = useRef('')
  const load = !preview && !!browserKey && enabled && online
  const googleVisible = load && ready && !error
  const streetTiles = enabled && online && !googleVisible && offline.points.length > 0
  const showsOpenRoute = pathPreview?.road || ((!googleVisible || !calculated?.path.length || routes.length > 1) &&
    routes.some(route => currentOpenRoute(route)))
  const missingRoads = onCalculate && online && !calculated?.path.length ? routes.filter(needsRoadCalculation) : []
  const autoRoute = autoCalculate && missingRoads.length === 1 ? missingRoads[0] : undefined
  async function calculateRoads(pending: Route[]) {
    if (!pending.length || !onCalculate) return
    setRouting(true); setRoutingError('')
    try { await onCalculate(pending) }
    catch (error) { setRoutingError(error instanceof Error ? error.message : 'Não foi possível calcular o percurso.') }
    finally { setRouting(false) }
  }
  useEffect(() => {
    if (!autoRoute || routing || !openRouteKey()) return
    const attempt = autoRoute.id + openRouteFingerprint(autoRoute)
    if (autoAttempt.current === attempt) return
    autoAttempt.current = attempt
    void calculateRoads([autoRoute])
  }, [autoRoute, onCalculate, routing])
  useEffect(() => {
    const connection = () => setOnline(navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    return () => { window.removeEventListener('online', connection); window.removeEventListener('offline', connection) }
  }, [])
  useEffect(() => {
    if (!load) { setReady(false); return }
    let alive = true
    const rejectKey = () => setError('A chave do mapa foi recusada pela Google.')
    window.addEventListener('rotas-map-auth-failure', rejectKey)
    setError('')
    void loadMaps().then(api => {
      if (!alive || !ref.current) return
      maps.current = api
      if (!map.current) {
        map.current = new api.Map(ref.current, {
          center: { lat: 39.6, lng: -8 }, zoom: 6, mapTypeControl: false,
          fullscreenControl: false, zoomControl: false, streetViewControl: false, gestureHandling: 'cooperative',
        })
      }
      setReady(true)
    }).catch(error => { if (alive) setError(error.message) })
    return () => { alive = false; window.removeEventListener('rotas-map-auth-failure', rejectKey) }
  }, [load])
  const fit = () => {
    if (googleVisible && map.current && maps.current) {
      if (located) { map.current.setCenter(located); map.current.setZoom(15); return }
      if (!data.points.length) { map.current.setCenter({ lat: 39.6, lng: -8 }); map.current.setZoom(6); return }
      const bounds = new maps.current.LatLngBounds()
      for (const point of data.points) bounds.extend(point)
      if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
        map.current.setCenter(bounds.getCenter())
        map.current.setZoom(14)
      } else map.current.fitBounds(bounds, data.pins.some(pin => pin.open) ? 72 : 54)
    } else setCamera(fittedCamera)
  }

  useEffect(() => {
    const api = maps.current, instance = map.current
    if (!googleVisible || !api || !instance) return
    for (const overlay of overlays.current) overlay.setMap(null)
    overlays.current = []
    for (const line of data.lines) {
      overlays.current.push(new api.Polyline({
        map: instance, path: line.points, clickable: false, strokeColor: line.color, strokeWeight: 5, strokeOpacity: line.schematic ? 0 : 0.9,
        icons: line.schematic ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 3 }, offset: '0', repeat: '15px' }] : undefined,
      }))
    }
    for (const pin of data.pins) {
      if (editablePin(pin)) continue
      const marker = new api.Marker({
        map: instance, position: pin, title: pin.label,
        icon: { path: api.SymbolPath.CIRCLE, scale: 12, fillColor: pin.color, fillOpacity: 1, strokeColor: 'white', strokeWeight: 2 },
        label: { text: pin.text, color: 'white', fontWeight: 'bold', fontSize: '11px' },
      })
      overlays.current.push(marker)
    }
    const tick = requestAnimationFrame(fit)
    return () => {
      cancelAnimationFrame(tick)
      for (const overlay of overlays.current) overlay.setMap(null)
      overlays.current = []
    }
  }, [data, googleVisible])

  useEffect(() => {
    if (googleVisible) map.current?.setMapTypeId(satellite ? 'satellite' : 'roadmap')
  }, [satellite, googleVisible])
  useEffect(() => {
    if (googleVisible) map.current?.setOptions({ gestureHandling: expanded ? 'greedy' : 'cooperative' })
  }, [expanded, googleVisible])
  useEffect(() => {
    if (!googleVisible) return
    const listener = map.current?.addListener('click', toggleNames)
    return () => listener?.remove()
  }, [googleVisible, toggleNames])
  useEffect(() => {
    if (!expanded) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.stopPropagation()
        setExpanded(false)
      }
    }
    window.addEventListener('keydown', close, true)
    return () => window.removeEventListener('keydown', close, true)
  }, [expanded])

  function changeZoom(direction: number) {
    if (googleVisible && map.current) map.current.setZoom((map.current.getZoom() ?? 6) + direction)
    else setCamera(current => anchoredZoom(current, viewZoomLimit.current, 1.35 ** direction, [0, 0]))
  }
  const attribution = (streetTiles || (!preview && showsOpenRoute)) && <div className={preview ? 'map-preview-attribution' : 'map-attribution'}>
    {!preview && showsOpenRoute && <><a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">© openrouteservice.org by HeiGIT</a>{' · '}</>}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
      {!preview && showsOpenRoute && 'Map data '}© OpenStreetMap contributors
    </a>
  </div>
  return <><div className={`map-frame ${expanded ? 'map-expanded' : ''} ${preview ? 'map-card-preview' : ''} ${home ? 'map-home' : ''}`}>
    <div ref={ref} className={`google-map ${googleVisible ? '' : 'map-hidden'}`} aria-label="Mapa Google interativo" />
    {googleVisible && maps.current && map.current && data.pins.map((pin, index) => {
      if (editablePin(pin)) return <GooglePinOverlay key={pin.id} api={maps.current!} map={map.current!} position={pin} interactive>
        <MapVisitPin pin={pin} labels={labels} />
      </GooglePinOverlay>
      return showNames && <GooglePinOverlay key={index} api={maps.current!} map={map.current!} position={pin}>
        <MapPointName name={pin.label} />
      </GooglePinOverlay>
    })}
    {!googleVisible && <OfflineMap data={offline} camera={camera} setCamera={setCamera} tilesEnabled={streetTiles}
      preview={!!preview} expanded={expanded} viewZoomLimit={viewZoomLimit} labels={labels} toggleNames={toggleNames} />}
    {!preview && <div className="map-context">
      {pathPreview ? pathPreview.summary : googleVisible ? 'Mapa Google' : offline.lines.some(line => line.schematic) ? 'Traçado esquemático' :
        showsOpenRoute ? 'Traçado calculado' : offline.lines.length ? 'Traçado guardado' : offline.points.length ? 'Pontos' :
          error || (load ? 'A carregar o mapa…' : 'Sem mapa online')}
      {!googleVisible && offline.points.length > 0 && error && <small>{error}</small>}
    </div>}
    {!googleVisible && !offline.points.length && !load && <div className="map-blank">{home
      ? 'Os trajetos com coordenadas ou traçado guardado aparecem aqui.'
      : 'Os pontos com coordenadas próprias aparecem aqui.'}</div>}
    {home?.details}
    {preview && <button type="button" className="map-preview-button" aria-label={preview.label} onClick={preview.open}>
      <span className="map-preview-pin" aria-hidden="true"><MapPin size={14} /></span>
    </button>}
    {!preview && attribution}
    {!!(missingRoads.length || routing || routingError) && <div className="map-road-action">
      {(missingRoads.length > 0 || routing) && (openRouteKey() ?
        <button type="button" className="button secondary small" disabled={routing} onClick={() => void calculateRoads(missingRoads)}>
          <RouteIcon size={16} />{routing ? 'A calcular…' : 'Calcular por estrada'}
        </button> :
        <a className="button secondary small" href="#definicoes">Configurar openrouteservice</a>)}
      {routingError && <p className="error" role="alert">{routingError}</p>}
    </div>}
    {!preview && <div className="map-tools">
      {showNames && <button type="button" className="icon-button" title="Ocultar nomes" aria-label="Ocultar nomes"
        onClick={() => { selectPin(''); setShowNames(false) }}><EyeOff size={17} /></button>}
      {googleVisible && <button type="button" className="button secondary" aria-pressed={satellite}
        onClick={() => setSatellite(value => !value)}>{satellite ? 'Vista normal' : 'Satélite'}</button>}
      {fullscreen && <button type="button" className="icon-button" onClick={() => { setExpanded(!expanded); requestAnimationFrame(fit) }}
        title={expanded ? 'Sair de ecrã inteiro' : 'Ecrã inteiro'} aria-label={expanded ? 'Sair de ecrã inteiro' : 'Ecrã inteiro'}>
        {expanded ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>}
    </div>}
    {!preview && <div className="map-zoom">
      <button type="button" className="icon-button" title="Enquadrar" aria-label="Enquadrar" onClick={fit}><LocateFixed size={18} /></button>
      <button type="button" className="icon-button" title="Aproximar" aria-label="Aproximar" onClick={() => changeZoom(1)}><Plus size={18} /></button>
      <button type="button" className="icon-button" title="Afastar" aria-label="Afastar" onClick={() => changeZoom(-1)}><Minus size={18} /></button>
    </div>}
  </div>{preview && attribution}</>
}
