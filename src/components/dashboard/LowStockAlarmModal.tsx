import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Volume2, VolumeX, Package } from 'lucide-react'
import { alarmSound } from '../../lib/alarmAudio'

export interface LowStockAlarmItem {
  id: string | number
  name: string
  category?: string
  stock: number
  alertLimit: number
}

/** Shown on the Inventory page only. It beeps until someone acknowledges it. */
export const LowStockAlarmModal: React.FC<{
  items: LowStockAlarmItem[]
  sound: boolean
  onAcknowledge: () => void
}> = ({ items, sound, onAcknowledge }) => {
  const open = items.length > 0

  useEffect(() => {
    if (!open || !sound) return
    void alarmSound.unlock()
    alarmSound.startAlert()
    return () => alarmSound.stopAlert()
  }, [open, sound])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-3xl bg-white shadow-2xl overflow-hidden border-2 border-red-300">
        <div className="bg-gradient-to-r from-red-600 to-orange-500 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="shrink-0 flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
              <AlertTriangle size={18} className="text-white" />
            </span>
            <div className="min-w-0">
              <p className="text-white font-black text-[15px] leading-tight">Low Stock Alarm Active</p>
              <p className="text-white/85 text-[12px] font-semibold leading-tight mt-0.5">
                {items.length} item{items.length === 1 ? '' : 's'} require{items.length === 1 ? 's' : ''} restocking
              </p>
            </div>
          </div>
          <span className="shrink-0 flex items-center gap-1.5 bg-white/20 text-white text-[10px] font-black uppercase tracking-wide px-2.5 py-1.5 rounded-full whitespace-nowrap">
            {sound ? <Volume2 size={12} /> : <VolumeX size={12} />}
            {sound ? 'Alarm Sounding' : 'Sound Muted'}
          </span>
        </div>

        <div className="px-5 py-4">
          <p className="text-[12px] text-gray-500 font-semibold mb-4">The audible alarm and visual alert will sound until acknowledged.</p>

          <div className="space-y-2.5 max-h-[45vh] overflow-y-auto hide-scrollbar pr-1">
            {items.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/50 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="shrink-0 flex h-9 w-9 items-center justify-center rounded-xl bg-white border border-red-200 text-red-600">
                    <Package size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-[13px] text-[#111111] break-words">{item.name}</p>
                    {item.category && <p className="text-[11px] text-gray-400">{item.category}</p>}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${item.stock <= 0 ? 'bg-red-600 text-white' : 'bg-orange-100 text-orange-700'}`}>
                    {item.stock} in stock
                  </span>
                  <p className="text-[10px] text-gray-400 mt-1">Alert limit: {item.alertLimit}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <p className="text-[11px] text-gray-400 font-medium max-w-[45%]">Silences sound until next low-stock alert.</p>
            <button type="button" onClick={onAcknowledge}
              className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white font-black text-[13px] px-5 py-3 rounded-xl shadow-lg shadow-red-600/30 transition-colors cursor-pointer">
              <VolumeX size={16} /> Silence Alarm &amp; Acknowledge
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
