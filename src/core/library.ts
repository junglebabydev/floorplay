// The furniture library: free 3D models of real furniture, at their real sizes. The models and their pictures are
// files in public/furniture. A piece from the library names its model like any other, with an id that says it is ours,
// so it is never copied into homes, project files or accounts.
import { FURNITURE_KINDS } from './catalog'
import { turnedSize } from './modelfit'
import type { FurnitureItem, FurnitureKind, ModelRef } from './types'

export interface LibraryPiece {
  id: string
  kind: FurnitureKind
  section: string
  name: string
  /** Width, depth and height in metres. Every model faces the front. */
  size: [w: number, d: number, h: number]
  /** The color that covers most of it. Of a bed, the frame. */
  color: string
}

export const LIBRARY_CREDIT = 'Amazon Berkeley Objects'

export const loadLibrary = async (): Promise<LibraryPiece[]> => (await import('./library.json')).default as LibraryPiece[]

const OURS = /^lib-[A-Z0-9]{10}$/
/** Whether a model comes from the library. Homes come from anywhere, so nothing else ever becomes a file name. */
export const fromLibrary = (modelId: string) => OURS.test(modelId)
/** The file of a library model, in public/furniture. */
export const libraryFile = (modelId: string) => `${modelId.slice(4)}.glb`
export const libraryModel = (l: LibraryPiece): ModelRef => ({ id: `lib-${l.id}`, turn: 0, size: l.size })

const WALL = 'Mirrors and pictures'

/** The colors for the plan. The accent of a bed is its bedding. */
export const libraryColors = (l: LibraryPiece) => ({ color: l.color, accent: l.kind === 'bed' ? '#f2f1ec' : l.color })

/** A new piece from the library, at its real size. Mirrors and pictures hang at eye height, unless they reach the floor. */
export function libraryItem(l: LibraryPiece): Omit<FurnitureItem, 'id' | 'x' | 'y' | 'rotation'> {
  const [w, d, h] = l.size
  const elevation = l.section === WALL && h < 1.5 ? Math.round((1.5 - h / 2) * 100) / 100 : undefined
  return { kind: l.kind, name: l.name, w, d, h, ...libraryColors(l), elevation, model: libraryModel(l), sizeSource: 'manual' }
}

/** The pieces that hold every word typed, in their name or kind. */
export function searchLibrary(all: LibraryPiece[], text: string, section?: string): LibraryPiece[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  return all.filter((l) => {
    if (section && l.section !== section) return false
    const about = `${l.name} ${l.section} ${FURNITURE_KINDS[l.kind].label}`.toLowerCase().replaceAll('gray', 'grey')
    return words.every((w) => about.includes(w.replace('gray', 'grey')))
  })
}

/** A color as lightness, green to red and blue to yellow (CIELAB, 0 to about 1), where distances match what people see. */
function lab(hex: string): number[] {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255 || 0; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089)
  return [1.16 * y - 0.16, 5 * (x - y), 2 * (y - z)]
}
/** Past this a model looks squashed. */
const MOST_STRETCH = 1.7

/** The library piece whose shape and color come closest to a simple piece, or undefined when nothing is close. */
export function lookAlike(item: Pick<FurnitureItem, 'kind' | 'name' | 'w' | 'd' | 'h' | 'color'>, all: LibraryPiece[]): LibraryPiece | undefined {
  if (item.kind === 'other') return undefined
  const stool = /stool|counter/i.test(item.name), color = lab(item.color)
  let best: LibraryPiece | undefined, least = Infinity
  for (const l of all) {
    if (l.kind !== item.kind || (l.section === 'Bar stools') !== stool && item.kind === 'dining-chair') continue
    const [w, d, h] = turnedSize(libraryModel(l))
    // The thickness of a rug says nothing about how it looks.
    const k = item.kind === 'rug' ? [item.w / w, item.d / d] : [item.w / w, item.d / d, item.h / h]
    const stretch = Math.max(...k) / Math.min(...k)
    if (!(stretch <= MOST_STRETCH)) continue
    const score = Math.log(stretch) + 1.6 * Math.hypot(...lab(l.color).map((v, i) => (v - color[i]) * (i ? 1 : 0.5)))
    if (score < least) { least = score; best = l }
  }
  return best
}
