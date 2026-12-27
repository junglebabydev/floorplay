// Walk mode: the home at eye level. Keys and mouse on a computer, a thumb stick and drag on phones.
// Walking is free and runs on the device. The Photo button hands the current view to the AI render.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { Camera, Footprints, SlidersHorizontal, X } from 'lucide-react'
import { homeBounds } from '../../core/cameras'
import { floorName, footing, openFloorId, storeyHeight, storeysOf, wholePlan, type Storey } from '../../core/floors'
import { pointInPolygon } from '../../core/geometry'
import { sunDirection } from '../../core/light'
import { EYE, roomSpot, storeyBlocks, walkFree, walkRooms, walkStep, type Blocks, type Spot } from '../../core/walk'
import { backWish, cutBehind, gentleBack, TRIM, viewSolids } from '../../core/smallroom'
import type { Vec2 } from '../../core/types'
import { ceilingOver } from '../../core/ceiling'
import { roofAt, roofShape } from '../../core/roof'
import { buildRoof } from '../../three/roof'
import { disposeObject } from '../../three/scene'
import { buildInterior, type Interior as InteriorFloor } from '../../three/interior'
import type { NearPhoto } from '../../three/nearphoto'
import { skyTexture } from '../../three/textures'
import { onTouch } from '../device'
import { nearPhotoOn, useNearPhoto } from '../nearphoto'
import { useStore } from '../store'
import { useSun } from './Sun'
import { Mark } from './Mark'
import { NearPhotoCredit, NearPhotoLoader, NearPhotoPanel } from './NearPhotoPanel'
import { Ground, Registrar, sceneRegistry } from './Viewer3D'

const WALK = 1.7, RUN = 3.2, TURN = 1.9
const KEYS: Record<string, [forward: number, side: number, turn: number]> = {
  KeyW: [1, 0, 0], KeyS: [-1, 0, 0], KeyA: [0, -1, 0], KeyD: [0, 1, 0],
  ArrowUp: [1, 0, 0], ArrowDown: [-1, 0, 0], ArrowLeft: [0, 0, -1], ArrowRight: [0, 0, 1],
}

/** Everything the controls change between frames, kept out of React so moving stays smooth. */
interface Walker { at: Vec2; /** Which floor, and the height of the feet: where they are, and as shown while they catch up. */ storey: number; y: number; climbing: boolean; shown: number; facing: number; tilt: number; /** How fast the keys turn the view, and how far it stands behind the person in a small room. */ turning: number; back: number; keys: Set<string>; fast: boolean; stick: Vec2; speed: Vec2; wake: () => void }

const DAYLIGHT_LOOK = { toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 0.95 }

const NOWHERE: Vec2 = [1e6, 1e6]
/** Two floors may have rooms with the same id. */
const roomKey = (storey: number, id: string) => `${storey}:${id}`

const dialogOpen = () => { const s = useStore.getState(); return s.renderOpen || s.settingsOpen || s.proOpen != null }

function Daylight({ phone, house, start }: { phone: boolean; house: Storey[]; start: number }) {
  const { gl, scene } = useThree()
  const project = useStore((s) => s.project)!
  const { centre: [cx, cy], span: wide } = useMemo(() => homeBounds(wholePlan(project)), [project])
  const last = house[house.length - 1], roof = last.elevation + storeyHeight(last.floor), bottom = house[0].elevation
  // Room for a house that is taller than it is wide.
  const span = house.length > 1 ? Math.max(wide, roof - bottom) + (roof - bottom) * 0.4 : wide
  // The sun picked in the 3D view, while it is up. Otherwise it stands where it lights the rooms best.
  const real = useSun(), plain = useMemo(() => sunDirection(house[start].floor), [house, start])
  const shines = real && real.height > 1, sun = shines ? real.dir : plain
  const light = useRef<THREE.DirectionalLight>(null)
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    const sky = skyTexture()
    scene.environment = env
    scene.environmentIntensity = 0.4
    scene.background = sky
    scene.fog = new THREE.Fog('#dfe7e6', 18, 76)
    return () => { scene.environment = null; scene.background = null; scene.fog = null; env.dispose(); sky?.dispose(); pmrem.dispose() }
  }, [gl, scene])
  useEffect(() => {
    const l = light.current!
    l.target.position.set(cx, 0, cy)
    l.target.updateMatrixWorld()
  }, [cx, cy])
  const reach = span * 0.8, size = phone ? 2048 : 4096
  return (
    <>
      <hemisphereLight args={['#ffffff', '#e9e2d8', 1.75]} />
      <directionalLight ref={light} color={shines ? real.color : '#fff1dc'} position={[cx + sun[0] * span * 1.6, sun[1] * span * 1.6, cy + sun[2] * span * 1.6]} intensity={shines ? 2.6 * real.strength : real ? 0 : 2.3} castShadow shadow-mapSize={[size, size]} shadow-bias={-0.00004} shadow-normalBias={0.02}>
        <orthographicCamera attach="shadow-camera" args={[-reach, reach, reach, -reach, 0.5, span * 3.4]} />
      </directionalLight>
    </>
  )
}

function Interior({ walker, house, blocks, phone, near, onReady, onRoom }: { walker: React.MutableRefObject<Walker>; house: Storey[]; blocks: Blocks[]; phone: boolean; near: NearPhoto | null; onReady: () => void; onRoom: (storey: number, id: string | null) => void }) {
  const project = useStore((s) => s.project)!
  const showFurniture = useStore((s) => s.showFurniture)
  const modelsReady = useStore((s) => s.modelsReady)
  const { gl, invalidate } = useThree()
  const inside = useMemo(() => {
    const shape = roofShape(project)
    const floors: InteriorFloor[] = house.map((s) => buildInterior(s, { roof: shape && ((q) => roofAt(shape, q)), cell: phone ? 0.3 : 0.25, furniture: showFurniture }))
    const root = new THREE.Group()
    root.add(...floors.map((f) => f.root))
    // Seen from the garden or a balcony. It keeps the sun out as a real one does.
    const roof = buildRoof(project)
    if (roof) root.add(roof)
    return { root, floors, roof }
  }, [house, showFurniture, phone, modelsReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const throughWalls = useStore((s) => s.throughWalls)
  const outsideWalls = useStore((s) => s.outsideWalls)
  const stepBack = useStore((s) => s.stepBack)
  const over = useMemo(() => house.map((s) => (s.floor.rooms.some((r) => r.ceiling) ? ceilingOver(s.floor, s.covered) : null)), [house])
  const solids = useMemo(() => house.map((s) => viewSolids(s, showFurniture)), [house, showFurniture])
  // Leaves out what is behind the person when the view has stepped back through it. Always there, because adding
  // it later would make every surface be prepared again, with a stutter.
  const cutter = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4), [])
  /** Whether the last picture asked for another one, so the time since then is real. */
  const running = useRef(false), shadowAge = useRef(0)
  const bounds = useMemo(() => homeBounds(wholePlan(project)), [project])
  const room = useRef<string | null>(null)
  useEffect(() => {
    gl.clippingPlanes = [cutter]
    return () => { gl.clippingPlanes = []; sceneRegistry.standing = undefined }
  }, [gl, cutter])
  useEffect(() => { inside.floors.forEach((f) => f.showOutside(outsideWalls)); near?.showOutside(outsideWalls); if (inside.roof) inside.roof.visible = outsideWalls; invalidate() }, [inside, near, outsideWalls, invalidate])
  useEffect(() => {
    sceneRegistry.home = near ? near.root : inside.root
    invalidate()
  }, [near, inside, invalidate])
  useEffect(() => invalidate(), [stepBack, invalidate])
  useEffect(() => {
    // Only doors move, so the sun's shadows are drawn again just for them.
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
    walker.current.wake = invalidate
    invalidate()
    let timer = 0
    // The floor you stand on first, then the ones next to it.
    const start = walker.current.storey
    const todo = inside.floors.map((f, i) => ({ f, far: Math.abs(i - start) })).sort((a, b) => a.far - b.far).map(({ f }) => f.bake)
    const work = () => {
      // Small pieces while the person is moving, so walking stays smooth from the start.
      const until = performance.now() + (running.current ? 5 : 18)
      while (performance.now() < until) if (todo[0].next().done) {
        todo.shift()
        invalidate()
        if (!todo.length) { onReady(); return }
      }
      timer = window.setTimeout(work, 0)
    }
    timer = window.setTimeout(work, 30)
    return () => { clearTimeout(timer); gl.shadowMap.autoUpdate = true; inside.floors.forEach((f) => f.dispose()); if (inside.roof) disposeObject(inside.roof) }
  }, [inside]) // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(({ camera, size }, delta) => {
    const w = walker.current, dt = running.current ? Math.min(delta, 0.05) : 1 / 60
    let forward = -w.stick[1], side = w.stick[0], turn = 0
    if (!dialogOpen()) for (const k of w.keys) { const [f, s, t] = KEYS[k]; forward += f; side += s; turn += t }
    w.turning += (turn * TURN - w.turning) * (1 - Math.exp(-dt * 14))
    if (Math.abs(w.turning) < 0.005 && !turn) w.turning = 0
    w.facing += w.turning * dt
    const l = Math.hypot(forward, side), k = (l > 1 ? 1 / l : 1) * (w.fast ? RUN : WALK)
    const c = Math.cos(w.facing), s = Math.sin(w.facing)
    const goal: Vec2 = [(forward * c - side * s) * k, (forward * s + side * c) * k]
    // Start and stop over a moment, as a person does.
    const ease = 1 - Math.exp(-dt * 11)
    w.speed = [w.speed[0] + (goal[0] - w.speed[0]) * ease, w.speed[1] + (goal[1] - w.speed[1]) * ease]
    const moving = Math.hypot(...w.speed) > 0.01
    const step: Vec2 = [w.speed[0] * dt, w.speed[1] * dt]
    if (moving) {
      // In short pieces, so no step of the stairs is skipped.
      const n = Math.ceil(Math.hypot(...step) / 0.08) || 1, part: Vec2 = [step[0] / n, step[1] / n]
      for (let i = 0; i < n; i++) {
        w.at = throughWalls ? walkFree(w.at, part, bounds) : walkStep(w.at, part, blocks[w.storey])
        Object.assign(w, footing(house, w, w.at))
      }
    } else w.speed = [0, 0]
    w.shown += (w.y - w.shown) * (1 - Math.exp(-dt * 9))
    const rising = Math.abs(w.y - w.shown) > 0.002
    if (!rising) w.shown = w.y
    const doors = inside.floors.map((f, i) => f.moveDoors(i === w.storey ? w.at : NOWHERE, dt)).some(Boolean)
    // Drawing the shadows costs more than the picture itself, so moving doors get new ones a few times a second.
    if (doors ? ++shadowAge.current >= 6 : shadowAge.current) { gl.shadowMap.needsUpdate = true; shadowAge.current = 0 }

    const cam = camera as THREE.PerspectiveCamera, fov = size.width < size.height ? 74 : 62
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix() }
    cam.rotation.set(w.tilt, -w.facing - Math.PI / 2, 0, 'YXZ')
    const inRoom = house[w.storey].floor.rooms.find((r) => r.polygon.length >= 3 && pointInPolygon(w.at, r.polygon)), now = inRoom?.id ?? null
    // In a small room the view steps back, through the wall behind if it must, so the room fits in the picture.
    const high = Math.tan((fov * Math.PI) / 360), lens = { high, wide: (high * size.width) / size.height, tilt: w.tilt }
    const wish = stepBack && !w.climbing ? gentleBack(w.at, w.facing, backWish(inRoom), lens, solids[w.storey]) : 0
    w.back += (wish - w.back) * (1 - Math.exp(-dt * (wish < w.back ? 16 : 5)))
    const settling = Math.abs(wish - w.back) > 0.003
    if (!settling) w.back = wish
    const fx = Math.cos(w.facing), fy = Math.sin(w.facing), eye: Vec2 = [w.at[0] - fx * w.back, w.at[1] - fy * w.back]
    // Under a low slope you bend down.
    const head = w.climbing ? null : over[w.storey], height = head ? Math.max(0.6, Math.min(EYE, head(eye) - 0.15, head(w.at) - 0.15)) : EYE
    cam.position.set(eye[0], w.shown + height, eye[1])
    sceneRegistry.standing = w.at
    const cut = w.back > 0 ? cutBehind(w.at, w.facing, w.back, solids[w.storey]) : null
    if (cut) { cutter.normal.set(cut.n[0], 0, cut.n[1]); cutter.constant = -(cut.at[0] * cut.n[0] + cut.at[1] * cut.n[1]) - TRIM } else { cutter.normal.set(0, 1, 0); cutter.constant = 1e4 }
    inside.floors.forEach((f, i) => f.clearDoors(w.back > 0.02 && i === w.storey ? eye : null, w.at))
    const key = roomKey(w.storey, now ?? '')
    if (key !== room.current) { room.current = key; onRoom(w.storey, now) }
    // Still pictures are not drawn again, which saves the phone's battery.
    running.current = Boolean(moving || rising || doors || w.turning || l || settling)
    if (running.current) invalidate()
  })
  return <primitive object={near ? near.root : inside.root} dispose={null} />
}

/** A thumb stick. Reports how far it is pushed, from -1 to 1 each way. */
function Stick({ onMove }: { onMove: (v: Vec2) => void }) {
  const knob = useRef<HTMLDivElement>(null)
  const held = useRef<number | null>(null)
  const R = 44
  const put = (x: number, y: number) => {
    const l = Math.hypot(x, y), k = l > R ? R / l : 1
    if (knob.current) knob.current.style.transform = `translate(${x * k}px, ${y * k}px)`
    onMove([(x * k) / R, (y * k) / R])
  }
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (held.current !== e.pointerId) return
    const b = e.currentTarget.getBoundingClientRect()
    put(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2)
  }
  const end = (e: React.PointerEvent) => { if (held.current === e.pointerId) { held.current = null; put(0, 0) } }
  return (
    <div role="group" aria-label="Walk" data-testid="walk-stick" className="grid h-32 w-32 touch-none select-none place-items-center rounded-full border-2 border-white/80 bg-black/25 shadow-[0_4px_16px_rgba(0,0,0,0.18)]"
      onPointerDown={(e) => { if (held.current != null) return; held.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); move(e) }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <div ref={knob} className="grid h-14 w-14 place-items-center rounded-full bg-white text-[#234c41] shadow-md"><Footprints size={24} /></div>
    </div>
  )
}

export function WalkMode() {
  const project = useStore((s) => s.project)!
  const first = useStore((s) => s.walkOpen)?.room
  const throughWalls = useStore((s) => s.throughWalls)
  const outsideWalls = useStore((s) => s.outsideWalls)
  const stepBack = useStore((s) => s.stepBack)
  const toggle = useStore((s) => s.toggle)
  const showFurniture = useStore((s) => s.showFurniture)
  const phone = useMemo(onTouch, [])
  const house = useMemo(() => storeysOf(project), [project])
  const rooms = useMemo(() => house.map((s) => {
    // Two rooms with one name get a number each, so the list can tell them apart.
    const seen = new Map<string, number>()
    return walkRooms(s.floor).map((r) => { const n = (seen.get(r.name) ?? 0) + 1; seen.set(r.name, n); return { room: r, name: n > 1 ? `${r.name} (${n})` : r.name } })
  }), [house])
  const [nearOn, setNearOn] = useState(false)
  const [near, setNear] = useState<NearPhoto | null>(null)
  const [nearOpen, setNearOpen] = useState(false)
  const saved = useNearPhoto((s) => (s.home === project.id ? s.saved : null))
  // The saved light always has the furniture in it.
  const furnished = showFurniture || nearOn
  const blocks = useMemo(() => house.map((_, i) => storeyBlocks(house, i, furnished)), [house, furnished])
  const start = useMemo(() => {
    const open = house.findIndex((s) => s.floor.id === openFloorId(project))
    return rooms[open].length ? open : Math.max(0, rooms.findIndex((r) => r.length))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const spotIn = (storey: number, id?: string): Spot & Pick<Walker, 'storey' | 'y' | 'climbing' | 'shown'> => {
    const room = (rooms[storey].find((r) => r.room.id === id) ?? rooms[storey][0])?.room, y = house[storey].elevation
    return { ...(room ? roomSpot(room, blocks[storey]) : { at: homeBounds(project).centre, facing: 0 }), storey, y, climbing: false, shown: y }
  }
  const walker = useRef<Walker>(null as unknown as Walker)
  if (!walker.current) walker.current = { ...spotIn(start, first), tilt: -0.06, turning: 0, back: 0, keys: new Set(), fast: false, stick: [0, 0], speed: [0, 0], wake: () => {} }
  const [room, setRoom] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [moved, setMoved] = useState(false)
  const [locked, setLocked] = useState(false)
  const [options, setOptions] = useState(false)
  const surface = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; far: number } | null>(null)

  const look = (dx: number, dy: number, k: number) => {
    const w = walker.current
    w.facing += dx * k
    w.tilt = THREE.MathUtils.clamp(w.tilt - dy * k, -1.25, 1.25)
    w.wake()
  }
  const goto = (key: string) => {
    const [storey, ...id] = key.split(':')
    Object.assign(walker.current, spotIn(+storey, id.join(':')), { speed: [0, 0], tilt: -0.06, turning: 0, back: 0 })
    walker.current.wake()
  }
  const photo = () => {
    if (dialogOpen()) return
    if (document.pointerLockElement) document.exitPointerLock()
    walker.current.keys.clear()
    walker.current.stick = [0, 0]
    useStore.setState({ renderOpen: true })
  }
  const arrive = (storey: number, id: string | null) => {
    setRoom(id && roomKey(storey, id))
    const floor = house[storey].floor.id
    if (useStore.getState().walkOpen?.floor !== floor) useStore.setState({ walkOpen: { room: first, floor } })
  }
  /** Leaves on the floor where you are. */
  const close = () => {
    const floor = house[walker.current.storey].floor.id
    useStore.setState({ walkOpen: null })
    useStore.getState().showFloor(floor)
  }

  useEffect(() => {
    useStore.getState().select(null)
    const w = walker.current
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
    const down = (e: KeyboardEvent) => {
      w.fast = e.shiftKey
      if (e.ctrlKey || e.metaKey || e.altKey || dialogOpen() || typing(e)) return
      if (e.code === 'KeyP' && !e.repeat) { photo(); return }
      if (!KEYS[e.code]) return
      e.preventDefault()
      w.keys.add(e.code)
      setMoved(true)
      w.wake()
    }
    const up = (e: KeyboardEvent) => { w.fast = e.shiftKey; w.keys.delete(e.code) }
    const stop = () => w.keys.clear()
    const lock = () => setLocked(document.pointerLockElement === surface.current)
    const mouse = (e: MouseEvent) => { if (document.pointerLockElement === surface.current) look(e.movementX, e.movementY, 0.0022) }
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', stop)
    document.addEventListener('pointerlockchange', lock)
    document.addEventListener('mousemove', mouse)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', stop)
      document.removeEventListener('pointerlockchange', lock)
      document.removeEventListener('mousemove', mouse)
      if (document.pointerLockElement) document.exitPointerLock()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const onDown = (e: React.PointerEvent) => {
    if (locked) { document.exitPointerLock(); return }
    if (drag.current) return
    setOptions(false)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    drag.current = { ...d, x: e.clientX, y: e.clientY, far: d.far + Math.hypot(dx, dy) }
    // Dragging pulls the picture along with the finger.
    look(-dx, -dy, phone ? 0.0052 : 0.0034)
    if (phone && drag.current.far > 30) setMoved(true)
  }
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    // A click without a drag hands the mouse over to looking around. Some browsers refuse, and dragging still works.
    if (e.type === 'pointerup' && e.pointerType === 'mouse' && d.far < 5) Promise.resolve(surface.current?.requestPointerLock?.()).catch(() => {})
  }

  const ground = house.find((s) => s.floor.level === 0)!
  const known = room && rooms.flatMap((list, i) => list.map((r) => roomKey(i, r.room.id))).includes(room)
  const switches: [key: 'outsideWalls' | 'throughWalls' | 'stepBack', on: boolean, label: string, hint: string, testId: string][] = [
    ['outsideWalls', outsideWalls, 'Show outside walls', 'Off hides them. The inner walls stay.', 'walk-outside'],
    ['throughWalls', throughWalls, 'Walk through walls', 'Off makes walls and furniture stop you.', 'walk-through'],
    ['stepBack', stepBack, 'See more in small rooms', 'The view steps back so the room fits.', 'walk-back'],
  ]
  const pill = 'rounded-full bg-[#1f1d1a]/80 px-4 py-2 text-center text-sm font-medium text-white'
  return (
    <div className="fixed inset-0 z-40 select-none bg-[#dfe6ea] text-[#1f1d1a]" data-testid="walk-mode">
      <Canvas shadows frameloop="demand" dpr={phone ? [1, 1.75] : [1, 2]} camera={{ fov: 62, near: 0.04, far: 200, position: [walker.current.at[0], walker.current.shown + EYE, walker.current.at[1]] }} gl={{ antialias: true, ...(near?.look ?? DAYLIGHT_LOOK) }}>
        {!near && <Daylight phone={phone} house={house} start={start} />}
        {!near && <Ground color="#a9b48f" stairs={ground.loose} holes={ground.floorHoles} />}
        {nearOn && saved && <NearPhotoLoader key={saved} phone={phone} saved={saved} onLoad={setNear} onFail={() => setNearOn(false)} />}
        <Interior walker={walker} house={house} blocks={blocks} phone={phone} near={near} onReady={() => setReady(true)} onRoom={arrive} />
        <Registrar />
      </Canvas>
      <div ref={surface} data-testid="walk-surface" aria-label="Drag to look around" className={`absolute inset-0 touch-none ${locked ? 'cursor-none' : 'cursor-grab active:cursor-grabbing'}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />

      <div className="absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center gap-2 sm:right-auto" style={{ marginTop: 'env(safe-area-inset-top)' }}>
        <button onClick={close} data-testid="walk-close" className="flex min-h-[48px] items-center gap-1.5 rounded-[13px] border-2 border-[#d6d1c7] bg-white px-3.5 text-base font-semibold"><X size={18} /> Leave</button>
        {rooms.some((r) => r.length) && (
          <select aria-label="Go to a room" value={known ? room : ''} onChange={(e) => { goto(e.target.value); e.target.blur() }} data-testid="walk-room"
            className="min-h-[48px] min-w-0 flex-1 truncate rounded-[13px] border-2 border-[#d6d1c7] bg-white px-3 text-base font-semibold sm:w-60 sm:flex-none">
            <option value="" disabled>Go to a room</option>
            {house.map((s, i) => {
              const list = rooms[i].map((r) => <option key={r.room.id} value={roomKey(i, r.room.id)}>{r.name}</option>)
              return house.length > 1 ? list.length > 0 && <optgroup key={s.floor.id} label={floorName(s.floor)}>{list}</optgroup> : list
            })}
          </select>
        )}
        <button onClick={() => { setOptions(!options); setNearOpen(false) }} aria-expanded={options} aria-label="View options" data-testid="walk-options" className="flex min-h-[48px] items-center gap-1.5 rounded-[13px] border-2 border-[#d6d1c7] bg-white px-3.5 text-base font-semibold"><SlidersHorizontal size={18} /> Walls</button>
        {options && (
          <div className="w-full rounded-[13px] border-2 border-[#d6d1c7] bg-white p-1 sm:absolute sm:right-0 sm:top-[56px] sm:w-[340px]" data-testid="walk-menu">
            {switches.map(([key, on, label, hint, id]) => (
              <button key={key} onClick={(e) => { toggle(key); e.currentTarget.blur() }} aria-pressed={on} data-testid={id} className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-[#f6f5f2]">
                <span><span className="block text-base font-semibold">{label}</span><span className="block text-[13px] text-[#5d5850]">{hint}</span></span>
                <span className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${on ? 'bg-[#234c41] text-white' : 'bg-[#ece8e0] text-[#5d5850]'}`}>{on ? 'On' : 'Off'}</span>
              </button>
            ))}
          </div>
        )}
        {nearPhotoOn && <NearPhotoPanel on={nearOn} setOn={setNearOn} open={nearOpen} setOpen={(v) => { setNearOpen(v); setOptions(false) }} />}
      </div>

      {locked && <div className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80 shadow" />}

      <div className={`pointer-events-none absolute inset-x-3 z-10 flex flex-col items-center gap-2 ${phone ? 'top-[132px]' : near ? 'bottom-9 px-40' : 'bottom-6 px-40'}`}>
        {nearOn && !near && !options && !nearOpen && <div className={pill} data-testid="near-loading">Opening the near-photo view…</div>}
        {!ready && !nearOn && !options && !nearOpen && <div className={pill} data-testid="walk-light">Working out the light…</div>}
        {options || nearOpen ? null : locked ? <div className={pill}>Press Esc to get your mouse back. Press P for a photo.</div>
          : !moved && <div className={pill} data-testid="walk-hint">{phone ? 'Push the circle to walk. Drag the picture to look around.' : 'Walk with W, A, S, D or the arrow keys. Drag to look around, or click to look with the mouse.'}</div>}
      </div>

      {near && <div className="pointer-events-none absolute inset-x-0 bottom-1 z-20 flex justify-center px-3 text-center" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}><NearPhotoCredit /></div>}

      <div className={`absolute inset-x-4 z-10 flex items-end justify-between ${near && phone ? 'bottom-9' : 'bottom-4'}`} style={{ marginBottom: 'env(safe-area-inset-bottom)', pointerEvents: 'none' }}>
        <div className="pointer-events-auto">{phone && <Stick onMove={(v) => { walker.current.stick = v; if (v[0] || v[1]) setMoved(true); walker.current.wake() }} />}</div>
        <div className="flex flex-col items-end gap-2">
          <Mark />
          <button onClick={photo} data-testid="walk-photo" title="Make a lifelike photo of this view with AI (P)"
            className={`pointer-events-auto flex items-center gap-2 font-semibold shadow-[0_4px_16px_rgba(0,0,0,0.18)] ${phone ? 'min-h-[52px] rounded-2xl border-2 border-[#d6d1c7] bg-white px-4 text-base' : 'min-h-[56px] rounded-2xl bg-[#234c41] px-6 text-lg text-white hover:bg-[#1c3d34]'}`}>
            <Camera size={22} /> Photo
          </button>
        </div>
      </div>
    </div>
  )
}
