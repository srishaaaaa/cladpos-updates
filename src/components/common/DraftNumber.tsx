import React, { useState } from 'react'

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number
  /** called with the parsed number on every keystroke (an empty box gives 0) */
  onValue: (n: number) => void
}

/**
 * Number box you can fully clear: while typing it shows exactly what was typed (even empty),
 * and goes back to showing the saved number when you leave the box.
 */
export const DraftNumber: React.FC<Props> = ({ value, onValue, onBlur, onWheel, placeholder = '0', ...rest }) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      {...rest}
      type="number"
      inputMode="decimal"
      // a zero shows as an empty box with a faint 0, so typing "1" gives 1 and never "01"
      value={draft ?? (value === 0 ? '' : String(value))}
      placeholder={placeholder}
      onWheel={(e) => { (e.target as HTMLInputElement).blur(); onWheel?.(e) }}
      onChange={(e) => {
        setDraft(e.target.value)
        onValue(Number(e.target.value) || 0)
      }}
      onBlur={(e) => { setDraft(null); onBlur?.(e) }}
    />
  )
}
