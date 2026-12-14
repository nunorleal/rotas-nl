import { directionsUrl, googleLink, isShortLink, parseDirections } from './links.ts'

export const statuses = ['Por planear', 'Planeado', 'Em curso', 'Realizado'] as const
export const modes = { driving: 'Carro', 'two-wheeler': 'Mota', bicycling: 'Bicicleta', walking: 'A pé', transit: 'Transportes públicos' }
export const categoryIcons = ['bike', 'car', 'palm', 'compass', 'briefcase', 'cycle', 'foot', 'pin', 'flag'] as const
export type Status = typeof statuses[number]
export type CategoryIcon = typeof categoryIcons[number]
export type Mode = keyof typeof modes
export type Coords = { lat: number; lng: number }
export type OpenRouteEstimate = {
  fingerprint: string; path: Coords[]; distance: number; duration: number
  legs: { distance: number; duration: number }[]
}
export const openRoutePathLimit = 30000
export type Point = { id: string; label: string; coords?: Coords; km?: number; min?: number }
export type Entity = { id: string; createdAt: string; updatedAt: string; deleted?: boolean; archived?: boolean }

export type Route = Entity & {
  name: string
  description: string
  originalUrl: string
  source: 'manual' | 'link' | 'file'
  origin: Point
  destination: Point
  waypoints: Point[]
  tracks: Coords[][]
  openRoute?: OpenRouteEstimate
  distance?: number
  duration?: number
  stops?: number
  planned: string
  completed: string
  lastOpened?: string
  cover: string
  categoryId: string
  tripId: string
  stage: string
  removedTrip?: { id: string; stage: string }
  removedCategory?: string
  position: number
  notes: string
  favorite: boolean
  status: Status
  mode: Mode
  roadPreference?: 'shortest'
  tolls: boolean
  highways: boolean
  ferries: boolean
  scenic: boolean
}

export type Trip = Entity & {
  name: string; description: string; destination: string; start: string; end: string
  cover: string; notes: string; status: Status
}
export type NavigationPreferences = Pick<Route, 'mode' | 'roadPreference' | 'tolls' | 'highways' | 'ferries'>
export type Category = Entity & { name: string; color: string; icon: CategoryIcon }
export const visitColors = {
  Laranja: '#b9520b', Azul: '#2563a8', Verde: '#237047', Roxo: '#7846a6', Vermelho: '#bb3445', Cinzento: '#515e6b',
} as const
export const savedPointNotesLimit = 12000
export type SavedPoint = Entity & { name: string; coords: Coords; notes?: string; favorite?: boolean; color?: keyof typeof visitColors; tripIds?: string[]; folderId?: string }
export type PointFolder = Entity & { name: string }
export type Settings = Entity & { theme: 'system' | 'light' | 'dark'; layout: 'cards' | 'list'; mapsEnabled: boolean }
export type Entities = { routes: Route; trips: Trip; categories: Category; user_settings: Settings; saved_points: SavedPoint; point_folders: PointFolder }
export type Kind = keyof Entities
export type Library = { [K in Kind]: Entities[K][] }
export const cloudTables = ['trips', 'categories', 'routes', 'user_settings'] as const
export const kinds: Kind[] = [...cloudTables, 'point_folders', 'saved_points']

const defaultId = (n: number) => '78551f20-3382-4e14-8dd4-' + String(n).padStart(12, '0')
const epoch = '2000-01-01T00:00:00.000Z'
const systemEntity = (n: number) => ({ id: defaultId(n), createdAt: epoch, updatedAt: epoch })
export const defaultSettings: Settings = { ...systemEntity(8), theme: 'system', layout: 'cards', mapsEnabled: true }
export const defaultCategories: Category[] = [
  { ...systemEntity(1), name: 'Mota', color: '#14806f', icon: 'bike' },
  { ...systemEntity(2), name: 'Carro', color: '#3268b1', icon: 'car' },
  { ...systemEntity(3), name: 'Férias', color: '#ad6421', icon: 'palm' },
  { ...systemEntity(4), name: 'Passeios', color: '#327440', icon: 'compass' },
  { ...systemEntity(5), name: 'Trabalho', color: '#695aaa', icon: 'briefcase' },
  { ...systemEntity(6), name: 'Bicicleta', color: '#a14d77', icon: 'cycle' },
  { ...systemEntity(7), name: 'Caminhada', color: '#82602a', icon: 'foot' },
]
export const blankLibrary = (): Library => ({ routes: [], trips: [], categories: [], user_settings: [], saved_points: [], point_folders: [] })
export function createEntity(): Entity {
  const now = new Date().toISOString()
  return { id: crypto.randomUUID(), createdAt: now, updatedAt: now }
}
export function newPoint(label = '', coords?: Coords): Point {
  return { id: crypto.randomUUID(), label, coords: coords ?? coordinates(label) }
}
export function newRoute(): Route {
  return {
    ...createEntity(), name: '', description: '', originalUrl: '', source: 'manual',
    origin: newPoint(), destination: newPoint(), waypoints: [], tracks: [],
    planned: '', completed: '', cover: '', categoryId: '', tripId: '', stage: '', position: Date.now(),
    notes: '', favorite: false, status: 'Por planear', mode: 'driving', tolls: false,
    highways: false, ferries: false, scenic: false,
  }
}
export const newTrip = (): Trip => ({
  ...createEntity(), name: '', description: '', destination: '', start: '', end: '', cover: '', notes: '', status: 'Por planear',
})
export function active<T extends Entity>(items: T[]) {
  return items.filter(item => !item.deleted)
}
export function categoriesFor(library: Library) {
  return active([...defaultCategories.filter(item => !library.categories.some(other => other.id === item.id)), ...library.categories])
}
export function coordinates(label: string): Coords | undefined {
  if (!/^[+-]?\d+(?:\.\d+)?\s*,\s*[+-]?\d+(?:\.\d+)?$/.test(label.trim())) return
  const [lat, lng] = label.split(',').map(Number)
  if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
}
export function pointValue(point: Point) {
  return point.coords ? `${point.coords.lat},${point.coords.lng}` : point.label.trim()
}
export function pointName(point: Point) {
  const label = point.label.trim()
  return coordinates(label) ? '' : label.split(',')[0].trim()
}
export function openRouteFingerprint(route: Route) {
  return JSON.stringify([[route.origin, ...route.waypoints, route.destination].map(({ coords }) => coords ? [coords.lat, coords.lng] : null),
    route.mode, route.tolls, route.highways, route.ferries, ...(route.roadPreference ? [route.roadPreference] : [])])
}
export function currentOpenRoute(route: Route) {
  return route.openRoute?.fingerprint === openRouteFingerprint(route) ? route.openRoute : undefined
}
export function clearStaleOpenRoute(route: Route): Route {
  const estimate = route.openRoute
  if (!estimate || currentOpenRoute(route)) return route
  const clearLeg = (point: Point, index: number) => ({
    ...point,
    km: point.km === estimate.legs[index]?.distance ? undefined : point.km,
    min: point.min === estimate.legs[index]?.duration ? undefined : point.min,
  })
  return {
    ...route, openRoute: undefined, origin: clearLeg(route.origin, 0),
    waypoints: route.waypoints.map((point, index) => clearLeg(point, index + 1)),
    distance: route.distance === estimate.distance ? undefined : route.distance,
    duration: route.duration === estimate.duration ? undefined : route.duration,
  }
}
export function withOpenRoute(route: Route, estimate: OpenRouteEstimate, { replaceMetrics = false } = {}): Route {
  if (openRouteFingerprint(route) !== estimate.fingerprint) return route
  const valid = clearStaleOpenRoute(route)
  const useLeg = (point: Point, index: number): Point => ({
    ...point,
    km: replaceMetrics ? estimate.legs[index].distance : point.km ?? estimate.legs[index].distance,
    min: replaceMetrics ? estimate.legs[index].duration : point.min ?? estimate.legs[index].duration,
  })
  return {
    ...valid, openRoute: estimate,
    distance: replaceMetrics ? estimate.distance : valid.distance ?? estimate.distance,
    duration: replaceMetrics ? estimate.duration : valid.duration ?? estimate.duration,
    origin: useLeg(valid.origin, 0),
    waypoints: valid.waypoints.map((point, index) => useLeg(point, index + 1)),
  }
}
export function recoverLinkCoordinates(route: Route): Route {
  const points = [route.origin, ...route.waypoints, route.destination]
  if (points.every(point => point.coords) || route.tracks.length) return route
  const url = googleLink(route.originalUrl)
  if (!url || isShortLink(url)) return route
  const imported = parseDirections(url)
  const labels = [imported.origin, ...imported.waypoints, imported.destination]
  if (!imported.coordinates || labels.length !== points.length ||
      labels.some((label, index) => !label || label !== points[index].label)) return route
  const positioned = points.map((point, index) => {
    const coords = imported.coordinates?.[index]
    return point.coords || !coords ? point : { ...point, coords }
  })
  return { ...route, origin: positioned[0], waypoints: positioned.slice(1, -1), destination: positioned.at(-1)! }
}
export function travelSummary(text: string): { distance: number; duration: number } | undefined {
  const decimal = /(?<![\d.,-])(\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?)\s*km\b/gi
  const time = /(?<![\d.,-])(?:(\d+)\s*h(?:(?:\s*)(\d+)\s*m(?:in)?)?|(\d+)\s*min)\b/gi
  const distances = [...text.matchAll(decimal)]
  const times = [...text.matchAll(time)]
  if (distances.length !== 1 || times.length !== 1) return
  const distance = Number(distances[0][1].replace(/\s/g, '').replace(',', '.'))
  const [, hours, minutes, onlyMinutes] = times[0]
  const duration = Number(hours ?? 0) * 60 + Number(minutes ?? onlyMinutes ?? 0)
  if (Number.isFinite(distance) && Number.isFinite(duration)) return { distance, duration }
}
export function openUrl(route: Route) {
  if (route.originalUrl) return googleLink(route.originalUrl) ? route.originalUrl : ''
  const avoid = [route.tolls && 'tolls', route.highways && 'highways', route.ferries && 'ferries'].filter((value): value is string => !!value)
  return directionsUrl(pointValue(route.origin), pointValue(route.destination), route.waypoints.map(pointValue), route.mode, avoid)
}
export const today = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())
export const metric = (value: number) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(value)
export const km = (value?: number) => value === undefined ? '—' : `${metric(value)} km`
export function duration(value?: number) {
  if (value === undefined) return '—'
  const minutes = Math.round(value)
  return [minutes >= 60 && `${Math.floor(minutes / 60)} h`, (minutes % 60 || minutes < 60) ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')
}
export function formatDate(value: string) {
  return value ? new Intl.DateTimeFormat('pt-PT', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(value.slice(0, 10) + 'T00:00:00Z')) : '—'
}
export function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-PT')
}
export function sum(routes: Route[], field: 'distance' | 'duration' | 'stops') {
  return routes.reduce((total, route) => total + (route[field] ?? 0), 0)
}
export function tripRoutes(routes: Route[], id: string) {
  return routes.filter(route => route.tripId === id).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}
export function totals(routes: Route[]) {
  return {
    planned: sum(routes.filter(route => route.status !== 'Por planear' || route.planned), 'distance'),
    completed: sum(routes.filter(route => route.status === 'Realizado'), 'distance'),
    time: sum(routes, 'duration'),
  }
}
export function duplicateRoute(route: Route): Route {
  const { removedTrip, removedCategory, archived, ...source } = route
  return {
    ...source, ...createEntity(), name: `${route.name} (cópia)`, position: Date.now(),
    completed: '', lastOpened: undefined, status: 'Por planear',
    origin: { ...route.origin, id: crypto.randomUUID() },
    destination: { ...route.destination, id: crypto.randomUUID() },
    waypoints: route.waypoints.map(point => ({ ...point, id: crypto.randomUUID() })),
  }
}
