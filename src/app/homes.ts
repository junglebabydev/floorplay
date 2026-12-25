// A home as it is kept in an account: the project with its pictures taken out and stored as files.
import type { Project } from '../core/types'

export interface Picture { path: string; kind: 'plan' | 'furniture'; blob: Blob }

const PREFIX = 'file:'
const toBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob()
async function toDataUrl(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${b.type || 'image/jpeg'};base64,${btoa(s)}`
}

/** Paths are named after the picture's content, so an unchanged picture is never uploaded twice. */
export async function packHome(p: Project, owner: string): Promise<{ home: Project; pictures: Picture[] }> {
  const pictures = new Map<string, Picture>()
  const put = async (dataUrl: string, kind: Picture['kind']) => {
    const blob = await toBlob(dataUrl)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    const name = Array.from(hash.slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join('')
    const path = `${owner}/${p.id}__${kind}-${name}`
    pictures.set(path, { path, kind, blob })
    return PREFIX + path
  }
  const image = p.image && { ...p.image, dataUrl: await put(p.image.dataUrl, 'plan') }
  const furniture = await Promise.all(p.furniture.map(async (f) => (f.photo ? { ...f, photo: await put(f.photo, 'furniture') } : f)))
  return { home: { ...p, image, furniture }, pictures: [...pictures.values()] }
}

export async function unpackHome(home: Project, load: (path: string) => Promise<Blob>): Promise<Project> {
  const open = async (s: string) => (s.startsWith(PREFIX) ? toDataUrl(await load(s.slice(PREFIX.length))) : s)
  return {
    ...home,
    image: home.image && { ...home.image, dataUrl: await open(home.image.dataUrl) },
    furniture: await Promise.all(home.furniture.map(async (f) => (f.photo ? { ...f, photo: await open(f.photo) } : f))),
  }
}
