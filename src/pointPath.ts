import type { Coords } from './model.ts'

export function distanceBetween(a: Coords, b: Coords) {
  const radians = Math.PI / 180
  const chord = Math.sin((b.lat - a.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((b.lng - a.lng) * radians / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, chord)))
}

const exactPointLimit = 12

// For each possible subset, keep the cheapest path to each of its endpoints.
// The first point stays fixed and the final point is whichever costs least.
function shortestOrder(count: number, distance: (a: number, b: number) => number) {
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
        const index = (mask | bit) * count + next
        const candidate = current + distances[end][next]
        if (candidate < costs[index]) {
          costs[index] = candidate
          previous[index] = end
        }
      }
    }
  }
  let end = 1
  for (let index = 2; index < count; index++) {
    if (costs[complete * count + index] < costs[complete * count + end]) end = index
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

function nearbyOrder(count: number, distance: (a: number, b: number) => number) {
  const order = Array.from({ length: count }, (_, index) => index)
  for (let index = 1; index < order.length - 1; index++) {
    const from = order[index - 1]
    let nearest = index
    let shortest = distance(from, order[index])
    for (let next = index + 1; next < order.length; next++) {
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

export function shortestPointPath<T extends { coords: Coords }>(points: T[], roadDistances?: number[][]) {
  if (points.length < 2) return
  const distanceBetweenIndices = (a: number, b: number) =>
    roadDistances ? roadDistances[a][b] : distanceBetween(points[a].coords, points[b].coords)
  const exact = points.length <= exactPointLimit
  const order = exact ? shortestOrder(points.length, distanceBetweenIndices) : nearbyOrder(points.length, distanceBetweenIndices)
  if (!order) return
  const pathDistance = (order: number[]) => order.slice(1).reduce((total, next, index) =>
    total + distanceBetweenIndices(order[index], next), 0)
  const distance = pathDistance(order)
  if (!exact) {
    const original = points.map((_, index) => index)
    const originalDistance = pathDistance(original)
    if (originalDistance < distance) return { points, distance: originalDistance, exact }
  }
  if (!Number.isFinite(distance)) return
  return { points: order.map(index => points[index]), distance, exact }
}
