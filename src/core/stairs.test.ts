import { describe, expect, it } from 'vitest'
import { validateTrace } from '../ai/validate'
import { buildHome, groundGeometry } from '../three/scene'
import { arrangeFurniture } from './arrange'
import { planDrawing } from './drawing'
import { toDXF } from './dxf'
import { findClashes, pointInPolygon, polygonArea } from './geometry'
import { guessScale, parseLength, rescaleProject, scaleIsGuess } from './ops'
import { planSvg } from './plansvg'
import { stairOutline, stairRiser, stairSteps, stairWidth, subtractConvex, validStairPath } from './stairs'
import { normalizeTrace } from './trace'
import { emptyProject, type PlanImage, type Project, type Stair, type Vec2 } from './types'

const stair = (path: Vec2[], extra: Partial<Stair> = {}): Stair => ({ id: 's', path, width: 1, direction: 'up', ...extra })
const L = stair([[0, 0], [0, -2], [-2.5, -2]])
const area = (polys: Vec2[][]) => polys.reduce((s, p) => s + polygonArea(p), 0)

describe('stairs', () => {
  it('cuts a straight flight into even steps', () => {
    const steps = stairSteps(stair([[0, 0], [2.5, 0]]))
    expect(steps).toHaveLength(10)
    expect(area(steps)).toBeCloseTo(2.5)
  })

  it('turns an L with two wedge steps split corner to corner, filling the outline exactly', () => {
    const steps = stairSteps(L)
    expect(steps.filter((s) => s.length === 3)).toHaveLength(2)
    // 1.5 m and 2 m of straight steps around a 1 x 1 m corner.
    expect(steps).toHaveLength(6 + 2 + 8)
    expect(area(steps)).toBeCloseTo(4.5)
    expect(polygonArea(stairOutline(L))).toBeCloseTo(4.5)
    const corner = steps.find((s) => s.length === 3)!
    expect(corner).toContainEqual([-0.5, -1.5])
    expect(corner).toContainEqual([0.5, -2.5])
  })

  it('narrows a U whose two turns are too close together, and refuses a turn straight back', () => {
    const u = stair([[0, 0], [2, 0], [2, 0.8], [0, 0.8]])
    expect(stairWidth(u)).toBeCloseTo(0.8)
    expect(area(stairSteps(u))).toBeCloseTo(polygonArea(stairOutline(u)))
    expect(validStairPath([[0, 0], [2, 0], [0, 0.1]])).toBe(false)
    expect(validStairPath([[0, 0], [0.2, 0]])).toBe(false)
  })

  it('reaches the next floor with steps no taller than 20 cm', () => {
    expect(stairRiser(16, 2.7) * 17).toBeCloseTo(3)
    expect(stairRiser(3, 2.7)).toBe(0.2)
  })

  it('cuts one convex shape out of another', () => {
    const sq = (x: number, y: number, s: number): Vec2[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]]
    expect(area(subtractConvex(sq(0, 0, 4), sq(1, 1, 1)))).toBeCloseTo(15)
    expect(area(subtractConvex(sq(0, 0, 4), sq(3, 3, 2).reverse()))).toBeCloseTo(15)
    expect(subtractConvex(sq(0, 0, 4), sq(9, 9, 1))).toEqual([sq(0, 0, 4)])
  })

  it('goes below the floor and opens it when the stairs go down', () => {
    const room = { id: 'r', name: 'Hall', polygon: [[-4, -4], [4, -4], [4, 4], [-4, 4]] as Vec2[], floor: 'plain' as const, floorColor: '#cccccc' }
    const home = (direction: 'up' | 'down') => buildHome({ ...emptyProject(), rooms: [room], stairs: [{ ...L, direction }] })
    const heights = (d: 'up' | 'down') => { const ys: number[] = []; home(d).stairs.traverse((o) => { const m = o as { geometry?: { computeBoundingBox(): void; boundingBox: { min: { y: number }; max: { y: number } } } }; if (m.geometry) { m.geometry.computeBoundingBox(); ys.push(m.geometry.boundingBox.min.y + o.position.y, m.geometry.boundingBox.max.y + o.position.y) } }); return [Math.min(...ys), Math.max(...ys)] }
    expect(heights('up')[0]).toBeCloseTo(0)
    expect(heights('up')[1]).toBeGreaterThan(2.5)
    expect(heights('down')[0]).toBeCloseTo(-3)
    expect(heights('down')[1]).toBeCloseTo(0)
    const covered = (geo: { getAttribute(n: string): { count: number; getX(i: number): number; getZ(i: number): number }; getIndex(): { count: number; getX(i: number): number } | null }, p: Vec2) => {
      const pos = geo.getAttribute('position'), idx = geo.getIndex()
      const at = (i: number): Vec2 => { const k = idx ? idx.getX(i) : i; return [pos.getX(k), pos.getZ(k)] }
      for (let i = 0; i < (idx?.count ?? pos.count); i += 3) if (pointInPolygon(p, [at(i), at(i + 1), at(i + 2)])) return true
      return false
    }
    const floor = (d: 'up' | 'down') => (home(d).floors.children[0] as unknown as { geometry: Parameters<typeof covered>[0] }).geometry
    expect(covered(floor('up'), [-1.03, -2.07])).toBe(true)
    expect(covered(floor('down'), [-1.03, -2.07])).toBe(false)
    expect(covered(floor('down'), [2.03, 1.07])).toBe(true)
    expect(covered(groundGeometry([{ ...L, direction: 'down' }]), [-1.03, -2.07])).toBe(false)
  })

  it('takes the picked colour, and keeps the wooden steps without one', () => {
    const colours = (color?: string) => {
      const out = new Set<string>()
      buildHome({ ...emptyProject(), stairs: [{ ...L, color }] }).stairs.traverse((o) => { const m = (o as { material?: unknown }).material; for (const x of Array.isArray(m) ? m : []) out.add(x.color.getHexString()) })
      return out
    }
    expect(colours('#336699')).toContain('336699')
    expect(colours('#336699')).not.toContain('c39a6b')
    expect(colours()).toContain('c39a6b')
    // Neighbouring steps differ, black included.
    expect(colours('#000000').size).toBe(2)
  })

  it('shows in the drawn plan and the CAD file, and keeps furniture off', () => {
    const p: Project = { ...emptyProject(), stairs: [{ ...L, direction: 'down' }], rooms: [{ id: 'r', name: 'Hall', polygon: [[-4, -4], [4, -4], [4, 4], [-4, 4]], floor: 'plain', floorColor: '#ccc' }] }
    expect(planSvg(p).svg).toContain('>DN</text>')
    expect(toDXF(planDrawing(p))).toContain('STAIRS')
    const sofa = { id: 'f', kind: 'sofa' as const, name: 'Sofa', w: 2, d: 0.9, h: 0.8, color: '#fff' }
    expect(findClashes({ ...p, furniture: [{ ...sofa, x: 0, y: -1, rotation: 0 }] })).toContainEqual({ kind: 'stairs', item: 'f', stair: 's' })
    const { items } = arrangeFurniture(p, [{ item: sofa }])
    expect(findClashes({ ...p, furniture: items })).toEqual([])
  })

  it('come from an AI trace, squared and sized from the first step', () => {
    const wall = { x1: 0, y1: 0, x2: 1000, y2: 0, exterior: true }
    const t = validateTrace({
      walls: [wall], openings: [], rooms: [], notes: '', dimensions: [{ x1: 0, y1: 0, x2: 1000, y2: 0, metres: 10 }],
      stairs: [
        { direction: 'down', path: [[500, 700], [503, 500], [200, 498]], x1: 450, y1: 700, x2: 550, y2: 700 },
        { direction: 'sideways', path: [[1, 1]], x1: 0, y1: 0, x2: 0, y2: 0 },
      ],
    })
    const { stairs } = normalizeTrace(t, 1000, 1000)
    expect(stairs).toHaveLength(1)
    expect(stairs[0]).toMatchObject({ direction: 'down', width: 1, path: [[5, 7], [5, 5], [2, 5]] })
    expect(normalizeTrace(validateTrace({ walls: [wall] }), 1000, 1000).stairs).toEqual([])
  })
})

describe('plan scale', () => {
  const image: PlanImage = { dataUrl: '', width: 2000, height: 1000, scale: guessScale(2000, 1000), x: 0, y: 0, opacity: 1, visible: true }

  it('knows a size nobody checked, also on homes saved before this was recorded', () => {
    expect(scaleIsGuess(image)).toBe(true)
    expect(scaleIsGuess({ ...image, scale: 0.012 })).toBe(false)
    expect(scaleIsGuess({ ...image, scale: 0.012, scaleGuess: true })).toBe(true)
    expect(scaleIsGuess(rescaleProject({ ...emptyProject(), image }, 1).image!)).toBe(false)
  })

  it('reads metres, and the millimetres printed on plans', () => {
    expect(parseLength('12275')).toBeCloseTo(12.275)
    expect(parseLength('12 275 mm')).toBeCloseTo(12.275)
    expect(parseLength('12,275')).toBeCloseTo(12.275)
    expect(parseLength('3.5')).toBe(3.5)
    expect(parseLength('90cm')).toBeCloseTo(0.9)
    for (const bad of ['', '0', 'abc', '-3', '3 apples']) expect(parseLength(bad)).toBeNull()
  })

  it('keeps a real-size door real when the scale is corrected, and scales the stairs', () => {
    const door = { id: 'd', wallId: 'w', kind: 'door' as const, t: 0.5, width: 0.9, height: 2.1, sill: 0 }
    const p = { ...emptyProject(), openings: [door, { ...door, id: 'e', width: 0.4 }], stairs: [stair([[0, 0], [1, 0]], { width: 0.4 })] }
    const q = rescaleProject(p, 2.4)
    expect(q.openings.map((o) => o.width)).toEqual([0.9, expect.closeTo(0.96)])
    expect(q.stairs![0]).toMatchObject({ path: [[0, 0], [2.4, 0]], width: expect.closeTo(0.96) })
  })
})
