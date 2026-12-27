// Procedural floor textures drawn on a canvas, so nothing has to be downloaded.
// Each texture covers TILE_M metres and repeats across the room.
import * as THREE from 'three'
import type { FloorFinish, SurfacePicture } from '../core/types'

/** Metres one picture of the finish covers, across and down when they differ. */
export const TEXTURE_SIZE_M: Record<FloorFinish, number | [number, number]> = {
  herringbone: 1.2, chevron: 0.96, 'large-tile': 1.2, 'hex-tile': [0.6, 0.6 / Math.sqrt(3)], checker: 1.2, mosaic: 0.6, terrazzo: 1, brick: 0.8, stone: 1.6, grass: 1.5,
  marble: 1.2, parquet: 1.2, wood: 2.4, tile: 1.2, carpet: 1, concrete: 2, deck: 1.2, plain: 1,
}

const cache = new Map<string, THREE.CanvasTexture>()

function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex)
  c.offsetHSL(0, 0, k)
  return `#${c.getHexString()}`
}

function rng(seed: number) {
  let s = seed % 2147483647 || 1
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}

function draw(finish: FloorFinish, base: string, ctx: CanvasRenderingContext2D, N: number) {
  const r = rng(finish.length * 97 + parseInt(base.slice(1), 16))
  ctx.fillStyle = base
  ctx.fillRect(0, 0, N, N)
  switch (finish) {
    case 'marble':
    case 'tile': {
      const n = finish === 'marble' ? 2 : 4 // 60 cm or 30 cm tiles
      const s = N / n
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.05)
        ctx.fillRect(i * s, j * s, s, s)
        if (finish === 'marble') {
          ctx.strokeStyle = shade(base, -0.12)
          ctx.globalAlpha = 0.35
          ctx.lineWidth = 1.5
          for (let v = 0; v < 3; v++) {
            ctx.beginPath()
            let x = i * s + r() * s, y = j * s
            ctx.moveTo(x, y)
            for (let k = 0; k < 6; k++) { x += (r() - 0.5) * s * 0.4; y += s / 6; ctx.lineTo(x, y) }
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }
      }
      ctx.strokeStyle = shade(base, finish === 'marble' ? -0.18 : -0.22)
      ctx.lineWidth = finish === 'marble' ? 1.5 : 3
      for (let i = 0; i <= n; i++) {
        ctx.beginPath(); ctx.moveTo(i * s, 0); ctx.lineTo(i * s, N); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(0, i * s); ctx.lineTo(N, i * s); ctx.stroke()
      }
      break
    }
    case 'parquet': {
      // Basketweave: 30 cm squares of four strips, alternating direction.
      const q = N / 4, strip = q / 4
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++)
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = shade(base, (r() - 0.5) * 0.12)
          if ((i + j) % 2 === 0) ctx.fillRect(i * q, j * q + k * strip, q, strip)
          else ctx.fillRect(i * q + k * strip, j * q, strip, q)
        }
      ctx.strokeStyle = shade(base, -0.25)
      ctx.lineWidth = 1
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++)
        for (let k = 0; k <= 4; k++) {
          ctx.beginPath()
          if ((i + j) % 2 === 0) { ctx.moveTo(i * q, j * q + k * strip); ctx.lineTo((i + 1) * q, j * q + k * strip) }
          else { ctx.moveTo(i * q + k * strip, j * q); ctx.lineTo(i * q + k * strip, (j + 1) * q) }
          ctx.stroke()
        }
      break
    }
    case 'wood':
    case 'deck': {
      const rows = finish === 'wood' ? 12 : 8
      const h = N / rows
      for (let i = 0; i < rows; i++) {
        // Two boards to a row. The one that runs over the edge carries on at the other side, so no seam shows.
        const start = r() * N, first = N * (0.35 + r() * 0.3)
        ctx.strokeStyle = shade(base, -0.25)
        ctx.lineWidth = finish === 'deck' ? 3 : 1.2
        for (const [x, len] of [[start, first], [start + first, N - first]]) {
          ctx.fillStyle = shade(base, (r() - 0.5) * 0.1)
          for (const dx of [0, -N]) { ctx.fillRect(x + dx, i * h, len, h); ctx.strokeRect(x + dx, i * h, len, h) }
        }
      }
      break
    }
    case 'herringbone': {
      // Boards of 10 by 60 cm, each ending against the side of the next. The whole picture is turned 45 degrees on the floor.
      const n = 6, q = N / (2 * n)
      ctx.strokeStyle = shade(base, -0.2)
      ctx.lineWidth = 1.5
      for (let y = 0; y < 2 * n; y++) for (let x = 0; x < 2 * n; x++) {
        const k = (((x - y) % (2 * n)) + 2 * n) % (2 * n)
        if (k !== 0 && k !== 2 * n - 1) continue
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.11)
        const w = k === 0 ? n * q : q, h = k === 0 ? q : n * q
        for (const dx of [0, -N]) for (const dy of [0, -N]) { ctx.fillRect(x * q + dx, y * q + dy, w, h); ctx.strokeRect(x * q + dx, y * q + dy, w, h) }
      }
      break
    }
    case 'chevron': {
      const rows = 8, h = N / rows, half = N / 2
      ctx.strokeStyle = shade(base, -0.2)
      ctx.lineWidth = 1.5
      for (const side of [0, 1]) for (let i = 0; i < rows; i++) {
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.11 + (side ? 0.012 : -0.012))
        // Drawn again above and below, so the slanted ends carry on at the edge.
        for (const dy of [-N, 0, N]) {
          const y = i * h + dy, [l, e] = side ? [0, half] : [half, 0]
          ctx.beginPath()
          ctx.moveTo(side * half, y + l); ctx.lineTo((side + 1) * half, y + e); ctx.lineTo((side + 1) * half, y + e + h); ctx.lineTo(side * half, y + l + h)
          ctx.closePath(); ctx.fill(); ctx.stroke()
        }
      }
      break
    }
    case 'large-tile':
    case 'checker':
    case 'mosaic': {
      const [nx, ny] = finish === 'large-tile' ? [2, 1] : finish === 'checker' ? [4, 4] : [24, 24]
      const w = N / nx, h = N / ny
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        ctx.fillStyle = shade(finish === 'checker' && (i + j) % 2 ? '#ece9e2' : base, (r() - 0.5) * (finish === 'mosaic' ? 0.14 : 0.03))
        ctx.fillRect(i * w, j * h, w, h)
      }
      ctx.strokeStyle = finish === 'mosaic' ? '#e9e7e1' : shade(base, finish === 'checker' ? 0.25 : -0.16)
      ctx.lineWidth = finish === 'mosaic' ? 3 : 2
      ctx.beginPath()
      for (let i = 0; i <= nx; i++) { ctx.moveTo(i * w, 0); ctx.lineTo(i * w, N) }
      for (let j = 0; j <= ny; j++) { ctx.moveTo(0, j * h); ctx.lineTo(N, j * h) }
      ctx.stroke()
      break
    }
    case 'hex-tile': {
      // Three hexagons across and two rows down, 20 cm from side to side.
      const w = N / 3, h = N / 2, tones = Array.from({ length: 6 }, () => shade(base, (r() - 0.5) * 0.07))
      ctx.strokeStyle = shade(base, -0.22)
      ctx.lineWidth = 3
      for (let row = -1; row <= 2; row++) for (let i = -1; i <= 3; i++) {
        const cx = (i + (row & 1 ? 0.5 : 0)) * w, cy = row * h
        ctx.fillStyle = tones[(row & 1) * 3 + ((i + 3) % 3)]
        ctx.beginPath()
        for (const [x, y] of [[0, -2 / 3], [0.5, -1 / 3], [0.5, 1 / 3], [0, 2 / 3], [-0.5, 1 / 3], [-0.5, -1 / 3]]) ctx.lineTo(cx + x * w, cy + y * h)
        ctx.closePath(); ctx.fill(); ctx.stroke()
      }
      break
    }
    case 'terrazzo': {
      const chips = [shade(base, -0.28), shade(base, -0.14), shade(base, 0.1), '#b98b6c', '#8f9a94']
      for (let i = 0; i < 1100; i++) {
        const x = r() * N, y = r() * N, s = 1.5 + r() * r() * 7, a = r() * Math.PI, corners = Array.from({ length: 5 }, (_, k) => [a + (k + r() * 0.7) * 1.2566, s * (0.6 + r() * 0.5)])
        ctx.fillStyle = chips[Math.floor(r() * chips.length)]
        ctx.globalAlpha = 0.75
        for (const dx of [0, N, -N]) for (const dy of [0, N, -N]) {
          ctx.beginPath()
          for (const [t, d] of corners) ctx.lineTo(x + dx + Math.cos(t) * d, y + dy + Math.sin(t) * d)
          ctx.fill()
        }
      }
      ctx.globalAlpha = 1
      break
    }
    case 'brick': {
      const w = N / 4, h = N / 8
      ctx.fillStyle = '#c9c0b2'
      ctx.fillRect(0, 0, N, N)
      for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) {
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.14)
        const x = (i + (j % 2) / 2) * w
        for (const dx of [0, -N]) ctx.fillRect(x + dx + 2, j * h + 2, w - 4, h - 4)
      }
      break
    }
    case 'stone': {
      // Slabs of several sizes that fill a square of 4 by 4.
      const q = N / 4
      ctx.fillStyle = shade(base, -0.22)
      ctx.fillRect(0, 0, N, N)
      for (const [x, y, w, h] of [[0, 0, 2, 2], [2, 0, 1, 1], [3, 0, 1, 2], [2, 1, 1, 1], [0, 2, 1, 1], [1, 2, 2, 1], [3, 2, 1, 1], [0, 3, 2, 1], [2, 3, 1, 1], [3, 3, 1, 1]]) {
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.12)
        ctx.beginPath(); ctx.roundRect(x * q + 3, y * q + 3, w * q - 6, h * q - 6, 5); ctx.fill()
        ctx.save(); ctx.clip()
        for (let i = 0; i < 260 * w * h; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; ctx.fillRect((x + r() * w) * q, (y + r() * h) * q, 2 + r() * 5, 1 + r() * 3) }
        ctx.restore()
      }
      break
    }
    case 'grass': {
      ctx.lineWidth = 1.4
      for (let i = 0; i < 15000; i++) {
        const x = r() * N, y = r() * N, dx = (r() - 0.5) * 9, dy = -4 - r() * 8
        ctx.strokeStyle = shade(base, (r() - 0.5) * 0.24)
        for (const ox of x < 9 ? [0, N] : x > N - 9 ? [0, -N] : [0]) for (const oy of y < 12 ? [0, N] : [0]) { ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.lineTo(x + ox + dx, y + oy + dy); ctx.stroke() }
      }
      break
    }
    case 'carpet':
    case 'concrete': {
      const img = ctx.getImageData(0, 0, N, N)
      const [red, green, blue] = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16))
      for (let p = 0; p < img.data.length; p += 4) {
        const k = 1 + (r() - 0.5) * (finish === 'carpet' ? 0.16 : 0.08)
        img.data[p] = Math.min(255, red * k)
        img.data[p + 1] = Math.min(255, green * k)
        img.data[p + 2] = Math.min(255, blue * k)
      }
      ctx.putImageData(img, 0, 0)
      break
    }
    case 'plain':
      break
  }
}

export function floorTexture(finish: FloorFinish, color: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const key = `${finish}|${color}`
  const hit = cache.get(key)
  if (hit) return hit
  const N = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = N
  draw(finish, color, canvas.getContext('2d')!, N)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  const size = TEXTURE_SIZE_M[finish], [across, down] = typeof size === 'number' ? [size, size] : size
  tex.repeat.set(1 / across, 1 / down)
  if (finish === 'herringbone') tex.rotation = Math.PI / 4
  cache.set(key, tex)
  return tex
}

// ---------- a person's own pictures ----------

const pictures = new Map<string, THREE.Texture>()
/** The same pictures at the size they have on a floor or wall. */
const sized = new Map<string, Map<string, THREE.Texture>>()

export const pictureLoaded = (dataUrl: string) => pictures.has(dataUrl)

export async function loadPicture(dataUrl: string) {
  // Only pictures kept inside the home. An address on another site would tell that site who opens it.
  if (!dataUrl.startsWith('data:image/')) throw new Error('Not a picture of this home.')
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const tex = new THREE.Texture(img)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  tex.needsUpdate = true
  pictures.set(dataUrl, tex)
}

/** The picture at its real size, for a surface with picture coordinates in metres. Null until it is loaded. */
export function pictureTexture(p: SurfacePicture): THREE.Texture | null {
  const source = pictures.get(p.dataUrl)
  if (!source) return null
  let sizes = sized.get(p.dataUrl)
  if (!sizes) sized.set(p.dataUrl, (sizes = new Map()))
  const key = `${p.width}|${p.ratio}`
  let tex = sizes.get(key)
  if (!tex) {
    tex = source.clone()
    tex.repeat.set(1 / p.width, 1 / (p.width * p.ratio))
    sizes.set(key, tex)
  }
  return tex
}

/** Frees the pictures that the open home does not use. */
export function dropPictures(keep: Set<string>) {
  for (const [src, tex] of pictures) {
    if (keep.has(src)) continue
    tex.dispose()
    sized.get(src)?.forEach((t) => t.dispose())
    pictures.delete(src)
    sized.delete(src)
  }
}

let plaster: THREE.CanvasTexture | null | undefined
/** The slight unevenness of a painted wall, as a height picture covering half a metre. */
export function plasterTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  if (plaster) return plaster
  const N = 256, r = rng(4177)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = N
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, N, N)
  // Soft dabs of a roller, drawn at every edge they cross so the picture repeats without a seam.
  for (let i = 0; i < 2600; i++) {
    const x = r() * N, y = r() * N, s = 1 + r() * 3
    ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.09)'
    for (const dx of [0, -N, N]) for (const dy of [0, -N, N]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, s, 0, Math.PI * 2); ctx.fill() }
  }
  plaster = new THREE.CanvasTexture(canvas)
  plaster.wrapS = plaster.wrapT = THREE.RepeatWrapping
  plaster.repeat.set(2, 2)
  plaster.anisotropy = 4
  return plaster
}

/** A clear, slightly hazy sky, as seen through the windows in walk mode. */
export function skyTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 8
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, 0, 512)
  g.addColorStop(0, '#8fb6d8')
  g.addColorStop(0.35, '#b9d3e6')
  g.addColorStop(0.5, '#e6edf0')
  g.addColorStop(1, '#dfe7e6')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 8, 512)
  const tex = new THREE.CanvasTexture(canvas)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}
