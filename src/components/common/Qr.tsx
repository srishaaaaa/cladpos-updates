import { useMemo } from 'react'
import { create } from 'qrcode'

/* Synchronous QR to SVG path. */
function qrPath(text: string, margin = 2) {
  const { modules } = create(text, { errorCorrectionLevel: 'M' })
  const n = modules.size
  let d = ''
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!modules.get(y, x)) continue
      let w = 1
      while (x + w < n && modules.get(y, x + w)) w++
      d += `M${x + margin} ${y + margin}h${w}v1h-${w}z`
      x += w - 1
    }
  }
  return { d, size: n + margin * 2 }
}

export function Qr({ text, className, color = '#1A1A1A' }: { text: string; className?: string; color?: string }) {
  const q = useMemo(() => qrPath(text), [text])
  return (
    <svg viewBox={`0 0 ${q.size} ${q.size}`} className={className} shapeRendering="crispEdges" role="img" aria-label="UPI payment QR code">
      <rect width={q.size} height={q.size} fill="#fff" />
      <path d={q.d} fill={color} />
    </svg>
  )
}
