// A short tour of the editor, shown once in a browser and again from the File menu. It points at the real buttons.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { onTouch } from '../device'
import { useStore } from '../store'
import { Button } from './ui'

const SEEN = 'floorplay.guide.v1'
export const useGuide = create<{ step: number | null }>(() => ({ step: null }))
export const startGuide = () => { useStore.setState({ view: innerWidth < 768 ? '2d' : 'split', selection: null, tool: 'select' }); useGuide.setState({ step: 0 }) }
const seen = () => { try { return localStorage.getItem(SEEN) != null } catch { return true } }
const markSeen = () => { try { localStorage.setItem(SEEN, '1') } catch { /* storage blocked: it may show again */ } }

/** `at` is the data-testid of what a step is about. */
const STEPS: { at: string; title: string; text: () => string }[] = [
  { at: 'plan-editor', title: 'This is your plan', text: () => (onTouch() ? 'Tap a piece of furniture, then drag it to move it. Drag anywhere else to move the plan, and zoom with two fingers.' : 'Drag furniture to move it. Click a wall, a door or a room to change it. Drag an empty spot to move the plan, and scroll to zoom.') },
  { at: 'tab-furniture', title: 'Add your furniture', text: () => 'Add a sofa, a bed or a whole kitchen here, or take photos of your own pieces. Red means that something does not fit.' },
  { at: 'tab-plan', title: 'Change the walls', text: () => 'Draw walls, doors, windows and stairs here. Set the scale first, so that every size is right.' },
  { at: 'view-3d', title: 'See it in 3D', text: () => 'Look at the plan, at the 3D home, or at both. In 3D, press Walk inside to walk through the rooms.' },
  { at: 'file-menu', title: 'Nothing gets lost', text: () => `Your home saves itself. ${onTouch() ? '' : 'Undo takes back a step. '}Under File you find Earlier versions, and this guide.` },
]

/** Shows the guide by itself the first time someone sees a plan in the editor. */
export function useFirstGuide() {
  const ready = useStore((s) => Boolean(s.project?.rooms.length && s.recentLoaded && !s.viewOpen && !s.walkOpen && !s.addOpen && !s.suggestOpen && !s.settingsOpen && !s.proOpen && !s.renderOpen))
  useEffect(() => {
    if (!ready || seen()) return
    // Someone who has made several homes knows the way.
    if (useStore.getState().recent.length > 2) { markSeen(); return }
    const t = setTimeout(startGuide, 700)
    return () => clearTimeout(t)
  }, [ready])
}

export function Guide() {
  const step = useGuide((s) => s.step)
  const [box, setBox] = useState<DOMRect | null>(null)
  const next = useRef<HTMLButtonElement>(null)
  const at = step == null ? null : STEPS[step].at
  useLayoutEffect(() => {
    if (!at) return
    const look = () => setBox(document.querySelector(`[data-testid="${at}"]`)?.getBoundingClientRect() ?? null)
    look()
    next.current?.focus()
    // The plan and the panels may still be finding their size.
    const t = setInterval(look, 250)
    addEventListener('resize', look)
    return () => { clearInterval(t); removeEventListener('resize', look) }
  }, [at])
  const close = () => { markSeen(); useGuide.setState({ step: null }) }
  if (step == null) return null
  const { title, text } = STEPS[step], last = step === STEPS.length - 1
  const W = Math.min(320, innerWidth - 24), H = 190
  // Below what it is about, else above it, else over its lower part.
  const top = !box ? innerHeight / 2 - H / 2 : box.bottom + H + 20 < innerHeight ? box.bottom + 12 : box.top - H - 12 > 0 ? box.top - H - 12 : Math.max(12, Math.min(innerHeight, box.bottom) - H - 24)
  const left = box ? Math.max(12, Math.min(innerWidth - W - 12, box.left + box.width / 2 - W / 2)) : innerWidth / 2 - W / 2
  return (
    <div className="fixed inset-0 z-[55]" role="dialog" aria-modal="true" aria-label="Short guide" data-testid="guide-card" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
      {box ? <div className="pointer-events-none absolute rounded-xl ring-4 ring-white" style={{ left: box.left - 3, top: box.top - 3, width: box.width + 6, height: box.height + 6, boxShadow: '0 0 0 4px #fff, 0 0 0 9999px rgba(20,18,15,0.5)' }} /> : <div className="absolute inset-0 bg-black/50" />}
      <div className="absolute flex flex-col rounded-2xl bg-white p-4 text-sm text-[#1f1d1a] shadow-2xl" style={{ left, top, width: W, minHeight: H }}>
        <p className="text-xs text-[#6b665e]">{step + 1} of {STEPS.length}</p>
        <h2 className="mt-1 text-base font-semibold">{title}</h2>
        <p className="mt-1 leading-relaxed text-[#4a463f]">{text()}</p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          {last ? <span /> : <Button variant="ghost" className="!px-1" onClick={close} data-testid="guide-skip">Skip</Button>}
          <span className="flex gap-2">
            {step > 0 && <Button onClick={() => useGuide.setState({ step: step - 1 })}>Back</Button>}
            <button ref={next} onClick={() => (last ? close() : useGuide.setState({ step: step + 1 }))} className="rounded-lg bg-[#2f6f5e] px-3 py-1.5 font-medium text-white hover:bg-[#285f51]" data-testid="guide-next">{last ? 'Start' : 'Next'}</button>
          </span>
        </div>
      </div>
    </div>
  )
}
