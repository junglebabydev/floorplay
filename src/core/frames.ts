// Picks clear, different stills out of a walkthrough video. Pure: it works on measurements of small sample frames.

export interface FrameSample {
  /** Seconds into the video. */
  t: number
  /** How crisp the edges are, however many there are: a plain wall in focus scores like a bookcase in focus. */
  sharpness: number
  /** How much there is to see: low for a bare wall. */
  detail: number
  /** Average brightness, 0 to 1. */
  light: number
  /** The frame as a tiny grid of colours (0 to 1), to tell whether two frames show the same view. */
  look: number[]
}

const GRID_X = 8, GRID_Y = 6

/** Measures RGBA pixels. A small frame (about 160 px wide) is enough. */
export function measureFrame(t: number, px: ArrayLike<number>, w: number, h: number): FrameSample {
  const grey = new Float32Array(w * h)
  const look = new Array<number>(GRID_X * GRID_Y * 3).fill(0), cells = new Array<number>(GRID_X * GRID_Y).fill(0)
  let light = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]
    grey[i] = 0.299 * r + 0.587 * g + 0.114 * b
    light += grey[i]
    const c = Math.floor((y * GRID_Y) / h) * GRID_X + Math.floor((x * GRID_X) / w)
    cells[c]++
    look[c * 3] += r; look[c * 3 + 1] += g; look[c * 3 + 2] += b
  }
  // Fine detail (the Laplacian) against edges of any kind (the gradient). Blur removes the first much faster than the second.
  let fine = 0, edges = 0, n = 0
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = grey[i - 1] + grey[i + 1] + grey[i - w] + grey[i + w] - 4 * grey[i]
    fine += l * l
    edges += (grey[i + 1] - grey[i - 1]) ** 2 + (grey[i + w] - grey[i - w]) ** 2
    n++
  }
  return {
    t, light: light / (w * h * 255),
    sharpness: edges ? fine / edges : 0,
    detail: n ? edges / n : 0,
    look: look.map((v, i) => v / (Math.max(1, cells[Math.floor(i / 3)]) * 255)),
  }
}

/** How often to look at a video: twice a second, within what a phone can get through. */
export const samplesFor = (seconds: number) => Math.max(12, Math.min(90, Math.round(seconds * 2)))

const DARK = 0.06, GLARE = 0.97
/** Frames closer than this show the same view. */
const SAME = 0.07
/** Below this share of the video's crisp frames, a frame is blurred. */
const BLURRED = 0.45

const difference = (a: FrameSample, b: FrameSample) => a.look.reduce((s, v, i) => s + Math.abs(v - b.look[i]), 0) / (a.look.length || 1)

/** The times of up to `max` stills, in filming order: crisp, lit, and each showing something new. Empty when every frame is black or white. */
export function pickFrames(all: FrameSample[], max: number): number[] {
  const lit = all.filter((s) => s.light > DARK && s.light < GLARE)
  if (!lit.length || max < 1) return []
  const rank = (xs: number[], share: number) => xs.sort((a, b) => a - b)[Math.floor((xs.length - 1) * share)] || 1e-9
  const crisp = rank(lit.map((s) => s.sharpness), 0.9), detailed = rank(lit.map((s) => s.detail), 0.5)
  // Never empty: the frame that set `crisp` is in here.
  const samples = lit.filter((s) => s.sharpness >= crisp * BLURRED)
  const length = Math.max(...samples.map((s) => s.t)) - Math.min(...samples.map((s) => s.t)) || 1
  const quality = samples.map((s) => Math.min(1.2, s.sharpness / crisp) * Math.min(1, 0.3 + s.detail / detailed))
  const picked: number[] = [quality.indexOf(Math.max(...quality))]
  while (picked.length < max) {
    let best = -1, bestScore = 0
    samples.forEach((s, i) => {
      let news = Infinity
      for (const j of picked) {
        const d = difference(s, samples[j])
        news = Math.min(news, d < SAME ? 0 : d + (0.15 * Math.abs(s.t - samples[j].t)) / length)
      }
      if (news * quality[i] > bestScore) { best = i; bestScore = news * quality[i] }
    })
    if (best < 0) break
    picked.push(best)
  }
  return picked.map((i) => samples[i].t).sort((a, b) => a - b)
}
