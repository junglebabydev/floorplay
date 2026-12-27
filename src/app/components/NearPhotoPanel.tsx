// Near-photo parts of walk mode: loading the saved view, and naming the makers of its furniture.
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import type { NearPhoto } from '../../three/nearphoto'
import { loadNearPhoto } from '../nearphoto'
import { useStore } from '../store'

/** Opens the saved near-photo view and gives it to the walk. Sits inside the canvas. */
export function NearPhotoLoader({ phone, onLoad, onFail }: { phone: boolean; onLoad: (n: NearPhoto | null) => void; onFail: () => void }) {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    let gone = false, near: NearPhoto | null = null
    void (async () => {
      try {
        const [{ data, outside }, { openNearPhoto }] = await Promise.all([loadNearPhoto(), import('../../three/nearphoto')])
        if (gone) return
        near = await openNearPhoto(gl, data, outside, phone ? 2048 : 4096)
        if (gone) near.dispose()
        else onLoad(near)
      } catch (e) {
        if (gone) return
        console.error('[near-photo]', e)
        useStore.getState().notify((e as Error).message, 'error')
        onFail()
      }
    })()
    return () => { gone = true; onLoad(null); near?.dispose() }
  }, [gl, phone]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** The makers of the furniture ask to be named wherever it shows. */
export const NearPhotoCredit = () => (
  <p className="pointer-events-auto whitespace-nowrap rounded-full bg-black/45 px-2.5 py-0.5 text-[11px] text-white" data-testid="near-credit">
    Furniture: <a className="underline" href="https://amazon-berkeley-objects.s3.amazonaws.com/index.html" target="_blank" rel="noreferrer">Amazon Berkeley Objects</a>, <a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, changed
  </p>
)
