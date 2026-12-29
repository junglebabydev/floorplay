// View mode: a calm, full-screen way to look at a finished home, built for people who are not
// comfortable with 3D apps. Big buttons with plain words, On/Off switches that say their state,
// + and - buttons instead of gestures, a button per room, and a drawn floor plan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { OrbitControls as OrbitControlsImpl } from 'three/addons/controls/OrbitControls.js'
import { Box, Footprints, Layers, Map as MapIcon, Pencil, RotateCcw, Share2, Sofa } from 'lucide-react'
import { floorName, floorsOf, openFloorId, wholePlan, withAllStairs } from '../../core/floors'
import { labelPoint, roomAreaText } from '../../core/geometry'
import { overviewPreset, viewPresets, type CameraPreset } from '../../core/cameras'
import { planSvg } from '../../core/plansvg'
import { useStore } from '../store'
import { Mark } from './Mark'
import { SharePanel } from './SharePanel'
import { Roof } from './Roof'
import { Furniture, Home, HomeGround, OtherFloors, Registrar, StillShadows, sceneRegistry, useHouse } from './Viewer3D'

type Command = { kind: 'goto'; preset: CameraPreset; instant?: boolean } | { kind: 'zoom'; k: number }
interface Frame { top: number; bottom: number }

/** The space left for the picture between the title card and the control panel. */
function measureFrame(): Frame {
  const narrow = innerWidth <= 900
  const card = document.querySelector('[data-view-card]')?.getBoundingClientRect()
  const dock = document.querySelector('[data-view-dock]')?.getBoundingClientRect()
  return { top: narrow && card ? card.bottom : 0, bottom: dock ? dock.top : innerHeight }
}

function Environment() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.55
    return () => { scene.environment = null; env.dispose(); pmrem.dispose() }
  }, [gl, scene])
  return null
}

function Rig({ bus, lowWalls, cutAt, frame }: { /** Height of the floor whose walls are lowered. */ cutAt: number; bus: React.MutableRefObject<Command[]>; lowWalls: boolean; frame: React.MutableRefObject<Frame> }) {
  const { camera, gl, controls, size } = useThree() as unknown as { camera: THREE.PerspectiveCamera; gl: THREE.WebGLRenderer; controls: OrbitControlsImpl | null; size: { width: number; height: number } }
  const tween = useRef<{ p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; f0: number; f1: number; start: number; ms: number } | null>(null)
  const lastShift = useRef<number | null>(null)
  useEffect(() => { gl.clippingPlanes = lowWalls ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), cutAt + 1.3)] : [] }, [lowWalls, cutAt, gl])
  useEffect(() => () => { gl.clippingPlanes = [] }, [gl])
  useFrame(() => {
    const target = controls?.target ?? new THREE.Vector3()
    const cmd = bus.current.shift()
    if (cmd?.kind === 'goto') {
      const { preset } = cmd
      const t1 = new THREE.Vector3(...preset.target), p1 = new THREE.Vector3(...preset.pos)
      const portrait = size.width < size.height
      let f1 = preset.fov
      if (preset.lowWalls) {
        // Pull back so the whole home fits on portrait screens and between the panels.
        const free = Math.max(160, frame.current.bottom - frame.current.top)
        const k = Math.min(2.4, Math.max(portrait ? Math.min(1.7, 0.95 / (size.width / size.height)) : 1, (size.height / free) * 0.8))
        p1.sub(t1).multiplyScalar(k).add(t1)
      } else if (portrait) f1 = Math.min(85, preset.fov * 1.2)
      tween.current = { p0: camera.position.clone(), t0: target.clone(), p1, t1, f0: camera.fov, f1, start: performance.now(), ms: cmd.instant ? 0 : 900 }
    } else if (cmd?.kind === 'zoom') {
      const off = camera.position.clone().sub(target)
      const len = THREE.MathUtils.clamp(off.length() * cmd.k, 0.8, 60)
      tween.current = { p0: camera.position.clone(), t0: target.clone(), p1: target.clone().add(off.setLength(len)), t1: target.clone(), f0: camera.fov, f1: camera.fov, start: performance.now(), ms: 350 }
    }
    const tw = tween.current
    if (tw) {
      const k = tw.ms ? Math.min(1, (performance.now() - tw.start) / tw.ms) : 1
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      camera.position.lerpVectors(tw.p0, tw.p1, e)
      target.lerpVectors(tw.t0, tw.t1, e)
      camera.fov = tw.f0 + (tw.f1 - tw.f0) * e
      camera.updateProjectionMatrix()
      if (controls) controls.update(); else camera.lookAt(target)
      if (k >= 1) tween.current = null
    }
    // Keep the picture centred in the free space between the title card and the panel.
    const shift = (frame.current.top + frame.current.bottom) / 2 - size.height / 2
    if (shift !== lastShift.current) {
      lastShift.current = shift
      camera.setViewOffset(size.width, size.height, 0, -shift, size.width, size.height)
      camera.updateProjectionMatrix()
    }
  })
  useEffect(() => { lastShift.current = null }, [size.width, size.height])
  return null
}

type LabelRefs = React.MutableRefObject<Map<string, HTMLDivElement>>

/** Moves room names with the camera and hides those behind a wall when the walls are full height. */
function RoomLabels({ els, lowWalls, mainIds }: { els: LabelRefs; lowWalls: boolean; mainIds: Set<string> }) {
  const rooms = useStore((s) => s.project!.rooms)
  const anchors = useMemo(() => rooms.filter((r) => r.polygon.length >= 3).map((r) => { const [x, y] = labelPoint(r.polygon); return { id: r.id, p: new THREE.Vector3(x, 0.4, y), main: mainIds.has(r.id) } }), [rooms, mainIds])
  const v = useMemo(() => new THREE.Vector3(), [])
  const ray = useMemo(() => new THREE.Raycaster(), [])
  const hidden = useRef(new Set<string>())
  const last = useRef(0)
  useFrame(({ camera, size }) => {
    const now = performance.now()
    if (now - last.current > 150) {
      last.current = now
      hidden.current.clear()
      const home = sceneRegistry.home
      if (!lowWalls && home) {
        for (const a of anchors) {
          const dir = a.p.clone().sub(camera.position), dist = dir.length()
          ray.set(camera.position, dir.normalize()); ray.far = dist - 0.3
          if (ray.intersectObject(home, true).length) hidden.current.add(a.id)
        }
      }
    }
    const narrow = size.width <= 700
    for (const a of anchors) {
      const el = els.current.get(a.id)
      if (!el) continue
      v.copy(a.p).project(camera)
      const show = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && camera.position.distanceTo(a.p) > 2 && !hidden.current.has(a.id) && (!narrow || a.main)
      el.style.display = show ? '' : 'none'
      if (show) el.style.transform = `translate(${(v.x * 0.5 + 0.5) * size.width}px, ${(-v.y * 0.5 + 0.5) * size.height}px) translate(-50%, -50%)`
    }
  })
  return null
}

function Switch({ label, on, onClick, testId }: { label: string; on: boolean; onClick: () => void; testId?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} data-testid={testId}
      className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[13px] border-2 bg-white px-2 py-1 text-[15px] font-semibold sm:flex-row sm:justify-between sm:text-base ${on ? 'border-[#234c41] text-[#1f1d1a]' : 'border-[#d6d1c7] text-[#5d5850]'}`}>
      <span>{label}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold sm:text-sm ${on ? 'bg-[#234c41] text-white' : 'bg-[#ece8e0] text-[#5d5850]'}`}>{on ? 'On' : 'Off'}</span>
    </button>
  )
}

function Choice({ label, on, onClick, testId, big, icon }: { label: string; on: boolean; onClick: () => void; testId?: string; big?: boolean; icon?: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={on} data-testid={testId}
      className={`flex items-center justify-center gap-2 rounded-[13px] border-2 px-2 py-1 font-semibold leading-tight ${big ? 'min-h-[52px] text-base sm:min-h-[56px] sm:text-lg' : 'min-h-[48px] text-[15px] sm:text-base'} ${on ? 'border-[#234c41] bg-[#234c41] text-white' : 'border-[#d6d1c7] bg-white text-[#1f1d1a] hover:border-[#b9b2a5]'}`}>
      {icon}{label}
    </button>
  )
}

const cardButton = 'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-2 px-3 text-sm font-semibold'

export function ViewMode() {
  const project = useStore((s) => s.project)!
  const showFurniture = useStore((s) => s.showFurniture)
  const viewer = useStore(s => s.viewer)
  const readOnly = useStore(s => s.readOnly)
  const canShare = useStore(s => !s.viewer && (!s.access || s.access.owner === s.user?.id))
  const showMarks = useStore((s) => s.showMarks)
  const hasMarks = Boolean(project.marks?.length)
  const toggle = useStore((s) => s.toggle)
  const showFloor = useStore((s) => s.showFloor)
  const floors = useMemo(() => floorsOf(project), [project]), openId = openFloorId(project)
  const house = useHouse()
  const roofed = useStore((s) => s.showRoof) && Boolean(project.roof)
  const presets = useMemo(() => {
    if (!house) return viewPresets(project).map((p) => (p.id === 'overview' && floors.length > 1 ? { ...p, label: 'Whole floor' } : p))
    // The whole house: from further away, looking at its middle.
    const p = overviewPreset(wholePlan(project)), middle = (house.bottom + house.roof) / 2, k = 1.6
    const [tx, , tz] = p.target
    return [{ ...p, pos: [tx + (p.pos[0] - tx) * k, middle + p.pos[1] * k, tz + (p.pos[2] - tz) * k] as CameraPreset['pos'], target: [tx, middle, tz] as CameraPreset['target'] }]
  }, [project, house, floors])
  // Phones show names only for the rooms that have a button, so the whole-home view stays readable.
  const mainIds = useMemo(() => new Set(presets.map((p) => p.id.replace(/^room-/, ''))), [presets])
  const [mode, setMode] = useState<'3d' | '2d'>('3d')
  const [place, setPlace] = useState('overview')
  const [names, setNames] = useState(true)
  const [lowWalls, setLowWalls] = useState(true)
  const [plan, setPlan] = useState<'drawn' | 'original'>('drawn')
  const [sharing, setSharing] = useState(false)
  const bus = useRef<Command[]>([])
  const frame = useRef<Frame>({ top: 0, bottom: innerHeight })
  const zoomEl = useRef<HTMLDivElement>(null)
  const markEl = useRef<HTMLDivElement>(null)
  const labelEls = useRef(new Map<string, HTMLDivElement>())
  const drawn = useMemo(() => planSvg(withAllStairs(project)), [project])
  const hasOriginal = Boolean(project.image?.dataUrl)

  const goto = (id: string, instant = false) => {
    const preset = presets.find((p) => p.id === id) ?? presets[0]
    setPlace(preset.id)
    setLowWalls(preset.lowWalls)
    bus.current.push({ kind: 'goto', preset, instant })
  }
  useLayoutEffect(() => {
    const onResize = () => {
      frame.current = measureFrame()
      // Keep + / - / Reset clear of the panels on short screens.
      if (zoomEl.current) zoomEl.current.style.top = `${(frame.current.top + frame.current.bottom) / 2}px`
      if (markEl.current) markEl.current.style.bottom = `${innerHeight - frame.current.bottom + 10}px`
    }
    onResize()
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [mode, floors.length, presets.length])
  const all = Boolean(house)
  useEffect(() => { goto('overview', true) }, [all, openId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 2D: pan and zoom ----------
  const stage = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null)
  const pz = useRef({ s: 1, x: 0, y: 0, w: drawn.width, h: drawn.height })
  const apply = () => { if (content.current) content.current.style.transform = `translate(${pz.current.x}px, ${pz.current.y}px) scale(${pz.current.s})` }
  const fit = () => {
    const narrow = innerWidth <= 900
    const card = document.querySelector('[data-view-card]')?.getBoundingClientRect()
    const dock = document.querySelector('[data-view-dock]')?.getBoundingClientRect()
    const zoom = document.querySelector('[data-view-zoom]')?.getBoundingClientRect()
    const top = narrow && card ? card.bottom + 10 : 16, bottom = (dock?.top ?? innerHeight) - 10
    const left = narrow ? 10 : (card?.right ?? 0) + 16, right = innerWidth - (zoom?.left ?? innerWidth) + 10
    const aw = Math.max(120, innerWidth - left - right), ah = Math.max(120, bottom - top)
    const s = Math.min(aw / pz.current.w, ah / pz.current.h)
    pz.current = { ...pz.current, s, x: left + (aw - pz.current.w * s) / 2, y: top + (ah - pz.current.h * s) / 2 }
    apply()
  }
  const zoomAt = (cx: number, cy: number, k: number) => {
    const c = pz.current, s = Math.min(Math.max(c.s * k, 0.05), 12), kk = s / c.s
    pz.current = { ...c, s, x: cx - (cx - c.x) * kk, y: cy - (cy - c.y) * kk }
    apply()
  }
  useLayoutEffect(() => {
    if (mode !== '2d') return
    const img = plan === 'original' && project.image ? project.image : null
    pz.current = { ...pz.current, w: img ? img.width : drawn.width, h: img ? img.height : drawn.height }
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [mode, plan, drawn]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = stage.current
    if (!el || mode !== '2d') return
    const svg = content.current?.querySelector('svg')
    svg?.querySelector<SVGGElement>('#furniture')?.setAttribute('display', showFurniture ? 'inline' : 'none')
    svg?.querySelector<SVGGElement>('#room-labels')?.setAttribute('display', names ? 'inline' : 'none')
    svg?.querySelector<SVGGElement>('#marks')?.setAttribute('display', showMarks ? 'inline' : 'none')
  }, [mode, plan, drawn, showFurniture, names, showMarks])
  const pointers = useRef(new Map<number, [number, number]>())
  const pinch = useRef<{ d: number; mx: number; my: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => { (e.target as Element).setPointerCapture?.(e.pointerId); pointers.current.set(e.pointerId, [e.clientX, e.clientY]) }
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    pointers.current.set(e.pointerId, [e.clientX, e.clientY])
    if (pointers.current.size === 1) { pz.current = { ...pz.current, x: pz.current.x + e.clientX - prev[0], y: pz.current.y + e.clientY - prev[1] }; apply(); return }
    const [a, b] = [...pointers.current.values()]
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
    if (pinch.current) { pz.current = { ...pz.current, x: pz.current.x + mx - pinch.current.mx, y: pz.current.y + my - pinch.current.my }; zoomAt(mx, my, d / pinch.current.d) }
    pinch.current = { d, mx, my }
  }
  const onPointerUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); pinch.current = null }
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const zoomIn = () => (mode === '2d' ? zoomAt(innerWidth / 2, (frame.current.top + frame.current.bottom) / 2, 1.35) : bus.current.push({ kind: 'zoom', k: 0.72 }))
  const zoomOut = () => (mode === '2d' ? zoomAt(innerWidth / 2, (frame.current.top + frame.current.bottom) / 2, 1 / 1.35) : bus.current.push({ kind: 'zoom', k: 1.38 }))
  const reset = () => (mode === '2d' ? fit() : goto(place))
  const close = () => useStore.setState({ viewOpen: false })
  const roomCount = floors.reduce((n, f) => n + f.rooms.length, 0), pieceCount = floors.reduce((n, f) => n + f.furniture.length, 0)
  const showAll = (on: boolean) => { useStore.setState({ showRoof: false }); if (on !== useStore.getState().allFloors) toggle('allFloors') }

  return (
    <div className="fixed inset-0 z-40 bg-gradient-to-b from-[#eef0ef] to-[#e4e1da] text-[#1f1d1a]" data-testid="view-mode">
      <div className={`absolute inset-0 ${mode === '3d' ? '' : 'invisible'}`}>
        <Canvas shadows frameloop={mode === '3d' ? 'always' : 'never'} camera={{ fov: 45, near: 0.05, far: 400, position: [-8, 12, 14] }} gl={{ preserveDrawingBuffer: true, antialias: true }}>
          <Environment />
          <hemisphereLight args={['#ffffff', '#b9a58f', 0.9]} />
          <directionalLight position={[-10, 18, 9]} intensity={1.8} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02}>
            <orthographicCamera attach="shadow-camera" args={[-20, 20, 20, -20, 0.5, 80]} />
          </directionalLight>
          <HomeGround />
          <Home />
          <OtherFloors />
          <Roof />
          <Furniture />
          <OrbitControls makeDefault enableDamping maxPolarAngle={Math.PI * 0.495} />
          <Registrar />
          <StillShadows also={roofed} />
          <Rig bus={bus} lowWalls={lowWalls && !roofed} cutAt={house?.top ?? 0} frame={frame} />
          {names && !house && !roofed && <RoomLabels els={labelEls} lowWalls={lowWalls} mainIds={mainIds} />}
        </Canvas>
        {names && !house && !roofed && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {project.rooms.filter((r) => r.polygon.length >= 3).map((r) => (
              <div key={r.id} ref={(el) => { if (el) labelEls.current.set(r.id, el); else labelEls.current.delete(r.id) }} style={{ display: 'none' }}
                className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#d6d1c7] bg-white/95 px-2.5 py-1 text-xs font-semibold sm:text-sm">
                {r.name} <span className="font-normal text-[#5d5850]">{roomAreaText(r)} m²</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {mode === '2d' && (
        <div ref={stage} className="absolute inset-0 cursor-grab touch-none overflow-hidden bg-[#f4f3ef]" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={fit} data-testid="view-plan">
          <div ref={content} className="absolute left-0 top-0 origin-top-left rounded-lg bg-white shadow-[0_10px_40px_rgba(0,0,0,0.10)]" style={{ width: pz.current.w, height: pz.current.h }}>
            {plan === 'original' && project.image
              ? <img src={project.image.dataUrl} alt="The original floor plan" className="block h-full w-full select-none" draggable={false} />
              : <div className="h-full w-full [&>svg]:block [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: drawn.svg }} />}
          </div>
        </div>
      )}

      <div data-view-card className="absolute left-3 right-3 top-3 z-10 rounded-2xl border border-[#d6d1c7] bg-white px-4 py-3 shadow-[0_6px_24px_rgba(0,0,0,0.08)] sm:right-auto sm:max-w-[330px]">
        <h1 className="text-base font-bold leading-snug sm:text-lg">{project.name}</h1>
        <p className="mt-0.5 text-sm text-[#5d5850]">{floors.length > 1 ? `${floors.length} floors, ` : ''}{roomCount} rooms{pieceCount ? `, ${pieceCount} pieces of furniture` : ''}.<span className="hidden sm:inline"> Use the buttons at the bottom. Drag the picture to look around.</span></p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {canShare && <button onClick={() => setSharing(true)} className={`${cardButton} border-[#234c41] bg-[#234c41] text-white`} data-testid="view-share"><Share2 size={15} /> Share</button>}
          {!readOnly && !pieceCount && project.rooms.length > 0 && <button onClick={() => useStore.setState({ addOpen: true })} className={`${cardButton} border-[#d6d1c7] hover:border-[#b9b2a5]`} data-testid="view-add"><Sofa size={15} /> Add furniture</button>}
          {!viewer && <button onClick={close} className={`${cardButton} border-[#d6d1c7] hover:border-[#b9b2a5]`} data-testid="view-close"><Pencil size={15} /> {readOnly ? 'Back' : 'Edit'}</button>}
        </div>
      </div>

      {/* The original plan is the person's own picture, so it stays as it is. */}
      <div ref={markEl} className={`pointer-events-none absolute left-3 ${mode === '2d' && hasOriginal && plan === 'original' ? 'hidden' : ''}`}><Mark /></div>

      <div ref={zoomEl} data-view-zoom className="absolute right-3 top-1/2 z-10 grid -translate-y-1/2 gap-2 sm:right-4 sm:gap-2.5" role="group" aria-label="Zoom">
        {[['Zoom in', '+', zoomIn, 'view-zoom-in'], ['Zoom out', '−', zoomOut, 'view-zoom-out']].map(([label, sign, fn, id]) => (
          <button key={id as string} onClick={fn as () => void} title={label as string} aria-label={label as string} data-testid={id as string}
            className="grid h-[52px] w-[52px] place-items-center rounded-2xl border-2 border-[#d6d1c7] bg-white text-[28px] font-semibold shadow-[0_4px_16px_rgba(0,0,0,0.10)] sm:h-[60px] sm:w-[60px]">{sign as string}</button>
        ))}
        <button onClick={reset} title="Back to the start of this view" aria-label="Reset the view" data-testid="view-reset"
          className="grid h-[52px] w-[52px] place-items-center rounded-2xl border-2 border-[#d6d1c7] bg-white pt-1 text-xs font-bold shadow-[0_4px_16px_rgba(0,0,0,0.10)] sm:h-[60px] sm:w-[60px]"><RotateCcw size={20} />Reset</button>
      </div>

      <nav data-view-dock aria-label="Controls" className="absolute bottom-3 left-1/2 z-10 grid w-[min(900px,calc(100vw-24px))] -translate-x-1/2 gap-1.5 rounded-[20px] border border-[#d6d1c7] bg-white p-2 shadow-[0_8px_30px_rgba(0,0,0,0.12)] sm:gap-2 sm:p-2.5" style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}>
        <div className={`grid gap-1.5 sm:gap-2 ${roomCount ? 'grid-cols-3' : 'grid-cols-2'}`} role="group" aria-label="What to show">
          <Choice big label="3D model" icon={<Box size={22} />} on={mode === '3d'} onClick={() => setMode('3d')} testId="view-mode-3d" />
          {roomCount > 0 && <Choice big label="Walk inside" icon={<Footprints size={22} className="flex-none" />} on={false} onClick={() => useStore.setState({ walkOpen: { room: place.replace(/^room-/, '') } })} testId="view-walk" />}
          <Choice big label="Floor plan" icon={<MapIcon size={22} />} on={mode === '2d'} onClick={() => setMode('2d')} testId="view-mode-2d" />
        </div>
        {floors.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto sm:gap-2" role="group" aria-label="Floors">
            {floors.map((f) => <div key={f.id} className="grid min-w-[104px] flex-1"><Choice label={floorName(f)} on={!(house && mode === '3d') && f.id === openId} onClick={() => { showAll(false); showFloor(f.id) }} testId={`view-floor-${f.level}`} /></div>)}
            {mode === '3d' && <div className="grid min-w-[104px] flex-1"><Choice label="All floors" icon={<Layers size={18} className="flex-none" />} on={all} onClick={() => showAll(true)} testId="view-floor-all" /></div>}
          </div>
        )}
        {mode === '3d' && house ? null : mode === '3d' ? (
          <div className="grid grid-cols-3 gap-1.5 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:gap-2" role="group" aria-label="Go to a room">
            {presets.map((p) => <Choice key={p.id} label={p.label} on={place === p.id} onClick={() => { useStore.setState({ showRoof: false }); goto(p.id) }} testId={`view-place-${p.id}`} />)}
          </div>
        ) : hasOriginal ? (
          <div className="grid grid-cols-2 gap-1.5 sm:gap-2" role="group" aria-label="Which plan">
            <Choice label="Our layout" on={plan === 'drawn'} onClick={() => setPlan('drawn')} testId="view-plan-drawn" />
            <Choice label="Original plan" on={plan === 'original'} onClick={() => setPlan('original')} testId="view-plan-original" />
          </div>
        ) : null}
        <div className={`grid gap-1.5 sm:gap-2 ${['grid-cols-2', 'grid-cols-3', 'grid-cols-2 sm:grid-cols-4'][mode === '3d' ? Number(!house) + Number(Boolean(project.roof)) : Number(hasMarks)]}`} role="group" aria-label="Show or hide">
          <Switch label="Furniture" on={showFurniture} onClick={() => toggle('showFurniture')} testId="view-furniture" />
          {!(house && mode === '3d') && <Switch label="Room names" on={names} onClick={() => setNames(!names)} testId="view-names" />}
          {mode === '2d' && hasMarks && <Switch label="Markers" on={showMarks} onClick={() => toggle('showMarks')} testId="view-marks" />}
          {mode === '3d' && project.roof && <Switch label="Roof" on={roofed} onClick={() => toggle('showRoof')} testId="view-roof" />}
          {mode === '3d' && <Switch label="Low walls" on={lowWalls && !roofed} onClick={() => roofed ? (useStore.setState({ showRoof: false }), setLowWalls(true)) : setLowWalls(!lowWalls)} testId="view-walls" />}
        </div>
      </nav>
      {sharing && <SharePanel onClose={() => setSharing(false)} />}
    </div>
  )
}
