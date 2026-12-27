// The buttons for several picked pieces, on the plan and in the Furniture panel.
import { Copy, Group, RotateCw, Trash2, Ungroup } from 'lucide-react'
import { isGroup } from '../../core/move'
import { deletePicked, duplicatePicked, groupPicked, pickedIds, turnPicked, ungroupPicked } from '../arrange'
import { useStore } from '../store'

/** `small` leaves out the words on a phone, so the bar on the plan stays one line. */
export function PiecesActions({ small = false }: { small?: boolean }) {
  const grouped = useStore((s) => isGroup(s.project?.furniture ?? [], pickedIds(s.selection)))
  const cls = 'flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-black/5'
  const word = (text: string) => <span className={small ? 'sr-only md:not-sr-only' : ''}>{text}</span>
  return (
    <>
      <button className={cls} onClick={duplicatePicked} title="Copy (Ctrl+D)"><Copy size={15} /> {word('Copy')}</button>
      <button className={cls} onClick={() => turnPicked(90)} title="Turn together (R)"><RotateCw size={15} /> {word('Turn')}</button>
      {grouped
        ? <button className={cls} onClick={ungroupPicked} title="Ungroup (Ctrl+Shift+G)"><Ungroup size={15} /> {word('Ungroup')}</button>
        : <button className={cls} onClick={groupPicked} title="Keep together (Ctrl+G)"><Group size={15} /> {word('Group')}</button>}
      <button className={`${cls} text-[#b42f2f]`} onClick={deletePicked} title="Delete" aria-label="Delete the picked pieces"><Trash2 size={15} /></button>
    </>
  )
}
