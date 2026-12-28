// The real sun in the 3D view: for a place, a day and a time, with north set on the plan.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { Pause, Play, X } from 'lucide-react'
import { homeBounds } from '../../core/cameras'
import { storeysOf, wholePlan } from '../../core/floors'
import { clock, momentAt, placeForZone, PLACES, sunAt, sunHours, sunLook, sunVector } from '../../core/sun'
import type { Project } from '../../core/types'
import { ceilingY, isOutdoor } from '../../core/walk'
import { narrow } from '../device'
import { useStore } from '../store'
import { inputCls } from './ui'

const homePlace = () => placeForZone(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? PLACES.find((p) => p.name === 'London')!
const placeOf = (p: Project) => PLACES.find((x) => x.name === p.sun?.city) ?? homePlace()

/** The sun as it stands now, or null while the plain light is on. */
export function useSun() {
  const project = useStore((s) => s.project)!
  const sun = useStore((s) => s.sun)
  return useMemo(() => selectedSun(project, sun), [sun, project.sun]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function selectedSun(project: Project, sun: { day: string; minutes: number } | null) {
  if (!sun) return null
  const place = placeOf(project), spot = sunAt(momentAt(sun.day, sun.minutes, place.zone), place.lat, place.lon)
  return { ...spot, dir: sunVector(spot, project.sun?.north ?? 0), ...sunLook(spot.height) }
}

/** The light in the editor's 3D view: from a fixed side, or from the real sun. */
export function Lights() {
  const sun = useSun()
  if (sun) return <SunLight {...sun} />
  return (
    <>
      <hemisphereLight args={['#ffffff', '#b9a58f', 1.1]} />
      <directionalLight key="plain" position={[-10, 18, 9]} intensity={2} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02}>
        <orthographicCamera attach="shadow-camera" args={[-20, 20, 20, -20, 0.5, 80]} />
      </directionalLight>
    </>
  )
}

function SunLight({ dir, strength, color, sky }: { dir: [number, number, number]; strength: number; color: string; sky: number }) {
  const project = useStore((s) => s.project)!
  const all = useStore((s) => s.allFloors || s.showRoof) && Boolean(project.otherFloors?.length)
  const { walls, rooms, otherFloors } = project
  const { centre: [x, z], span } = useMemo(() => homeBounds(all ? wholePlan(project) : project), [walls, rooms, otherFloors, all]) // eslint-disable-line react-hooks/exhaustive-deps
  const light = useRef<THREE.DirectionalLight>(null)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => { light.current!.target.position.set(x, 0, z); light.current!.target.updateMatrixWorld(); invalidate() }, [x, z, invalidate])
  const reach = span * 0.75 + 3, far = span * 1.5 + 10
  return (
    <>
      <hemisphereLight args={['#eaf1ff', '#b9a58f', 1.5 * sky]} />
      <directionalLight key={`sun ${reach}`} ref={light} color={color} intensity={3.4 * strength} position={[x + dir[0] * far, dir[1] * far, z + dir[2] * far]} castShadow={strength > 0} shadow-mapSize={[4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.02}>
        <orthographicCamera attach="shadow-camera" args={[-reach, reach, reach, -reach, 0.5, far * 2]} />
      </directionalLight>
      <Ceilings all={all} />
    </>
  )
}

/** Ceilings that nobody sees but that stop the sun, so it only comes in through windows and doors, as it really does. */
function Ceilings({ all }: { all: boolean }) {
  const project = useStore((s) => s.project)!
  const { walls, rooms, ceilingHeight, floor, otherFloors, stairs } = project
  const group = useMemo(() => {
    const g = new THREE.Group(), storeys = storeysOf(project), open = storeys.find((s) => !floor || s.floor.id === floor.id) ?? storeys[0]
    const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })
    for (const s of all ? storeys : [open]) for (const r of s.floor.rooms) {
      if (r.polygon.length < 3 || isOutdoor(r)) continue
      const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(x, y)))).rotateX(Math.PI / 2), unseen)
      // Just below the top of the walls, so no sun slips in over them.
      m.position.y = s.elevation - open.elevation + ceilingY(s.floor) - 0.015
      m.castShadow = true
      g.add(m)
    }
    return g
  }, [all, walls, rooms, ceilingHeight, floor, otherFloors, stairs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()), [group])
  return <primitive object={group} />
}

export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Place, day, time and north, under the 3D view. */
export function SunPanel() {
  const project = useStore((s) => s.project)!, sun = useStore((s) => s.sun), update = useStore((s) => s.update)
  const spot = useSun()
  const place = placeOf(project), north = project.sun?.north ?? 0
  const hours = useMemo(() => (sun ? sunHours(sun.day, place) : null), [sun?.day, place]) // eslint-disable-line react-hooks/exhaustive-deps
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing) return
    // The light of a whole day in about twelve seconds.
    const from = hours?.up ?? 360, to = hours?.down ?? 1200
    const timer = setInterval(() => {
      const now = useStore.getState().sun
      if (!now) return
      const next = now.minutes + 10
      useStore.setState({ sun: { ...now, minutes: next > to + 20 || next < from - 20 ? Math.max(0, from - 10) : next } })
    }, 160)
    return () => clearInterval(timer)
  }, [playing, hours])
  // A phone has little room, so there the rest opens on a tap.
  const [more, setMore] = useState(!narrow())
  if (!sun || !spot) return null
  const set = (patch: Partial<typeof sun>) => useStore.setState({ sun: { ...sun, ...patch } })
  const save = (patch: Project['sun'], key?: string) => update((p) => ({ ...p, sun: { ...p.sun, ...patch } }), key)
  return (
    <div className="absolute bottom-12 left-3 right-3 z-10 max-w-[420px] rounded-xl border border-black/10 bg-white p-3 text-xs shadow-lg sm:bottom-14 sm:right-auto sm:w-[380px]" role="group" aria-label="Sunlight" data-testid="sun-panel">
      <div className="flex items-center gap-2">
        <button onClick={() => setPlaying(!playing)} title={playing ? 'Stop' : 'Play the day'} aria-label={playing ? 'Stop' : 'Play the day'} className="flex-none rounded-lg bg-[#2f6f5e] p-2 text-white" data-testid="sun-play">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
        <input type="range" min={0} max={1439} step={5} value={sun.minutes} aria-label="Time of day" aria-valuetext={clock(sun.minutes)} onChange={(e) => { setPlaying(false); set({ minutes: +e.target.value }) }} className="min-w-0 flex-1 accent-[#2f6f5e]" data-testid="sun-time" />
        <span className="w-[4.6rem] flex-none whitespace-nowrap text-right text-sm font-semibold tabular-nums" data-testid="sun-clock">{clock(sun.minutes)}</span>
        <button onClick={() => useStore.setState({ sun: null })} title="Close" aria-label="Close" className="flex-none rounded p-1 hover:bg-black/5" data-testid="sun-close"><X size={15} /></button>
      </div>
      <p className="mt-1.5 text-[#6b665e]"><span data-testid="sun-hours">{spot.height <= 0 ? 'The sun is down. ' : ''}{hours ? `Sun from ${clock(hours.up)} to ${clock(hours.down)}.` : spot.height > 0 ? 'The sun does not go down on this day.' : 'The sun does not come up on this day.'}</span> <button aria-expanded={more} onClick={() => setMore(!more)} className="font-semibold underline" data-testid="sun-more">{more ? 'Show less' : 'Place, day and north'}</button></p>
      {more && <>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="font-medium">City nearby
          <select className={`${inputCls} mt-1 !py-1.5`} value={place.name} onChange={(e) => save({ city: e.target.value })} data-testid="sun-city">{PLACES.map((p) => <option key={p.name}>{p.name}</option>)}</select>
        </label>
        <label className="font-medium">Day
          <input type="date" className={`${inputCls} mt-1 !py-1.5`} value={sun.day} onChange={(e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) set({ day: e.target.value }) }} data-testid="sun-day" />
        </label>
      </div>
      <label className="mt-2 flex items-center gap-2 font-medium">
        <svg viewBox="-12 -12 24 24" width={30} height={30} className="flex-none" aria-hidden><circle r={11} fill="#f6f5f2" stroke="#d6d1c7" /><g transform={`rotate(${north})`}><path d="M0 -9 L4 3 L0 0.5 L-4 3 Z" fill="#c2452d" /><text y={10} fontSize={6.5} fontWeight={700} textAnchor="middle" fill="#1f1d1a">N</text></g></svg>
        North
        <input type="range" min={0} max={355} step={5} value={north} aria-valuetext={`${north} degrees clockwise from the top of the plan`} onChange={(e) => save({ north: +e.target.value }, 'north')} className="min-w-0 flex-1 accent-[#c2452d]" data-testid="sun-north" />
        <span className="w-9 flex-none text-right tabular-nums">{north}°</span>
      </label>
      <p className="mt-1 text-[#8a847a]">Turn the red arrow until it points north on your floor plan. Sunlight comes in through windows and glass doors. Buildings and trees outside are not counted.</p>
      </>}
    </div>
  )
}
