// Export and video actions shared by the File menu, the 3D toolbar and View mode's Share panel, with the Pro gate.
import { useStore } from './store'
import { canUse, watermarked, type ProFeature } from './pro'
import { download, dxfFile, imageFile, modelFile, pdfFile, slug } from './exports'
import { recordTour } from './video'

export type Action = 'image' | 'pdf' | 'dxf' | 'video' | 'model'

const FEATURE: Partial<Record<Action, ProFeature>> = { pdf: 'pdf', dxf: 'dxf', video: 'video' }

let videoAbort: AbortController | null = null
export function stopVideo() { videoAbort?.abort() }

/** Makes the file, or returns null when there is nothing to hand over (Pro needed, stopped, or failed). The person is told why. */
export async function makeFile(a: Action): Promise<File | null> {
  const s = useStore.getState()
  const p = s.project
  if (!p) return null
  const feature = FEATURE[a]
  if (feature && !canUse(feature, s.license)) { s.openPro({ feature }); return null }
  if (a === 'video' && s.recording != null) return null
  const mark = watermarked(s.license)
  try {
    if (a === 'image') return await imageFile(p, mark)
    if (a === 'pdf') return await pdfFile(p, mark)
    if (a === 'dxf') return dxfFile(p, mark)
    if (a === 'model') return await modelFile(p)
    if (s.view === '2d' && !s.viewOpen) { s.setView('split'); await new Promise((r) => setTimeout(r, 600)) }
    videoAbort = new AbortController()
    useStore.setState({ recording: 0, selection: null })
    const { blob, ext } = await recordTour(p, mark, (f) => useStore.setState({ recording: f }), videoAbort.signal)
    return new File([blob], `${slug(p.name)}-walkthrough.${ext}`, { type: blob.type })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') s.notify('Recording stopped.')
    else s.notify((e as Error).message, 'error')
    return null
  } finally {
    if (a === 'video') { useStore.setState({ recording: null }); videoAbort = null }
  }
}

export async function runAction(a: Action) {
  const file = await makeFile(a)
  if (!file) return
  download(file, file.name)
  if (a === 'video') useStore.getState().notify('Walkthrough video saved.')
}
