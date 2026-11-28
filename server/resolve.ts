import { googleLink, isShortLink } from '../src/links.ts'

export async function resolveLink(input: string, request: typeof fetch = fetch) {
  let url = googleLink(input)
  if (!url) throw new Error('Introduz um link HTTPS válido do Google Maps.')
  for (let step = 0; isShortLink(url); step++) {
    if (step === 5) throw new Error('O link tem demasiados redirecionamentos.')
    const response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(4500) })
    const target = response.headers.get('location')
    await response.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(response.status) || !target) {
      throw new Error('Não foi possível resolver este link.')
    }
    url = googleLink(new URL(target, url).href)
    if (!url) throw new Error('O redirecionamento não pertence ao Google Maps.')
  }
  return url.href
}
