// Packs a project into a URL fragment so it can move between the chat widget and the web app
// without any server. The plan image, the pictures on floors and walls, furniture photos and people's own 3D models are left out to keep links short.
import { fromLibrary } from '../core/library'
import { checkedProject } from '../core/floors'
import type { Project } from '../core/types'
import { BRAND } from './brand'

const toB64url = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const newToken = () => toB64url(crypto.getRandomValues(new Uint8Array(32)))
export async function tokenHash(token: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export async function encodeProject(p: Project): Promise<string> {
  const plain = <T extends Pick<Project, 'image' | 'furniture' | 'rooms' | 'walls'>>(f: T): T => ({
    ...f, image: undefined,
    // Their average colour stays.
    rooms: f.rooms.map(({ floorPicture: _f, wallPicture: _w, ...r }) => r),
    walls: f.walls.map(({ leftPicture: _l, rightPicture: _r, ...w }) => w),
    furniture: f.furniture.map(({ photo: _photo, model, ...it }) => (model && fromLibrary(model.id) ? { ...it, model } : it)),
  })
  // Which city it is in stays with the person. North does not give that away.
  const lean: Project = { ...plain(p), ...(p.sun && { sun: { north: p.sun.north } }), otherFloors: p.otherFloors?.map(plain) }
  const stream = new Blob([JSON.stringify(lean)]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return toB64url(new Uint8Array(await new Response(stream).arrayBuffer()))
}

export async function decodeProject(data: string): Promise<Project> {
  const stream = new Blob([fromB64url(data)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return checkedProject(JSON.parse(await new Response(stream).text()), 'This link does not contain a Floorimate project.')
}

export const APP_URL = BRAND.app
export const shareUrl = async (p: Project, base = APP_URL) => `${base}#p=${await encodeProject(p)}`
