// Near-photo walking: the light in a home is worked out beforehand (render/nearphoto.py) and saved as one file.
// So far only the sample home has one. Off unless the build has VITE_NEAR_PHOTO=sample. See "Near-photo walking" in
// the README.
import { lookCode } from '../core/nearphoto'
import type { Project } from '../core/types'

export const nearPhotoOn = import.meta.env.VITE_NEAR_PHOTO === 'sample'

const FILES = '../nearphoto/'
/** The look the sample home's file was made for. Any home that looks the same can use it. */
export const SAMPLE_CODE = '14f77e9526d0321cea93813ef4b6'

/** Whether there is a near-photo view that shows this home as it is now. */
export const hasNearPhoto = (p: Project) => nearPhotoOn && lookCode(p) === SAMPLE_CODE

async function download(name: string): Promise<Blob> {
  const res = await fetch(FILES + name).catch(() => null)
  if (!res?.ok) throw new Error('Could not load the near-photo view. Check your connection.')
  return res.blob()
}

/** The saved light, and the view outside the windows. */
export async function loadNearPhoto(): Promise<{ data: ArrayBuffer; outside: Blob }> {
  const [file, outside] = await Promise.all([download('sample.bin'), download('outside.jpg')])
  return { data: await file.arrayBuffer(), outside }
}
