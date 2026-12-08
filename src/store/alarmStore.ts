import { create } from 'zustand'
import { alarmSound } from '../lib/alarmAudio'

// Stock alert choices (Settings and Inventory > Stock Alert), saved on this device.
const NOTIFY_KEY = 'clad_lowstock_notify'
const SOUND_KEY = 'clad_lowstock_sound'
const LIMIT_KEY = 'clad_lowstock_default'
const DEFAULT_LIMIT = 5

const read = (key: string): string | null => {
  try { return localStorage.getItem(key) } catch { return null }
}
const write = (key: string, value: string) => {
  try { localStorage.setItem(key, value) } catch { /* private mode: the choice just isn't remembered */ }
}

const cleanLimit = (n: number) => (Number.isFinite(n) ? Math.min(100000, Math.max(0, Math.floor(n))) : DEFAULT_LIMIT)

interface AlarmState {
  notifyEnabled: boolean
  soundEnabled: boolean
  /** Alert limit for products without their own. 0 = they alert only when out of stock. */
  defaultLimit: number
  setNotifyEnabled: (on: boolean) => void
  setSoundEnabled: (on: boolean) => void
  setDefaultLimit: (limit: number) => void
}

const initialNotify = read(NOTIFY_KEY) !== '0'
const initialSound = read(SOUND_KEY) !== '0'
const savedLimit = read(LIMIT_KEY)
alarmSound.allowed = initialNotify && initialSound

export const useAlarmStore = create<AlarmState>((set, get) => ({
  notifyEnabled: initialNotify,
  soundEnabled: initialSound,
  defaultLimit: savedLimit === null ? DEFAULT_LIMIT : cleanLimit(Number(savedLimit)),

  setNotifyEnabled: (on) => {
    write(NOTIFY_KEY, on ? '1' : '0')
    alarmSound.allowed = on && get().soundEnabled
    if (!on) alarmSound.stopAlert()
    set({ notifyEnabled: on })
  },

  setSoundEnabled: (on) => {
    write(SOUND_KEY, on ? '1' : '0')
    alarmSound.allowed = on && get().notifyEnabled
    if (!on) alarmSound.stopAlert()
    set({ soundEnabled: on })
  },

  setDefaultLimit: (limit) => {
    const next = cleanLimit(limit)
    write(LIMIT_KEY, String(next))
    set({ defaultLimit: next })
  },
}))

export const testAlarmSound = () => {
  void alarmSound.unlock()
  alarmSound.startAlert(true)
  window.setTimeout(() => alarmSound.stopAlert(), 2500)
}
