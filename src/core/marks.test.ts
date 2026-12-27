import { describe, expect, it } from 'vitest'
import { planDrawing } from './drawing'
import { toDXF } from './dxf'
import { addFloor, checkedProject, openFloor, shiftFloor } from './floors'
import { checkedMarks, markInRoom, markSymbol, markKinds, snapMark, wrapText } from './marks'
import { copyRoom, liftRoom, placeRoom } from './moveroom'
import { rescaleProject } from './ops'
import { planSvg } from './plansvg'
import { emptyProject, type PlanMark, type Project } from './types'

const wall = (id: string, a: [number, number], b: [number, number]) => ({ id, a, b, thickness: 0.2, height: 2.7 })
const mark = (m: Partial<PlanMark>): PlanMark => ({ id: 'm1', kind: 'socket', at: [2, 0.1], ...m })
const home = (marks: PlanMark[]): Project => ({
  ...emptyProject('Test'),
  walls: [wall('w1', [0, 0], [4, 0]), wall('w2', [4, 0], [4, 3]), wall('w3', [4, 3], [0, 3]), wall('w4', [0, 3], [0, 0])],
  rooms: [{ id: 'r1', name: 'Room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'wood', floorColor: '#ccc' }],
  marks,
})

describe('markers', () => {
  it('put a socket on the near face of the nearest wall, and leave a far one alone', () => {
    const p = home([])
    expect(snapMark(p, 'socket', [2, 0.3], 0.3)).toEqual([2, 0.1])
    expect(snapMark(p, 'socket', [2, -0.3], 0.3)).toEqual([2, -0.1])
    expect(snapMark(p, 'switch', [2, 1.5], 0.3)).toEqual([2, 1.5])
    expect(snapMark(p, 'note', [2, 0.3], 0.3)).toEqual([2, 0.3])
  })

  it('line a light up with the middle of its room and with other lights', () => {
    expect(snapMark(home([]), 'light', [2.1, 1.4], 0.2)).toEqual([2, 1.5])
    expect(snapMark(home([mark({ kind: 'light', at: [1, 0.8] })]), 'light', [3.2, 0.9], 0.2)).toEqual([3.2, 0.8])
  })

  it('stay on their floor, and move with it', () => {
    const p = home([mark({})]), up = addFloor(p, 'upstairs')
    expect(up.marks).toBeUndefined()
    expect(openFloor(up, up.otherFloors![0].id).marks).toEqual(p.marks)
    expect(shiftFloor(p, [1, 2]).marks![0].at).toEqual([3, 2.1])
    expect(rescaleProject(p, 2).marks![0].at).toEqual([4, 0.2])
  })

  it('go along with their room, and are copied with it', () => {
    const p = home([mark({}), mark({ id: 'm2', at: [9, 9] })])
    const { rest, part } = liftRoom(p, p.rooms[0])
    expect(rest.marks!.map((m) => m.id)).toEqual(['m2'])
    expect(placeRoom(rest, part, [10, 0]).marks!.find((m) => m.id === 'm1')!.at).toEqual([12, 0.1])
    const copy = copyRoom(p, p.rooms[0])
    expect(copy.marks).toHaveLength(1)
    expect(copy.marks![0].id).not.toBe('m1')
    expect(markInRoom(mark({ at: [2, -0.1] }), p.rooms[0].polygon)).toBe(false)
  })

  it('from a file are checked', () => {
    expect(checkedMarks('x')).toBeUndefined()
    const bad = [null, { id: 'a', kind: 'bomb', at: [0, 0] }, { id: 'b', kind: 'note', at: [NaN, 0] }, { id: 'c', kind: 'note', at: [1, 2, 3], text: 'x'.repeat(999), height: -1, extra: 1 }]
    expect(checkedMarks(bad)).toEqual([{ id: 'c', kind: 'note', at: [1, 2], text: 'x'.repeat(300) }])
    expect(checkedProject({ ...home([]), marks: bad }, 'no').marks).toHaveLength(1)
    expect('marks' in checkedProject({ ...home([]), marks: 'x' }, 'no')).toBe(false)
  })

  it('are in the drawings, with safe text', () => {
    const p = home([mark({ text: 'for <fridge>', height: 0.3 })])
    const svg = planSvg(p).svg
    expect(svg).toContain('for &lt;fridge&gt;')
    expect(svg).toContain('30 cm')
    expect(toDXF(planDrawing(p, { marks: 'text' }))).toContain('MARKERS')
    expect(planDrawing(p).prims.some((q) => q.layer === 'marks')).toBe(false)
    expect(planDrawing(p, { marks: 'numbers' }).prims.filter((q) => q.layer === 'marks' && q.t === 'text')).toMatchObject([{ text: '1' }])
    for (const k of markKinds) expect(markSymbol(k, [0, 0], 1).length).toBeGreaterThan(1)
  })

  it('wrap long text, also without spaces', () => {
    expect(wrapText('paint this wall in March', 12)).toEqual(['paint this', 'wall in', 'March'])
    expect(wrapText('一二三四五六七', 3)).toEqual(['一二三', '四五六', '七'])
    expect(wrapText('a b c d', 1, 2)).toEqual(['a', 'b…'])
    expect(wrapText('  ', 5)).toEqual([])
  })
})
