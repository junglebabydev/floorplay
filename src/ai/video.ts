// Pulls clear still frames out of a video in the browser, so walkthrough videos can be read like photos.
// The video itself never leaves the device.
import { measureFrame, pickFrames, samplesFor, type FrameSample } from '../core/frames'
import type { PreparedImage } from './image'

const SAMPLE_SIDE = 160

export async function extractFrames(file: Blob, count: number, signal?: AbortSignal, maxSide = 1024): Promise<PreparedImage[]> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error('This video format cannot be read by your browser. Try an MP4 or a few photos instead.'))
    })
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1
    const frameAt = async (t: number, side: number) => {
      signal?.throwIfAborted()
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); video.removeEventListener('seeked', done); resolve() }
        const timer = setTimeout(done, 4000)
        video.addEventListener('seeked', done)
        video.currentTime = Math.min(t, Math.max(0, duration - 0.05))
      })
      const k = Math.min(1, side / Math.max(video.videoWidth, video.videoHeight, 1))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(video.videoWidth * k))
      canvas.height = Math.max(1, Math.round(video.videoHeight * k))
      const ctx = canvas.getContext('2d', { willReadFrequently: side === SAMPLE_SIDE })!
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      return { canvas, ctx }
    }

    const samples: FrameSample[] = []
    const n = samplesFor(duration)
    for (let i = 0; i < n; i++) {
      const t = duration * ((i + 0.5) / n)
      const { canvas: { width, height }, ctx } = await frameAt(t, SAMPLE_SIDE)
      samples.push(measureFrame(t, ctx.getImageData(0, 0, width, height).data, width, height))
    }
    const times = pickFrames(samples, count)
    if (!times.length) throw new Error('No clear picture could be taken from this video. Try filming with the lights on, or add a few photos instead.')

    const frames: PreparedImage[] = []
    for (const t of times) {
      const { canvas } = await frameAt(t, maxSide)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      frames.push({ dataUrl, mediaType: 'image/jpeg', base64: dataUrl.split(',')[1], width: canvas.width, height: canvas.height })
    }
    return frames
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
