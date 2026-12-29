// The tour owns its renderer. The editor and Share panel can keep their cameras and controls.
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { dot } from '../core/geometry'
import { TRIM } from '../core/smallroom'
import { openFloorId } from '../core/floors'
import { roofAt, roofShape } from '../core/roof'
import { tourShots, type Shot, type TourOptions } from '../core/tour'
import type { Project } from '../core/types'
import { daylight, daylightEnvironment, DAYLIGHT_LOOK } from '../three/daylight'
import { buildInterior, type Interior } from '../three/interior'
import type { NearPhoto } from '../three/nearphoto'
import { buildRoof } from '../three/roof'
import { disposeObject, groundGeometry } from '../three/scene'
import { selectedSun } from './components/Sun'
import { onTouch } from './device'
import { loadNearPhoto, nearPhotoOn } from './nearphoto'
import { stampCanvas } from './watermark'

const W = 1920, H = 1080
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))

// Some browsers advertise MP4 but reject the encoder only after receiving the first frame.
async function capture(out: HTMLCanvasElement, play: (failed: () => boolean) => Promise<void>) {
  const formats = ['video/mp4;codecs=avc1.42E028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
  const stream = out.captureStream(30)
  try {
    for (const mimeType of formats) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue
      const chunks: Blob[] = []
      let recorder: MediaRecorder, failed = false
      try {
        recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 10_000_000 })
        recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
        recorder.onerror = () => { failed = true }
        recorder.start(500)
      } catch { continue }
      const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve() })
      try {
        await play(() => failed || recorder.state === 'inactive')
      } finally {
        if (recorder.state !== 'inactive') recorder.stop()
        await stopped
      }
      if (!failed && chunks.length) {
        const type = mimeType.split(';')[0]
        return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm' }
      }
    }
    throw new Error('This browser cannot record HD video. Try Chrome or Edge.')
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}

// Three attaches renderer-specific disposal listeners. Keep them off the live material and texture caches.
// Texture copies share the original image data.
function isolateMaterials(scene: THREE.Scene, anisotropy: number) {
  const materials = new Map<THREE.Material, THREE.Material>()
  const textures = new Map<THREE.Texture, THREE.Texture>()
  function copy(source: THREE.Material) {
    const known = materials.get(source)
    if (known) return known
    const material = source.clone()
    for (const [key, value] of Object.entries(material)) {
      if (!(value instanceof THREE.Texture)) continue
      let texture = textures.get(value)
      if (!texture) {
        texture = value.clone()
        texture.anisotropy = anisotropy
        textures.set(value, texture)
      }
      Object.assign(material, { [key]: texture })
    }
    materials.set(source, material)
    return material
  }
  scene.traverse((mesh) => {
    if (mesh instanceof THREE.Mesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material)
  })
  return () => {
    materials.forEach((m) => m.dispose())
    textures.forEach((t) => t.dispose())
  }
}

// Keep the scene linear until OutputPass applies the renderer's tone mapping and sRGB conversion.
function contactShadows(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const gpu = gl.getContext()
  if (!(gpu instanceof WebGL2RenderingContext) || !gl.extensions.has('EXT_color_buffer_float')) return
  const counts: Int32Array = gpu.getInternalformatParameter(gpu.RENDERBUFFER, gpu.RGBA16F, gpu.SAMPLES)
  const samples = counts.find((n) => n >= 2 && n <= 4)
  if (!samples) return
  const composer = new EffectComposer(gl, new THREE.WebGLRenderTarget(W, H, { samples, type: THREE.HalfFloatType }))
  const ao = new GTAOPass(scene, camera, W, H)
  ao.updateGtaoMaterial({ radius: 0.38, thickness: 0.45, samples: 12 })
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(ao)
  ao.setSize(W / 2, H / 2)
  composer.addPass(new OutputPass())
  return composer
}

interface Options extends Required<TourOptions> {
  sun: Parameters<typeof selectedSun>[1]
}

export async function recordTour(p: Project, mark: boolean, progress: (fraction: number) => void, signal: AbortSignal, options: Options) {
  const out = document.createElement('canvas')
  if (typeof MediaRecorder === 'undefined' || !out.captureStream) throw new Error('This browser cannot record video. Try Chrome or Edge.')
  out.width = W; out.height = H
  const ctx = out.getContext('2d')!
  const phone = onTouch()
  await frame()
  signal.throwIfAborted()
  const { house, shots } = tourShots(p, options)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, W / H, 0.04, 1000)
  const floors: Interior[] = []
  const gl = new THREE.WebGLRenderer({ antialias: true })
  const cleanup: (() => void)[] = []
  try {
    const gpu = gl.getContext()
    gl.setSize(W, H, false)
    const normalLook = { ...DAYLIGHT_LOOK, toneMappingExposure: 0.88 }
    Object.assign(gl, normalLook)
    gl.shadowMap.enabled = true
    gl.shadowMap.type = THREE.PCFShadowMap
    gl.shadowMap.autoUpdate = false
    const start = house.findIndex((s) => s.floor.id === openFloorId(p))
    cleanup.push(daylightEnvironment(gl, scene))
    cleanup.push(daylight(gl, scene, house, start, phone, selectedSun(p, options.sun)))
    scene.environmentIntensity = 0.28
    for (const light of scene.children) if (light instanceof THREE.HemisphereLight) light.intensity = 1.3
    const fog = scene.fog, sky = scene.background
    let near: NearPhoto | undefined
    if (nearPhotoOn && shots.some((s) => s.roomView)) {
      try {
        const { data, outside } = await loadNearPhoto(p.id, { project: p, options })
        const { openNearPhoto } = await import('../three/nearphoto')
        signal.throwIfAborted()
        near = await openNearPhoto(gl, data, outside, phone ? 2048 : 4096)
        cleanup.push(near.dispose)
      } catch { /* Use the regular tour when saved light is unavailable. */ }
      signal.throwIfAborted()
    }

    // Poly Haven (CC0), the same panorama as near-photo walking.
    const outside = near ? null : await new THREE.TextureLoader().loadAsync('../nearphoto/outside.jpg').catch(() => null)
    if (outside) {
      outside.colorSpace = THREE.SRGBColorSpace
      outside.mapping = THREE.EquirectangularReflectionMapping
      cleanup.push(() => outside.dispose())
    }
    signal.throwIfAborted()
    const base = house[0]
    const ground = new THREE.Mesh(groundGeometry(base.loose, base.floorHoles), new THREE.MeshStandardMaterial({ color: '#a9b48f', roughness: 1 }))
    ground.position.y = base.elevation - 0.02
    ground.receiveShadow = true
    scene.add(ground)
    cleanup.push(() => { ground.geometry.dispose(); ground.material.dispose() })
    const shape = roofShape(p), roof = buildRoof(p)
    if (roof) { scene.add(roof); cleanup.push(() => disposeObject(roof)) }

    for (const [i, storey] of house.entries()) {
      await frame()
      signal.throwIfAborted()
      const floor = buildInterior(storey, { cell: phone ? 0.3 : 0.25, furniture: options.showFurniture, roof: shape && ((q) => roofAt(shape, q)) })
      floors.push(floor)
      floor.poseDoors()
      scene.add(floor.root)
      let until = performance.now() + 12
      for (const fraction of floor.bake) {
        if (performance.now() < until) continue
        progress(0.18 * (i + fraction) / house.length)
        await frame()
        signal.throwIfAborted()
        until = performance.now() + 12
      }
      progress(0.18 * (i + 1) / house.length)
    }

    cleanup.push(isolateMaterials(scene, Math.min(phone ? 4 : 8, gl.capabilities.getMaxAnisotropy())))
    let composer: EffectComposer | undefined
    if (!near || shots.some((s) => s.kind === 'overview')) {
      try { composer = contactShadows(gl, scene, camera) } catch { /* Plain rendering is still available. */ }
    }
    function disposeComposer() {
      composer?.passes.forEach((pass) => pass.dispose())
      composer?.dispose()
      composer = undefined
    }
    cleanup.push(disposeComposer)
    let photo: NearPhoto | undefined
    function prepare(shot: Shot) {
      const overview = shot.kind === 'overview', view = shot.roomView
      photo = view && near
      const { pos } = shot.pose(0)
      floors.forEach((f, i) => {
        f.root.visible = !overview || i === shot.floor
        // Baked doors cannot be hidden. Use the regular scene for the entire pan.
        if (f.clearDoors(view && i === shot.floor ? [pos[0], pos[2]] : null, view?.ahead ?? [0, 0])) photo = undefined
      })
      Object.assign(gl, photo?.look ?? normalLook)
      if (roof) roof.visible = !!view || (shot.kind === 'orbit' && options.showRoof)
      const cut = overview || (shot.kind === 'orbit' && floors.length === 1 && !roof?.visible)
      gl.clippingPlanes = cut ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), house[shot.floor].elevation + 1.25)] : []
      if (view?.cut) {
        const { at, n } = view.cut
        gl.clippingPlanes = [new THREE.Plane(new THREE.Vector3(n[0], 0, n[1]), -dot(at, n) - TRIM)]
      }
      const panorama = view && outside
      ground.visible = !panorama
      scene.background = panorama || sky
      scene.backgroundIntensity = panorama ? 1.6 : 1
      scene.backgroundRotation.y = panorama ? Math.PI : 0
      scene.fog = view ? fog : null
      camera.fov = view?.fov ?? 52
      camera.updateProjectionMatrix()
      gl.shadowMap.needsUpdate = true
    }

    function draw(shot: Shot, t: number) {
      const { pos, look } = shot.pose(t)
      camera.position.set(...pos)
      camera.lookAt(...look)
      // The shot poses already include the storey elevation, just like the saved home.
      if (photo) gl.render(photo.root, camera)
      else if (composer && shot.kind !== 'orbit') {
        try {
          composer.render()
          if (t === 0 && gpu.getError() !== gpu.NO_ERROR) disposeComposer()
        } catch {
          disposeComposer()
          scene.overrideMaterial = null
          gl.setRenderTarget(null)
          gl.autoClear = true
        }
      }
      if (!photo && (!composer || shot.kind === 'orbit')) gl.render(scene, camera)
      if (gpu.isContextLost()) throw new Error('The graphics device stopped during the tour.')
      ctx.drawImage(gl.domElement, 0, 0)
      caption(ctx, shot.title)
      ctx.fillStyle = 'rgba(20, 18, 16, ' + Math.max(0, 1 - Math.min(t, 1 - t) * shot.duration / 0.18) + ')'
      ctx.fillRect(0, 0, W, H)
      if (photo) {
        ctx.save()
        ctx.font = '20px system-ui, sans-serif'
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)'
        const credit = 'Furniture: Amazon Berkeley Objects, CC BY 4.0, changed'
        ctx.fillRect(24, 24, ctx.measureText(credit).width + 24, 36)
        ctx.fillStyle = '#fff'
        ctx.fillText(credit, 36, 49)
        ctx.restore()
      }
      if (mark) stampCanvas(ctx, W, H)
    }

    // Warm both the cutaway and full-height shaders before the recorder sees a frame.
    for (const shot of new Map(shots.map((s) => [s.roomView?.cut ? 'cutRoom' : s.kind, s])).values()) {
      await frame()
      signal.throwIfAborted()
      prepare(shot)
      draw(shot, 0)
    }
    signal.throwIfAborted()
    const total = shots.reduce((s, shot) => s + shot.duration, 0)
    return await capture(out, async (failed) => {
      let elapsed = 0
      for (const shot of shots) {
        prepare(shot)
        const start = performance.now()
        for (;;) {
          signal.throwIfAborted()
          if (failed()) return
          const t = Math.min(1, (performance.now() - start) / 1000 / shot.duration)
          draw(shot, t)
          progress(0.2 + 0.8 * (elapsed + t * shot.duration) / total)
          if (t >= 1) break
          await frame()
        }
        elapsed += shot.duration
      }
    })
  } finally {
    floors.forEach((f) => f.dispose())
    cleanup.forEach((dispose) => dispose())
    gl.dispose()
    gl.forceContextLoss()
  }
}

function caption(ctx: CanvasRenderingContext2D, text: string) {
  ctx.save()
  ctx.font = '600 32px Inter, ui-sans-serif, system-ui, sans-serif'
  const w = Math.min(ctx.measureText(text).width + 36, W - 360)
  ctx.globalAlpha = 0.88; ctx.fillStyle = '#ffffff'
  ctx.beginPath(); ctx.roundRect(24, H - 76, w, 50, 25); ctx.fill()
  ctx.globalAlpha = 1; ctx.fillStyle = '#1f1d1a'; ctx.textBaseline = 'middle'
  ctx.fillText(text, 42, H - 51, w - 36)
  ctx.restore()
}
