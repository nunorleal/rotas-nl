import type { Coords } from './model.ts'

export function emailAccessCredentials(input: string, projectUrl: string) {
  try {
    const endpoint = new URL(projectUrl.replace(/\/+$/, '') + '/auth/v1/verify')
    const link = new URL(input.trim())
    if (link.origin !== endpoint.origin || link.pathname !== endpoint.pathname || link.username || link.password) return
    const type = link.searchParams.get('type')
    if (type !== 'magiclink' && type !== 'signup' && type !== 'email') return
    const token = link.searchParams.get('token') ?? link.searchParams.get('token_hash')
    if (token && /^[A-Za-z0-9_-]{20,256}$/.test(token)) return { token_hash: token, type }
  } catch { return }
}

const shortHosts = new Set(['maps.app.goo.gl', 'goo.gl'])
const googleHosts = new Set([
  'google.com', 'www.google.com', 'maps.google.com',
  'google.pt', 'www.google.pt', 'maps.google.pt',
  'google.es', 'www.google.es', 'google.fr', 'www.google.fr',
  'google.de', 'www.google.de', 'google.co.uk', 'www.google.co.uk',
  'google.it', 'www.google.it', 'google.com.br', 'www.google.com.br',
  'google.ca', 'www.google.ca', 'google.com.au', 'www.google.com.au',
  'google.co.jp', 'www.google.co.jp',
])

export function googleLink(input: string) {
  try {
    if (input.length > 16000 || /[\s\\]/u.test(input)) return null
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    if (url.hostname === 'maps.app.goo.gl' && /^\/[a-z0-9_-]+\/?$/i.test(url.pathname)) return url
    if (url.hostname === 'goo.gl' && /^\/maps\/[a-z0-9_-]+\/?$/i.test(url.pathname)) return url
    if (googleHosts.has(url.hostname) && (/^\/maps(?:\/|$)/.test(url.pathname) ||
        (url.hostname.startsWith('maps.') && url.pathname === '/'))) return url
    return null
  } catch {
    return null
  }
}

export function isShortLink(url: URL) {
  return shortHosts.has(url.hostname)
}

export function myMapsExportUrl(input: string) {
  const url = googleLink(input.trim())
  if (!url || !/^\/maps\/d\/(?:u\/\d+\/)?(?:edit|viewer|embed|kml)\/?$/.test(url.pathname)) return
  const ids = url.searchParams.getAll('mid')
  if (ids.length !== 1 || !/^[\w-]{10,160}$/.test(ids[0])) return
  return 'https://www.google.com/maps/d/kml?' + new URLSearchParams({ mid: ids[0], forcekml: '1' })
}

type Directions = { origin: string; destination: string; waypoints: string[]; coordinates?: (Coords | undefined)[] }

function embeddedCoordinates(data: string, pointCount: number) {
  const tokens = data.split('!').slice(1)
  // Shared links may put map settings groups before the directions group.
  let group = 0
  while (group < tokens.length && !/^4m\d+$/.test(tokens[group])) {
    const metadata = /^\d+m(\d+)$/.exec(tokens[group])
    if (!metadata) return
    group += 1 + Number(metadata[1])
  }
  if (!/^4m\d+$/.test(tokens[group]) || !/^4m\d+$/.test(tokens[group + 1])) return
  const routeEnd = group + 2 + Number(tokens[group + 1].slice(2))
  if (routeEnd > tokens.length || routeEnd > group + 1 + Number(tokens[group].slice(2))) return
  const points: (Coords | undefined)[] = []
  // Each leading 1m group describes one stop. Only use a complete, ordered set of groups.
  for (let index = group + 2; index < routeEnd && /^1m\d+$/.test(tokens[index]);) {
    const length = Number(tokens[index].slice(2))
    const next = index + length + 1
    if (next > routeEnd) return
    const entry = tokens.slice(index + 1, next).join('!')
    const match = /^1m1!1s[^!]+!2m2!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)$/.exec(entry)
    const lat = Number(match?.[2]), lng = Number(match?.[1])
    points.push(Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined)
    index = next
  }
  if (points.length === pointCount && points.some(Boolean)) return points
}

export function parseDirections(url: URL): Directions {
  const params = url.searchParams
  const decode = (part: string) => {
    try { return decodeURIComponent(part.replaceAll('+', ' ')).trim() }
    catch { return '' }
  }
  const path = url.pathname.split('/')
  if (path[1] === 'maps' && path[2] === 'dir' && path.length > 4) {
    const segments = path.slice(3)
    const boundary = segments.findIndex(part => part.startsWith('@') || /^data(?:=|%3d)/i.test(part))
    const points = (boundary === -1 ? segments : segments.slice(0, boundary)).map(decode)
    if (!points.at(-1)) points.pop()
    if (points.length >= 2) {
      const data = params.get('data') ?? decode(segments.find(part => /^data(?:=|%3d)/i.test(part)) ?? '').slice(5)
      const coordinates = points.every(Boolean) ? embeddedCoordinates(data, points.length) : undefined
      return {
        origin: points[0], destination: points.at(-1) ?? '', waypoints: points.slice(1, -1).filter(Boolean),
        ...(coordinates && { coordinates }),
      }
    }
  }
  return {
    origin: (params.get('origin') ?? params.get('saddr') ?? '').trim(),
    destination: (params.get('destination') ?? params.get('daddr') ?? '').trim(),
    waypoints: (params.get('waypoints') ?? '').split('|').map(part => part.trim()).filter(Boolean),
  }
}

export function directionsUrl(origin: string, destination: string, via: string[], mode: string, avoid: string[]) {
  if (!origin || !destination || via.length > 3) return ''
  const params = new URLSearchParams({ api: '1', origin, destination, travelmode: mode })
  if (via.length) params.set('waypoints', via.join('|'))
  if (avoid.length) params.set('avoid', avoid.join(','))
  const url = 'https://www.google.com/maps/dir/?' + params
  return url.length <= 2048 ? url : ''
}

export function pointUrl(point: string) {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: point })
}

export function wazeUrl({ coords, label }: { coords?: { lat: number; lng: number }; label?: string }) {
  const query = label?.trim() ?? ''
  if (!coords && !query) return ''
  const params = new URLSearchParams(coords ? { ll: `${coords.lat},${coords.lng}` } : { q: query })
  params.set('navigate', 'yes')
  return 'https://waze.com/ul?' + params
}
