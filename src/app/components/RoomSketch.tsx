import { fixtureSymbol, isHung } from '../../core/fixtures'
import { memo } from 'react'
import { doorSwingZone, footprint, openingSpan, wallFootprint } from '../../core/geometry'
import { stairSteps } from '../../core/stairs'
import type { FurnitureItem, Project, Room, Vec2 } from '../../core/types'

const pts = (poly: Vec2[]) => poly.map((p) => `${p[0]},${p[1]}`).join(' ')

/** One room seen from above, with furniture in it. */
export const RoomSketch = memo(function RoomSketch({ home, room, items, pipe, onPick }: { home: Pick<Project, 'walls' | 'openings' | 'stairs'>; room: Room; items: FurnitureItem[]; /** Where the water comes out of the wall. */ pipe?: Vec2; onPick?: (at: Vec2) => void }) {
  const xs = room.polygon.map((q) => q[0]), ys = room.polygon.map((q) => q[1])
  const x0 = Math.min(...xs) - 0.2, y0 = Math.min(...ys) - 0.2, w = Math.max(...xs) + 0.2 - x0, h = Math.max(...ys) + 0.2 - y0
  const lw = Math.max(w, h) / 260
  return (
    <svg viewBox={`${x0} ${y0} ${w} ${h}`} className={`h-full w-full ${onPick ? 'cursor-crosshair' : ''}`} role="img" aria-label={`Plan of ${room.name}`}
      onClick={onPick && ((e) => { const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse()); onPick([q.x, q.y]) })}>
      <polygon points={pts(room.polygon)} fill={room.floorColor} fillOpacity={0.28} />
      {home.stairs?.flatMap(stairSteps).map((q, i) => <polygon key={i} points={pts(q)} fill="#fff" stroke="#6b665e" strokeWidth={lw} />)}
      {home.walls.map((wl) => <polygon key={wl.id} points={pts(wallFootprint(wl))} fill="#2b2b2b" />)}
      {home.openings.map((o) => {
        const wl = home.walls.find((x) => x.id === o.wallId)
        if (!wl) return null
        const swing = doorSwingZone(wl, o)
        return (
          <g key={o.id}>
            <polygon points={pts(wallFootprint(wl, ...openingSpan(wl, o)))} fill={o.kind === 'window' ? '#cfe3ea' : '#fff'} stroke="#8a847a" strokeWidth={lw} />
            {swing && <polygon points={pts(swing)} fill="none" stroke="#8a847a" strokeWidth={lw} strokeDasharray={`${4 * lw} ${3 * lw}`} />}
          </g>
        )
      })}
      {items.map((f) => {
        const [bl, br, fr, fl] = footprint(f)
        const mix = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        // Pillows on a bed and the back of a seat show which way they face.
        const mark = f.kind === 'bed' ? 0.22 : ['sofa', 'armchair', 'dining-chair', 'office-chair'].includes(f.kind) ? 0.25 : 0
        return (
          <g key={f.id}>
            <polygon points={pts([bl, br, fr, fl])} fill={f.color} fillOpacity={isHung(f.kind) ? 0 : f.kind === 'rug' ? 0.7 : 1} strokeDasharray={isHung(f.kind) ? `${3 * lw} ${2 * lw}` : undefined} stroke="#3a3631" strokeWidth={(f.kind === 'rug' ? 0.6 : 1.3) * lw} strokeLinejoin="round" />
            {fixtureSymbol(f).map((s, i) => <path key={i} d={`M${s.pts.map((q) => q.join(' ')).join('L')}${s.closed ? 'Z' : ''}`} fill="none" stroke="#3a3631" strokeWidth={lw} />)}
            {(f.kind === 'fridge' || f.kind === 'dishwasher') && <text x={f.x} y={f.y} fontSize={0.17} textAnchor="middle" dominantBaseline="central" fill="#1f1d1a">{f.kind === 'fridge' ? 'Fridge' : 'Dish'}</text>}
            {mark > 0 && <polygon points={pts([bl, br, mix(br, fr, mark), mix(bl, fl, mark)])} fill={f.accent ?? f.color} stroke="#3a3631" strokeWidth={lw} strokeLinejoin="round" />}
          </g>
        )
      })}
      {pipe && <circle cx={pipe[0]} cy={pipe[1]} r={6 * lw} fill="#1f6fb8" stroke="#fff" strokeWidth={2 * lw} />}
    </svg>
  )
})
