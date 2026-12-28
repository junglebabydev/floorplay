import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three/addons/controls/OrbitControls.js'
import { Eye, EyeOff, Scissors, Tag, Rotate3d, Square, Sparkles, Sun, Clapperboard, Footprints, House as HouseIcon, Layers, X } from 'lucide-react'
import { storeyHeight, storeysOf, wholePlan, withAllStairs, type Storey } from '../../core/floors'
import { labelPoint, polygonArea, roomAreaText } from '../../core/geometry'
import { moveItems, snapMove } from '../../core/move'
import { joinsOf } from '../../core/runs'
import type { Project, Stair, Vec2 } from '../../core/types'
import { buildStillHome, disposeObject, groundGeometry } from '../../three/scene'
import { buildFurniture, placeFurniture } from '../../three/furniture'
import { modelLoaded } from '../../three/modelstore'
import { useStore } from '../store'
import { editKeys, pickedIds, pickPiece } from '../arrange'
import { Mark } from './Mark'
import { Roof, RoofPanel } from './Roof'
import { Lights, SunPanel, today } from './Sun'

export const sceneRegistry: {
  home?: THREE.Object3D
  /** The other floors, while the whole house is shown. */
  rest?: THREE.Object3D
  furniture?: THREE.Object3D
  gl?: THREE.WebGLRenderer
  scene?: THREE.Scene
  camera?: THREE.PerspectiveCamera
  controls?: OrbitControlsImpl | null
  /** Walk mode: where the person stands. In a small room the camera is a little behind them. */
  standing?: Vec2
} = {}

/** Lets exports, renders and the walkthrough recorder reach the live renderer and camera. */
export function Registrar() {
  const { gl, scene, camera, controls } = useThree() as unknown as { gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControlsImpl | null }
  useEffect(() => {
    Object.assign(sceneRegistry, { gl, scene, camera, controls })
    return () => { if (sceneRegistry.gl === gl) Object.assign(sceneRegistry, { gl: undefined, scene: undefined, camera: undefined, controls: undefined }) }
  }, [gl, scene, camera, controls])
  return null
}

function centre(p: Project): [THREE.Vector3, number] {
  const xs: number[] = [], ys: number[] = []
  p.walls.forEach((w) => { xs.push(w.a[0], w.b[0]); ys.push(w.a[1], w.b[1]) })
  p.rooms.forEach((r) => r.polygon.forEach(([x, y]) => { xs.push(x); ys.push(y) }))
  if (!xs.length) return [new THREE.Vector3(0, 0, 0), 10]
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return [new THREE.Vector3((x0 + x1) / 2, 0, (y0 + y1) / 2), Math.max(x1 - x0, y1 - y0, 4)]
}

export interface House { storeys: Storey[]; /** The open floor, whose floor is at height 0 in the editor and View mode. */ open: Storey; /** Heights from there. */ bottom: number; top: number; roof: number }

/** The whole house while it is shown, or null while only the open floor is. */
export function useHouse(): House | null {
  const project = useStore((s) => s.project)!
  const all = useStore((s) => s.allFloors || (s.showRoof && Boolean(s.project!.roof)))
  const { walls, openings, stairs, rooms, ceilingHeight, floor, otherFloors } = project
  return useMemo(() => {
    if (!all || !otherFloors?.length) return null
    const storeys = storeysOf(project), open = storeys.find((s) => s.floor.id === floor!.id)!, last = storeys[storeys.length - 1]
    const top = last.elevation - open.elevation
    return { storeys, open, bottom: storeys[0].elevation - open.elevation, top, roof: top + storeyHeight(last.floor) }
  }, [all, walls, openings, stairs, rooms, ceilingHeight, floor, otherFloors]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The open floor. */
export function Home() {
  const project = useStore((s) => s.project)!
  const house = useHouse()
  const modelsReady = useStore((s) => s.modelsReady) // also counts the person's own pictures
  const { walls, openings, stairs, rooms, ceilingHeight, otherFloors } = project
  const home = useMemo(() => (house ? buildStillHome(project, house.open) : buildStillHome(withAllStairs(project))), [house, walls, openings, stairs, rooms, ceilingHeight, otherFloors, modelsReady]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { sceneRegistry.home = home; return () => disposeObject(home) }, [home])
  return <primitive object={home} />
}

/** The floors above and below it, when the whole house is shown. */
export function OtherFloors() {
  const house = useHouse()
  const show = useStore((s) => s.showFurniture)
  const modelsReady = useStore((s) => s.modelsReady)
  const group = useMemo(() => {
    const g = new THREE.Group()
    for (const s of house?.storeys ?? []) {
      if (s === house!.open) continue
      const one = new THREE.Group()
      one.position.y = s.elevation - house!.open.elevation
      one.add(buildStillHome(s.floor, s))
      if (show) for (const it of s.floor.furniture) { const f = buildFurniture(it, joinsOf(it, s.floor.furniture)); placeFurniture(f, it); one.add(f) }
      g.add(one)
    }
    return g
  }, [house, show, modelsReady]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { sceneRegistry.rest = group; return () => { sceneRegistry.rest = undefined; disposeObject(group) } }, [group])
  return <primitive object={group} />
}

/** The ground under the lowest floor on show. */
export function HomeGround() {
  const house = useHouse()
  const project = useStore((s) => s.project)!
  const { stairs, otherFloors } = project
  const under = useMemo(() => (house ? house.storeys[0].loose : withAllStairs(project).stairs), [house, stairs, otherFloors]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Ground stairs={under} y={house?.bottom} />
}

export function Ground({ color = '#e6e3dc', stairs, holes, y = 0 }: { color?: string; stairs?: Stair[]; holes?: Vec2[][]; y?: number }) {
  const geo = useMemo(() => groundGeometry(stairs, holes), [stairs, holes])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <mesh geometry={geo} position={[0, y - 0.02, 0]} receiveShadow>
      <meshStandardMaterial color={color} roughness={1} />
    </mesh>
  )
}

/** A picked piece in 3D follows the mouse or finger over its floor, and meets walls and other pieces as on the plan. Picking comes first, so turning the view never moves furniture. */
function useDrag3D(on: boolean) {
  const { gl, camera, controls } = useThree() as unknown as { gl: THREE.WebGLRenderer; camera: THREE.Camera; controls: OrbitControlsImpl | null }
  const moved = useRef(false), stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const start = (e: ThreeEvent<PointerEvent>, id: string) => {
    moved.current = false
    const { project: was, selection, tool } = useStore.getState()
    const ids = pickedIds(selection)
    if (!on || !was || e.nativeEvent.button !== 0 || !ids.includes(id) || tool !== 'select') return
    e.stopPropagation()
    stop.current?.()
    // The piece held comes first: the others keep their place next to it.
    const items = was.furniture.filter((f) => ids.includes(f.id)).sort((a, b) => Number(b.id === id) - Number(a.id === id))
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -e.point.y), from = e.point.clone(), ray = new THREE.Raycaster(), at = new THREE.Vector3()
    const key = `move3d:${id}:${Date.now()}`, finger = e.nativeEvent.pointerId, x0 = e.nativeEvent.clientX, y0 = e.nativeEvent.clientY
    if (controls) controls.enabled = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== finger || (!moved.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5)) return
      const r = gl.domElement.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2), camera)
      // Near the horizon a small step of the hand would be a huge one on the floor.
      if (!ray.ray.intersectPlane(floor, at) || at.distanceTo(from) > 60) return
      moved.current = true
      const by: Vec2 = [Math.round((at.x - from.x) * 100) / 100, Math.round((at.z - from.z) * 100) / 100]
      const to = ev.shiftKey ? by : snapMove(was, items, by, 0.1).by
      useStore.getState().update((p) => moveItems(p, items, to), key)
    }
    const end = (ev?: Event) => {
      if (ev && (ev as PointerEvent).pointerId !== finger) return
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end)
      if (controls) controls.enabled = true
      stop.current = null
    }
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end)
    stop.current = end
  }
  return { start, moved }
}

const pieceAt = (o: THREE.Object3D | null): string | undefined => { while (o && !o.userData.itemId) o = o.parent; return o?.userData.itemId }

export function Furniture({ movable = false }: { movable?: boolean }) {
  const items = useStore((s) => s.project!.furniture)
  const show = useStore((s) => s.showFurniture)
  const modelsReady = useStore((s) => s.modelsReady)
  const selection = useStore((s) => s.selection)
  const drag = useDrag3D(movable)
  const gl = useThree((s) => s.gl)
  // Rebuild a piece only when its shape changes; moving it just updates the transform.
  const cache = useRef(new Map<string, { key: string; obj: THREE.Group }>())
  const group = useMemo(() => new THREE.Group(), [])
  useEffect(() => {
    const seen = new Set<string>()
    for (const it of items) {
      seen.add(it.id)
      const joins = joinsOf(it, items)
      const key = `${it.kind}|${it.w}|${it.d}|${it.h}|${it.color}|${it.accent}|${it.elevation ?? 0}|${it.model && modelLoaded(it.model.id) ? `${it.model.id} ${it.model.turn}` : ''}|${joins ? JSON.stringify(joins) : ''}`
      let entry = cache.current.get(it.id)
      if (!entry || entry.key !== key) {
        if (entry) { group.remove(entry.obj); disposeObject(entry.obj) }
        entry = { key, obj: buildFurniture(it, joins) }
        cache.current.set(it.id, entry)
        group.add(entry.obj)
      }
      placeFurniture(entry.obj, it)
    }
    for (const [id, entry] of cache.current) if (!seen.has(id)) { group.remove(entry.obj); disposeObject(entry.obj); cache.current.delete(id) }
  }, [items, group, modelsReady])
  useEffect(() => { group.visible = show }, [show, group])
  useEffect(() => { sceneRegistry.furniture = group }, [group])
  const ids = pickedIds(selection), sel = items.filter((i) => ids.includes(i.id))
  return (
    <>
      <primitive object={group}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => { const id = pieceAt(e.object); if (id) drag.start(e, id) }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => { if (movable) gl.domElement.style.cursor = ids.includes(pieceAt(e.object) ?? '') ? 'move' : 'pointer' }}
        onPointerOut={() => { gl.domElement.style.cursor = '' }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation()
          // The end of a drag, or of turning the view, is not a click.
          if (e.delta > 6) { drag.moved.current = false; return }
          if (drag.moved.current) { drag.moved.current = false; return }
          const id = pieceAt(e.object)
          if (id) pickPiece(id, e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey)
        }} />
      {show && sel.map((f) => (
        <mesh key={f.id} position={[f.x, (f.elevation ?? 0) + 0.004, f.y]} rotation={[-Math.PI / 2, 0, (-f.rotation * Math.PI) / 180]}>
          <planeGeometry args={[f.w + 0.12, f.d + 0.12]} />
          <meshBasicMaterial color="#2f6f5e" transparent opacity={0.35} depthWrite={false} />
        </mesh>
      ))}
    </>
  )
}

type LabelRefs = React.MutableRefObject<Map<string, HTMLDivElement>>

/** Projects room label anchors to the screen each frame and moves plain DOM labels to match. Where labels would cover each other, the biggest room keeps its own. */
function LabelProjector({ els }: { els: LabelRefs }) {
  const rooms = useStore((s) => s.project!.rooms)
  const anchors = useMemo(() => [...rooms].sort((a, b) => polygonArea(b.polygon) - polygonArea(a.polygon)).map((r) => { const [x, y] = labelPoint(r.polygon); return { id: r.id, p: new THREE.Vector3(x, 0.3, y), wide: 0 } }), [rooms])
  const v = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera, size }) => {
    const taken: [x: number, y: number, half: number][] = []
    for (const a of anchors) {
      const el = els.current.get(a.id)
      if (!el) continue
      v.copy(a.p).project(camera)
      const x = (v.x * 0.5 + 0.5) * size.width, y = (-v.y * 0.5 + 0.5) * size.height, half = (a.wide || 100) / 2
      const visible = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && !taken.some(([tx, ty, th]) => Math.abs(tx - x) < th + half && Math.abs(ty - y) < 20)
      el.style.display = visible ? '' : 'none'
      if (!visible) continue
      // Its width only has to be measured once.
      a.wide ||= el.offsetWidth
      taken.push([x, y, a.wide / 2])
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
    }
  })
  return null
}

function LabelOverlay({ els }: { els: LabelRefs }) {
  const rooms = useStore((s) => s.project!.rooms)
  const show = useStore((s) => s.showLabels)
  if (!show) return null
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {rooms.map((r) => (
        <div key={r.id} ref={(el) => { if (el) els.current.set(r.id, el); else els.current.delete(r.id) }} className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-black/10 bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-[#1f1d1a] shadow-sm" style={{ display: 'none' }}>
          {r.name} <span className="font-normal text-[#6b665e]">{roomAreaText(r)} m²</span>
        </div>
      ))}
    </div>
  )
}

/** Draws the shadows again only when the home changes, and not on every frame: that is half of the drawing. `also` is anything else that needs a new picture. */
export function StillShadows({ also }: { also?: unknown }) {
  const { gl, invalidate } = useThree()
  const project = useStore((s) => s.project), { showFurniture, allFloors, modelsReady } = useStore()
  useEffect(() => { gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true; invalidate() }, [gl, invalidate, project, showFurniture, allFloors, modelsReady, also])
  return null
}

function Clipping() {
  // A roof hides what is cut anyway, and would be cut away itself.
  const cut = useStore((s) => s.cutWalls && !(s.showRoof && s.project!.roof))
  const top = useHouse()?.top ?? 0
  const { gl } = useThree()
  useEffect(() => {
    // In the whole house only the top floor is cut, so you can look into it.
    gl.clippingPlanes = cut ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), top + 1.25)] : []
  }, [cut, top, gl])
  return null
}

function CameraRig({ mode }: { mode: 'orbit' | 'top' }) {
  const project = useStore((s) => s.project)!
  const view = useStore((s) => s.view)
  const { camera, controls, size, invalidate } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: OrbitControlsImpl | null; invalidate: () => void; size: { width: number; height: number } }
  const house = useHouse()
  const key = `${project.id}|${project.walls.length > 0}|${mode}|${view}|${project.image?.scale}|${house?.bottom}|${house?.top}`
  useEffect(() => {
    const [c, wide] = centre(house ? { ...project, ...wholePlan(project) } : project)
    const tall = house ? house.roof - house.bottom : 0, span = Math.max(wide, tall) + tall * 0.35
    if (house) c.y = (house.bottom + house.roof) / 2
    // Fit the plan to the panel: use the narrower of the vertical and horizontal fields of view.
    const aspect = size.width / Math.max(size.height, 1)
    const vfov = (camera.fov * Math.PI) / 180
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect)
    const distance = (span * 0.62) / Math.tan(Math.min(vfov, hfov) / 2)
    if (mode === 'top') camera.position.set(c.x, c.y + distance, c.z + 0.01)
    else {
      const dir = new THREE.Vector3(-0.5, 0.85, 0.8).normalize()
      camera.position.copy(c).addScaledVector(dir, distance)
    }
    if (controls) { controls.target.copy(c); controls.update() } else camera.lookAt(c)
    invalidate()
  }, [key, controls]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** The web app passes the Walk, Render and Video actions; the in-chat view leaves them out (and their code). */
export function Viewer3D({ onWalk, onRender, onVideo, onStopVideo }: { onWalk?: () => void; onRender?: () => void; onVideo?: () => void; onStopVideo?: () => void }) {
  const { showFurniture, cutWalls, showLabels, showRoof, roofPanel, toggle, select, recording, sun } = useStore()
  const roofed = Boolean(useStore((s) => s.project!.roof)) && showRoof
  const hasRooms = useStore((s) => [s.project!, ...(s.project!.otherFloors ?? [])].some((f) => f.rooms.length > 0))
  const floors = useStore((s) => Boolean(s.project!.otherFloors?.length))
  const allFloors = useStore((s) => s.allFloors || roofed) && floors
  const [mode, setMode] = useState<'orbit' | 'top'>('orbit')
  const labelEls = useRef(new Map<string, HTMLDivElement>())
  // The plan listens to these keys itself. Without it on screen they still have to work.
  const alone = useStore((s) => s.view === '3d')
  useEffect(() => {
    if (!alone) return
    const onKey = (e: KeyboardEvent) => {
      const st = useStore.getState()
      if (!st.project || (e.target as HTMLElement).closest('input, textarea, select, [role="dialog"]') || st.viewOpen || st.walkOpen || st.renderOpen || st.settingsOpen || st.addOpen || st.suggestOpen || st.wallsOf) return
      if (e.key === 'Escape') select(null)
      else editKeys(e, centre(st.project)[0].toArray().filter((_, i) => i !== 1) as Vec2)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [alone, select])
  return (
    <div className="relative h-full w-full bg-gradient-to-b from-[#eef0ef] to-[#e4e1da]" data-testid="viewer-3d">
      <Canvas shadows frameloop="demand" camera={{ fov: 45, near: 0.05, far: 400, position: [-8, 12, 14] }} gl={{ preserveDrawingBuffer: true, antialias: true }} onPointerMissed={() => select(null)}>
        <Lights />
        <HomeGround />
        <Home />
        <OtherFloors />
        <Roof />
        <Furniture movable />
        <LabelProjector els={labelEls} />
        <Clipping />
        <StillShadows also={`${cutWalls} ${showLabels} ${showRoof} ${mode} ${sun?.day} ${sun?.minutes}`} />
        <OrbitControls makeDefault enableDamping maxPolarAngle={Math.PI * 0.495} />
        <CameraRig mode={mode} />
        <Registrar />
      </Canvas>
      <SunPanel />
      <RoofPanel />
      {!allFloors && !roofed && <LabelOverlay els={labelEls} />}
      <Mark className="absolute bottom-3 right-3" />
      <div className={`absolute right-3 top-3 z-10 flex-wrap justify-end gap-1.5 ${sun || (showRoof && roofPanel) ? 'hidden md:flex' : 'flex'}`}>
        {floors && <ToolbarButton active={allFloors} onClick={() => { if (roofed) useStore.setState({ showRoof: false, allFloors: false }); else toggle('allFloors') }} icon={<Layers size={15} />} label="All floors" testId="toggle-all-floors" />}
        <ToolbarButton active={showFurniture} onClick={() => toggle('showFurniture')} icon={showFurniture ? <Eye size={15} /> : <EyeOff size={15} />} label={showFurniture ? 'Hide furniture' : 'Show furniture'} testId="toggle-furniture" />
        <ToolbarButton active={cutWalls} onClick={() => toggle('cutWalls')} icon={<Scissors size={15} />} label="Cut walls" />
        <ToolbarButton active={showLabels} onClick={() => toggle('showLabels')} icon={<Tag size={15} />} label="Labels" />
        <ToolbarButton active={mode === 'top'} onClick={() => setMode(mode === 'top' ? 'orbit' : 'top')} icon={mode === 'top' ? <Rotate3d size={15} /> : <Square size={15} />} label={mode === 'top' ? '3D view' : 'Top view'} />
        {hasRooms && <ToolbarButton active={Boolean(sun)} onClick={() => useStore.setState({ roofPanel: false, sun: sun ? null : { day: today(), minutes: 15 * 60 } })} icon={<Sun size={15} />} label="Sunlight" testId="toggle-sun" />}
        {hasRooms && <ToolbarButton active={showRoof} onClick={() => useStore.setState({ showRoof: !showRoof, roofPanel: !showRoof, ...(!showRoof && { sun: null }) })} icon={<HouseIcon size={15} />} label="Roof" testId="toggle-roof" />}
        {onWalk && hasRooms && recording == null && <ToolbarButton active={false} onClick={onWalk} icon={<Footprints size={15} />} label="Walk inside" testId="open-walk" />}
        {onRender && <ToolbarButton active={false} onClick={() => { select(null); onRender() }} icon={<Sparkles size={15} />} label="Render" testId="open-render" />}
        {onVideo && <ToolbarButton active={false} onClick={onVideo} icon={<Clapperboard size={15} />} label="Video" testId="record-video" />}
      </div>
      {recording != null && (
        <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#1f1d1a] px-4 py-2 text-xs font-medium text-white shadow-lg" data-testid="recording">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#e25b4b]" />
          {recording < 0.2 ? 'Preparing lighting' : 'Recording walkthrough'} {Math.round(recording * 100)}%
          {onStopVideo && <button className="ml-1 rounded-full p-0.5 hover:bg-white/15" title="Stop" onClick={onStopVideo}><X size={13} /></button>}
        </div>
      )}
    </div>
  )
}

function ToolbarButton({ active, onClick, icon, label, testId }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; testId?: string }) {
  return (
    <button onClick={onClick} data-testid={testId} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-sm transition ${active ? 'border-[#2f6f5e] bg-[#2f6f5e] text-white' : 'border-black/10 bg-white text-[#1f1d1a] hover:bg-black/5'}`}>
      {icon}{label}
    </button>
  )
}
