import { useRef } from 'react'
import { Calendar } from 'lucide-react'

/**
 * Date field that always shows dd-mm-yyyy with a calendar icon, whatever the browser language.
 * Clicking anywhere opens the browser's calendar. Value in and out is "YYYY-MM-DD", or "" when empty.
 */
export default function DateParts({ value, onChange, className = 'text-xs font-bold text-black', title }: {
  value: string
  onChange: (iso: string) => void
  className?: string
  title?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '')
  const shown = m ? `${m[3]}-${m[2]}-${m[1]}` : ''

  const open = () => {
    const el = ref.current
    if (!el) return
    try { el.showPicker() } catch { el.focus() }
  }

  return (
    <span title={title} onClick={open} className={`relative inline-flex items-center justify-between gap-2 whitespace-nowrap tabular-nums cursor-pointer ${className}`}>
      <span className={shown ? '' : 'opacity-60'}>{shown || 'dd-mm-yyyy'}</span>
      <Calendar className="w-3.5 h-3.5 shrink-0 opacity-80" />
      <input
        ref={ref}
        type="date"
        tabIndex={-1}
        aria-label={title || 'Date'}
        value={m ? `${m[1]}-${m[2]}-${m[3]}` : ''}
        onChange={e => onChange(e.target.value)}
        className="absolute inset-0 w-full h-full opacity-0 pointer-events-none"
      />
    </span>
  )
}
