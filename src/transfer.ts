import { strFromU8, unzipSync } from 'fflate'
import { createEntity, newPoint, newRoute, newTrip, statuses, modes, categoryIcons, visitColors, openRoutePathLimit, savedPointNotesLimit, type Coords, type Library, type Point, type PointFolder, type Route, type SavedPoint, type Trip } from './model.ts'
import { googleLink, myMapsExportUrl } from './links.ts'
import { validOpenRouteKey } from './openrouteservice.ts'

const maxFile = 25 * 1024 * 1024
const maxNodes = 50000
const xml = (value: string) => value.replace(/[<>&"']/g, char => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[char]!)
const localChildren = (node: Element, name: string) => [...node.children].filter(child => child.localName === name)
const content = (node: Element, name: string) => localChildren(node, name)[0]?.textContent?.trim() ?? ''
const descendants = (node: Element, name: string) => [...node.getElementsByTagNameNS('*', name)]
function geo(lat: unknown, lng: unknown): Coords | undefined {
  if ((typeof lat !== 'string' && typeof lat !== 'number') || (typeof lng !== 'string' && typeof lng !== 'number') ||
      String(lat).trim() === '' || String(lng).trim() === '') return
  const a = Number(lat), b = Number(lng)
  if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lng: b }
}
const gps = (node: Element) => geo(node.getAttribute('lat'), node.getAttribute('lon'))
function kmlCoords(value: string) {
  return value.split(/\s+/).map(tuple => {
    const [lng, lat] = tuple.split(',')
    return geo(lat, lng)
  }).filter((point): point is Coords => !!point)
}
const asPoint = (point: Coords, label = '') => newPoint(label || `${point.lat}, ${point.lng}`, point)

function attachPlaces(route: Route, places: Point[]) {
  const same = (a: Point, b: Point) => a.coords?.lat === b.coords?.lat && a.coords?.lng === b.coords?.lng
  for (const place of places) {
    if (same(place, route.origin)) route.origin = { ...route.origin, label: place.label }
    else if (same(place, route.destination)) route.destination = { ...route.destination, label: place.label }
    else route.waypoints.push(place)
  }
}

function imported(name: string, description: string, tracks: Coords[][], places: Point[], fallback: string) {
  const route = newRoute()
  route.name = (name || fallback).slice(0, 180)
  route.description = description.slice(0, 10000)
  route.source = 'file'
  route.tracks = tracks.filter(track => track.length > 1)
  if (route.tracks.length) {
    route.origin = asPoint(route.tracks[0][0])
    route.destination = asPoint(route.tracks.at(-1)!.at(-1)!)
    attachPlaces(route, places)
  } else if (places.length > 1) {
    ;[route.origin, route.destination] = [places[0], places.at(-1)!]
    route.waypoints = places.slice(1, -1)
  } else if (places.length) {
    route.destination = places[0]
  }
  return route
}

async function readGeoDocument(file: File) {
  if (file.size > maxFile) throw new Error('O ficheiro excede 25 MB.')
  const ext = file.name.split('.').at(-1)?.toLowerCase()
  let raw: string
  if (ext === 'kmz') {
    let total = 0, entries = 0, exceeded = false
    const zip = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: info => {
      if (++entries > 200) { exceeded = true; return false }
      if (!info.name.toLowerCase().endsWith('.kml')) return false
      total += info.originalSize
      if (total > maxFile) { exceeded = true; return false }
      return true
    } })
    if (exceeded) throw new Error('O KMZ é demasiado grande ou contém demasiados ficheiros.')
    const names = Object.keys(zip)
    const doc = names.find(name => /^doc\.kml$/i.test(name)) ?? names[0]
    if (!doc) throw new Error('O KMZ não contém um documento KML.')
    raw = strFromU8(zip[doc])
  } else {
    raw = await file.text()
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('O documento contém declarações XML não suportadas.')
  return new DOMParser().parseFromString(raw, 'application/xml').documentElement
}

function placemarkPoints(mark: Element) {
  const name = content(mark, 'name')
  return descendants(mark, 'Point').flatMap(node => kmlCoords(content(node, 'coordinates'))
    .map(coords => ({ name: name.slice(0, 180), coords })))
}

function placemarkTracks(mark: Element) {
  const tracks = descendants(mark, 'LineString').map(node => kmlCoords(content(node, 'coordinates')))
  for (const track of descendants(mark, 'Track')) {
    tracks.push(localChildren(track, 'coord').flatMap(node => {
      const [lng, lat] = (node.textContent?.trim() ?? '').split(/\s+/)
      const point = geo(lat, lng)
      return point ? [point] : []
    }))
  }
  return tracks.filter(track => track.length > 1)
}

function trackDistance(a: Coords, b: Coords) {
  const radians = Math.PI / 180
  const chord = Math.sin((b.lat - a.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((b.lng - a.lng) * radians / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, chord)))
}

const plainNotes = (value: string) => value.replace(/<\/?(?:br|p|div|li)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').trim()
export type MyMapsTrip = { trip: Trip; routes: Route[]; visits: SavedPoint[] }

export async function importMyMapsTrip(file: File): Promise<MyMapsTrip> {
  const root = await readGeoDocument(file)
  if (root.localName !== 'kml' || descendants(root, 'parsererror').length) {
    throw new Error('O mapa não devolveu um KML válido. Confirma o acesso ou usa o ficheiro exportado.')
  }
  if (descendants(root, 'NetworkLink').length) throw new Error('Exporta uma cópia KML/KMZ com os dados do mapa, sem ligações externas.')
  const doc = descendants(root, 'Document')[0] ?? root
  const trip = { ...newTrip(), name: (content(doc, 'name') || 'Viagem do My Maps').slice(0, 180),
    description: plainNotes(content(doc, 'description')).slice(0, 10000), status: 'Planeado' as const }
  const routes: Route[] = [], visits: SavedPoint[] = [], notes: string[] = []
  const palette = Object.keys(visitColors) as (keyof typeof visitColors)[]
  const groups = [doc, ...descendants(doc, 'Folder')]
  let nodeCount = 0, colorIndex = 0
  for (const group of groups) {
    const stage = group === doc ? '' : content(group, 'name').slice(0, 120)
    const entries = localChildren(group, 'Placemark').map(mark => ({
      name: content(mark, 'name'), notes: plainNotes(content(mark, 'description')),
      tracks: placemarkTracks(mark), points: placemarkPoints(mark),
    }))
    const layerRoutes = entries.filter(entry => entry.tracks.length).map(entry => {
      const route = imported(entry.name, entry.notes, entry.tracks, [], stage || trip.name)
      const distance = entry.tracks.reduce((total, track) =>
        total + track.slice(1).reduce((sum, point, index) => sum + trackDistance(track[index], point), 0), 0)
      nodeCount += entry.tracks.reduce((sum, track) => sum + track.length, 0)
      return { ...route, tripId: trip.id, stage, distance: Math.round(distance * 10) / 10, status: 'Planeado' as const }
    })
    const endpoints = layerRoutes.length === 1 ? [layerRoutes[0].origin, layerRoutes[0].destination] : []
    const color = palette[colorIndex % palette.length]
    let hasVisits = false
    for (const entry of entries) {
      for (const point of entry.points) {
        nodeCount++
        const endpoint = endpoints.find(endpoint => endpoint.coords && trackDistance(endpoint.coords, point.coords) <= 0.015)
        if (endpoint && point.name) {
          endpoint.label = point.name
        } else {
          visits.push({ ...createEntity(), ...point, color, tripIds: [trip.id] })
          hasVisits = true
        }
      }
    }
    const namedPoints = entries.filter(entry => entry.points.length)
    if (namedPoints.length) {
      notes.push([stage || 'Pontos do mapa', ...namedPoints.map(entry =>
        `• ${entry.name || 'Ponto sem nome'}${entry.notes ? '\n' + entry.notes : ''}`)].join('\n'))
    }
    if (hasVisits) colorIndex++
    routes.push(...layerRoutes)
    if (routes.length > 300 || nodeCount > maxNodes) throw new Error('O mapa contém demasiados trajetos ou coordenadas.')
  }
  if (!routes.length && !visits.length) throw new Error('O mapa não contém trajetos ou pontos com coordenadas.')
  trip.notes = notes.join('\n\n').slice(0, 12000)
  routes.forEach((route, index) => { route.position = index })
  return { trip, routes, visits }
}

export async function readMyMapsLink(input: string) {
  const url = myMapsExportUrl(input)
  if (!url) throw new Error('Cola um link completo do Google My Maps com o identificador do mapa.')
  const response = await fetch(url, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
  }).catch(() => undefined)
  if (!response?.ok || !response.body || !/xml|kml/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('Não foi possível ler o link. Verifica se o mapa pode ser visto por quem tem o link, ou importa um KML/KMZ.')
  }
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxFile) throw new Error('O ficheiro excede 25 MB.')
      parts.push(new Uint8Array(value))
    }
  } finally { await reader.cancel().catch(() => undefined) }
  return importMyMapsTrip(new File(parts, 'mapa.kml'))
}

export async function importSavedPoints(file: File) {
  const root = await readGeoDocument(file)
  if (root.localName !== 'kml') throw new Error('Escolhe um ficheiro KML ou KMZ válido.')
  if (descendants(root, 'NetworkLink').length) {
    throw new Error('Este ficheiro usa ligações externas. No My Maps, exporta uma cópia KML/KMZ com os dados do mapa.')
  }
  const points = descendants(root, 'Placemark').flatMap(placemarkPoints)
  if (!points.length) throw new Error('O ficheiro não contém marcadores com coordenadas.')
  if (points.length > maxNodes) throw new Error('O ficheiro contém demasiados pontos.')
  return points
}

export async function importGeo(file: File) {
  const root = await readGeoDocument(file)
  const fallback = file.name.replace(/\.[^.]+$/, '')
  const routes: Route[] = []
  if (root.localName === 'gpx') {
    const metadata = localChildren(root, 'metadata')[0]
    const places = localChildren(root, 'wpt').flatMap(node => {
      const point = gps(node)
      return point ? [asPoint(point, content(node, 'name'))] : []
    })
    const tracks = localChildren(root, 'trk')
    const paths = localChildren(root, 'rte')
    for (const node of tracks) {
      const geometry = localChildren(node, 'trkseg').map(segment => localChildren(segment, 'trkpt')
        .map(gps).filter((point): point is Coords => !!point))
      if (geometry.some(segment => segment.length > 1)) {
        routes.push(imported(content(node, 'name'), content(node, 'desc'), geometry, tracks.length === 1 && !paths.length ? places : [], fallback))
      }
    }
    for (const node of paths) {
      const points = localChildren(node, 'rtept').flatMap(point => {
        const coordinate = gps(point)
        return coordinate ? [asPoint(coordinate, content(point, 'name'))] : []
      })
      if (points.length) routes.push(imported(content(node, 'name'), content(node, 'desc'), [], points, fallback))
    }
    if (places.length && !(tracks.length === 1 && !paths.length && routes.length)) {
      routes.push(imported(metadata ? content(metadata, 'name') : '', '', [], places, fallback))
    }
  } else if (root.localName === 'kml') {
    const places: Point[] = []
    for (const mark of descendants(root, 'Placemark')) {
      const name = content(mark, 'name')
      const geometry = placemarkTracks(mark)
      const points = placemarkPoints(mark).map(({ coords }) => asPoint(coords, name))
      if (geometry.some(track => track.length > 1)) routes.push(imported(name, content(mark, 'description'), geometry, points, fallback))
      else places.push(...points)
    }
    const doc = descendants(root, 'Document')[0] ?? root
    if (places.length && routes.length === 1) attachPlaces(routes[0], places)
    else if (places.length) routes.push(imported(content(doc, 'name'), content(doc, 'description'), [], places, fallback))
  }
  if (!routes.length) throw new Error('O ficheiro não contém trajetos ou pontos GPX/KML válidos.')
  const size = routes.reduce((total, route) => total + route.waypoints.length + route.tracks.flat().length, 0)
  if (routes.length > 300 || size > maxNodes) throw new Error('O ficheiro contém demasiados trajetos ou coordenadas.')
  return routes
}

function orderedPoints(route: Route) {
  return [route.origin, ...route.waypoints, route.destination].filter(point => point.coords)
}

export function exportRoute(route: Route, extension: 'gpx' | 'kml') {
  const points = orderedPoints(route)
  const tracks = route.tracks.filter(track => track.length > 1)
  if (!tracks.length && points.length < 2) throw new Error('Adiciona pelo menos duas coordenadas próprias ou importa um traçado.')
  const name = xml(route.name)
  const desc = xml(route.description)
  if (extension === 'gpx') {
    const location = (tag: string, coords: Coords, label = '') =>
      `<${tag} lat="${coords.lat}" lon="${coords.lng}">${label ? '<name>' + xml(label) + '</name>' : ''}</${tag}>`
    const data = tracks.length
      ? points.map(point => location('wpt', point.coords!, point.label)).join('') +
        `<trk><name>${name}</name><desc>${desc}</desc>${tracks.map(track =>
          '<trkseg>' + track.map(point => location('trkpt', point)).join('') + '</trkseg>').join('')}</trk>`
      : `<rte><name>${name}</name><desc>${desc}</desc>${points.map(point => location('rtept', point.coords!, point.label)).join('')}</rte>`
    return `<?xml version="1.0" encoding="UTF-8"?><gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="Rotas NL">${data}</gpx>`
  }
  const pair = (point: Coords) => `${point.lng},${point.lat}`
  const markers = points.map(point => `<Placemark><name>${xml(point.label)}</name><Point><coordinates>${pair(point.coords!)}</coordinates></Point></Placemark>`).join('')
  const lines = tracks.map(track => '<LineString><coordinates>' + track.map(pair).join(' ') + '</coordinates></LineString>').join('')
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name><description>${desc}</description>${lines ? '<Placemark><name>' + name + '</name><MultiGeometry>' + lines + '</MultiGeometry></Placemark>' : ''}${markers}</Document></kml>`
}

export function csvCell(value: string | number) {
  const text = String(value)
  return '"' + (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

export function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name.replace(/[\\/:*?"<>|]/g, '_')
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

const object = (data: unknown): data is Record<string, unknown> => !!data && typeof data === 'object' && !Array.isArray(data)
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const maybeDate = (value: unknown) => value === '' || date(value)
const stamp = (value: unknown) => typeof value === 'string' && date(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
const id = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
const optionalId = (value: unknown) => value === '' || id(value)
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const optionalNumber = (value: unknown) => value === undefined || number(value)
const stringFields = (value: Record<string, unknown>, fields: string[]) => fields.every(field =>
  typeof value[field] === 'string' && value[field].length <= 16000)
const photo = (value: unknown) => value === '' || (typeof value === 'string' && value.length <= 1300000 && /^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(value))
const coords = (value: unknown) => object(value) && typeof value.lat === 'number' && typeof value.lng === 'number' && !!geo(value.lat, value.lng)
const point = (value: unknown): value is Point => object(value) && id(value.id) && stringFields(value, ['label']) &&
  optionalNumber(value.km) && optionalNumber(value.min) && (value.coords === undefined || coords(value.coords))
const entity = (value: unknown): value is Record<string, unknown> => object(value) && id(value.id) &&
  stamp(value.createdAt) && stamp(value.updatedAt) &&
  (value.deleted === undefined || typeof value.deleted === 'boolean') &&
  (value.archived === undefined || typeof value.archived === 'boolean')
const named = (value: Record<string, unknown>) => typeof value.name === 'string' && !!value.name.trim() && value.name.length <= 180

export async function readBackup(file: File): Promise<{ library: Library; openrouteserviceKey?: string }> {
  if (file.size > 120 * 1024 * 1024) throw new Error('A cópia de segurança excede 120 MB.')
  let data: unknown
  try { data = JSON.parse(await file.text()) } catch { throw new Error('A cópia de segurança não contém JSON válido.') }
  if (!object(data) || data.app !== 'Rotas NL' || data.version !== 1 || !object(data.library)) {
    throw new Error('O ficheiro não corresponde a uma cópia de segurança Rotas NL.')
  }
  const { openrouteserviceKey } = data
  if (openrouteserviceKey !== undefined && !validOpenRouteKey(openrouteserviceKey)) {
    throw new Error('A cópia contém uma chave do openrouteservice inválida.')
  }
  const library = data.library
  const unique = (items: unknown[]): items is Record<string, unknown>[] =>
    items.every(entity) && new Set(items.map(item => (item as Record<string, unknown>).id)).size === items.length
  for (const kind of ['routes', 'trips', 'categories', 'user_settings']) {
    if (!Array.isArray(library[kind]) || !unique(library[kind])) throw new Error('A cópia contém registos inválidos ou repetidos.')
  }
  const savedPoints = library.saved_points === undefined ? [] : library.saved_points
  if (!Array.isArray(savedPoints) || !unique(savedPoints) ||
      !savedPoints.every(point => typeof point.name === 'string' && point.name.length <= 180 && coords(point.coords) &&
        (point.notes === undefined || (typeof point.notes === 'string' && point.notes.length <= savedPointNotesLimit)) &&
        (point.color === undefined || (typeof point.color === 'string' && Object.hasOwn(visitColors, point.color))) &&
        (point.tripIds === undefined || (Array.isArray(point.tripIds) && point.tripIds.every(id))) &&
        (point.folderId === undefined || id(point.folderId)))) {
    throw new Error('A cópia contém pontos guardados inválidos ou repetidos.')
  }
  const folders = library.point_folders === undefined ? [] : library.point_folders
  if (!Array.isArray(folders) || !unique(folders) || !folders.every(named)) {
    throw new Error('A cópia contém pastas de pontos inválidas ou repetidas.')
  }
  const typed = library as unknown as Library
  const validRoutes = typed.routes.every(route => named(route) &&
    stringFields(route, ['description', 'originalUrl', 'notes', 'stage']) &&
    (!route.originalUrl || !!googleLink(route.originalUrl)) && ['manual', 'link', 'file'].includes(route.source) &&
    point(route.origin) && point(route.destination) && Array.isArray(route.waypoints) && route.waypoints.length <= maxNodes &&
    route.waypoints.every(point) && new Set([route.origin, ...route.waypoints, route.destination].map(point => point.id)).size === route.waypoints.length + 2 &&
    Array.isArray(route.tracks) && route.tracks.every(track => Array.isArray(track) && track.every(coords)) &&
    route.tracks.reduce((size, track) => size + track.length, 0) <= maxNodes &&
    (route.openRoute === undefined || (object(route.openRoute) &&
      typeof route.openRoute.fingerprint === 'string' && route.openRoute.fingerprint.length <= 4096 &&
      number(route.openRoute.distance) && number(route.openRoute.duration) &&
      Array.isArray(route.openRoute.path) && route.openRoute.path.length >= 2 &&
      route.openRoute.path.length <= openRoutePathLimit && route.openRoute.path.every(coords) &&
      Array.isArray(route.openRoute.legs) && route.openRoute.legs.length <= 49 &&
      route.openRoute.legs.every(leg => object(leg) && number(leg.distance) && number(leg.duration)))) &&
    [route.distance, route.duration, route.stops].every(optionalNumber) &&
    maybeDate(route.planned) && maybeDate(route.completed) && (route.lastOpened === undefined || stamp(route.lastOpened)) &&
    photo(route.cover) && optionalId(route.categoryId) && optionalId(route.tripId) && Number.isSafeInteger(route.position) &&
    statuses.includes(route.status) && Object.hasOwn(modes, route.mode) &&
    [route.favorite, route.tolls, route.highways, route.ferries, route.scenic].every(value => typeof value === 'boolean'))
  const validTrips = typed.trips.every(trip => named(trip) && stringFields(trip, ['description', 'destination', 'notes']) &&
    maybeDate(trip.start) && maybeDate(trip.end) && (!trip.start || !trip.end || trip.start <= trip.end) &&
    photo(trip.cover) && statuses.includes(trip.status))
  const validCategories = typed.categories.every(category => named(category) &&
    /^#[0-9a-f]{6}$/i.test(category.color) && categoryIcons.includes(category.icon))
  const validSettings = typed.user_settings.every(settings =>
    ['system', 'light', 'dark'].includes(settings.theme) && ['cards', 'list'].includes(settings.layout) && typeof settings.mapsEnabled === 'boolean')
  if (!validRoutes || !validTrips || !validCategories || !validSettings) throw new Error('A cópia contém dados que não foi possível validar.')
  return { library: { ...typed, saved_points: savedPoints as unknown as SavedPoint[], point_folders: folders as unknown as PointFolder[] }, openrouteserviceKey }
}

export async function readPhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.type) || file.size > maxFile) {
    throw new Error('Escolhe uma fotografia JPEG, PNG, WebP ou HEIC até 25 MB.')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, 1100 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8)
  } catch { throw new Error('O navegador não conseguiu abrir esta fotografia.') }
  finally { URL.revokeObjectURL(url) }
}

export function exportCsv(routes: Route[], library: Library) {
  const header = ['Nome', 'Partida', 'Destino', 'Pontos', 'Distância (km)', 'Duração (min)', 'Categoria', 'Viagem', 'Estado', 'Data prevista', 'Data de realização', 'Link original', 'Notas']
  return '\uFEFF' + [header, ...routes.map(route => [
    route.name, route.origin.label, route.destination.label, route.waypoints.map(point => point.label).join(' | '),
    route.distance ?? '', route.duration ?? '', library.categories.find(item => item.id === route.categoryId)?.name ?? '',
    library.trips.find(item => item.id === route.tripId)?.name ?? '', route.status, route.planned, route.completed, route.originalUrl, route.notes,
  ])].map(row => row.map(csvCell).join(';')).join('\r\n')
}
