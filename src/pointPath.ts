import type { Coords } from './model.ts'

export function distanceBetween(a: Coords, b: Coords) {
  const radians = Math.PI / 180
  const chord = Math.sin((b.lat - a.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((b.lng - a.lng) * radians / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, chord)))
}

const exactPointLimit = 12

// For each possible subset, keep the cheapest path to each of its endpoints.
// The first point stays fixed, and a chosen destination can only be visited last.
function shortestOrder(count: number, distance: (a: number, b: number) => number, fixedEnd: boolean) {
  const complete = (1 << count) - 1
  const costs = new Float64Array((complete + 1) * count).fill(Infinity)
  const previous = new Int8Array(costs.length).fill(-1)
  const distances = Array.from({ length: count }, (_, a) => Array.from({ length: count }, (_, b) => distance(a, b)))
  costs[count] = 0
  for (let mask = 1; mask < complete; mask += 2) {
    for (let end = 0; end < count; end++) {
      const current = costs[mask * count + end]
      if (!Number.isFinite(current)) continue
      for (let next = 1; next < count; next++) {
        const bit = 1 << next
        if (mask & bit) continue
        const nextMask = mask | bit
        if (fixedEnd && next === count - 1 && nextMask !== complete) continue
        const index = nextMask * count + next
        const candidate = current + distances[end][next]
        if (candidate < costs[index]) {
          costs[index] = candidate
          previous[index] = end
        }
      }
    }
  }
  let end = fixedEnd ? count - 1 : 1
  if (!fixedEnd) {
    for (let index = 2; index < count; index++) {
      if (costs[complete * count + index] < costs[complete * count + end]) end = index
    }
  }
  if (!Number.isFinite(costs[complete * count + end])) return
  const reverse = [end]
  for (let mask = complete; end !== 0;) {
    const predecessor = previous[mask * count + end]
    mask ^= 1 << end
    reverse.push(predecessor)
    end = predecessor
  }
  return reverse.reverse()
}

function nearbyOrder(count: number, distance: (a: number, b: number) => number, fixedEnd: boolean) {
  const order = Array.from({ length: count }, (_, index) => index)
  const end = fixedEnd ? count - 1 : count
  for (let index = 1; index < end - 1; index++) {
    const from = order[index - 1]
    let nearest = index
    let shortest = distance(from, order[index])
    for (let next = index + 1; next < end; next++) {
      const candidate = distance(from, order[next])
      if (candidate < shortest) {
        shortest = candidate
        nearest = next
      }
    }
    const original = order[index]
    order[index] = order[nearest]
    order[nearest] = original
  }
  return order
}

export function shortestPointPath<T extends { coords: Coords }>(points: T[], roadDistances?: number[][],
  { start = 0, end }: { start?: number; end?: number } = {}) {
  if (points.length < 2 || !points[start] || (end !== undefined && (!points[end] || end === start))) return
  const indices = [start, ...points.flatMap((_, index) => index === start || index === end ? [] : [index])]
  if (end !== undefined) indices.push(end)
  const distanceBetweenIndices = (a: number, b: number) => roadDistances ?
    roadDistances[indices[a]][indices[b]] : distanceBetween(points[indices[a]].coords, points[indices[b]].coords)
  const exact = points.length <= exactPointLimit
  const fixedEnd = end !== undefined
  const order = exact ? shortestOrder(points.length, distanceBetweenIndices, fixedEnd) :
    nearbyOrder(points.length, distanceBetweenIndices, fixedEnd)
  if (!order) return
  const pathDistance = (order: number[]) => order.slice(1).reduce((total, next, index) =>
    total + distanceBetweenIndices(order[index], next), 0)
  const distance = pathDistance(order)
  if (!exact) {
    const original = points.map((_, index) => index)
    const originalDistance = pathDistance(original)
    if (originalDistance < distance) return { points: indices.map(index => points[index]), distance: originalDistance, exact }
  }
  if (!Number.isFinite(distance)) return
  return { points: order.map(index => points[indices[index]]), distance, exact }
}
