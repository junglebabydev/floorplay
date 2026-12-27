// Furniture across the whole home. The open floor is the project itself; the others wait in otherFloors.
import type { FurnitureItem, Project } from './types'

type Floors = { otherFloors?: { furniture: FurnitureItem[] }[] }

/** Every piece in the home, on every floor. */
export const allPieces = (p: Project): FurnitureItem[] => [p, ...((p as Floors).otherFloors ?? [])].flatMap((f) => f.furniture)

/** Changes one piece, on whichever floor it stands. */
export function editPiece(p: Project, id: string, patch: Partial<FurnitureItem>): Project {
  const edit = <T extends { furniture: FurnitureItem[] }>(f: T): T => (f.furniture.some((x) => x.id === id) ? { ...f, furniture: f.furniture.map((x) => (x.id === id ? { ...x, ...patch } : x)) } : f)
  const others = (p as Floors).otherFloors
  return { ...edit(p), ...(others ? { otherFloors: others.map(edit) } : {}) }
}
