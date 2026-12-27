// Furniture across the whole home. See floors.ts for how the floors are kept.
import type { FurnitureItem, Project } from './types'

/** Every piece in the home, on every floor. */
export const allPieces = (p: Project): FurnitureItem[] => [p, ...(p.otherFloors ?? [])].flatMap((f) => f.furniture)

/** Changes one piece, on whichever floor it stands. */
export function editPiece(p: Project, id: string, patch: Partial<FurnitureItem>): Project {
  const edit = <T extends { furniture: FurnitureItem[] }>(f: T): T => (f.furniture.some((x) => x.id === id) ? { ...f, furniture: f.furniture.map((x) => (x.id === id ? { ...x, ...patch } : x)) } : f)
  return p.otherFloors ? { ...edit(p), otherFloors: p.otherFloors.map(edit) } : edit(p)
}
