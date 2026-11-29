import { useEffect, useMemo, useRef, useState } from 'react'
import { LocateFixed, MapPin, Maximize, Minimize, Minus, Plus } from 'lucide-react'
import { browserKey, loadMaps, type Computed } from './google.ts'
import { currentOpenRoute, type Coords, type Route } from './model.ts'

export const mapColors = ['#0b9d83', '#5177d7', '#9b5bca', '#b96d18', '#ce5572', '#38862e']
type Pin = Coords & { label: string; color: string; text: string }
type Line = { points: Coords[]; color: string; schematic: boolean }
type MapData = { lines: Line[]; pins: Pin[]; points: Coords[] }

function getData(routes: Route[], calculated?: Computed): MapData {
  const lines: Line[] = [], pins: Pin[] = []
  for (const [routeIndex, route] of routes.entries()) {
    const color = mapColors[routeIndex % mapColors.length]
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
        text: index === 0 ? 'P' : last ? 'D' : String(index), label: routePoints[index].label })
    })
  }
  return { lines, pins, points: [...lines.flatMap(line => line.points), ...pins] }
}

function OfflineMap({ data, zoom, offset, setOffset, tilesEnabled, preview }: {
  data: MapData; zoom: number; offset: [number, number]; setOffset: (point: [number, number]) => void
  tilesEnabled: boolean; preview: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; offset: [number, number] } | null>(null)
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
    if (!preview) return
    const observer = new IntersectionObserver(([entry]) => { setVisible(entry.isIntersecting) })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [preview])
  const showTiles = tilesEnabled && (!preview || visible)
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
    const padding = preview ? 36 : 76
    const fit = Math.min(Math.max(1, width - padding) / Math.max(maxX - minX, 0.00001),
      Math.max(1, height - padding) / Math.max(maxY - minY, 0.00001))
    const initial = minX === maxX && minY === maxY && tilesEnabled ? 256 * 2 ** 14 / 360 : fit
    const scale = tilesEnabled ? Math.min(256 * 2 ** 19 / 360, initial * zoom) : initial * zoom
    return {
      project: (point: Coords): [number, number] => [
        x + (worldX(point.lng) - centerX) * scale,
        y - (worldY(point.lat) - centerY) * scale,
      ],
      left: x - (firstLng + centerX + 180) * scale,
      top: y - (180 - centerY) * scale,
      worldSize: 360 * scale,
    }
  }, [bounds, height, width, offset, preview, tilesEnabled, zoom])
  const tiles: { id: string; url: string; left: number; top: number; size: number }[] = []
  if (showTiles && view) {
    const level = Math.max(0, Math.min(19, Math.floor(Math.log2(view.worldSize / 256))))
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
  return <>
    {tiles.length > 0 && <div className="map-tiles" aria-hidden="true">
      {tiles.map(tile => <img key={tile.id} src={tile.url} alt="" draggable={false} decoding="async"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ left: tile.left, top: tile.top, width: tile.size, height: tile.size }}
        onError={event => { event.currentTarget.hidden = true }} />)}
    </div>}
    <canvas ref={ref} className="offline-canvas" role="img" aria-label="Traçado e pontos do percurso"
      onPointerDown={event => {
        if (!data.points.length) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, y: event.clientY, offset }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (start) setOffset([start.offset[0] + event.clientX - start.x, start.offset[1] + event.clientY - start.y])
      }}
      onPointerUp={() => { drag.current = null }} onLostPointerCapture={() => { drag.current = null }} />
  </>
}

export function MapPanel({ routes, calculated, located, enabled, fullscreen = true, preview, baseMap = false }: {
  routes: Route[]; calculated?: Computed; located?: Coords & { label: string }; enabled: boolean; fullscreen?: boolean
  preview?: { label: string; open: () => void }; baseMap?: boolean
}) {
  const data = useMemo(() => {
    const data = getData(routes, calculated)
    if (located) {
      data.pins.push({ ...located, color: '#1468bc', text: '•' })
      data.points.push(located)
    }
    return data
  }, [routes, calculated, located])
  const offline = useMemo(() => calculated || located ? getData(routes) : data, [routes, calculated, located, data])
  const ref = useRef<HTMLDivElement>(null)
  const map = useRef<google.maps.Map | null>(null)
  const overlays = useRef<(google.maps.Marker | google.maps.Polyline)[]>([])
  const maps = useRef<typeof google.maps | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [satellite, setSatellite] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState<[number, number]>([0, 0])
  const [expanded, setExpanded] = useState(false)
  const load = !preview && !!browserKey && enabled && online
  const googleVisible = load && ready && !error
  const streetTiles = baseMap && enabled && online && !googleVisible && offline.points.length > 0
  const showsOpenRoute = (!googleVisible || !calculated?.path.length || routes.length > 1) &&
    routes.some(route => currentOpenRoute(route))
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
      } else map.current.fitBounds(bounds, 54)
    } else { setZoom(1); setOffset([0, 0]) }
  }

  useEffect(() => {
    const api = maps.current, instance = map.current
    if (!googleVisible || !api || !instance) return
    for (const overlay of overlays.current) overlay.setMap(null)
    overlays.current = []
    for (const line of data.lines) {
      overlays.current.push(new api.Polyline({
        map: instance, path: line.points, strokeColor: line.color, strokeWeight: 5, strokeOpacity: line.schematic ? 0 : 0.9,
        icons: line.schematic ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 3 }, offset: '0', repeat: '15px' }] : undefined,
      }))
    }
    for (const pin of data.pins) {
      overlays.current.push(new api.Marker({
        map: instance, position: pin, title: pin.label,
        icon: { path: api.SymbolPath.CIRCLE, scale: 12, fillColor: pin.color, fillOpacity: 1, strokeColor: 'white', strokeWeight: 2 },
        label: { text: pin.text, color: 'white', fontWeight: 'bold', fontSize: '11px' },
      }))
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
    if (!expanded) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setExpanded(false) } }
    window.addEventListener('keydown', close, true)
    return () => window.removeEventListener('keydown', close, true)
  }, [expanded])

  function changeZoom(direction: number) {
    if (googleVisible && map.current) map.current.setZoom((map.current.getZoom() ?? 6) + direction)
    else setZoom(current => Math.min(16, Math.max(0.25, current * (direction > 0 ? 1.35 : 1 / 1.35))))
  }
  return <div className={`map-frame ${expanded ? 'map-expanded' : ''} ${preview ? 'map-card-preview' : ''}`}>
    <div ref={ref} className={`google-map ${googleVisible ? '' : 'map-hidden'}`} aria-label="Mapa Google interativo" />
    {!googleVisible && <OfflineMap data={offline} zoom={zoom} offset={offset} setOffset={setOffset} tilesEnabled={streetTiles} preview={!!preview} />}
    {!preview && <div className="map-context">
      {googleVisible ? 'Mapa Google' : offline.points.length ? showsOpenRoute ? 'Traçado calculado' : 'Traçado esquemático' :
        error || (load ? 'A carregar o mapa…' : 'Sem mapa online')}
      {!googleVisible && offline.points.length > 0 && error && <small>{error}</small>}
    </div>}
    {!googleVisible && !offline.points.length && !load && <div className="map-blank">Os pontos com coordenadas próprias aparecem aqui.</div>}
    {preview && <button type="button" className="map-preview-button" aria-label={preview.label} onClick={preview.open}>
      <span className="map-preview-pin" aria-hidden="true"><MapPin size={14} /></span>
    </button>}
    {(showsOpenRoute || streetTiles) && <div className="map-attribution">
      {showsOpenRoute && <><a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">© openrouteservice.org by HeiGIT</a>{' · '}</>}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
        {showsOpenRoute && 'Map data '}© OpenStreetMap contributors
      </a>
    </div>}
    {!preview && <div className="map-tools">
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
  </div>
}
