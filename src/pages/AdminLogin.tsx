import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Lock, Eye, EyeOff, AlertCircle, ShieldCheck, ChevronRight } from 'lucide-react'
import { useAdminAuthStore } from '../store/store'
import { BRAND_EN, BRAND_TA, BRAND_SUBTITLE, BRAND_LOGO } from '../lib/brand'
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

  return (
    <div className="min-h-screen w-full relative overflow-x-hidden overflow-y-auto font-sans bg-[#0F0F0F] text-white flex items-center">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgb(var(--accent-rgb)/0.16),transparent_55%),linear-gradient(135deg,#120F0A_0%,#101010_45%,#1B1B1B_100%)]" />

      <div className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-10 py-8 lg:py-12 grid lg:grid-cols-2 gap-8 lg:gap-24 items-center">
        {/* Left: brand */}
        <section>
          <div className="w-20 h-20 lg:w-28 lg:h-28 rounded-3xl bg-black border border-accent/30 overflow-hidden shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)] p-2">
            <img src={BRAND_LOGO} alt={BRAND_EN} className="block w-full h-full object-contain" />
          </div>
          <div className="mt-6 lg:mt-8 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.06] border border-white/10">
            <span className="w-1.5 h-1.5 rounded-full bg-accent" />
            <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-white/80">{BRAND_SUBTITLE}</span>
          </div>
          <h1 className="mt-5 lg:mt-7 text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.05] bg-gradient-to-b from-white to-[#9A9A9A] bg-clip-text text-transparent">
            Next-Gen<br />POS Control.
          </h1>
          <p className="mt-4 lg:mt-7 max-w-md text-sm lg:text-base leading-relaxed text-white/50">
            Seamlessly manage orders, analytics, and digital invoices for {BRAND_EN} through a unified, hyper-fast portal.
          </p>
          {BRAND_TA && BRAND_TA !== BRAND_EN && <p className="mt-2 text-xs font-semibold text-white/40">{BRAND_TA}</p>}
        </section>

        {/* Right: glass card */}
        <section className="w-full max-w-md lg:ml-auto">
          <div className="rounded-[2.25rem] bg-white/[0.06] backdrop-blur-xl border border-white/10 p-6 sm:p-10 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
            <h2 className="text-2xl font-bold text-white">Welcome Back</h2>
            <p className="mt-1.5 text-sm text-white/45">{l('Enter your admin or staff credentials to access the terminal.', 'பில்லிங் மற்றும் சரக்கு இருப்பு நிர்வாகத்தை அணுக பயனர் விவரங்களை உள்ளிடவும்.')}</p>

            <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-5">
              <div>
                <label htmlFor="portal-id" className="block text-[10px] font-bold uppercase tracking-[0.2em] text-white/60 mb-2.5 ml-1">Portal ID</label>
                <div className="relative">
                  <ShieldCheck size={16} className="absolute left-5 top-1/2 -translate-y-1/2 text-white/40" />
                  <input id="portal-id" type="text" autoComplete="username" placeholder="Enter portal ID" className="w-full bg-black/70 border border-accent/50 focus:border-accent rounded-2xl pl-12 py-4 text-white text-sm font-semibold focus:outline-none transition-all placeholder:text-white/25 placeholder:font-normal pr-4"
                    value={portalId} onChange={(e) => { setPortalId(e.target.value); setError('') }} disabled={loading} required autoFocus />
                </div>
              </div>
              <div>
                <label htmlFor="portal-password" className="block text-[10px] font-bold uppercase tracking-[0.2em] text-white/60 mb-2.5 ml-1">{l('Portal Password', 'நுழைவு கடவுச்சொல்')}</label>
                <div className="relative">
                  <Lock size={16} className="absolute left-5 top-1/2 -translate-y-1/2 text-white/40" />
                  <input id="portal-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="••••••••" className="w-full bg-black/70 border border-accent/50 focus:border-accent rounded-2xl pl-12 py-4 text-white text-sm font-semibold focus:outline-none transition-all placeholder:text-white/25 placeholder:font-normal pr-12"
                    value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} disabled={loading} required />
                  <button type="button" onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-5 top-1/2 -translate-y-1/2 text-white/40 hover:text-accent transition-colors cursor-pointer"
                    aria-label={showPassword ? l('Hide password', 'கடவுச்சொல்லை மறை') : l('Show password', 'கடவுச்சொல்லை காட்டு')}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {error && (
                  <p role="alert" className="text-xs text-[#F2A7A7] font-semibold mt-3 ml-1 flex items-center gap-1.5"><AlertCircle size={14} /> {error}</p>
                )}
              </div>
              <button type="submit" disabled={loading}
                className="w-full py-4 rounded-2xl bg-gradient-to-b from-accent to-accent-dark hover:brightness-110 active:scale-[0.98] text-[#0A0A0A] font-black text-xs uppercase tracking-[0.25em] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60">
                {loading ? l('Signing in...', 'உள்நுழைகிறது...') : 'Authenticate'}
                <ChevronRight size={16} />
              </button>
            </form>
          </div>
          <p className="mt-6 flex items-center justify-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/35">
            <ShieldCheck size={14} /> Secure retail workspace
          </p>
        </section>
      </div>
    </div>
  )
}
