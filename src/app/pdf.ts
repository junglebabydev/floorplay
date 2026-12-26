// Floor plans that come as a PDF: opens the file on the device and turns one page into a picture, which
// then goes the same way as any other plan. PDF.js is large, so it is loaded only when a PDF is chosen.
import type { PDFDocumentProxy } from 'pdfjs-dist'

/** Long side of the picture made from a page: the size that plan pictures are stored at. */
const PLAN_SIDE = 2400

export const isPdf = (f: Pick<File, 'type' | 'name'>): boolean => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

/** How much to enlarge a page so that its long side has this many pixels. */
export const pageScale = (width: number, height: number, side: number): number => side / Math.max(width, height, 1)

/** What to tell the person when a PDF does not open. */
export function pdfProblem(e: unknown): string {
  return (e as Error)?.name === 'PasswordException'
    ? 'This PDF is locked with a password. Save a copy without the password, or take a screenshot of the plan.'
    : 'This PDF could not be opened. Try a screenshot of the plan instead.'
}

export interface PlanPdf {
  pages: number
  /** A small picture of a page, as a data URL. Pages count from 1. */
  preview: (page: number, side: number) => Promise<string>
  /** A page as a picture file, sharp enough to read the plan. */
  picture: (page: number) => Promise<File>
  close: () => void
}

export async function openPdf(file: File): Promise<PlanPdf> {
  // The legacy build also runs in browsers that are a few years old.
  const [pdfjs, worker, { DataFactory }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    import('./pdfdata'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), BinaryDataFactory: DataFactory, useWorkerFetch: false, cMapPacked: true })
  let doc: PDFDocumentProxy
  try { doc = await task.promise } catch (e) { void task.destroy(); throw e }

  const draw = async (n: number, side: number) => {
    const page = await doc.getPage(n)
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: pageScale(size.width, size.height, side) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    await page.render({ canvas, viewport, background: '#ffffff' }).promise
    page.cleanup()
    return canvas
  }
  return {
    pages: doc.numPages,
    preview: async (n, side) => (await draw(n, side)).toDataURL('image/jpeg', 0.8),
    picture: async (n) => {
      const canvas = await draw(n, PLAN_SIDE)
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
      if (!blob) throw new Error('This page could not be drawn.')
      return new File([blob], `${file.name.replace(/\.pdf$/i, '')} page ${n}.png`, { type: 'image/png' })
    },
    close: () => { void task.destroy() },
  }
}
