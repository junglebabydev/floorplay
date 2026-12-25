import { useCallback, useState } from 'react'
import { AlertTriangle, Check, Circle, Loader2 } from 'lucide-react'
import type { Report, StepId, StepStatus } from '../pipeline'

const LABELS: Record<StepId, string> = {
  open: 'Opening your floor plan',
  trace: 'Finding the walls, doors and rooms, then building them in 3D',
  finishes: 'Matching the floors and walls to your photos',
  furniture: 'Working out what each piece is and its size',
  arrange: 'Putting the furniture in the rooms',
}

export type ProgressMap = Partial<Record<StepId, { status: StepStatus; detail?: string }>>

export function useProgress(): [ProgressMap, Report, () => void] {
  const [progress, setProgress] = useState<ProgressMap>({})
  const report = useCallback<Report>((step, status, detail) => setProgress((p) => ({ ...p, [step]: { status, detail } })), [])
  const reset = useCallback(() => setProgress({}), [])
  return [progress, report, reset]
}

/** What is happening, in plain words. Only the steps this run needs. */
export function ProgressSteps({ steps, progress }: { steps: StepId[]; progress: ProgressMap }) {
  return (
    <ul className="space-y-3" aria-live="polite" data-testid="progress">
      {steps.map((id) => {
        const { status, detail } = progress[id] ?? { status: 'waiting' as const, detail: undefined }
        return (
          <li key={id} className="flex gap-3">
            <span className="mt-0.5 flex-none">
              {status === 'running' && <Loader2 size={18} className="animate-spin text-[#2f6f5e]" />}
              {status === 'done' && <Check size={18} className="text-[#2f6f5e]" />}
              {status === 'error' && <AlertTriangle size={18} className="text-[#c0392b]" />}
              {(status === 'waiting' || status === 'skipped') && <Circle size={18} className="text-[#d6d2ca]" />}
            </span>
            <span>
              <span className={`block text-sm font-medium ${status === 'waiting' ? 'text-[#8a847a]' : ''}`}>{LABELS[id]}</span>
              {detail && <span className="block text-xs text-[#6b665e]">{detail}</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
