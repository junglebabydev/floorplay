import type { Project } from '../src/core/types'
import { fail, preflight, reply } from './reply'

interface View {
  owner: string
  id: string
  home: Project
  files: { path: string; kind: string }[]
}
export interface ShareDeps {
  viewHome: (digest: string) => Promise<View | null>
  sign: (paths: string[], seconds: number) => Promise<Record<string, string>>
}

// A stored home is user input. Never sign a path just because it appears in the JSON.
function visibleFiles({ owner, id, home, files }: View) {
  const prefix = owner + '/' + id + '__'
  const wanted = new Set<string>()
  const surface = (url?: string) => { if (url?.startsWith('file:')) wanted.add(url.slice(5)) }
  for (const floor of [home, ...(home.otherFloors ?? [])]) {
    delete floor.image
    for (const piece of floor.furniture ?? []) {
      delete piece.photo
      if (piece.model) wanted.add(prefix + 'model-' + piece.model.id)
    }
    for (const room of floor.rooms ?? []) {
      surface(room.floorPicture?.dataUrl)
      surface(room.wallPicture?.dataUrl)
    }
    for (const wall of floor.walls ?? []) {
      surface(wall.leftPicture?.dataUrl)
      surface(wall.rightPicture?.dataUrl)
    }
  }
  if (home.sun) delete home.sun.city
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return []
  return files.flatMap(({ path, kind }) => {
    if (!path.startsWith(prefix)) return []
    const suffix = path.slice(prefix.length)
    if (kind === 'light') return /^light-[a-f0-9]{28}$/.test(suffix) ? [path] : []
    return kind === 'furniture' && /^(model|furniture)-[a-f0-9]{24}$/.test(suffix) && wanted.has(path) ? [path] : []
  })
}

export async function handleShare(req: Request, deps: ShareDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight()
  if (req.method !== 'POST') return fail(405, 'Use POST.')
  const missing = () => fail(404, 'This link is not available.')
  if (Number(req.headers.get('content-length')) > 1024) return missing()
  const token = (await req.json().catch(() => null))?.token
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return missing()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  try {
    const view = await deps.viewHome(Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join(''))
    if (!view) return missing()
    const paths = visibleFiles(view)
    return reply(200, { home: view.home, urls: paths.length ? await deps.sign(paths, 3600) : {} })
  } catch { return fail(503, 'This home could not be opened. Try again later.') }
}
