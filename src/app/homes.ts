// A home as it is kept in an account: the project with its pictures taken out and stored as files.
import type { Project } from '../core/types'

export interface Picture { path: string; kind: 'plan' | 'furniture'; blob: Blob }

const PREFIX = 'file:'
/** One floor's pictures. A home with several floors keeps the ones that are not open in `otherFloors`. */
type Floor = Pick<Project, 'image' | 'furniture'>
type Home = Project & { otherFloors?: Floor[] }
async function eachPicture<T extends Floor>(floor: T, change: (s: string, kind: Picture['kind']) => Promise<string>): Promise<T> {
  return {
    ...floor,
    image: floor.image && { ...floor.image, dataUrl: await change(floor.image.dataUrl, 'plan') },
    furniture: await Promise.all(floor.furniture.map(async (f) => (f.photo ? { ...f, photo: await change(f.photo, 'furniture') } : f))),
  }
}
/** The home with every plan picture and photo, on every floor, swapped for something else. */
export async function mapPictures(home: Home, change: (s: string, kind: Picture['kind']) => Promise<string>): Promise<Project> {
  const open = await eachPicture(home, change)
  if (home.otherFloors) open.otherFloors = await Promise.all(home.otherFloors.map((f) => eachPicture(f, change)))
  return open
}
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
  const home = await mapPictures(p, put)
  return { home, pictures: [...pictures.values()] }
}

export async function unpackHome(home: Project, load: (path: string) => Promise<Blob>): Promise<Project> {
  return mapPictures(home, async (s) => (s.startsWith(PREFIX) ? toDataUrl(await load(s.slice(PREFIX.length))) : s))
}
