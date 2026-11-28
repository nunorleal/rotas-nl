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

export function parseDirections(url: URL) {
  const params = url.searchParams
  const decode = (part: string) => {
    try { return decodeURIComponent(part.replaceAll('+', ' ')).trim() }
    catch { return '' }
  }
  const path = url.pathname.split('/')
  if (path[1] === 'maps' && path[2] === 'dir' && path.length > 4) {
    const points = path.slice(3).filter((_, index, parts) =>
      !parts.slice(0, index + 1).some(part => part.startsWith('@') || part.startsWith('data='))).map(decode)
    if (!points.at(-1)) points.pop()
    if (points.length >= 2) {
      return { origin: points[0], destination: points.at(-1) ?? '', waypoints: points.slice(1, -1).filter(Boolean) }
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
