import { afterEach, describe, expect, it, vi } from 'vitest'
import { setFetch } from '../ai/client'
import { aiReady, setHosted } from '../ai/hosted'
import { defaultAISettings } from '../ai/providers'
import { readFinishes } from '../ai/tasks'
import { sampleProject } from '../core/sample'
import type { Project } from '../core/types'
import { packHome, unpackHome } from './homes'
import { decodeProject, shareUrl } from './share'

const PNG = 'data:image/png;base64,iVBORw0KGgo=', JPG = 'data:image/jpeg;base64,/9j/4AAQ', TILE = 'data:image/jpeg;base64,/9j/4AAR'
function home(): Project {
  const p = sampleProject()
  p.image = { dataUrl: PNG, width: 10, height: 10, scale: 1, x: 0, y: 0, opacity: 1, visible: true }
  p.furniture = p.furniture.map((f, i) => (i < 2 ? { ...f, photo: JPG, model: { id: 'aa', turn: 0, size: [1, 1, 1] } } : f))
  // One picture on a floor, one on the walls of a room, and one on a single wall.
  p.rooms = p.rooms.map((r, i) => (i ? r : { ...r, floorPicture: { dataUrl: TILE, width: 0.6, ratio: 1 }, wallPicture: { dataUrl: TILE, width: 0.3, ratio: 1 } }))
  p.walls = p.walls.map((w, i) => (i ? w : { ...w, leftColor: '#aabbcc', leftPicture: { dataUrl: TILE, width: 0.53, ratio: 2 } }))
  return p
}

describe('Homes in an account', () => {
  it('stores pictures as files, once each, and puts them back', async () => {
    const p = home()
    const { home: stored, pictures } = await packHome(p, 'ann')
    expect(JSON.stringify(stored)).not.toContain('base64')
    expect(pictures.map((x) => x.kind).sort()).toEqual(['furniture', 'furniture', 'plan'])
    expect(pictures.every((x) => x.path.startsWith(`ann/${p.id}__`))).toBe(true)
    const back = await unpackHome(stored, async (path) => pictures.find((x) => x.path === path)!.blob)
    expect(back).toEqual(p)
  })

  it('does the same for every floor of the home', async () => {
    const p = home(), up = home()
    const tall = { ...p, otherFloors: [{ ...up, id: 'f2', level: 1, image: { ...up.image!, dataUrl: PNG.replace('gg', 'gh') } }] }
    const { home: stored, pictures } = await packHome(tall, 'ann')
    expect(JSON.stringify(stored)).not.toContain('base64')
    expect(await unpackHome(stored, async (path) => pictures.find((x) => x.path === path)!.blob)).toEqual(tall)
  })
})

describe('A link to a home', () => {
  it('carries the furnished home without its photos, short enough to send', async () => {
    const p = home()
    const url = await shareUrl(p, 'https://x.test/app/')
    expect(url.length).toBeLessThan(8000)
    const back = await decodeProject(url.split('#p=')[1])
    expect(back.furniture).toHaveLength(p.furniture.length)
    expect(back.walls).toEqual(p.walls.map(({ leftPicture: _l, ...w }) => w))
    expect(back.rooms[0]).toMatchObject({ floorColor: p.rooms[0].floorColor })
    expect(JSON.stringify(back)).not.toContain('Picture')
    expect(back.image).toBeUndefined()
    expect(back.furniture.every((f) => !f.photo && !f.model)).toBe(true)
  })
})

describe('A link to a home with floors', () => {
  it('carries every floor, without photos', async () => {
    const p = home(), url = await shareUrl({ ...p, floor: { id: 'a', level: 0 }, otherFloors: [{ ...home(), id: 'b', level: 1 }] }, 'https://x.test/app/')
    const back = await decodeProject(url.split('#p=')[1])
    expect(back.otherFloors).toHaveLength(1)
    expect(back.otherFloors![0].walls).toEqual(p.walls.map(({ leftPicture: _l, ...w }) => w))
    expect(back.otherFloors![0].furniture).toHaveLength(p.furniture.length)
    expect(JSON.stringify(back)).not.toContain('base64')
  })
})

describe('AI when signed in', () => {
  afterEach(() => { setHosted(null); setFetch((...a) => fetch(...a)); vi.unstubAllGlobals() })
  const ours = () => {
    const f = vi.fn(async (_u: unknown, _i?: RequestInit) => new Response(JSON.stringify({ result: { rooms: [], notes: 'ours' } })))
    vi.stubGlobal('fetch', f)
    setHosted({ url: 'https://ours.test/ai', headers: async () => ({ authorization: 'Bearer t' }) })
    return f
  }

  it('uses our server when there is no key', async () => {
    const f = ours(), ai = defaultAISettings()
    expect(aiReady(ai)).toBe(true)
    expect((await readFinishes(ai, [], ['Living'])).notes).toBe('ours')
    expect(f.mock.calls[0][0]).toBe('https://ours.test/ai')
  })

  it('never sends anything to our server when the person has their own key', async () => {
    const f = ours(), ai = defaultAISettings()
    ai.providers.gemini.apiKey = 'k'
    setFetch((async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"rooms":[],"notes":"theirs"}' }] } }] }))) as unknown as typeof fetch)
    expect((await readFinishes(ai, [], ['Living'])).notes).toBe('theirs')
    expect(f).not.toHaveBeenCalled()
  })
})
