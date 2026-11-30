/**
 * Projects WGS84 coordinates into the map's fixed world box.
 *
 * A plate-carree projection with a cosine correction for longitude is
 * accurate at Rivertown's scale and keeps the transform invertible, which
 * dragging needs to convert screen deltas back into world units.
 */

import type { Position } from '@/types/network'

// Wider than tall to avoid heavy letterboxing on widescreen containers.
export const WORLD = { width: 1600, height: 900 } as const
const PADDING = 90

export interface Point {
  x: number
  y: number
}

const DEG_TO_RAD = Math.PI / 180

export function projectAll(
  positions: Record<string, Position>,
): Record<string, Point> {
  const entries = Object.entries(positions)
  if (entries.length === 0) return {}

  const meanLat =
    entries.reduce((sum, [, p]) => sum + p.latitude, 0) / entries.length
  const lonScale = Math.cos(meanLat * DEG_TO_RAD)

  // Flatten to planar units first: x east, y north.
  const planar = entries.map(([code, p]) => ({
    code,
    x: p.longitude * lonScale,
    y: p.latitude,
  }))

  const xs = planar.map((item) => item.x)
  const ys = planar.map((item) => item.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)

  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1

  const usableW = WORLD.width - PADDING * 2
  const usableH = WORLD.height - PADDING * 2
  const scaleX = usableW / spanX
  const scaleY = usableH / spanY

  const projected: Record<string, Point> = {}
  for (const item of planar) {
    projected[item.code] = {
      x: PADDING + (item.x - minX) * scaleX,
      // Invert y so north renders upward.
      y: PADDING + (maxY - item.y) * scaleY,
    }
  }
  return relax(spreadFromCenter(projected))
}

/**
 * Pushes every point away from the projected centroid by distance raised to
 * a sub-linear power, so near points spread apart more than already-far
 * ones. Pure function of input positions; preserves bearing and ordering.
 */
function spreadFromCenter(points: Record<string, Point>): Record<string, Point> {
  const entries = Object.entries(points)
  if (entries.length === 0) return points

  const cx = entries.reduce((sum, [, p]) => sum + p.x, 0) / entries.length
  const cy = entries.reduce((sum, [, p]) => sum + p.y, 0) / entries.length

  // Lower exponent = more aggressive spread. 0.48 was tuned to de-cluster
  // the downtown nodes without distorting the outer ring.
  const SPREAD_EXPONENT = 0.48
  const withDistance = entries.map(([code, p]) => {
    const dx = p.x - cx
    const dy = p.y - cy
    const distance = Math.hypot(dx, dy)
    return { code, p, dx, dy, distance }
  })

  const maxDistance = Math.max(...withDistance.map((item) => item.distance), 1)

  const spread: Record<string, Point> = {}
  for (const { code, p, dx, dy, distance } of withDistance) {
    if (distance === 0) {
      spread[code] = p
      continue
    }
    const normalized = distance / maxDistance
    const grown = Math.pow(normalized, SPREAD_EXPONENT) * maxDistance
    const factor = grown / distance
    spread[code] = { x: cx + dx * factor, y: cy + dy * factor }
  }

  return fitToBounds(spread)
}

/**
 * Local de-overlap pass: pushes any pair closer than MIN_SEPARATION apart
 * along the line between them, over fixed iterations/pass count so the same
 * input always settles to the same layout.
 */
function relax(points: Record<string, Point>): Record<string, Point> {
  const MIN_SEPARATION = 190
  const PASSES = 80
  const codes = Object.keys(points).sort()
  const current: Record<string, Point> = {}
  for (const code of codes) current[code] = { ...points[code] }

  for (let pass = 0; pass < PASSES; pass += 1) {
    let moved = false
    for (let i = 0; i < codes.length; i += 1) {
      for (let j = i + 1; j < codes.length; j += 1) {
        const a = current[codes[i]]
        const b = current[codes[j]]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const distance = Math.hypot(dx, dy)
        if (distance >= MIN_SEPARATION) continue
        moved = true
        // Coincident points: nudge deterministically by index rather than
        // dividing by zero.
        const angle = distance > 0 ? Math.atan2(dy, dx) : (i - j) * 0.7
        const push = (MIN_SEPARATION - distance) / 2 + 0.5
        const ux = Math.cos(angle)
        const uy = Math.sin(angle)
        a.x -= ux * push
        a.y -= uy * push
        b.x += ux * push
        b.y += uy * push
      }
    }
    if (!moved) break
  }

  return fitToBounds(current)
}

/**
 * Rescales a point set to fill the padded world box, stretching x and y
 * independently: readability over geographic fidelity, since a single
 * uniform scale would leave the box's longer dimension half-empty.
 */
function fitToBounds(points: Record<string, Point>): Record<string, Point> {
  const entries = Object.entries(points)
  const xs = entries.map(([, p]) => p.x)
  const ys = entries.map(([, p]) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)

  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const usableW = WORLD.width - PADDING * 2
  const usableH = WORLD.height - PADDING * 2
  const scaleX = usableW / spanX
  const scaleY = usableH / spanY

  const result: Record<string, Point> = {}
  for (const [code, p] of entries) {
    result[code] = {
      x: PADDING + (p.x - minX) * scaleX,
      y: PADDING + (p.y - minY) * scaleY,
    }
  }
  return result
}
