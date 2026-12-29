export type Point = { x: number; y: number }
export type Area = Point & { width: number; height: number }

export function pixels(point: Point, area: Area): Point {
  const axis = (value: number, size: number, origin: number) =>
    origin + Math.round((Math.max(0, Math.min(1000, value)) / 1000) * Math.max(0, size - 1))
  return { x: axis(point.x, area.width, area.x), y: axis(point.y, area.height, area.y) }
}

export function contains(area: Area, point: Point) {
  return (
    point.x >= area.x &&
    point.x < area.x + area.width &&
    point.y >= area.y &&
    point.y < area.y + area.height
  )
}
