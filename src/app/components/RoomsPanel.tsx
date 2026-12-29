import { useState } from 'react'
import { Camera, Copy, PanelsTopLeft, Sofa, Trash2 } from 'lucide-react'
import { prepareImage } from '../../ai/image'
import { readRoomFinish } from '../../ai/tasks'
import { aiReady } from '../../ai/hosted'
import { FLOOR_FINISHES, FLOOR_FINISH_LIST } from '../../core/catalog'
import { polygonArea, roomAreaText } from '../../core/geometry'
import { WALL_COLOR } from '../../core/paint'
import type { FloorFinish, Room } from '../../core/types'
import { duplicateRoom, pickInRoom } from '../arrange'
import { laterOnThisFloor, useStore } from '../store'
import { PicturePick } from './SurfacePicture'
import { CeilingFields } from './CeilingFields'
import { Button, Callout, DropZone, Field, inputCls, Section, Spinner } from './ui'

export function RoomsPanel() {
  const { project, selection, select, update, readOnly, ai, openSettings, notify, setTool } = useStore()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const p = project!
  const room = selection?.type === 'room' ? p.rooms.find((r) => r.id === selection.id) : undefined

  const setRoom = (patch: Partial<Room>, key?: string) => update((pr) => ({ ...pr, rooms: pr.rooms.map((r) => (r.id === room?.id ? { ...r, ...patch } : r)) }), key)

  const fromPhoto = async (files: File[]) => {
    if (!room) return
    if (!aiReady(ai)) { openSettings(true); return }
    setBusy(true)
    setNote('')
    const edit = laterOnThisFloor()
    try {
      const im = await prepareImage(files[0], { maxSide: 1024 })
      if (useStore.getState().readOnly) return
      const g = await readRoomFinish(ai, im, room.name)
      edit((pr) => ({ ...pr, rooms: pr.rooms.map((r) => (r.id === room.id ? { ...r, floor: g.floor, floorColor: g.floorColor, wallColor: g.wallColor, floorPicture: undefined, wallPicture: undefined } : r)) }))
      setNote(`${FLOOR_FINISHES[g.floor].label} floor. ${g.notes}`)
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <Section title={`Rooms (${p.rooms.length})`} aside={<Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setTool('room')}>+ Draw room</Button>}>
        {!p.rooms.length && <p className="text-sm text-[#6b665e]">No rooms yet. Trace the plan with AI or draw rooms with the Room tool.</p>}
        <ul className="space-y-1">
          {p.rooms.map((r) => (
            <li key={r.id}>
              <button onClick={() => select({ type: 'room', id: r.id })} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${room?.id === r.id ? 'bg-[#2f6f5e]/10 ring-1 ring-[#2f6f5e]/30' : 'hover:bg-black/5'}`}>
                <span className="h-4 w-4 flex-none rounded border border-black/15" style={{ background: r.floorColor }} />
                <span className="flex-1 truncate">{r.name}</span>
                <span className="text-xs tabular-nums text-[#8a847a]">{roomAreaText(r)} m²</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>

      {room && (
        <Section title="Selected room" reveal={room.id} aside={<button title="Delete room" className="text-[#b42f2f]" onClick={() => { update((pr) => ({ ...pr, rooms: pr.rooms.filter((r) => r.id !== room.id) })); select(null) }}><Trash2 size={15} /></button>}>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Button onClick={() => duplicateRoom(room.id)} data-testid="copy-room"><Copy size={15} /> Copy room</Button>
            <Button onClick={() => pickInRoom(room.id)} data-testid="pick-in-room"><Sofa size={15} /> Pick furniture</Button>
            {room.polygon.length > 2 && <Button className="col-span-2" onClick={() => useStore.setState({ wallsOf: room.id })} data-testid="room-walls"><PanelsTopLeft size={15} /> See each wall flat</Button>}
            <p className="col-span-2 text-xs text-[#8a847a]">A copy has the same walls, doors, windows and furniture. To move the room, drag the round handle in its middle on the plan. A wall shared with another room stays.</p>
          </div>
          <Field label="Name"><input className={inputCls} value={room.name} onChange={(e) => update((pr) => ({ ...pr, rooms: pr.rooms.map((r) => (r.id === room.id ? { ...r, name: e.target.value } : r)) }), `rname:${room.id}`)} /></Field>
          <p className="-mt-1 mb-2.5 text-xs text-[#8a847a]">
            {polygonArea(room.polygon).toFixed(1)} m² measured to wall centres{room.labelledArea ? ` · ${room.labelledArea} m² on the plan` : ''}
          </p>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Field label="Floor">
              <select className={inputCls} value={room.floorPicture ? 'own' : room.floor} data-testid="room-floor" onChange={(e) => { const f = e.target.value as FloorFinish; setRoom({ floor: f, floorColor: FLOOR_FINISHES[f].color, floorPicture: undefined }) }}>
                {room.floorPicture && <option value="own">Your picture</option>}
                {FLOOR_FINISH_LIST.map((f) => <option key={f} value={f}>{FLOOR_FINISHES[f].label}</option>)}
              </select>
            </Field>
            {!room.floorPicture && <Field label="Floor colour"><input type="color" className="h-[34px] w-12 cursor-pointer rounded-lg border border-black/12" value={room.floorColor} onChange={(e) => update((pr) => ({ ...pr, rooms: pr.rooms.map((r) => (r.id === room.id ? { ...r, floorColor: e.target.value } : r)) }), `rcol:${room.id}`)} /></Field>}
          </div>
          <PicturePick key={`f${room.id}`} testId="floor-picture" what="Use your own floor or tile picture" width={0.6} picture={room.floorPicture}
            onChange={(floorPicture, color) => setRoom({ floorPicture, floorColor: color ?? (floorPicture ? room.floorColor : FLOOR_FINISHES[room.floor].color) }, color || !floorPicture ? undefined : `rfpic:${room.id}`)} />
          <CeilingFields key={`c${room.id}`} room={room} setRoom={setRoom} />
          {!room.wallPicture && <Field label="Wall colour" hint="Every wall in this room, on this side only. A wall you coloured on its own keeps its colour.">
            <input type="color" className="h-[34px] w-12 cursor-pointer rounded-lg border border-black/12" value={room.wallColor ?? WALL_COLOR} onChange={(e) => update((pr) => ({ ...pr, rooms: pr.rooms.map((r) => (r.id === room.id ? { ...r, wallColor: e.target.value } : r)) }), `rwcol:${room.id}`)} data-testid="room-wall-color" />
          </Field>}
          <PicturePick key={`w${room.id}`} testId="wall-picture" what="Use your own wallpaper or wall tile picture" width={0.53} picture={room.wallPicture}
            onChange={(wallPicture, color) => setRoom({ wallPicture, wallColor: color ?? (wallPicture ? room.wallColor : undefined) }, color || !wallPicture ? undefined : `rwpic:${room.id}`)} />
          {room.wallPicture && <p className="-mt-1 mb-2.5 text-[11px] leading-snug text-[#8a847a]">On every wall of this room. For one wall only, click that wall instead.</p>}
          {readOnly ? null : busy ? <Spinner label="Reading the photo…" /> : (
            <DropZone onFiles={fromPhoto}>
              <span className="flex items-center gap-1.5 font-medium"><Camera size={15} /> Match the floor and walls from a photo</span>
              <span className="text-xs text-[#8a847a]">A photo of this room; AI picks the floor and the colours</span>
            </DropZone>
          )}
          {note && <div className="mt-2"><Callout>{note}</Callout></div>}
        </Section>
      )}
    </div>
  )
}
