import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, Ban, CarFront, ChevronRight, Clock3, Coins, FileUp, Folder, FolderInput, FolderOpen, FolderPlus, Footprints, Gauge, Heart, MapPin, Pencil, Plus, Route as RouteIcon, Search, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { pointUrl, wazeUrl } from './links.ts'
import { MapPanel } from './MapPanel.tsx'
import { coordinates, createEntity, duration, formatDate, km, newPoint, newRoute, normalize, savedPointNotesLimit, visitColors,
  withOpenRoute, type OpenRouteEstimate, type PointFolder, type Route, type SavedPoint } from './model.ts'
import { calculateOpenRoute, openRouteKey, roadCostMatrix } from './openrouteservice.ts'
import { shortestPointPath } from './pointPath.ts'
import { importSavedPoints } from './transfer.ts'
import { ActionMenu, ArchiveAction, ArchiveToggle, Empty, Field, Modal, NavigationLogo, PageTitle } from './ui.tsx'

type PointDraft = Pick<SavedPoint, 'name' | 'coords' | 'notes'>
const noRoutes: Route[] = []
const noPoints: SavedPoint[] = []
const coordinateText = ({ coords }: PointDraft) => `${coords.lat}, ${coords.lng}`
export const savedPointName = (point: PointDraft) => point.name || coordinateText(point)

function PointRouteOption({ label, icon: Icon, active, onClick }: {
  label: string; icon: LucideIcon; active: boolean; onClick: () => void
}) {
  return <button type="button" className="button secondary point-route-option" title={label} aria-label={label}
    aria-pressed={active} onClick={onClick}><Icon size={20} aria-hidden="true" /></button>
}

function routeFromPoints(points: SavedPoint[], preferences: Pick<Route, 'mode' | 'tolls' | 'roadPreference'>): Route {
  const [origin, ...stops] = points.map(point => newPoint(savedPointName(point), point.coords))
  const destination = stops.pop()!
  return { ...newRoute(), name: `${origin.label} – ${destination.label}`.slice(0, 180),
    origin, destination, waypoints: stops, ...preferences }
}

type RoadPreview = { key: string } & (
  { status: 'loading' } | { status: 'error'; message: string } |
  { status: 'ready'; order: string[]; estimate: OpenRouteEstimate; exact: boolean }
)

export function searchSavedPoints(points: SavedPoint[], search: string) {
  const text = search.trim()
  if (!text) return points
  const normalizeText = (value: string) => normalize(value).replace(/\s+/g, ' ')
  const query = normalizeText(text)
  return points.filter(point => normalizeText(savedPointName(point)).includes(query) ||
    coordinateText(point).includes(text) || normalizeText(point.notes ?? '').includes(query))
}

export function PointNotesTag({ notes }: { notes?: string }) {
  if (!notes?.trim()) return null
  return <span className="point-notes-tag" title={notes}>
    <Tag size={13} aria-hidden="true" /><span>{notes}</span>
  </span>
}

function SwipePointRow({ label, open, onOpen, onClose, remove, children }: {
  label: string; open: boolean; onOpen: () => void; onClose: () => void; remove: () => void; children: ReactNode
}) {
  const row = useRef<HTMLLIElement>(null)
  const gesture = useRef<{ id: number; x: number; y: number }>(undefined)
  const suppressClick = useRef(false)
  const wheelGesture = useRef({ last: -Infinity, distance: 0, handled: false })
  const swipeDistance = 36
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    if (event.ctrlKey || event.deltaX === 0 || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    const now = event.timeStamp
    const previous = wheelGesture.current
    const distance = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? swipeDistance : 1)
    const interrupted = now - previous.last > 160 || Math.sign(distance) !== Math.sign(previous.distance)
    const swipe = interrupted ? { last: now, distance: 0, handled: false } : previous
    wheelGesture.current = swipe
    swipe.last = now
    if (!swipe.handled && (distance > 0) === open) return
    event.preventDefault()
    if (swipe.handled) return
    swipe.distance += distance
    if (Math.abs(swipe.distance) < swipeDistance) return
    swipe.handled = true
    if (distance > 0) onOpen()
    else onClose()
  })
  useEffect(() => {
    const element = row.current
    if (!element) return
    const wheel = (event: WheelEvent) => handleWheel(event)
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])
  return <li ref={row} className="point-swipe-row" data-revealed={open}
    onPointerDown={event => {
      suppressClick.current = false
      const target = event.target as Element
      if (event.isPrimary && event.button === 0 && !target.closest('.point-swipe-delete') &&
        (event.pointerType !== 'mouse' || !target.closest('a, button, input, label'))) {
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      }
    }}
    onPointerMove={event => {
      const start = gesture.current
      if (start?.id !== event.pointerId) return
      const dx = Math.abs(event.clientX - start.x), dy = Math.abs(event.clientY - start.y)
      if (dy > 12 && dy > dx) gesture.current = undefined
      else if (event.pointerType === 'mouse' && dx > 12 && dx > dy * 1.4) {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
      }
    }}
    onPointerLeave={event => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) gesture.current = undefined }}
    onPointerCancel={() => { gesture.current = undefined }}
    onPointerUp={event => {
      const start = gesture.current
      gesture.current = undefined
      if (start?.id !== event.pointerId) return
      const dx = event.clientX - start.x, dy = Math.abs(event.clientY - start.y)
      if (Math.abs(dx) < swipeDistance || Math.abs(dx) < dy * 1.4) return
      suppressClick.current = true
      if (dx < 0) onOpen()
      else onClose()
    }}
    onClickCapture={event => {
      if (suppressClick.current && event.detail > 0) {
        event.preventDefault()
        event.stopPropagation()
        suppressClick.current = false
      }
    }}
    onClick={event => { if (open && event.target === event.currentTarget) onClose() }}
    onKeyDown={event => { if (open && event.key === 'Escape') onClose() }}>
    <div className="panel saved-point" inert={open}>{children}</div>
    {open && <button type="button" className="point-swipe-delete" aria-label={`Apagar ${label}`} onClick={() => {
      onClose()
      remove()
    }}><Trash2 size={17} aria-hidden="true" /> Apagar</button>}
  </li>
}

export type PointDialog = { kind: 'paste' } | { kind: 'edit'; point: SavedPoint } | { kind: 'review'; points: PointDraft[] }
const pageSize = 30

export const visitMarker = (point: SavedPoint, open: () => void) => ({
  id: point.id, coords: point.coords, label: savedPointName(point), color: visitColors[point.color ?? 'Laranja'], open,
})

export function PointNavigation({ point }: { point: SavedPoint }) {
  return <>
    <a className="button google-maps small" href={pointUrl(coordinateText(point))} target="_blank" rel="noopener noreferrer">
      <NavigationLogo service="google-maps" /> Google Maps
    </a>
    <a className="button waze small" href={wazeUrl(point)} target="_blank" rel="noopener noreferrer">
      <NavigationLogo service="waze" /> Waze
    </a>
  </>
}

export function PointEditor({ dialog, mapsEnabled, close, save }: {
  dialog: PointDialog; mapsEnabled: boolean; close: () => void
  save: (points: SavedPoint[], expected?: string) => Promise<void>
}) {
  const [text, setText] = useState(dialog.kind === 'edit' ? coordinateText(dialog.point) : '')
  const [name, setName] = useState(dialog.kind === 'edit' ? dialog.point.name : '')
  const [notes, setNotes] = useState(dialog.kind === 'edit' ? dialog.point.notes ?? '' : '')
  const [color, setColor] = useState(dialog.kind === 'edit' ? dialog.point.color ?? 'Laranja' : 'Laranja')
  const [drafts, setDrafts] = useState(dialog.kind === 'review' ? dialog.points : undefined)
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editing = dialog.kind === 'edit'
  const markers = useMemo(() => drafts?.map(point => ({ coords: point.coords, label: savedPointName(point) })), [drafts])
  const dismiss = () => { if (!busy) close() }
  const updateDraft = (index: number, patch: Partial<Pick<PointDraft, 'name' | 'notes'>>) =>
    setDrafts(current => current?.map((draft, i) => i === index ? { ...draft, ...patch } : draft))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError('')
    try {
      if (!drafts) {
        const points = text.split(/\r?\n/).flatMap((line, index) => {
          if (!line.trim()) return []
          const separator = line.indexOf('|')
          const label = separator === -1 ? '' : line.slice(0, separator).trim()
          const value = separator === -1 ? line : line.slice(separator + 1)
          const coords = coordinates(value)
          if (!coords) throw new Error(`Revê as coordenadas na linha ${index + 1}. Usa o formato latitude, longitude.`)
          if (label.length > 180) throw new Error(`O nome na linha ${index + 1} excede 180 caracteres.`)
          return [{ name: label, coords }]
        })
        if (!points.length) throw new Error('Introduz pelo menos um par de coordenadas.')
        if (dialog.kind === 'edit') {
          if (points.length !== 1) throw new Error('Introduz um único par de coordenadas.')
          setBusy(true)
          await save([{ ...dialog.point, name: name.trim(), notes: notes.trim() || undefined, color, coords: points[0].coords }], dialog.point.updatedAt)
          close()
        } else setDrafts(points)
        return
      }
      setBusy(true)
      await save(drafts.map(point => ({ ...createEntity(), ...point, name: point.name.trim(), notes: point.notes?.trim() || undefined })))
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível guardar os pontos.')
    } finally { setBusy(false) }
  }

  return <Modal title={dialog.kind === 'edit' ? savedPointName(dialog.point) : drafts ? 'Confirmar pontos' : 'Adicionar coordenadas'}
    subtitle={editing ? 'Editar ponto' : undefined} close={dismiss} wide>
    <form className="form-shell" onSubmit={submit}>
      <div className="modal-body"><fieldset className="form-grid" disabled={busy}>
        {dialog.kind === 'edit' && <nav className="actions full" aria-label="Abrir ponto">
          <PointNavigation point={dialog.point} />
        </nav>}
        {editing && <Field label="Nome (opcional)" wide><input value={name} onChange={event => setName(event.target.value)} maxLength={180} /></Field>}
        {editing && <fieldset className="full visit-colors">
          <legend>Cor do marcador</legend>
          {Object.entries(visitColors).map(([label, hex]) => <label key={label} title={label}>
            <input type="radio" name="visit-color" value={label} checked={color === label}
              onChange={() => setColor(label as keyof typeof visitColors)} />
            <span style={{ backgroundColor: hex }} aria-hidden="true" />{label}
          </label>)}
        </fieldset>}
        {!drafts && <Field label="Coordenadas" wide hint={editing ? 'Latitude, longitude' : 'Um ponto por linha. Podes usar «Nome | latitude, longitude».'}>
          {editing ? <input value={text} onChange={event => setText(event.target.value)} required />
            : <textarea value={text} onChange={event => setText(event.target.value)} placeholder="Aeroporto de Zurique | 47.4617142, 8.5508599" rows={5} required />}
        </Field>}
        {editing && <Field label="Notas (opcional)" wide>
          <textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={savedPointNotesLimit} rows={3} />
        </Field>}
        {drafts && <div className="full point-review">
          <MapPanel routes={noRoutes} markers={markers} enabled={mapsEnabled} fullscreen={false} />
          <p role="status">{drafts.length === 1 ? '1 ponto' : `${drafts.length} pontos`}</p>
          <div className="point-review-list">
            {drafts.slice(offset, offset + pageSize).map((point, index) => <div className="point-review-entry" key={offset + index}>
              <Field label={coordinateText(point)}>
                <input aria-label={`Nome do ponto ${offset + index + 1} (${coordinateText(point)})`} placeholder="Nome (opcional)"
                  maxLength={180} value={point.name} onChange={event => updateDraft(offset + index, { name: event.target.value })} />
              </Field>
              <Field label="Notas (opcional)">
                <textarea aria-label={`Notas do ponto ${offset + index + 1}`} rows={2} maxLength={savedPointNotesLimit}
                  value={point.notes ?? ''} onChange={event => updateDraft(offset + index, { notes: event.target.value })} />
              </Field>
            </div>)}
          </div>
          {drafts.length > pageSize && <div className="actions">
            <button type="button" className="button secondary small" disabled={!offset} onClick={() => setOffset(offset - pageSize)}>Anteriores</button>
            <span>{offset + 1}–{Math.min(offset + pageSize, drafts.length)} de {drafts.length}</span>
            <button type="button" className="button secondary small" disabled={offset + pageSize >= drafts.length} onClick={() => setOffset(offset + pageSize)}>Seguintes</button>
          </div>}
        </div>}
      </fieldset></div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={dismiss} disabled={busy}>Cancelar</button>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? 'A guardar…' : editing ? 'Guardar ponto' : drafts ? 'Guardar pontos' : 'Pré-visualizar'}
        </button>
      </div>
    </form>
  </Modal>
}

type FolderDialog = { kind: 'folder'; folder?: PointFolder } | { kind: 'move'; points: SavedPoint[] }
const withoutFolder = 'sem-pasta'

function PointFolderEditor({ dialog, folders, close, saveFolder, movePoints }: {
  dialog: FolderDialog; folders: PointFolder[]; close: () => void
  saveFolder: (folder: PointFolder, expected?: string) => Promise<void>
  movePoints: (ids: string[], folderId?: string) => Promise<void>
}) {
  const [name, setName] = useState(dialog.kind === 'folder' ? dialog.folder?.name ?? '' : '')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dismiss = () => { if (!busy) close() }
  const moving = dialog.kind === 'move'
  return <Modal title={moving ? 'Mover para pasta' : dialog.folder ? 'Renomear pasta' : 'Nova pasta'} close={dismiss}>
    <form className="form-shell" onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError('')
      try {
        if (moving) await movePoints(dialog.points.map(point => point.id), target === withoutFolder ? undefined : target)
        else await saveFolder({ ...(dialog.folder ?? createEntity()), name: name.trim() }, dialog.folder?.updatedAt)
        close()
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Não foi possível guardar a alteração.')
        setBusy(false)
      }
    }}>
      <div className="modal-body">
        {moving ? <Field label="Pasta" hint={dialog.points.length === 1 ? savedPointName(dialog.points[0]) : `${dialog.points.length} pontos`}>
          <select value={target} onChange={event => setTarget(event.target.value)} required disabled={busy}>
            <option value="" disabled>Escolhe uma pasta</option>
            <option value={withoutFolder}>Raiz</option>
            {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
        </Field> : <Field label="Nome da pasta"><input value={name} onChange={event => setName(event.target.value)}
          required maxLength={180} disabled={busy} /></Field>}
      </div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={dismiss} disabled={busy}>Cancelar</button>
        <button type="submit" className="button primary" disabled={busy || (moving ? !target : !name.trim())}>
          {moving ? 'Mover' : 'Guardar pasta'}
        </button>
      </div>
    </form>
  </Modal>
}

export function SavedPoints({ points: allPoints, folders, mapsEnabled, favoritesOnly = false, favorite, save, remove, archive, createRoute,
  saveFolder, removeFolder, movePoints }: {
  points: SavedPoint[]; folders: PointFolder[]; mapsEnabled: boolean; favoritesOnly?: boolean
  favorite: (point: SavedPoint) => void
  save: (points: SavedPoint[], expected?: string) => Promise<void>
  remove: (point: SavedPoint) => void; archive: (point: SavedPoint) => void; createRoute: (route: Route) => void
  saveFolder: (folder: PointFolder, expected?: string) => Promise<void>
  removeFolder: (folder: PointFolder) => void
  movePoints: (ids: string[], folderId?: string) => Promise<void>
}) {
  const [dialog, setDialog] = useState<PointDialog>()
  const [folderDialog, setFolderDialog] = useState<FolderDialog>()
  const [swipedPointId, setSwipedPointId] = useState('')
  const [selection, setSelection] = useState<string[]>([])
  const [startId, setStartId] = useState('')
  const [endId, setEndId] = useState('')
  const [avoidTolls, setAvoidTolls] = useState(false)
  const [mode, setMode] = useState<'driving' | 'walking'>('driving')
  const [efficient, setEfficient] = useState(false)
  const [search, setSearch] = useState('')
  const [fileBusy, setFileBusy] = useState(false)
  const [error, setError] = useState('')
  const [showArchive, setShowArchive] = useState(false)
  const [showFavorites, setShowFavorites] = useState(false)
  const filterFavorites = favoritesOnly || showFavorites
  const [openFolderId, setOpenFolderId] = useState('')
  const [sort, setSort] = useState('name')
  const [roadPreview, setRoadPreview] = useState<RoadPreview>()
  const [roadRetry, setRoadRetry] = useState(0)
  const roadMatrix = useRef<{ key: string; costs: number[][] }>(undefined)
  const [online, setOnline] = useState(navigator.onLine)
  const orderedFolders = [...folders].sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  const foldersById = useMemo(() => new Map(folders.map(folder => [folder.id, folder])), [folders])
  const currentFolder = foldersById.get(openFolderId)
  const activeFolderId = currentFolder?.id ?? ''
  const folderHeading = useRef<HTMLHeadingElement>(null)
  const focusFolderHeading = useRef(false)
  useEffect(() => {
    if (!focusFolderHeading.current) return
    focusFolderHeading.current = false
    folderHeading.current?.focus()
  }, [openFolderId])
  useEffect(() => {
    const updateConnection = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateConnection)
    window.addEventListener('offline', updateConnection)
    return () => {
      window.removeEventListener('online', updateConnection)
      window.removeEventListener('offline', updateConnection)
    }
  }, [])
  const visiblePoints = useMemo(() => allPoints.filter(point => !!point.archived === showArchive &&
    (!filterFavorites || point.favorite)), [allPoints, filterFavorites, showArchive])
  const foldersWithPoints = useMemo(() => {
    const groups = new Map<string, SavedPoint[]>()
    for (const point of visiblePoints) {
      const id = foldersById.get(point.folderId ?? '')?.id ?? ''
      const group = groups.get(id)
      if (group) group.push(point)
      else groups.set(id, [point])
    }
    return groups
  }, [visiblePoints, foldersById])
  const folderPoints = foldersWithPoints.get(activeFolderId) ?? noPoints
  const selectablePoints = currentFolder ? folderPoints : visiblePoints
  const hasSearch = !!search.trim()
  const points = hasSearch ? selectablePoints : folderPoints
  const canSearch = selectablePoints.length > 0
  const clearSelection = () => {
    setSelection([])
    setStartId('')
    setEndId('')
    setSwipedPointId('')
  }
  const browseFolder = (id: string) => {
    focusFolderHeading.current = true
    setOpenFolderId(id)
    setSearch('')
    clearSelection()
  }
  const selected = useMemo(() => {
    const byId = new Map(selectablePoints.map(point => [point.id, point]))
    return selection.flatMap(id => {
      const point = byId.get(id)
      return point ? [point] : []
    })
  }, [selectablePoints, selection])
  const matches = useMemo(() => searchSavedPoints(points, search), [points, search])
  const matchingIds = useMemo(() => new Set(matches.map(point => point.id)), [matches])
  const hiddenSelections = selected.filter(point => !matchingIds.has(point.id)).length
  const destinationIndex = selected.findIndex(point => point.id === endId)
  const end = destinationIndex < 0 || selected.length < 2 ? undefined : destinationIndex
  const requestedStart = selected.findIndex(point => point.id === startId)
  const start = requestedStart >= 0 && requestedStart !== end ? requestedStart : end === 0 ? 1 : 0
  const path = useMemo(() => shortestPointPath(selected, undefined, { start, end }), [selected, start, end])
  const selectionKey = JSON.stringify(selected.map(({ id, coords }) => [id, coords.lat, coords.lng]))
  const walking = mode === 'walking'
  const tolls = !walking && avoidTolls
  const preferences = { mode, tolls, roadPreference: efficient ? 'shortest' as const : undefined }
  const matrixKey = JSON.stringify([selectionKey, mode, efficient])
  const pathKey = JSON.stringify([matrixKey, start, end, tolls])
  const roadKey = openRouteKey()
  const canCalculateRoad = !!roadKey && online && selected.length >= 2 && selected.length <= 50
  const road = roadPreview?.key === pathKey ? roadPreview : undefined
  const calculatedRoad = road?.status === 'ready' ? road : undefined
  const roadPending = canCalculateRoad && (!road || road.status === 'loading')
  const orderedPoints = useMemo(() => {
    if (!calculatedRoad) return path?.points
    const pointsById = new Map(selected.map(point => [point.id, point]))
    return calculatedRoad.order.map(id => pointsById.get(id)!)
  }, [calculatedRoad, path, selected])
  const pathPreview = useMemo(() => calculatedRoad ? {
    coords: calculatedRoad.estimate.path, road: true,
    summary: `${km(calculatedRoad.estimate.distance)} ${walking ? 'a pé' : 'por estrada'} · ${duration(calculatedRoad.estimate.duration)}${calculatedRoad.exact ? '' : ' · Ordem aproximada'}`,
  } : path && {
    coords: path.points.map(point => point.coords),
    summary: `${path.exact ? 'Percurso mais curto' : 'Percurso aproximado'} · ${km(path.distance)} em linha reta`,
  }, [calculatedRoad, path, walking])
  const orderById = new Map((orderedPoints ?? selected).map((point, index) => [point.id, index + 1]))
  const markers = useMemo(() => {
    const markerPoints = orderedPoints ?? (selected.length ? selected : matches)
    return markerPoints.flatMap((point, index) => hasSearch && !matchingIds.has(point.id) ? [] : [{
      ...visitMarker(point, () => setDialog({ kind: 'edit', point })), text: orderedPoints ? String(index + 1) : undefined,
    }])
  }, [hasSearch, matches, matchingIds, orderedPoints, selected])
  const calculateRoad = useEffectEvent(async (requestKey: string, key: string, signal: AbortSignal) => {
    if (requestKey !== pathKey || key !== roadKey || calculatedRoad) return
    setRoadPreview({ key: requestKey, status: 'loading' })
    try {
      let costs: number[][] | undefined
      if (selected.length > 2) {
        const cached = roadMatrix.current
        if (cached?.key === matrixKey) costs = cached.costs
        else {
          costs = await roadCostMatrix(selected.map(point => point.coords), key, mode, efficient ? 'distance' : 'duration', signal)
          if (signal.aborted) return
          roadMatrix.current = { key: matrixKey, costs }
        }
      }
      const optimized = shortestPointPath(selected, costs, { start, end })
      if (!optimized) throw new Error('Não foi encontrado um percurso que ligue os pontos selecionados.')
      const route = routeFromPoints(optimized.points, preferences)
      const estimate = await calculateOpenRoute(route, key, route.roadPreference ?? 'recommended')
      if (!signal.aborted) setRoadPreview({
        key: requestKey, status: 'ready', order: optimized.points.map(point => point.id), estimate,
        // Matrix distances follow the default routing profile and cannot avoid tolls.
        exact: optimized.exact && (!(tolls || efficient) || optimized.points.length === 2),
      })
    } catch (reason) {
      if (!signal.aborted) setRoadPreview({ key: requestKey, status: 'error',
        message: reason instanceof Error ? reason.message : 'Não foi possível calcular por estrada.' })
    }
  })
  useEffect(() => {
    if (!canCalculateRoad) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => void calculateRoad(pathKey, roadKey, controller.signal), 450)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [canCalculateRoad, pathKey, roadKey, roadRetry])
  const shown = [...matches]
    .sort((a, b) => {
      const byName = savedPointName(a).localeCompare(savedPointName(b), 'pt')
      if (sort === 'name') return byName
      const byDate = Date.parse(a.createdAt) - Date.parse(b.createdAt)
      return (sort === 'recent' ? -byDate : byDate) || byName
    })
  return <>
    <PageTitle title={favoritesOnly ? 'Pontos favoritos' : 'Pontos'} actions={<>
      {!favoritesOnly && <button type="button" className="button secondary" aria-pressed={showFavorites} onClick={() => {
        setShowFavorites(!showFavorites)
        clearSelection()
      }}><Heart size={17} /> Só favoritos</button>}
      {(showArchive || allPoints.some(point => point.archived && (!filterFavorites || point.favorite))) && <ArchiveToggle showing={showArchive} toggle={() => {
        setShowArchive(!showArchive)
        clearSelection()
      }} />}
      {!favoritesOnly && <>
        <button type="button" className="button secondary" onClick={() => setFolderDialog({ kind: 'folder' })}>
          <FolderPlus size={17} /> Nova pasta
        </button>
        <label className="button secondary upload"><FileUp size={17} />{fileBusy ? 'A ler ficheiro…' : 'Importar KML/KMZ'}
          <input type="file" accept=".kml,.kmz" disabled={fileBusy} onChange={async event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            setFileBusy(true)
            setError('')
            try { setDialog({ kind: 'review', points: await importSavedPoints(file) }) }
            catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível ler o ficheiro.') }
            finally { setFileBusy(false) }
          }} />
        </label>
        <button type="button" className="button primary" disabled={fileBusy} onClick={() => { setError(''); setDialog({ kind: 'paste' }) }}>
          <Plus size={18} /> Adicionar pontos
        </button>
      </>}
    </>} />
    {error && <p className="error" role="alert">{error}</p>}
    {currentFolder ? <section className="point-folder-view" aria-label="Pasta aberta">
      <button type="button" className="button secondary small" onClick={() => browseFolder('')}>
        <ArrowLeft size={16} /> Voltar às pastas
      </button>
      <div className="section-line">
        <h2 className="point-folder-heading" ref={folderHeading} tabIndex={-1}>
          <FolderOpen size={22} aria-hidden="true" />{currentFolder.name}
        </h2>
        <ActionMenu label={`Opções da pasta ${currentFolder.name}`}>
          <button type="button" onClick={() => setFolderDialog({ kind: 'folder', folder: currentFolder })}><Pencil size={16} /> Renomear pasta</button>
          <button type="button" className="danger-text" onClick={() => removeFolder(currentFolder)}><Trash2 size={16} /> Eliminar pasta</button>
        </ActionMenu>
      </div>
    </section> : orderedFolders.length > 0 && <section className="point-folder-view" aria-labelledby="point-folders-title">
      <h2 id="point-folders-title" ref={folderHeading} tabIndex={-1}>Pastas</h2>
      <ul className="point-folder-grid">{orderedFolders.map(folder => {
        const count = foldersWithPoints.get(folder.id)?.length ?? 0
        return <li key={folder.id}>
          <button type="button" className="panel point-folder-card" aria-label={`Abrir pasta ${folder.name}`}
            onClick={() => browseFolder(folder.id)}>
            <Folder size={22} aria-hidden="true" />
            <span><strong>{folder.name}</strong><small>{count} {count === 1 ? 'ponto' : 'pontos'}</small></span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </li>
      })}</ul>
    </section>}
    {canSearch && <>
      {selected.length >= 2 && <section className="point-route-endpoints panel" aria-label="Percurso">
        <h2>Percurso</h2>
        <Field label="Partida">
          <select value={selected[start]?.id ?? ''} onChange={event => {
            const id = event.target.value
            if (id === endId) setEndId(selected[start].id)
            setStartId(id)
          }}>
            {selected.map(point => <option key={point.id} value={point.id}>{savedPointName(point)}</option>)}
          </select>
        </Field>
        <Field label="Destino">
          <select value={end === undefined ? '' : selected[end].id} onChange={event => {
            const id = event.target.value
            if (id === selected[start].id) setStartId(end === undefined ?
              selected.find(point => point.id !== id)?.id ?? '' : selected[end].id)
            setEndId(id)
          }}>
            <option value="">Automático</option>
            {selected.map(point => <option key={point.id} value={point.id}>{savedPointName(point)}</option>)}
          </select>
        </Field>
        <div className="point-route-options">
          <div className="actions" role="group" aria-label="Transporte">
            <PointRouteOption label="Carro" icon={CarFront} active={!walking} onClick={() => setMode('driving')} />
            <PointRouteOption label="A pé" icon={Footprints} active={walking} onClick={() => setMode('walking')} />
          </div>
          <div className="actions" role="group" aria-label="Critério do percurso">
            <PointRouteOption label="Mais rápido" icon={Gauge} active={!efficient} onClick={() => setEfficient(false)} />
            <PointRouteOption label="Eficiente (menos km)" icon={RouteIcon} active={efficient} onClick={() => setEfficient(true)} />
          </div>
          {!walking && <div className="actions" role="group" aria-label="Portagens">
            <PointRouteOption label="Com portagens" icon={Coins} active={!tolls} onClick={() => setAvoidTolls(false)} />
            <PointRouteOption label="Sem portagens" icon={Ban} active={tolls} onClick={() => setAvoidTolls(true)} />
          </div>}
        </div>
      </section>}
      {selected.length >= 2 && <div className="point-route-summary" role="status" aria-atomic="true">
        {roadPending ? <span>A calcular o percurso…</span> : calculatedRoad && <>
          <span><RouteIcon size={17} aria-hidden="true" /> Distância {walking ? 'a pé' : 'por estrada'} <strong>{km(calculatedRoad.estimate.distance)}</strong></span>
          <span><Clock3 size={17} aria-hidden="true" /> Duração estimada <strong>{duration(calculatedRoad.estimate.duration)}</strong></span>
        </>}
      </div>}
      {(points.length > 0 || selected.length > 0) && <div className="saved-points-map">{markers.length || pathPreview ? <MapPanel key={markers.map(marker => marker.id).join(',')}
        routes={noRoutes} markers={markers} enabled={mapsEnabled} pathPreview={pathPreview} /> :
        <div className="panel point-map-empty"><Empty icon={<MapPin />} title={matches.length ?
          'Nenhum ponto selecionado corresponde à pesquisa.' : 'Nenhum ponto corresponde à pesquisa.'} /></div>}</div>}
      <div className="saved-points-toolbar">
        <label className="search-box"><Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Pesquisar pontos" placeholder="Pesquisar pontos…" value={search} onChange={event => {
            setSearch(event.target.value)
            setSwipedPointId('')
          }} />
        </label>
        <select aria-label="Ordenar pontos" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="name">Nome (A–Z)</option>
          <option value="recent">Mais recentes</option>
          <option value="oldest">Mais antigos</option>
        </select>
        {!!selected.length && <>
          <span role="status">{selected.length} {selected.length === 1 ? 'ponto selecionado' : 'pontos selecionados'}
            {hiddenSelections ? ` · ${hiddenSelections} fora da lista` : ''}</span>
          <button type="button" className="button secondary" onClick={clearSelection}>Limpar seleção</button>
        </>}
        {!!selected.length && !!folders.length && <button type="button" className="button secondary"
          onClick={() => setFolderDialog({ kind: 'move', points: selected })}><FolderInput size={17} /> Mover para pasta</button>}
        {path && !calculatedRoad && selected.length > 50 && <span>Até 50 pontos por percurso.</span>}
        {path && !calculatedRoad && selected.length <= 50 && !roadKey &&
          <a className="button secondary" href="#definicoes">Configurar cálculo de percursos</a>}
        {road?.status === 'error' && canCalculateRoad && <button type="button" className="button secondary"
          onClick={() => {
            setRoadPreview({ key: pathKey, status: 'loading' })
            setRoadRetry(retry => retry + 1)
          }}>Tentar novamente</button>}
        <button type="button" className="button secondary" disabled={!orderedPoints || roadPending}
          onClick={() => {
            if (!orderedPoints) return
            const route = routeFromPoints(orderedPoints, preferences)
            createRoute(calculatedRoad ? withOpenRoute(route, calculatedRoad.estimate) : route)
          }}>
          <RouteIcon size={17} /> Criar trajeto
        </button>
      </div>
      {road?.status === 'error' && <p role="alert" className="error">{road.message}</p>}
    </>}
    {shown.length ? <ul className="saved-point-list">{shown.map(point => {
      const label = savedPointName(point)
      const order = orderById.get(point.id)
      const folder = foldersById.get(point.folderId ?? '')
      return <SwipePointRow key={point.id} label={label} open={swipedPointId === point.id}
        onOpen={() => setSwipedPointId(point.id)} onClose={() => {
          setSwipedPointId(current => current === point.id ? '' : current)
        }} remove={() => remove(point)}>
        <div className="saved-point-label">
          <label className="saved-point-select">
            <input type="checkbox" checked={!!order} aria-label={`Selecionar ${label}`} onChange={event => {
              const checked = event.target.checked
              setSelection(current => checked ? [...current, point.id] : current.filter(id => id !== point.id))
            }} />
            {!!order && <span aria-label={`Ordem no trajeto: ${order}`}>{order}</span>}
          </label>
          <div><strong>{label}</strong>{point.name && <small>{coordinateText(point)}</small>}
            {!currentFolder && folder && <small>{folder.name}</small>}
            {sort !== 'name' && <small>Adicionado em {formatDate(point.createdAt)}</small>}
            <PointNotesTag notes={point.notes} />
          </div>
        </div>
        <div className="actions saved-point-actions">
          <button type="button" className={`icon-button favorite ${point.favorite ? 'is-favorite' : ''}`}
            aria-pressed={!!point.favorite} aria-label={`Favorito: ${label}`}
            title={point.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'} onClick={() => favorite(point)}>
            <Heart size={18} />
          </button>
          <PointNavigation point={point} />
          <ActionMenu label={`Opções de ${label}`}>
            <button type="button" onClick={() => setDialog({ kind: 'edit', point })}><Pencil size={16} /> Editar</button>
            {!!folders.length && <button type="button" onClick={() => setFolderDialog({ kind: 'move', points: [point] })}>
              <FolderInput size={16} /> Mover para pasta
            </button>}
            <ArchiveAction archived={point.archived} onClick={() => archive(point)} />
            <button type="button" className="danger-text" onClick={() => remove(point)}><Trash2 size={16} /> Eliminar</button>
          </ActionMenu>
        </div>
      </SwipePointRow>
    })}</ul> : <div className="panel"><Empty icon={filterFavorites ? <Heart /> : <MapPin />}
      title={canSearch && search.trim() ? 'Não há pontos com essa pesquisa.' : currentFolder ? 'Sem pontos nesta pasta' :
        canSearch ? 'Sem pontos na raiz' : filterFavorites ? (showArchive ? 'Sem pontos favoritos arquivados' : 'Sem pontos favoritos') :
          showArchive ? 'Sem pontos arquivados' : 'Ainda não tens pontos guardados'}
      text={!canSearch && !currentFolder && !showArchive && !filterFavorites && !orderedFolders.length ?
        'Cola coordenadas ou importa marcadores exportados do Google My Maps.' : undefined} /></div>}
    {dialog && <PointEditor dialog={dialog} mapsEnabled={mapsEnabled} save={(points, expected) =>
      save(dialog.kind !== 'edit' && currentFolder ? points.map(point => ({ ...point, folderId: currentFolder.id })) : points, expected)}
      close={() => setDialog(undefined)} />}
    {folderDialog && <PointFolderEditor dialog={folderDialog} folders={orderedFolders} close={() => setFolderDialog(undefined)}
      saveFolder={async (folder, expected) => {
        await saveFolder(folder, expected)
        if (expected === undefined) {
          setOpenFolderId('')
          setSearch('')
          clearSelection()
        }
      }} movePoints={async (ids, folderId) => {
        await movePoints(ids, folderId)
        setSelection(current => current.filter(id => !ids.includes(id)))
      }} />}
  </>
}
