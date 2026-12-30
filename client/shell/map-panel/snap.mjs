// Heights are measured up from the bottom of the container. Positive velocity opens the sheet.
export const stops = Object.freeze(['peek', 'half', 'full'])

export function heightsFor(container, header) {
  const full = Math.max(0, container - 16)
  const peek = Math.min(full, header)
  const half = Math.max(peek, Math.min(full, Math.round(container / 2)))
  return {peek, half, full}
}

export function releaseAt(height, velocity, heights) {
  if (velocity > 900) return stops.find(stop => heights[stop] > height) ?? 'full'
  if (velocity < -900) return stops.findLast(stop => heights[stop] < height) ?? 'peek'
  const projected = height + velocity * 0.12
  return stops.reduce((best, stop) =>
    Math.abs(heights[stop] - projected) < Math.abs(heights[best] - projected) ? stop : best)
}
