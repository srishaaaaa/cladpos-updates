// What to print is decided by the screen; thermal or sheet is asked every time (see PrintSettingsModal).
import type { ReactNode } from 'react'
import { create } from 'zustand'

export type PrintPrefs = { paper: 'thermal' | 'a4'; size: '58' | '80' | 'a4' | 'a5' }
export type RollWidth = 58 | 80
export type PrintJob = {
  /** print on a thermal roll of this width */
  thermal: (width: RollWidth) => void
  /** the page printed on an A4 / A5 sheet */
  sheet: () => ReactNode
}

const KEY = 'clad_print_prefs'
const DEFAULTS: PrintPrefs = { paper: 'thermal', size: '80' }

export const getPrintPrefs = (): PrintPrefs => {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || '') as PrintPrefs
    if ((p.paper === 'thermal' || p.paper === 'a4') && ['58', '80', 'a4', 'a5'].includes(p.size)) return p
  } catch { /* nothing saved yet */ }
  return DEFAULTS
}

export const savePrintPrefs = (p: PrintPrefs) => {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* storage blocked */ }
}

export const usePrintStore = create<{ job: PrintJob | null; ask: (job: PrintJob) => void; close: () => void }>((set) => ({
  job: null,
  ask: (job) => set({ job }),
  close: () => set({ job: null }),
}))

export const askPrint = (job: PrintJob) => usePrintStore.getState().ask(job)
