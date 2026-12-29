// The selected piece as a real 3D model instead of a simple shape: from a photo, or from a .glb file.
import { useRef, useState } from 'react'
import { Box, ImagePlus, RotateCw, Sofa, Sparkles } from 'lucide-react'
import { prepareImage } from '../../ai/image'
import { fromLibrary } from '../../core/library'
import { nextTurn, stretched } from '../../core/modelfit'
import type { FurnitureItem } from '../../core/types'
import { cloudOn, signIn } from '../cloud'
import { makeModel, modelFromFile } from '../models'
import { useStore } from '../store'
import { CreditLine, openLibrary } from './Library'
import { Button, Callout, Spinner } from './ui'

const cm = (v: number) => Math.round(v * 100)

export function RealLook({ item, onChange }: { item: FurnitureItem; onChange: (patch: Partial<FurnitureItem>) => void }) {
  const { user, access, readOnly, making, notify } = useStore()
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null), photo = useRef<HTMLInputElement>(null)
  if (readOnly) return null
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try { await fn() } catch (e) { notify((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const fromPhoto = (source: Blob) => run(async () => makeModel(item, await prepareImage(source, { maxSide: 1536 })))
  const off = item.model && stretched(item, item.model)
  const waiting = making.includes(item.id)
  // A flat rug has no shape to make.
  const photos = access?.canSpend !== false && cloudOn && item.kind !== 'rug'

  return (
    <div className="mb-3 rounded-lg border border-black/10 bg-white px-3 py-2.5" data-testid="real-look">
      <h4 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#4a463f]"><Box size={13} /> {item.model ? 'Real 3D model' : 'Make it look real'}</h4>
      {busy ? <Spinner label="One moment…" /> : waiting ? (
        <div data-testid="model-waiting"><Spinner label="Making the 3D model" /><p className="mt-1.5 text-xs text-[#6b665e]">This usually takes 4 to 8 minutes. You can carry on, or close the page and come back.</p></div>
      ) : item.model ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => onChange({ model: { ...item.model!, turn: nextTurn(item.model!.turn) } })} data-testid="model-turn"><RotateCw size={14} /> Turn the front</Button>
            <Button onClick={() => onChange({ model: undefined })} data-testid="model-remove">Simple shape</Button>
          </div>
          <Button className="mt-2 w-full" onClick={() => openLibrary(item.id)} data-testid="look-library"><Sofa size={14} /> Choose another look</Button>
          <p className="mt-2 text-xs text-[#6b665e]">It fills the exact size above.</p>
          {fromLibrary(item.model.id) && <CreditLine className="mt-1" />}
          {off && <div className="mt-2" data-testid="model-stretched"><Callout tone="warn">This model is stretched to fit the size above. At {cm(item.w)} cm wide, its own shape is about {cm(off.d)} cm deep and {cm(off.h)} cm high. Check the size, or turn the front.</Callout></div>}
        </>
      ) : (
        <div className="space-y-2">
          <Button className="w-full" onClick={() => openLibrary(item.id)} data-testid="look-library"><Sofa size={14} /> Choose from the library</Button>
          {photos && (user ? (
            <div className="flex gap-2">
              {item.photo && <Button variant="primary" className="flex-1" onClick={async () => fromPhoto(await (await fetch(item.photo!)).blob())} data-testid="model-from-photo"><Sparkles size={14} /> From my photo</Button>}
              <Button className="flex-1" onClick={() => photo.current?.click()}><ImagePlus size={14} /> {item.photo ? 'Another photo' : 'From a photo'}</Button>
            </div>
          ) : <Button className="w-full" onClick={() => signIn()}><Sparkles size={14} /> Sign in to make it from a photo</Button>)}
          <Button className="w-full" onClick={() => file.current?.click()} data-testid="model-file-button">Use a 3D file (.glb)</Button>
          <p className="text-xs text-[#8a847a]">{photos && user ? 'Best with one clear photo of the whole piece, a little from the side. It is sent to OpenRouter and Tencent to make the model.' : 'Some shops and phone scanning apps offer one. It stays the size you set above.'}</p>
        </div>
      )}
      <input ref={file} type="file" accept=".glb,model/gltf-binary" className="hidden" data-testid="model-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => modelFromFile(item, f)) }} />
      <input ref={photo} type="file" accept="image/*" className="hidden" data-testid="model-photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) fromPhoto(f) }} />
    </div>
  )
}
