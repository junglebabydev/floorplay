import type { ImageInput } from './client'

export interface PreparedImage extends ImageInput {
  dataUrl: string
  /** Natural size of the original image. */
  width: number
  height: number
}

/**
 * Reads an image file and downsizes it for sending to a model (long side at most maxSide px).
 * Plans keep PNG so thin lines stay crisp; photos become JPEG.
 */
export async function prepareImage(file: Blob, opts: { maxSide?: number; keepPng?: boolean } = {}): Promise<PreparedImage> {
  const maxSide = opts.maxSide ?? 1568
  const bitmap = await createImageBitmap(file)
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  const png = opts.keepPng ?? false
  const dataUrl = canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9)
  const result = { dataUrl, mediaType: (png ? 'image/png' : 'image/jpeg') as ImageInput['mediaType'], base64: dataUrl.split(',')[1], width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return result
}

/** A small JPEG thumbnail for storing with a furniture item. */
export async function thumbnail(file: Blob, side = 480): Promise<string> {
  return (await prepareImage(file, { maxSide: side })).dataUrl
}

/** The part of a prepared picture inside `box` (0 to 1) with a little around it, as a small JPEG data URL. */
export async function cropImage(image: PreparedImage, box: { x: number; y: number; w: number; h: number }, side = 480): Promise<string> {
  const picture = new Image()
  picture.src = image.dataUrl
  await picture.decode()
  const W = picture.naturalWidth, H = picture.naturalHeight, pad = 0.06
  const x0 = Math.max(0, box.x - pad) * W, y0 = Math.max(0, box.y - pad) * H
  const w = Math.min(1, box.x + box.w + pad) * W - x0, h = Math.min(1, box.y + box.h + pad) * H - y0
  const k = Math.min(1, side / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * k))
  canvas.height = Math.max(1, Math.round(h * k))
  canvas.getContext('2d')!.drawImage(picture, x0, y0, w, h, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}
