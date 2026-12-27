// Image, PDF and CAD exports. Free exports carry the "Made with Floorimate" mark.
import { pointInPolygon } from '../core/geometry'
import type { jsPDF } from 'jspdf'
import { MARK_COLOR, MARK_KINDS, markInRoom, wrapText } from '../core/marks'
import { arcAnglesYUp, planDrawing, type Drawing, type Layer } from '../core/drawing'
import { floorName, floorsOf, openFloor, withAllStairs } from '../core/floors'
import { toDXF } from '../core/dxf'
import { wallDrawing, wallViews } from '../core/elevation'
import type { PlanMark, Project, Room } from '../core/types'
import { exportGLB } from '../three/scene'
import { BRAND, WATERMARK } from './brand'
import { sceneRegistry } from './components/Viewer3D'
import { canvasBlob, finishImage } from './watermark'

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home'

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

/** The current 3D view as a PNG data URL (the canvas keeps its drawing buffer). */
export function captureView(): string {
  const { gl, scene, camera } = sceneRegistry
  if (!gl) throw new Error('Open the 3D view first.')
  if (!scene || !camera) return gl.domElement.toDataURL('image/png')
  // View mode shifts the picture to clear its panels. The saved image has no panels, so centre it.
  const v = camera.view?.enabled ? { ...camera.view } : null
  if (v) camera.clearViewOffset()
  gl.render(scene, camera)
  const url = gl.domElement.toDataURL('image/png')
  if (v) camera.setViewOffset(v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, v.width, v.height)
  return url
}

const fileOf = (part: BlobPart, name: string, type: string) => new File([part], name, { type })

export async function imageFile(p: Project, mark: boolean): Promise<File> {
  const c = await finishImage(captureView(), mark)
  return fileOf(await canvasBlob(c), `${slug(p.name)}-3d.png`, 'image/png')
}

export function dxfFile(p: Project, mark: boolean): File {
  // One drawing is one floor.
  const title = p.otherFloors?.length ? `${p.name} - ${floorName(p.floor!)}` : p.name
  const dxf = toDXF(planDrawing(withAllStairs(p), { furniture: true, marks: 'text' }), { title, note: mark ? `${WATERMARK} - ${BRAND.site}` : undefined })
  return fileOf(dxf, `${slug(title)}.dxf`, 'application/dxf')
}

// ---------- Plan drawing on a canvas (for the PDF) ----------

const STYLE: Record<Layer, { stroke?: string; fill?: string; width: number; text?: string }> = {
  face: { stroke: '#8a847a', fill: '#f1efea', width: 0.012 },
  rooms: { stroke: '#d9d4ca', fill: '#f7f5f0', width: 0.02 },
  stairs: { stroke: '#8a847a', fill: '#ffffff', width: 0.015, text: '#4a463f' },
  walls: { fill: '#2b2b2b', width: 0 },
  windows: { stroke: '#4c7f9b', fill: '#ffffff', width: 0.02 },
  doors: { stroke: '#2b2b2b', width: 0.018 },
  furniture: { stroke: '#2f6f5e', fill: 'rgba(47,111,94,0.12)', width: 0.022 },
  sizes: { stroke: '#1f4e8c', width: 0.012, text: '#1f4e8c' },
  marks: { stroke: MARK_COLOR, fill: '#ffffff', width: 0.016, text: MARK_COLOR },
  'room-text': { text: '#4a463f', width: 0 },
  'furniture-text': { text: '#1f4a3f', width: 0 },
}
const ORDER: Layer[] = ['face', 'rooms', 'stairs', 'walls', 'windows', 'doors', 'furniture', 'room-text', 'furniture-text', 'sizes', 'marks']

/** `bare` leaves out the scale bar and most of the edge, for drawings with their sizes on them. */
export function drawPlan(d: Drawing, maxPx: number, bare = false): HTMLCanvasElement {
  const pad = bare ? 0.12 : 0.6
  const w = d.max[0] - d.min[0] + pad * 2, h = d.max[1] - d.min[1] + pad * 2
  const k = maxPx / Math.max(w, h)
  const c = document.createElement('canvas')
  c.width = Math.round(w * k)
  c.height = Math.round(h * k)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(k, 0, 0, k, (pad - d.min[0]) * k, (pad - d.min[1]) * k)
  ctx.lineJoin = 'round'
  for (const layer of ORDER) {
    const st = STYLE[layer]
    for (const q of d.prims) {
      if (q.layer !== layer) continue
      ctx.lineWidth = st.width
      if (q.t === 'poly') {
        ctx.beginPath()
        q.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        if (q.closed) ctx.closePath()
        if (st.fill && (q.closed || layer !== 'marks')) { ctx.fillStyle = q.fill ?? st.fill; ctx.fill() }
        if (st.stroke) { ctx.strokeStyle = st.stroke; ctx.stroke() }
      } else if (q.t === 'line') {
        ctx.beginPath(); ctx.moveTo(...q.a); ctx.lineTo(...q.b); ctx.strokeStyle = st.stroke ?? '#2b2b2b'; ctx.stroke()
      } else if (q.t === 'arc') {
        const [a0, a1] = arcAnglesYUp(q.c, q.from, q.to)
        ctx.beginPath(); ctx.setLineDash([0.06, 0.05])
        // y-down canvas: negate the y-up angles and sweep the other way.
        ctx.arc(q.c[0], q.c[1], q.r, -a0, -a1, true)
        ctx.strokeStyle = st.stroke ?? '#2b2b2b'; ctx.stroke(); ctx.setLineDash([])
      } else {
        ctx.fillStyle = st.text ?? '#333'
        ctx.font = `${layer === 'room-text' && !q.text.endsWith('m2') ? 600 : 500} ${q.size}px Helvetica, Arial, sans-serif`
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        const text = q.text.replace(/ m2$/, ' m²')
        ctx.save()
        ctx.translate(...q.at)
        ctx.rotate(((q.turn ?? 0) * Math.PI) / 180)
        // A size sits on its line, so it gets a clear background.
        if (layer === 'sizes' || layer === 'marks') { const half = ctx.measureText(text).width / 2 + q.size * 0.25; ctx.fillStyle = '#ffffff'; ctx.fillRect(-half, -q.size * 0.6, half * 2, q.size * 1.2); ctx.fillStyle = st.text! }
        ctx.fillText(text, 0, 0)
        ctx.restore()
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // Scale bar: 1 m and 5 m ticks.
  const bar = Math.min(5, Math.floor(w / 3))
  if (bar >= 1 && !bare) {
    const x0 = 0.4 * k, y0 = c.height - 0.35 * k
    ctx.fillStyle = '#1f1d1a'; ctx.fillRect(x0, y0, bar * k, Math.max(2, k * 0.03))
    for (let i = 0; i <= bar; i++) ctx.fillRect(x0 + i * k - 1, y0 - k * 0.08, 2, k * 0.08)
    ctx.font = `500 ${Math.round(k * 0.16)}px Helvetica, Arial, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'
    ctx.fillText(`${bar} m`, x0 + bar * k + k * 0.1, y0 + k * 0.05)
  }
  return c
}

// ---------- PDF: the plan for movers, plus a list of every piece ----------

export function roomOf(p: Project, x: number, y: number) {
  return p.rooms.find((r) => pointInPolygon([x, y], r.polygon))?.name ?? '-'
}

const markRoom = (p: Project, m: PlanMark) => p.rooms.find((r) => markInRoom(m, r.polygon))?.name ?? '-'

/** Text in a PDF. The built-in letters are only Western ones, so anything else is put in as a picture. */
function write(doc: jsPDF, text: string, x: number, y: number) {
  if (/^[\x20-\x7e\xa0-\xff]*$/.test(text)) { doc.text(text, x, y); return }
  const c = document.createElement('canvas'), ctx = c.getContext('2d')!, px = 40, font = `${px}px Helvetica, Arial, sans-serif`
  ctx.font = font
  c.width = Math.ceil(ctx.measureText(text).width) + 4; c.height = px * 1.4
  ctx.font = font; ctx.fillStyle = '#1f1d1a'; ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, 0, px)
  // 10 point letters are 3.53 mm.
  const k = 3.53 / px
  doc.addImage(c.toDataURL('image/png'), 'PNG', x, y - px * k, c.width * k, c.height * k)
}

/** The walls of one room as flat drawings, two on a page. */
export async function wallsFile(p: Project, room: Room, mark: boolean): Promise<File> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const W = 210, H = 297, M = 12, half = (H - M * 2 - 20) / 2, views = wallViews(p, room)
  views.forEach((v, i) => {
    if (!(i % 2)) {
      if (i) doc.addPage()
      doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(31, 29, 26)
      write(doc, `${room.name}: walls`, M, M + 4)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120)
      doc.text('Each wall as you see it from inside the room. Sizes in metres.', M, M + 9)
      doc.text(mark ? `${WATERMARK} · ${BRAND.site}` : p.name.replace(/[^\x20-\x7e\xa0-\xff]/g, ''), M, H - 6)
      doc.text(new Date().toLocaleDateString(), W - M, H - 6, { align: 'right' })
    }
    const top = M + 18 + (i % 2) * half
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(31, 29, 26)
    doc.text(v.name, M, top)
    const c = drawPlan(wallDrawing(v), 1500, true), k = Math.min((W - M * 2) / c.width, (half - 10) / c.height)
    doc.addImage(c.toDataURL('image/png'), 'PNG', M + (W - M * 2 - c.width * k) / 2, top + 3, c.width * k, c.height * k, `wall-${i}`, 'FAST')
  })
  return fileOf(doc.output('blob'), `${slug(p.name)}-${slug(room.name)}-walls.pdf`, 'application/pdf')
}

export async function pdfFile(p: Project, mark: boolean): Promise<File> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = 297, H = 210, M = 12
  const footer = () => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120)
    doc.text(mark ? `${WATERMARK} · ${BRAND.site}` : p.name, M, H - 6)
    doc.text(new Date().toLocaleDateString(), W - M, H - 6, { align: 'right' })
  }
  const ink = () => { doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(31, 29, 26) }
  /** A drawing as big as fits under the title. */
  const picture = (d: Drawing, id: string) => {
    const plan = drawPlan(d, 2600), boxW = W - M * 2, boxH = H - M * 2 - 18
    const k = Math.min(boxW / plan.width, boxH / plan.height), pw = plan.width * k, ph = plan.height * k
    doc.addImage(plan.toDataURL('image/png'), 'PNG', M + (boxW - pw) / 2, M + 14 + (boxH - ph) / 2, pw, ph, id, 'FAST')
  }
  // A home with several floors gets a plan and a list for each. Empty floors are left out.
  const floors = floorsOf(p), drawn = floors.filter((f) => f.walls.length || f.rooms.length || f.furniture.length)
  const pages = floors.length > 1 && drawn.length ? drawn : [floors[0]]
  pages.forEach((floor, n) => {
    const here = openFloor(p, floor.id), title = floors.length > 1 ? `${p.name}: ${floorName(floor)}` : p.name
    if (n) doc.addPage()
    // First the plan with numbered pieces.
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(31, 29, 26)
    doc.text(title, M, M + 4)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(93, 88, 80)
    const count = here.furniture.length
    doc.text(count || floors.length === 1 ? `${count} pieces of furniture, numbered on the plan and listed after the plan with sizes. Sizes in centimetres.` : 'No furniture on this floor yet.', M, M + 10)
    picture(planDrawing(withAllStairs(here), { furniture: true, numbered: true }), `plan-${n}`)
    if (mark) {
      doc.setFontSize(10); doc.setTextColor(47, 111, 94); doc.setFont('helvetica', 'bold')
      doc.text(WATERMARK, W - M, M + 4, { align: 'right' })
    }
    footer()
    // Then the same plan without furniture, with every size on it.
    if (here.walls.length) {
      doc.addPage()
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(31, 29, 26)
      doc.text(floors.length > 1 ? `Sizes: ${floorName(floor)}` : 'Sizes', M, M + 4)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(93, 88, 80)
      doc.text('Rooms are measured inside, from wall to wall, in metres. The outer lines are the whole home. Numbers in the walls are door and window widths in centimetres.', M, M + 10)
      picture(planDrawing(withAllStairs(here), { furniture: false, sizes: true }), `sizes-${n}`)
      footer()
    }
    // Notes and markers, numbered on a plan of their own and listed after it.
    const marks = here.marks ?? []
    if (marks.length) {
      const name = floors.length > 1 ? `Notes and markers: ${floorName(floor)}` : 'Notes and markers'
      doc.addPage()
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(31, 29, 26)
      doc.text(name, M, M + 4)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(93, 88, 80)
      doc.text('Numbered here and listed on the next page. Heights are above the floor.', M, M + 10)
      picture(planDrawing(withAllStairs(here), { furniture: true, unnamed: true, marks: 'numbers' }), `marks-${n}`)
      footer()
      const at = [M, M + 12, M + 50, M + 102, M + 128]
      let y = H
      marks.forEach((m, i) => {
        const lines = wrapText(m.text ?? '', 70)
        if (y + lines.length * 5 > H - 16) {
          if (i) footer()
          doc.addPage()
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(93, 88, 80)
          y = M + 6
          ;['#', 'What', 'Room', 'Height', 'Note'].forEach((t, k) => doc.text(t, at[k], y))
          y += 3; doc.setDrawColor(220); doc.line(M, y, W - M, y); y += 5; ink()
        }
        doc.text(String(i + 1), at[0], y)
        doc.text(MARK_KINDS[m.kind].label, at[1], y)
        write(doc, wrapText(markRoom(here, m), 24, 1)[0] ?? '-', at[2], y)
        doc.text(m.height != null && MARK_KINDS[m.kind].height != null ? `${Math.round(m.height * 100)} cm` : '-', at[3], y)
        lines.forEach((l, k) => write(doc, l, at[4], y + k * 5))
        y += Math.max(1, lines.length) * 5 + 1.6
      })
      footer()
    }
    if (!count && floors.length > 1) return
    // Then the list.
    doc.addPage()
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(31, 29, 26)
    doc.text(floors.length > 1 ? `What goes where: ${floorName(floor)}` : 'What goes where', M, M + 4)
    const cols = [M, M + 12, M + 112, M + 182]
    let y = M + 14
    const header = () => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(93, 88, 80)
      ;['#', 'Piece', 'Room', 'Size (W x D x H cm)'].forEach((t, i) => doc.text(t, cols[i], y))
      y += 3; doc.setDrawColor(220); doc.line(M, y, W - M, y); y += 5
    }
    header()
    ink()
    here.furniture.forEach((f, i) => {
      if (y > H - 16) { footer(); doc.addPage(); y = M + 6; header(); ink() }
      const cm = (v: number) => Math.round(v * 100)
      doc.text(String(i + 1), cols[0], y)
      doc.text(doc.splitTextToSize(f.name, 96)[0], cols[1], y)
      doc.text(roomOf(here, f.x, f.y), cols[2], y)
      doc.text(`${cm(f.w)} x ${cm(f.d)} x ${cm(f.h)}`, cols[3], y)
      y += 6.2
    })
    footer()
  })
  return fileOf(doc.output('blob'), `${slug(p.name)}-plan.pdf`, 'application/pdf')
}

// ---------- 3D model ----------

export async function modelFile(p: Project): Promise<File> {
  const objs = [sceneRegistry.home, sceneRegistry.rest, sceneRegistry.furniture].filter((o) => o !== undefined)
  if (!objs.length) throw new Error('Open the 3D view once before exporting.')
  return fileOf(await exportGLB(objs), `${slug(p.name)}.glb`, 'model/gltf-binary')
}
