// The floor plan as a finished drawing (SVG): rooms coloured by floor, walls, doors and windows,
// furniture with names, room names placed in clear space, and a scale bar. Used by View mode.
// Pure: no DOM, so it can be tested and reused (for example by the in-chat view).
import { planDrawing, type Prim } from './drawing'
import { drawnAsSymbol, fixtureSymbol, planOutline, isHung } from './fixtures'
import { footprint, labelPoint, pointInPolygon, roomArea, roomAreaText } from './geometry'
import { MARK_COLOR } from './marks'
import { stairSteps } from './stairs'
import type { Project, Vec2 } from './types'

const FLOOR: Record<string, string> = {
  marble: '#f1ebe1', parquet: '#ead3b4', wood: '#ead3b4', tile: '#e6e6e2', carpet: '#e4dfe8',
  concrete: '#e3e2de', deck: '#d9c6b0', herringbone: '#ead3b4', chevron: '#ead3b4',
  'large-tile': '#e6e6e2', 'hex-tile': '#e6e6e2', checker: '#e6e6e2', mosaic: '#dde8e8', terrazzo: '#ece9e2', brick: '#e6cdc2', stone: '#dedad2', grass: '#d5e2c4', plain: '#f2f0ea',
}
const ACCENT = '#2f5d50'
const NO_LABEL = new Set(['dining-chair', 'nightstand', 'ottoman', 'high-chair', 'plant', 'floor-lamp', 'tree', 'bush', 'hedge', 'fence', 'flower-bed'])

const n = (v: number) => (Math.round(v * 1000) / 1000).toString()
const pts = (ps: Vec2[]) => ps.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')
export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const segDist = (q: Vec2, a: Vec2, b: Vec2) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
  const t = L2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0
  return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy)
}
const polyDist = (q: Vec2, poly: Vec2[]) => Math.min(...poly.map((a, i) => segDist(q, a, poly[(i + 1) % poly.length])))

/** The point in a room farthest from its walls and its furniture that still fits a w x h label. */
export function clearSpot(poly: Vec2[], w: number, h: number, pieces: Vec2[][]): Vec2 {
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1])
  const natural = labelPoint(poly)
  let best = natural, bestScore = -Infinity
  const step = Math.max(0.1, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 40)
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
      const corners: Vec2[] = [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2], [x, y]]
      if (!corners.every((c) => pointInPolygon(c, poly))) continue
      if (pieces.some((fp) => corners.some((c) => pointInPolygon(c, fp)) || fp.some((c) => c[0] > x - w / 2 && c[0] < x + w / 2 && c[1] > y - h / 2 && c[1] < y + h / 2))) continue
      const near = Math.min(polyDist([x, y], poly), ...pieces.map((fp) => polyDist([x, y], fp)))
      const score = Math.min(near, 0.6) - Math.hypot(x - natural[0], y - natural[1]) * 0.05
      if (score > bestScore) { bestScore = score; best = [x, y] }
    }
  }
  return best
}

export interface PlanSvg { svg: string; width: number; height: number }

/** Draws the plan at 100 px per metre. Groups `#furniture`, `#room-labels` and `#marks` can be hidden by the viewer. */
export function planSvg(p: Project): PlanSvg {
  const d = planDrawing({ ...p, furniture: [] }, { furniture: false, marks: 'text' })
  const pad = 0.9
  const minX = d.min[0] - pad, minY = d.min[1] - pad
  const W = d.max[0] - d.min[0] + pad * 2, H = d.max[1] - d.min[1] + pad * 2 + 0.4
  const out: string[] = []
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(minX)} ${n(minY)} ${n(W)} ${n(H)}" width="${Math.round(W * 100)}" height="${Math.round(H * 100)}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif">`)
  out.push(`<rect x="${n(minX)}" y="${n(minY)}" width="${n(W)}" height="${n(H)}" fill="#ffffff"/>`)

  out.push('<g id="rooms">')
  for (const r of p.rooms) if (r.polygon.length >= 3) out.push(`<polygon points="${pts(r.polygon)}" fill="${FLOOR[r.floor] ?? FLOOR.plain}" stroke="#ddd6ca" stroke-width="0.02"/>`)
  out.push('</g>')

  const prim = (q: Prim) => {
    if (q.layer === 'stairs') {
      if (q.t === 'poly') return `<polygon points="${pts(q.pts)}" fill="#ffffff" stroke="#8a847a" stroke-width="0.015"/>`
      if (q.t === 'line') return `<line x1="${n(q.a[0])}" y1="${n(q.a[1])}" x2="${n(q.b[0])}" y2="${n(q.b[1])}" stroke="#4a463f" stroke-width="0.02"/>`
      return q.t === 'text' ? `<text x="${n(q.at[0])}" y="${n(q.at[1])}" font-size="${n(q.size)}" font-weight="600" fill="#4a463f" text-anchor="middle" dominant-baseline="central">${q.text}</text>` : ''
    }
    if (q.t === 'poly') return `<polygon points="${pts(q.pts)}" ${q.layer === 'walls' ? 'fill="#2b2b2b"' : 'fill="#ffffff" stroke="#4c7f9b" stroke-width="0.025"'}/>`
    if (q.t === 'line') return `<line x1="${n(q.a[0])}" y1="${n(q.a[1])}" x2="${n(q.b[0])}" y2="${n(q.b[1])}" stroke="${q.layer === 'windows' ? '#4c7f9b' : '#3a3a3a'}" stroke-width="0.025"/>`
    if (q.t === 'arc') {
      const v1 = [q.from[0] - q.c[0], q.from[1] - q.c[1]], v2 = [q.to[0] - q.c[0], q.to[1] - q.c[1]]
      const sweep = v1[0] * v2[1] - v1[1] * v2[0] > 0 ? 1 : 0
      return `<path d="M ${n(q.from[0])} ${n(q.from[1])} A ${n(q.r)} ${n(q.r)} 0 0 ${sweep} ${n(q.to[0])} ${n(q.to[1])}" fill="none" stroke="#6b665e" stroke-width="0.018" stroke-dasharray="0.07 0.05"/>`
    }
    return ''
  }
  out.push('<g id="walls">')
  for (const layer of ['stairs', 'walls', 'windows', 'doors']) for (const q of d.prims) if (q.layer === layer) out.push(prim(q))
  out.push('</g>')

  // Furniture: rugs first, then the rest; names on pieces big enough to hold them.
  const order = [...p.furniture].sort((a, b) => (a.kind === 'rug' ? -1 : 0) - (b.kind === 'rug' ? -1 : 0) || (a.elevation ?? 0) - (b.elevation ?? 0))
  out.push('<g id="furniture">')
  for (const f of order) {
    const fp = planOutline(f)
    if (f.kind === 'rug') out.push(`<polygon points="${pts(fp)}" fill="rgba(47,93,80,0.05)" stroke="${ACCENT}" stroke-width="0.018" stroke-dasharray="0.08 0.05"/>`)
    // Cabinets on the wall hang over the counter, so only their outline is drawn, dashed as on an architect's plan.
    else if (isHung(f.kind)) out.push(`<polygon points="${pts(fp)}" fill="none" stroke="${ACCENT}" stroke-width="0.018" stroke-dasharray="0.08 0.05"/>`)
    else out.push(`<polygon points="${pts(fp)}" fill="${(f.elevation ?? 0) > 0 ? 'rgba(18,18,20,0.75)' : 'rgba(255,255,255,0.85)'}" stroke="${ACCENT}" stroke-width="0.025" stroke-linejoin="round"/>`)
    for (const s of fixtureSymbol(f)) out.push(`<${s.closed ? 'polygon' : 'polyline'} points="${pts(s.pts)}" fill="none" stroke="${ACCENT}" stroke-width="0.015"/>`)
  }
  for (const f of order) {
    if ((f.elevation ?? 0) > 0 || NO_LABEL.has(f.kind) || drawnAsSymbol(f.kind)) continue
    const fp = footprint(f)
    const bw = Math.max(...fp.map((q) => q[0])) - Math.min(...fp.map((q) => q[0]))
    const bh = Math.max(...fp.map((q) => q[1])) - Math.min(...fp.map((q) => q[1]))
    const upright = bh > bw * 1.4 && f.kind !== 'rug'
    const along = upright ? bh : bw, across = upright ? bw : bh
    const size = Math.min(0.13, (along * 0.82) / (f.name.length * 0.58), across * 0.45)
    if (size < 0.06) continue
    const at: Vec2 = f.kind === 'rug' ? [f.x + (fp[0][0] - f.x) * 0.62, f.y + (fp[0][1] - f.y) * 0.72] : [f.x, f.y]
    const rot = upright ? ` transform="rotate(-90 ${n(at[0])} ${n(at[1])})"` : ''
    out.push(`<text x="${n(at[0])}" y="${n(at[1])}" font-size="${n(size)}" font-weight="600" fill="${ACCENT}" text-anchor="middle" dominant-baseline="central"${rot}>${escapeXml(f.name)}</text>`)
  }
  out.push('</g>')

  // Room names and areas, in the clearest spot of each room.
  const pieces = p.furniture.filter((f) => f.kind !== 'rug' && !(f.elevation ?? 0)).map((f) => footprint(f)).concat((p.stairs ?? []).flatMap(stairSteps))
  out.push('<g id="room-labels">')
  const halo = 'stroke="#ffffff" stroke-width="0.07" stroke-linejoin="round" paint-order="stroke"'
  for (const r of p.rooms) {
    if (r.polygon.length < 3) continue
    const area = roomArea(r)
    const size = area >= 8 ? 0.24 : area >= 3 ? 0.16 : 0.12
    const w = Math.max(r.name.length * size * 0.58, 4 * size), h = size * 2.3
    const [x, y] = clearSpot(r.polygon, w, h, pieces)
    out.push(`<text x="${n(x)}" y="${n(y - size * 0.55)}" font-size="${n(size)}" font-weight="700" fill="#1f1d1a" text-anchor="middle" dominant-baseline="central" ${halo}>${escapeXml(r.name)}</text>`)
    out.push(`<text x="${n(x)}" y="${n(y + size * 0.65)}" font-size="${n(size * 0.75)}" fill="#6b665e" text-anchor="middle" dominant-baseline="central" ${halo}>${roomAreaText(r)} m²</text>`)
  }
  out.push('</g>')

  if (p.marks?.length) {
    out.push('<g id="marks">')
    for (const q of d.prims) {
      if (q.layer !== 'marks') continue
      if (q.t === 'poly') out.push(`<${q.closed ? 'polygon' : 'polyline'} points="${pts(q.pts)}" fill="${q.closed ? '#ffffff' : 'none'}" stroke="${MARK_COLOR}" stroke-width="0.018" stroke-linecap="round"/>`)
      else if (q.t === 'text') out.push(`<text x="${n(q.at[0])}" y="${n(q.at[1])}" font-size="${n(q.size)}" font-weight="600" fill="${MARK_COLOR}" text-anchor="middle" dominant-baseline="central" ${halo}>${escapeXml(q.text)}</text>`)
    }
    out.push('</g>')
  }

  // Scale bar: 5 m, or less on a small plan.
  const bar = Math.max(1, Math.min(5, Math.floor((d.max[0] - d.min[0]) / 3)))
  const sx = d.min[0], sy = d.max[1] + 0.55
  out.push(`<g id="scale" fill="#1f1d1a"><rect x="${n(sx)}" y="${n(sy)}" width="${bar}" height="0.05"/>`)
  for (let i = 0; i <= bar; i++) out.push(`<rect x="${n(sx + i - 0.012)}" y="${n(sy - 0.1)}" width="0.024" height="0.15"/>`)
  out.push(`<text x="${n(sx + bar + 0.2)}" y="${n(sy + 0.03)}" font-size="0.2" dominant-baseline="central">${bar} m</text></g>`)
  out.push('</svg>')
  return { svg: out.join(''), width: Math.round(W * 100), height: Math.round(H * 100) }
}
