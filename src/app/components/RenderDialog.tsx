import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { Camera, Download, RefreshCw, Sparkles, X } from 'lucide-react'
import { renderReady, onHosted } from '../../ai/hosted'
import { PROVIDERS } from '../../ai/providers'
import { renderLifelike, type RenderReference } from '../../ai/render'
import { AIError, type ImageInput } from '../../ai/client'
import { openFloor, storeysOf } from '../../core/floors'
import { pointInPolygon } from '../../core/geometry'
import type { FloorFinish, Project } from '../../core/types'
import { clearLine, storeyBlocks } from '../../core/walk'
import { onTouch } from '../device'
import { captureView, download } from '../exports'
import { canUse, watermarked } from '../pro'
import { useStore } from '../store'
import { canvasBlob, finishImage } from '../watermark'
import { sceneRegistry } from './Viewer3D'
import { Button, Callout, Spinner } from './ui'

/** What went wrong, and whether the person can fix it with a key of their own. */
interface Problem { text: string; ownKey: boolean }

const FLOOR_WORDS: Partial<Record<FloorFinish, string>> = {
  marble: 'polished beige marble', parquet: 'warm wooden parquet', wood: 'natural wooden boards', tile: 'large ceramic tiles',
  carpet: 'soft carpet', concrete: 'polished concrete', deck: 'wooden decking', herringbone: 'herringbone wood', chevron: 'chevron wood', 'large-tile': 'large-format stone tiles',
  'hex-tile': 'hexagonal ceramic tiles', checker: 'checkerboard tiles', mosaic: 'small mosaic tiles', terrazzo: 'terrazzo', brick: 'brick paving', stone: 'stone paving', grass: 'grass',
}

const toInput = (dataUrl: string): ImageInput => {
  const [head, base64] = dataUrl.split(',')
  const mediaType = (head.match(/data:(image\/[a-z]+)/)?.[1] ?? 'image/png') as ImageInput['mediaType']
  return { mediaType: mediaType === 'image/jpeg' || mediaType === 'image/webp' ? mediaType : 'image/png', base64 }
}

/** Furniture with photos that is in front of the camera, biggest first (up to 3). */
function visibleRefs(p: Project): RenderReference[] {
  const cam = sceneRegistry.camera
  const v = new THREE.Vector3()
  // In walk mode every floor is at its own height.
  const house = useStore.getState().walkOpen ? storeysOf(p) : null, here = house?.findIndex((s) => s.floor.id === (p.floor?.id ?? s.floor.id)) ?? 0
  const blocks = house && storeyBlocks(house, here, false).walls, y = house?.[here].elevation ?? 0
  return p.furniture
    .filter((f) => f.photo && f.kind !== 'rug')
    .filter((f) => {
      if (!cam) return true
      // At eye level, walls hide what is in the other rooms, so their photos would only mislead.
      if (blocks && !clearLine(sceneRegistry.standing ?? [cam.position.x, cam.position.z], [f.x, f.y], blocks)) return false
      v.set(f.x, y + (f.elevation ?? 0) + f.h / 2, f.y).project(cam)
      return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1
    })
    .sort((a, b) => b.w * b.d - a.w * a.d)
    .slice(0, 3)
    .map((f) => ({ image: toInput(f.photo!), name: f.name }))
}

function floorUnderCamera(p: Project): string | undefined {
  const t = sceneRegistry.controls?.target ?? sceneRegistry.camera?.position
  const at = sceneRegistry.standing ?? (t && [t.x, t.z])
  const room = at ? p.rooms.find((r) => pointInPolygon(at, r.polygon)) : undefined
  if (room?.floorPicture) return undefined // the picture of the 3D view shows it
  const finish = room?.floor ?? p.rooms.find((r) => r.name.toLowerCase().includes('living'))?.floor
  return finish ? FLOOR_WORDS[finish] : undefined
}

export function RenderDialog() {
  const { project, readOnly, ai, license, walkOpen, openSettings, openPro, notify } = useStore()
  const [view, setView] = useState<string | null>(null)
  const [usePhotos, setUsePhotos] = useState(true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<Problem | null>(null)
  const abort = useRef<AbortController | null>(null)
  // The floor you are walking on may not be the one that is open.
  const p = useMemo(() => (walkOpen?.floor ? openFloor(project!, walkOpen.floor) : project!), [project, walkOpen?.floor])
  const refs = useMemo(() => visibleRefs(p), [p])
  const close = () => { abort.current?.abort(); useStore.setState({ renderOpen: false }) }
  const mark = watermarked(license)
  // What is shown carries the mark in the picture itself, because it can be saved with a right click or a long press.
  // The AI gets the clean view.
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    const src = result ?? view
    if (src) finishImage(src, mark).then((c) => { if (!gone) setShown(c.toDataURL('image/jpeg', 0.92)) }, (e: Error) => { if (!gone) setError({ text: e.message, ownKey: false }) })
    return () => { gone = true }
  }, [view, result, mark])

  useEffect(() => { try { setView(captureView()) } catch (e) { setError({ text: (e as Error).message, ownKey: false }) } }, [])

  const run = async () => {
    if (!canUse('render', license)) { openPro({ feature: 'render' }); return }
    if (!view || useStore.getState().readOnly) return
    setBusy(true); setError(null); setResult(null)
    abort.current = new AbortController()
    try {
      const out = await renderLifelike(ai, { view: toInput(view), refs: usePhotos ? refs : [], floor: floorUnderCamera(p), signal: abort.current.signal })
      setResult(out)
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError({ text: (e as Error).message, ownKey: onHosted(ai) && e instanceof AIError && e.kind === 'rate' })
    } finally { setBusy(false) }
  }

  const save = async () => {
    if (!result) return
    const c = await finishImage(result, mark)
    download(await canvasBlob(c, 'image/jpeg', 0.92), `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'home'}-render.jpg`)
    notify('Render saved.')
  }

  const ready = renderReady(ai)
  // On a computer the Photo button takes the picture straight away. On phones walking comes first, so a photo
  // that costs something needs a second tap.
  const started = useRef(false)
  useEffect(() => {
    if (!walkOpen || onTouch() || !ready || !view || started.current) return
    started.current = true
    run()
  }, [view]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" data-testid="render-dialog">
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-semibold">{walkOpen ? <><Camera size={17} /> Photo of this view</> : <><Sparkles size={17} /> Lifelike render</>}</h2>
          <button onClick={close} className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4 text-sm">
          <div className="relative overflow-hidden rounded-xl border border-black/8 bg-[#e9e7e1]">
            {shown ? <img src={shown} alt={result ? 'Lifelike render' : 'Current 3D view'} className={`mx-auto block max-h-[50vh] max-w-full ${result ? '' : 'opacity-90'}`} data-testid={result ? 'render-result' : 'render-view'} /> : <div className="h-64" />}
            {busy && <div className="absolute inset-0 grid place-items-center bg-white/55"><Spinner label={walkOpen ? 'Making your photo, about 10 seconds…' : 'Rendering, about 10 seconds…'} /></div>}
          </div>
          <p className="mt-2 text-[13px] text-[#6b665e]">{walkOpen ? 'AI turns the view you are standing in into a lifelike picture. It can change small details.' : 'Uses the current 3D view. Turn the view first to frame the room you want, with walls cut or not.'}</p>
          {refs.length > 0 && (
            <label className="mt-3 flex items-center gap-2">
              <input type="checkbox" checked={usePhotos} onChange={(e) => setUsePhotos(e.target.checked)} />
              Use my furniture photos ({refs.map((r) => r.name).join(', ')})
            </label>
          )}
          {!ready && (
            <div className="mt-3">
              <Callout tone="warn">Renders need an image model from Google Gemini or OpenRouter. {ai.active !== 'gemini' && ai.active !== 'openrouter' ? `${PROVIDERS[ai.active].label.split(' (')[0]} cannot make images.` : 'Set a render model in Connect AI.'}</Callout>
              <Button className="mt-2" onClick={() => { close(); openSettings(true) }}>Open Connect AI</Button>
            </div>
          )}
          {error && <div className="mt-3"><Callout tone="error">{error.text}</Callout>{walkOpen && <p className="mt-2 text-[13px] text-[#6b665e]">You can still walk around for free.</p>}{error.ownKey && <Button className="mt-2" onClick={() => { close(); openSettings(true) }}>Connect my own key</Button>}</div>}
          {ready && onHosted(ai) && <p className="mt-3 text-[12px] text-[#8a847a]">Sent to the Floorimate AI. Counts toward your allowance.</p>}
          {ready && !onHosted(ai) && <p className="mt-3 text-[12px] text-[#8a847a]">Sent to {PROVIDERS[ai.active].label.split(' (')[0]} ({ai.providers[ai.active].imageModel}). About 4 to 7 US cents per render on your key.{ai.active === 'gemini' && ' Google has no free tier for renders, so your key needs billing.'}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-black/8 px-5 py-3">
          <Button onClick={close}>Close</Button>
          {result && <Button onClick={save} data-testid="save-render"><Download size={14} /> Save image</Button>}
          <Button variant="primary" onClick={run} disabled={readOnly || !ready || busy || !view} data-testid="run-render">{result ? <><RefreshCw size={14} /> {walkOpen ? 'Make another' : 'Render again'}</> : walkOpen ? <><Camera size={14} /> Make the photo</> : <><Sparkles size={14} /> Render</>}</Button>
        </div>
      </div>
    </div>
  )
}
