import { describe, expect, it } from 'vitest'
import { overviewPreset, roomPreset, viewPresets } from './cameras'
import { pointInPolygon } from './geometry'
import { escapeXml, planSvg } from './plansvg'
import { sampleProject } from './sample'

describe('View mode cameras', () => {
  const p = sampleProject()

  it('offers the whole home plus the furnished rooms first, without baths, stores or the balcony', () => {
    const presets = viewPresets(p)
    expect(presets[0]).toMatchObject({ id: 'overview', label: 'Whole home', lowWalls: true })
    const labels = presets.slice(1).map((x) => x.label)
    expect(labels).toHaveLength(5)
    expect(labels[0]).toBe('Living / Dining')
    expect(labels).toEqual(expect.arrayContaining(['Master Bedroom', 'Bedroom 2', 'Bedroom 3', 'Study']))
    expect(labels).not.toContain('Kitchen') // no furniture in the sample's kitchen
    expect(labels.some((l) => /bath|store|balcony|powder/i.test(l))).toBe(false)
  })

  it('stands inside each room at eye level, looking across it with a wide lens', () => {
    for (const r of p.rooms.filter((x) => ['Bedroom 2', 'Bedroom 3', 'Master Bedroom', 'Study', 'Kitchen'].includes(x.name))) {
      const c = roomPreset(r)
      expect(pointInPolygon([c.pos[0], c.pos[2]], r.polygon)).toBe(true)
      expect(c.pos[1]).toBeGreaterThan(1.5)
      expect(c.target[1]).toBeLessThan(c.pos[1])
      expect(c.fov).toBeGreaterThan(60)
      expect(c.lowWalls).toBe(false)
    }
  })

  it('looks at the whole home from above', () => {
    const o = overviewPreset(p)
    expect(o.pos[1]).toBeGreaterThan(8)
    expect(o.lowWalls).toBe(true)
  })
})

describe('View mode floor plan', () => {
  it('draws rooms, walls, furniture and labels in groups the viewer can hide', () => {
    const { svg, width, height } = planSvg(sampleProject())
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg.endsWith('</svg>')).toBe(true)
    for (const id of ['rooms', 'walls', 'furniture', 'room-labels', 'scale']) expect(svg).toContain(`<g id="${id}"`)
    expect(svg).toContain('>Bedroom 3</text>')
    expect(svg).toContain('>10.00 m²</text>')
    expect(svg).toContain('>Kids bed</text>')
    expect(width).toBeGreaterThan(1000)
    expect(height).toBeGreaterThan(800)
  })

  it('escapes names so a piece called "<b>" cannot break the drawing', () => {
    expect(escapeXml('Tom & Jerry\'s <b>"bed"</b>')).toBe('Tom &amp; Jerry\'s &lt;b&gt;&quot;bed&quot;&lt;/b&gt;')
    const p = sampleProject()
    p.furniture[0] = { ...p.furniture[0], name: '<script>x</script>' }
    expect(planSvg(p).svg).not.toContain('<script>')
  })
})
