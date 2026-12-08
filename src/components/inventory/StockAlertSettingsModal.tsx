import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Volume2, X } from 'lucide-react'
import { testAlarmSound, useAlarmStore } from '../../store/alarmStore'

/** Opened from Inventory > Stock Alert: the pop-up, its sound and the default alert limit. */
export const StockAlertSettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const store = useAlarmStore()
  const [alarm, setAlarm] = useState(store.notifyEnabled)
  const [sound, setSound] = useState(store.soundEnabled)
  const [limit, setLimit] = useState(String(store.defaultLimit))
  const [error, setError] = useState('')

  const limitNum = Number(limit)
  const limitOk = limit.trim() !== '' && Number.isInteger(limitNum) && limitNum >= 0

  const save = () => {
    if (!limitOk) {
      setError('Enter a whole number, 0 or more.')
      return
    }
    store.setNotifyEnabled(alarm)
    store.setSoundEnabled(sound)
    store.setDefaultLimit(limitNum)
    onClose()
  }

  const toggle = (on: boolean, set: (v: boolean) => void, title: string, desc: string) => (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-black/10 bg-white px-4 py-3">
      <div>
        <p className="text-xs font-black text-black">{title}</p>
        <p className="text-[11px] font-medium text-black/50">{desc}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={title} onClick={() => set(!on)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${on ? 'bg-accent-dark' : 'bg-black/15'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </div>
  )

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl border border-black/10 bg-white shadow-2xl animate-in zoom-in-95 duration-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-accent/30 bg-gradient-to-br from-accent/20 via-white to-accent/30 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black">
              <Bell className="w-5 h-5" />
            </span>
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-accent-dark">Inventory</p>
              <h3 className="text-base font-black tracking-tight text-black">Stock Alert</h3>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          {toggle(alarm, setAlarm, 'Low-stock alarm', 'A pop-up when a product or size is at or below its alert limit.')}
          {toggle(sound, setSound, 'Alarm sound', 'Beeps every few seconds until someone acknowledges the alarm.')}
          <label className="block">
            <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Default low-stock limit (units)</span>
            <input type="number" min={0} step={1} value={limit} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => { setLimit(e.target.value); setError('') }}
              className="w-full sm:max-w-[10rem] bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-accent" />
            <span className="mt-1.5 block text-[11px] font-medium text-black/50">
              Used for products and sizes without their own alert.{' '}
              {limitOk && limitNum > 0 ? `They alert at ${limitNum} or fewer.` : '0 means they alert only when out of stock.'}
            </span>
          </label>
          <button type="button" onClick={testAlarmSound} className="inline-flex items-center gap-2 rounded-xl border border-black/10 bg-white px-3.5 py-2 text-[10px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer">
            <Volume2 className="w-3.5 h-3.5" /> Test sound
          </button>
          {error && <p className="text-[11px] font-semibold text-red-600">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-black/10 bg-white px-5 py-3.5">
          <button type="button" onClick={onClose} className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer">Cancel</button>
          <button type="button" onClick={save} className="rounded-xl bg-accent-dark hover:brightness-90 px-5 py-2.5 text-[11px] font-black uppercase tracking-wider text-white transition-colors cursor-pointer">Save</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
