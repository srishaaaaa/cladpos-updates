// Membership & loyalty switches (same as Daddy's Home): which programmes run on bills, and which one
// a customer gets when they have both. Stored on store_settings (id = 1); saved straight away.
import { useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from './supabase'

export type ProgramMode = 'off' | 'membership' | 'loyalty' | 'both'
export type ProgramPriority = 'membership' | 'loyalty'
export type Programs = { mode: ProgramMode; priority: ProgramPriority }

export const DEFAULT_PROGRAMS: Programs = { mode: 'both', priority: 'membership' }
export const PROGRAMS_EVENT = 'pos:programs'

const cleanMode = (v: unknown): ProgramMode => (['off', 'membership', 'loyalty', 'both'].includes(String(v)) ? (v as ProgramMode) : 'both')
const cleanPriority = (v: unknown): ProgramPriority => (v === 'loyalty' ? 'loyalty' : 'membership')

let cache: Programs | null = null

export async function loadPrograms(): Promise<Programs> {
  if (!isSupabaseConfigured) return DEFAULT_PROGRAMS
  const { data, error } = await supabase.from('store_settings').select('program_mode, program_priority').eq('id', 1).maybeSingle()
  if (error || !data) return cache ?? DEFAULT_PROGRAMS // before migration 0047: both programmes run
  cache = { mode: cleanMode(data.program_mode), priority: cleanPriority(data.program_priority) }
  return cache
}

export async function savePrograms(next: Programs): Promise<Programs> {
  const { error } = await supabase.from('store_settings').update({ program_mode: next.mode, program_priority: next.priority }).eq('id', 1)
  if (error) throw new Error(/program_mode|program_priority/.test(error.message) ? 'Run migration 0047_program_switches.sql in Supabase first.' : error.message)
  cache = next
  window.dispatchEvent(new CustomEvent<Programs>(PROGRAMS_EVENT, { detail: next }))
  return next
}

export const membershipOn = (p: Programs) => p.mode === 'membership' || p.mode === 'both'
export const loyaltyOn = (p: Programs) => p.mode === 'loyalty' || p.mode === 'both'

/** The current switches; updates as soon as they are changed in Settings. */
export function usePrograms(): Programs {
  const [p, setP] = useState<Programs>(cache ?? DEFAULT_PROGRAMS)
  useEffect(() => {
    let live = true
    void loadPrograms().then((x) => { if (live) setP(x) })
    const on = (e: Event) => setP((e as CustomEvent<Programs>).detail)
    window.addEventListener(PROGRAMS_EVENT, on)
    return () => { live = false; window.removeEventListener(PROGRAMS_EVENT, on) }
  }, [])
  return p
}
