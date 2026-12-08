import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Lock, Eye, EyeOff, AlertCircle, ShieldCheck, ChevronRight } from 'lucide-react'
import { useAdminAuthStore } from '../store/store'
import { BRAND_EN, BRAND_LOGO, BRAND_CITY, BRAND_ADDRESS } from '../lib/brand'
import { useLangStore } from '../store/langStore'
import { alarmSound } from '../lib/alarmAudio'

export default function AdminLogin() {
  const navigate = useNavigate()
  const location = useLocation()
  const { lang } = useLangStore()
  const l = (en: string, ta: string) => lang === 'ta' ? ta : en
  const login = useAdminAuthStore((state) => state.login)

  const [portalId, setPortalId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const from = (location.state as { from?: Location })?.from?.pathname || '/dashboard'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // Pre-unlock iOS audio context synchronously on user submit gesture
    void alarmSound.unlock()
    setError('')
    setLoading(true)
    const role = await login(portalId.trim(), password)
    setLoading(false)
    if (role === 'admin') {
      const destination = from === '/pos' ? '/dashboard' : from
      navigate(destination, { replace: true })
    } else if (role === 'staff') {
      navigate('/dashboard', { replace: true })
    } else {
      setError(l('Invalid Admin or Staff credentials', 'தவறான நிர்வாகி அல்லது பணியாளர் விவரங்கள்'))
    }
  }

  const gold = 'rgb(var(--accent-dark-rgb))'
  const deep = 'color-mix(in srgb, rgb(var(--accent-dark-rgb)) 35%, #000)'
  const label = 'mb-2.5 block text-[10px] font-bold uppercase tracking-[0.3em] text-white/70'
  const iconCls = 'pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-accent-dark'
  const field = 'w-full rounded-xl border border-accent-dark/50 bg-[#1A1815] py-3.5 pl-11 pr-12 text-[15px] text-[#F6EBD0] outline-none transition-all placeholder:text-white/35 focus:border-accent-dark focus:ring-4 focus:ring-accent-dark/30'
  const place = (BRAND_CITY || BRAND_ADDRESS || '').split(',').map(s => s.replace(/[-0-9\s]+$/, '').trim()).filter(Boolean).slice(-2).join(', ')

  return (
    <div className="relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-[#0B0A08] px-4 py-10 font-sans">
      <div className="pointer-events-none absolute inset-0 opacity-80" style={{ background: `radial-gradient(ellipse at top left, ${deep} 0%, transparent 55%), radial-gradient(ellipse at bottom right, ${deep} 0%, transparent 50%)` }} />
      <div className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-accent-dark/25 blur-[140px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 h-[520px] w-[520px] rounded-full bg-accent-dark/20 blur-[150px]" />

      <div className="relative z-10 grid w-full max-w-[900px] overflow-hidden rounded-[2rem] border border-accent-dark/40 bg-[#121110]/90 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl md:grid-cols-2">
        <div className="relative flex flex-col items-center justify-center border-b border-white/10 bg-gradient-to-br from-[#1F1B12] to-[#121110] px-8 py-10 text-center md:border-b-0 md:border-r md:py-14">
          <div className="relative">
            <div className="absolute -inset-5 rounded-full border border-accent-dark/20" />
            <div className="absolute -inset-10 hidden rounded-full border border-accent-dark/10 md:block" />
            <div className="relative h-28 w-28 overflow-hidden rounded-full bg-black p-3 ring-2 ring-accent/70 md:h-40 md:w-40 md:p-4" style={{ boxShadow: `0 0 60px -10px ${gold}` }}>
              <img src={BRAND_LOGO} alt={BRAND_EN} className="h-full w-full object-contain" />
            </div>
          </div>
          <h1 className="mt-8 font-serif text-[1.7rem] font-semibold uppercase leading-tight tracking-[0.06em] text-[#F6EBD0] md:mt-12 md:text-[2.1rem]">{BRAND_EN}</h1>
          <div className="mt-4 flex items-center justify-center gap-3" aria-hidden="true">
            <span className="h-px w-14 bg-gradient-to-r from-transparent to-white/30" />
            <span className="h-1.5 w-1.5 rotate-45 bg-accent-dark" style={{ boxShadow: `0 0 10px ${gold}` }} />
            <span className="h-px w-14 bg-gradient-to-l from-transparent to-white/30" />
          </div>
          {place && <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.35em] text-white/55">{place}</p>}
        </div>

        <div className="flex flex-col justify-center px-7 py-10 md:px-12 md:py-14">
          <p className="text-[10px] font-bold uppercase tracking-[0.35em] text-white/45">POS Terminal</p>
          <h2 className="mt-2 font-serif text-[2rem] font-semibold leading-tight text-[#F6EBD0]">{l('Welcome back', 'மீண்டும் வருக')}</h2>
          <p className="mt-2 text-sm text-white/55">{l('Enter your passcode to continue.', 'தொடர கடவுச்சொல்லை உள்ளிடவும்.')}</p>

          <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-6">
            <div>
              <label htmlFor="portal-id" className={label}>Portal ID</label>
              <div className="relative">
                <span className={iconCls}><ShieldCheck className="h-4 w-4" /></span>
                <input id="portal-id" type="text" autoComplete="username" placeholder="Enter portal ID" className={field}
                  value={portalId} onChange={(e) => { setPortalId(e.target.value); setError('') }} disabled={loading} required autoFocus />
              </div>
            </div>
            <div>
              <label htmlFor="portal-password" className={label}>{l('Security Passcode', 'நுழைவு கடவுச்சொல்')}</label>
              <div className="relative">
                <span className={iconCls}><Lock className="h-4 w-4" /></span>
                <input id="portal-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter passcode" className={field}
                  value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} disabled={loading} required />
                <button type="button" onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer rounded-full p-1.5 text-white/40 transition-colors hover:text-white"
                  aria-label={showPassword ? l('Hide password', 'கடவுச்சொல்லை மறை') : l('Show password', 'கடவுச்சொல்லை காட்டு')}>
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {error && (
                <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-red-400"><AlertCircle size={14} /> {error}</p>
              )}
            </div>
            <button type="submit" disabled={loading}
              className="group relative flex w-full cursor-pointer items-center justify-center gap-3 overflow-hidden rounded-xl py-4 text-[12px] font-bold uppercase tracking-[0.3em] text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
              style={{ background: `linear-gradient(to bottom, ${gold}, color-mix(in srgb, ${gold} 82%, #000))`, boxShadow: `0 18px 45px -10px ${gold}` }}>
              <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/20 to-transparent transition-all duration-700 group-hover:left-[110%]" />
              {loading ? l('Signing in...', 'உள்நுழைகிறது...') : l('Sign in', 'உள்நுழை')}
              <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </button>
          </form>
        </div>
      </div>
      <p className="relative z-10 mt-8 text-center text-[10px] font-bold uppercase tracking-[0.3em] text-white/35">{BRAND_EN} Terminal v1.0</p>
    </div>
  )
}
