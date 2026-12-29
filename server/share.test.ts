import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { Project } from '../src/core/types'
import { handleShare } from './share'

const token = 'A'.repeat(43)
const post = (value: string) => new Request('https://test/share', { method: 'POST', body: JSON.stringify({ token: value }) })

it('gives the same 404 for malformed, unknown and disabled links', async () => {
  const deps = { viewHome: vi.fn(async () => null), sign: vi.fn() }
  for (const value of ['bad', 'B'.repeat(43), token]) {
    const res = await handleShare(post(value), deps)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: { kind: 'other', message: 'This link is not available.' } })
  }
  expect(deps.viewHome).toHaveBeenCalledTimes(2)
  expect(deps.sign).not.toHaveBeenCalled()
})

it('strips private data on all floors and signs only referenced files and saved light', async () => {
  const owner = 'owner', id = 'p__x', prefix = owner + '/' + id + '__'
  const path = (c: string) => prefix + 'furniture-' + c.repeat(24)
  const model = prefix + 'model-' + 'a'.repeat(24), light = prefix + 'light-' + 'a'.repeat(28)
  const other = path('f').replace('p__x', 'p__x__y')
  const floor = {
    image: { dataUrl: 'private plan' }, furniture: [{ photo: 'file:' + path('c'), model: { id: 'a'.repeat(24) } }],
    rooms: [{ floorPicture: { dataUrl: 'file:' + path('a') }, wallPicture: { dataUrl: 'file:' + other } }],
    walls: [{ rightPicture: { dataUrl: 'file:' + path('b') } }], marks: [{ text: 'keep' }],
  }
  const home = { ...floor, sun: { north: 23, city: 'private city' }, otherFloors: [structuredClone(floor)] } as unknown as Project
  const files = [path('a'), path('b'), path('c'), path('d'), model, other, light].map((path) => ({ path, kind: path === light ? 'light' : 'furniture' }))
  const viewHome = vi.fn(async () => ({ owner, id, home, files }))
  const sign = vi.fn(async () => ({ [model]: 'signed' }))
  const res = await handleShare(post(token), { viewHome, sign })
  expect(viewHome).toHaveBeenCalledWith(createHash('sha256').update(token).digest('hex'))
  expect(sign).toHaveBeenCalledWith([path('a'), path('b'), model, light], 3600)
  const body = await res.json()
  expect(Object.keys(body)).toEqual(['home','urls'])
  expect(body.home.sun).toEqual({ north: 23 })
  for (const f of [body.home, ...body.home.otherFloors]) {
    expect(f.image).toBeUndefined()
    expect(f.furniture[0].photo).toBeUndefined()
    expect(f.marks).toEqual([{ text: 'keep' }])
  }
})
