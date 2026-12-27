// A person's own picture of a tile, a floor or a wallpaper, and how wide it is in real life.
import { useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { averageColor, prepareImage } from '../../ai/image'
import type { SurfacePicture } from '../../core/types'
import { useStore } from '../store'
import { SizeInput } from './SizeFields'
import { DropZone, Spinner } from './ui'

/** `width` is a first guess in metres, until the person types the real one. */
export function PicturePick({ picture, what, width, onChange, testId }: { picture?: SurfacePicture; what: string; width: number; onChange: (picture: SurfacePicture | undefined, color?: string) => void; testId: string }) {
  const [busy, setBusy] = useState(false)
  const pick = async ([file]: File[]) => {
    setBusy(true)
    try {
      const im = await prepareImage(file, { maxSide: 1024 })
      onChange({ dataUrl: im.dataUrl, width: picture?.width ?? width, ratio: im.height / im.width }, await averageColor(im.dataUrl))
    } catch { useStore.getState().notify('This picture could not be opened. Try a JPG or PNG.', 'error') } finally { setBusy(false) }
  }
  if (busy) return <div className="mb-2.5"><Spinner label="Opening the picture…" /></div>
  if (!picture) return (
    <DropZone onFiles={pick} testId={testId} className="mb-2.5 !py-2.5">
      <span className="flex items-center gap-1.5 text-xs font-medium"><ImagePlus size={14} /> {what}</span>
    </DropZone>
  )
  return (
    <div className="mb-2.5 rounded-lg border border-black/12 bg-white p-2">
      <div className="flex items-center gap-2.5">
        <img src={picture.dataUrl} alt="" className="h-12 w-12 flex-none rounded border border-black/15 object-cover" />
        <label className="flex-1 text-xs font-medium text-[#4a463f]">Picture width (cm)
          <SizeInput value={picture.width} onChange={(w) => onChange({ ...picture, width: Math.min(20, Math.max(0.02, w)) })} className="mt-1" data-testid={`${testId}-width`} />
        </label>
        <button title="Remove the picture" aria-label="Remove the picture" className="self-start text-[#8a847a] hover:text-[#b42f2f]" onClick={() => onChange(undefined)} data-testid={`${testId}-remove`}><X size={15} /></button>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-[#8a847a]">How wide the picture is in real life. It repeats over the whole surface. A picture taken straight on, such as a shop's product picture, works best.</p>
    </div>
  )
}
