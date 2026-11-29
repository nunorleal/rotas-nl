import type { IncomingMessage, ServerResponse } from 'node:http'

export function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
export async function input(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== 'POST') { json(res, 405, { error: 'Método indisponível.' }); return }
  try {
    const raw = req.body
    const chunks: Buffer[] = []
    let size = 0
    if (raw === undefined) {
      for await (const chunk of req) {
        const buffer = Buffer.from(chunk)
        size += buffer.length
        if (size > 20000) throw new Error()
        chunks.push(buffer)
      }
    }
    const serialized = raw === undefined ? Buffer.concat(chunks).toString() : typeof raw === 'string' ? raw : JSON.stringify(raw)
    if (Buffer.byteLength(serialized) > 20000) throw new Error()
    const payload: unknown = JSON.parse(serialized)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error()
    return payload as Record<string, unknown>
  } catch {
    json(res, 400, { error: 'Pedido inválido.' })
  }
}
