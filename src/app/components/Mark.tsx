// The "Made with Floorimate" mark over pictures of the home on screen, so screenshots carry it too. A page cannot
// tell when a screenshot is taken, so it is always there. Saved files get theirs from `watermark.ts`.
import { WATERMARK } from '../brand'
import { watermarked } from '../pro'
import { useStore } from '../store'

export function Mark({ className = '' }: { className?: string }) {
  const license = useStore((s) => s.license)
  if (!watermarked(license)) return null
  return (
    <div data-testid="watermark" className={`pointer-events-none flex w-fit select-none items-center gap-1.5 whitespace-nowrap rounded-full bg-white/85 py-1 pl-1.5 pr-2.5 text-xs font-semibold text-[#1f1d1a] ${className}`}>
      <svg viewBox="0 0 20 20" className="h-4 w-4 flex-none" aria-hidden="true">
        <rect width="20" height="20" rx="5.6" fill="#2f6f5e" />
        <path d="M5 5h10v10H5zM10 5v6M5 11h10" fill="none" stroke="#fff" strokeWidth="1.6" />
      </svg>
      {WATERMARK}
    </div>
  )
}
