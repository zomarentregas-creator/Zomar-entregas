// src/pages/Subscriptionpage.tsx
import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CheckCircle, Zap, Building2, Star, ChevronRight,
  Loader2, Shield, AlertCircle, X, RefreshCw,
  Info, ArrowLeft, Clock, Package, Truck,
  Calendar, TrendingUp, CreditCard, Smartphone,
  ExternalLink,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { PLANS, PLAN_MAP, formatMZN, stripeEnabled, type Plan } from '../config/plans'
import { useStripe } from '../hooks/useStripe'
import CreditPacks from '../components/entrepreneur/CreditPacks'
import { PAYMENT_ACCOUNTS, WHATSAPP_DISPLAY, whatsappLink } from '../config/payments'
import { stagger } from '../components/Common/MotionKit'
import '../styles/zomar-nav.css'

interface Subscription {
  id: string; user_id: string; plan_id: string; plan_name: string; price: number
  status: 'active' | 'trialing' | 'canceled' | 'expired' | 'pending'
  max_deliveries: number; current_usage: number; start_date: string
  end_date: string | null; renewal_date: string | null; payment_method: 'stripe' | 'mobile_money' | null
  notes?: string | null
}

type PayMethod = 'card' | 'mobile'
type Step = 'plans' | 'choose_method' | 'mobile_instructions' | 'processing' | 'success' | 'error'

const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('pt-MZ', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'

const STATUS_CFG: Record<string, { label: string; color: string }> = {
  active:   { label: 'Activo',                color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
  trialing: { label: 'Período de Teste', color: 'text-blue-400 bg-blue-500/10 border-blue-500/20' },
  canceled: { label: 'Cancelado',             color: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20' },
  expired:  { label: 'Expirado',              color: 'text-red-400 bg-red-500/10 border-red-500/20' },
  pending:  { label: 'Pagamento pendente',    color: 'text-orange-400 bg-orange-500/10 border-orange-500/20' },
}

const C: Record<string, { btn: string; bg: string; border: string; text: string; icon: string }> = {
  blue:    { btn: 'bg-blue-500 hover:bg-blue-400 text-white',       bg: 'bg-blue-500/8',    border: 'border-blue-500/25',    text: 'text-blue-400',    icon: 'bg-blue-500/15 text-blue-400' },
  emerald: { btn: 'bg-emerald-500 hover:bg-emerald-400 text-black', bg: 'bg-emerald-500/8', border: 'border-emerald-500/30', text: 'text-emerald-400', icon: 'bg-emerald-500/15 text-emerald-400' },
  purple:  { btn: 'bg-purple-500 hover:bg-purple-400 text-white',   bg: 'bg-purple-500/8',  border: 'border-purple-500/25',  text: 'text-purple-400',  icon: 'bg-purple-500/15 text-purple-400' },
}

export default function SubscriptionPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const stripe = useStripe()

  const [isDark, setIsDark] = useState(() => localStorage.getItem('entrepreneur_theme') !== 'light')
  useEffect(() => {
    const h = () => setIsDark(localStorage.getItem('entrepreneur_theme') !== 'light')
    window.addEventListener('storage', h); return () => window.removeEventListener('storage', h)
  }, [])

  const dk   = (d: string, l: string) => isDark ? d : l
  const card = `rounded-2xl border ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`

  const [sub,       setSub]       = useState<Subscription | null>(null)
  const [loadSub,   setLoadSub]   = useState(true)
  const [actLoad,   setActLoad]   = useState(false)
  const [actMsg,    setActMsg]    = useState<{ ok: boolean; text: string } | null>(null)
  const [step,      setStep]      = useState<Step>('plans')
  const [selPlan,   setSelPlan]   = useState<Plan | null>(null)
  const [payMethod, setPayMethod] = useState<PayMethod>('mobile')
  const [errMsg,    setErrMsg]    = useState('')
  const [reqRef,    setReqRef]    = useState('')

  // Retorno Stripe (query params)
  useEffect(() => {
    if (searchParams.get('success') === '1') { setStep('success'); setTimeout(() => load(), 3000) }
    else if (searchParams.get('canceled') === '1') setActMsg({ ok: false, text: 'Pagamento cancelado.' })
  }, []) // eslint-disable-line

  const load = useCallback(async () => {
    if (!user?.id) return
    setLoadSub(true)
    try {
      const { data } = await supabase.from('subscriptions').select('*').eq('user_id', user.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      setSub(data || null)
    } catch { setSub(null) }
    finally { setLoadSub(false) }
  }, [user?.id])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!user?.id) return
    const prevStatus = sub?.status
    const ch = supabase.channel('sub-pg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subscriptions',
        filter: `user_id=eq.${user.id}` }, () => {
          load()
          if (prevStatus === 'pending') setActMsg({ ok: true, text: '✅ Plano activado! Já podes criar entregas.' })
        })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id, load, sub?.status])

  useEffect(() => {
    if (!actMsg) return
    const t = setTimeout(() => setActMsg(null), 5000); return () => clearTimeout(t)
  }, [actMsg])

  const handleSelect = (plan: Plan) => {
    if (sub?.plan_id === plan.id && (sub?.status === 'active' || sub?.status === 'trialing')) return
    setSelPlan(plan); setErrMsg('')
    if (!stripeEnabled() || !plan.stripe_price_id) { setPayMethod('mobile'); setStep('mobile_instructions') }
    else setStep('choose_method')
  }

  const handleStripeCheckout = async () => {
    if (!selPlan?.stripe_price_id) return
    try {
      setStep('processing')
      await stripe.redirectToCheckout(selPlan.stripe_price_id, selPlan.id, selPlan.name)
      setStep('choose_method')
    } catch {
      setErrMsg(stripe.error || 'Erro ao iniciar pagamento por cartão.')
      setStep('error')
    }
  }

  const handleMobileRequest = async () => {
    if (!selPlan || !user?.id) return
    setStep('processing')
    try {
      const { data, error } = await supabase.rpc('request_subscription', { p_plan_id: selPlan.id })
      if (error) throw error
      const r = data as { success?: boolean; error?: string; ref?: string } | null
      if (!r?.success) throw new Error(r?.error || 'Não foi possível registar o pedido.')
      setReqRef(r.ref || '')
      setStep('success'); load()
    } catch (e) { setErrMsg(e instanceof Error ? e.message : 'Erro ao registar pedido.'); setStep('error') }
  }

  const proofMessage = (plan: string, price: number, ref: string) =>
    `Olá ZOMAR! Fiz o pagamento do plano ${plan} (${formatMZN(price)}). Referência: ${ref}. Segue o comprovativo.`

  // Pedido pendente: o cliente pode desistir. Plano activo: o cancelamento é tratado pela equipa.
  const handleCancel = async () => {
    if (!sub) return
    if (sub.status !== 'pending') {
      window.open(whatsappLink('Olá ZOMAR! Gostaria de cancelar o meu plano.'), '_blank', 'noopener,noreferrer')
      return
    }
    if (!window.confirm('Cancelar este pedido de plano?')) return
    setActLoad(true)
    try {
      const { error } = await supabase.rpc('cancel_pending_subscription')
      if (error) throw error
      await load()
      setActMsg({ ok: true, text: 'Pedido cancelado.' })
    } catch (e) { setActMsg({ ok: false, text: e instanceof Error ? e.message : 'Erro ao cancelar.' }) }
    finally { setActLoad(false) }
  }

  // Renovar = novo pedido do mesmo plano (a equipa confirma o novo pagamento)
  const handleRenew = () => {
    const plan = sub ? PLAN_MAP[sub.plan_id.replace(/^plan_/, '')] : null
    if (!plan) { setStep('plans'); return }
    setSelPlan(plan); setErrMsg(''); setPayMethod('mobile'); setStep('mobile_instructions')
  }

  const handleStripePortal = async () => {
    try { await stripe.redirectToPortal() }
    catch { setActMsg({ ok: false, text: stripe.error || 'Erro ao abrir portal.' }) }
  }

  const isActive     = sub?.status === 'active' || sub?.status === 'trialing'
  const isPending    = sub?.status === 'pending'
  const isCanceled   = sub?.status === 'canceled'
  const usagePct     = sub && sub.max_deliveries < 999_999 ? Math.min(100, Math.round((sub.current_usage / sub.max_deliveries) * 100)) : 0
  const subStatus    = sub ? (STATUS_CFG[sub.status] || STATUS_CFG.pending) : null
  const hasPaidByCard = sub?.payment_method === 'stripe'

  return (
    <div className="space-y-6 max-w-4xl mx-auto py-4">

      <div className="flex items-center gap-3">
        {step !== 'plans' && (
          <button onClick={() => setStep('plans')} className={`p-2 rounded-xl ${dk('hover:bg-white/8 text-gray-400','hover:bg-gray-100 text-gray-500')}`}>
            <ArrowLeft size={18}/>
          </button>
        )}
        <div>
          <h2 className={`text-2xl font-bold ${dk('text-white','text-gray-900')}`}>
            {step==='plans'?'Planos e Subscrição':step==='choose_method'?'Como queres pagar?':step==='mobile_instructions'?'Instruções de pagamento':step==='processing'?'A processar…':step==='success'?'Pedido registado!':'Algo correu mal'}
          </h2>
          {step==='plans' && <p className={`text-sm mt-0.5 ${dk('text-gray-400','text-gray-500')}`}>Pagamento por carteira móvel ou transferência · Plano activado pela equipa ZOMAR</p>}
        </div>
      </div>

      {(actMsg || stripe.error) && (
        <div className={`flex items-center gap-3 p-3.5 rounded-xl border text-sm ${(actMsg?.ok??false)?dk('bg-emerald-500/10 border-emerald-500/20 text-emerald-300','bg-emerald-50 border-emerald-200 text-emerald-700'):dk('bg-red-500/10 border-red-500/20 text-red-300','bg-red-50 border-red-200 text-red-700')}`}>
          {actMsg?.ok?<CheckCircle size={14}/>:<AlertCircle size={14}/>}
          <span className="flex-1">{actMsg?.text||stripe.error}</span>
          <button onClick={()=>{setActMsg(null);stripe.clearError()}}><X size={12}/></button>
        </div>
      )}

      {/* PLANOS */}
      {step==='plans' && (<>
        <CreditPacks isDark={isDark}/>
        {!loadSub && sub && (
          <div className={`${card} p-5`}>
            <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
              <div>
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <Star size={14} className="text-emerald-400"/>
                  <span className={`text-xs font-bold uppercase tracking-wider ${dk('text-gray-400','text-gray-500')}`}>Plano Actual</span>
                  {subStatus && <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${subStatus.color}`}>{subStatus.label}</span>}
                  {sub.payment_method && (
                    <span className={`flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border ${hasPaidByCard?dk('border-blue-500/20 bg-blue-500/10 text-blue-400','border-blue-200 bg-blue-50 text-blue-700'):dk('border-orange-500/20 bg-orange-500/10 text-orange-400','border-orange-200 bg-orange-50 text-orange-700')}`}>
                      {hasPaidByCard?<CreditCard size={9}/>:<Smartphone size={9}/>} {hasPaidByCard?'Cartão':'Carteira móvel'}
                    </span>
                  )}
                </div>
                <p className={`text-xl font-black ${dk('text-white','text-gray-900')}`}>{sub.plan_name}</p>
                {PLAN_MAP[sub.plan_id] && <p className={`text-xs mt-0.5 ${dk('text-gray-500','text-gray-400')}`}>Cobertura até {formatMZN(PLAN_MAP[sub.plan_id].coverage)}</p>}
              </div>
              <p className={`text-2xl font-black ${dk('text-white','text-gray-900')}`}>{formatMZN(sub.price)}<span className={`text-sm font-normal ${dk('text-gray-500','text-gray-400')}`}>/mês</span></p>
            </div>

            {isPending && (
              <div className={`flex items-start gap-3 p-4 rounded-xl mb-4 ${dk('bg-orange-500/8 border border-orange-500/20','bg-orange-50 border border-orange-200')}`}>
                <Clock size={15} className="text-orange-400 flex-shrink-0 mt-0.5"/>
                <div>
                  <p className={`text-sm font-semibold ${dk('text-orange-300','text-orange-700')}`}>A aguardar confirmação de pagamento</p>
                  <p className={`text-xs mt-0.5 ${dk('text-orange-400','text-orange-600')}`}>
                    Já pagaste? Envia o comprovativo por WhatsApp para <a className="underline font-semibold" href={whatsappLink(proofMessage(sub!.plan_name, sub!.price, sub!.notes ?? ''))} target="_blank" rel="noopener noreferrer">{WHATSAPP_DISPLAY}</a>{sub?.notes ? <> indicando a referência <strong>{sub.notes}</strong></> : null}. A equipa activa o plano depois de confirmar o pagamento.
                  </p>
                </div>
              </div>
            )}

            {isActive && (
              <div className="grid grid-cols-3 gap-3 mb-4">
                {[
                  { icon:<Package size={13}/>,   bg:dk('bg-emerald-500/10','bg-emerald-50'), color:'text-emerald-400', label:'Usadas',   value:`${sub.current_usage}${sub.max_deliveries<999_999?` / ${sub.max_deliveries}`:''}` },
                  { icon:<TrendingUp size={13}/>, bg:dk('bg-blue-500/10','bg-blue-50'),      color:'text-blue-400',    label:'Restantes', value:sub.max_deliveries>=999_999?'∞':String(Math.max(0,sub.max_deliveries-sub.current_usage)) },
                  { icon:<Calendar size={13}/>,   bg:dk('bg-purple-500/10','bg-purple-50'),  color:'text-purple-400',  label:'Renovação', value:fmtDate(sub.renewal_date) },
                ].map(({icon,bg,color,label,value})=>(
                  <div key={label} className={`flex items-center gap-2.5 p-3 rounded-xl ${dk('bg-white/4','bg-gray-50')}`}>
                    <div className={`p-2 rounded-lg ${bg}`}><span className={color}>{icon}</span></div>
                    <div>
                      <p className={`text-[10px] uppercase tracking-wider ${dk('text-gray-500','text-gray-400')}`}>{label}</p>
                      <p className={`text-sm font-bold ${dk('text-white','text-gray-900')}`}>{value}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {isActive && sub.max_deliveries<999_999 && (
              <div className="mb-4">
                <div className={`flex justify-between text-xs mb-1 ${dk('text-gray-500','text-gray-400')}`}><span>Uso do plano</span><span>{usagePct}%</span></div>
                <div className={`w-full rounded-full h-2 ${dk('bg-white/8','bg-gray-200')}`}>
                  <div className={`h-2 rounded-full transition-all ${usagePct>80?'bg-red-500':usagePct>50?'bg-yellow-500':'bg-emerald-500'}`} style={{width:`${usagePct}%`}}/>
                </div>
              </div>
            )}

            <div className="flex gap-2 flex-wrap">
              {isActive && <button onClick={()=>navigate('/entrepreneur/new-delivery')} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold ${dk('bg-emerald-500 hover:bg-emerald-400 text-black','bg-emerald-600 hover:bg-emerald-700 text-white')}`}><Truck size={13}/> Nova Entrega</button>}
              {isActive && hasPaidByCard && (
                <button onClick={handleStripePortal} disabled={stripe.loading} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border ${dk('border-blue-500/25 bg-blue-500/8 text-blue-400 hover:bg-blue-500/15','border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100')}`}>
                  {stripe.loading?<Loader2 size={13} className="animate-spin"/>:<ExternalLink size={13}/>} Gerir cartão
                </button>
              )}
              {(isCanceled || isActive) && (
                <button onClick={handleRenew} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold border ${dk('border-blue-500/30 bg-blue-500/10 text-blue-400 hover:bg-blue-500/20','border-blue-200 bg-blue-50 text-blue-700')}`}>
                  <RefreshCw size={13}/> Renovar plano
                </button>
              )}
              {(isActive || isPending) && (
                <button onClick={handleCancel} disabled={actLoad} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border ${dk('border-red-500/20 bg-red-500/8 text-red-400 hover:bg-red-500/15','border-red-200 bg-red-50 text-red-600')}`}>
                  {actLoad ? <Loader2 size={13} className="animate-spin"/> : null}{isPending ? 'Cancelar pedido' : 'Pedir cancelamento'}
                </button>
              )}
            </div>
          </div>
        )}

        {!loadSub && !sub && (
          <div className={`rounded-2xl border p-6 text-center ${dk('bg-gradient-to-r from-emerald-500/10 to-blue-500/10 border-emerald-500/20','bg-gradient-to-r from-emerald-50 to-blue-50 border-emerald-200')}`}>
            <Zap className="text-emerald-400 mx-auto mb-2" size={26}/>
            <h3 className={`text-xl font-bold mb-1 ${dk('text-white','text-gray-900')}`}>✨ 7 Dias Grátis!</h3>
            <p className={`text-sm ${dk('text-gray-400','text-gray-500')}`}>Paga por carteira móvel ou transferência e envia o comprovativo por WhatsApp</p>
          </div>
        )}

        <div>
          <h3 className={`text-sm font-bold uppercase tracking-wider mb-4 ${dk('text-gray-500','text-gray-400')}`}>{sub?'Mudar de plano':'Escolhe o teu plano'}</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {PLANS.map((plan, pIdx)=>{
              const c=C[plan.color], isCur=sub?.plan_id===plan.id&&isActive
              const PIcon=plan.color==='emerald'?Star:plan.color==='blue'?Zap:Building2
              return (
                <div key={plan.id} style={stagger(pIdx, 100)} className={`${card} zm-swap zm-lift p-5 flex flex-col relative ${plan.badge?`border-2 ${c.border}`:''}`}>
                  {plan.badge && <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[10px] font-black uppercase border bg-[#1a1a1a]"><span className={c.text}>{plan.badge}</span></div>}
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${c.icon}`}><PIcon size={17}/></div>
                  <h4 className={`text-lg font-black mb-0.5 ${dk('text-white','text-gray-900')}`}>{plan.name}</h4>
                  <p className={`text-xs mb-3 ${dk('text-gray-500','text-gray-400')}`}>{plan.description}</p>
                  <div className="flex items-baseline gap-1 mb-1">
                    <span className={`text-2xl font-black ${c.text}`}>{formatMZN(plan.price)}</span>
                    <span className={`text-xs ${dk('text-gray-500','text-gray-400')}`}>/mês</span>
                  </div>
                  <div className={`flex items-center gap-1.5 mb-3 text-[10px] ${dk('text-gray-600','text-gray-400')}`}>
                    <Smartphone size={10}/> M-Pesa · e-Mola · M-Kesh
                    {plan.stripe_price_id && <><span className="mx-1">·</span><CreditCard size={10}/> Cartão</>}
                  </div>
                  <div className={`space-y-1.5 mb-4 text-xs ${dk('bg-white/3','bg-gray-50')} rounded-xl p-3`}>
                    <div className={`flex items-center gap-1.5 ${dk('text-gray-400','text-gray-600')}`}><Truck size={11}/>{plan.max_deliveries<999_999?`${plan.max_deliveries} entregas/mês`:'Ilimitadas'}</div>
                    <div className={`flex items-center gap-1.5 ${dk('text-gray-400','text-gray-600')}`}><Shield size={11}/>Cobertura até {formatMZN(plan.coverage)}</div>
                  </div>
                  <ul className="space-y-2 flex-1 mb-5">
                    {plan.features.map(f=>(
                      <li key={f} className="flex items-start gap-2">
                        <CheckCircle size={11} className={`flex-shrink-0 mt-0.5 ${c.text}`}/>
                        <span className={`text-xs ${dk('text-gray-300','text-gray-700')}`}>{f}</span>
                      </li>
                    ))}
                  </ul>
                  {isCur
                    ? <div className={`w-full py-2.5 rounded-xl text-center text-sm font-semibold ${dk('bg-white/5 text-gray-400','bg-gray-100 text-gray-500')}`}><CheckCircle size={12} className="inline mr-1"/>Plano actual</div>
                    : <button onClick={()=>handleSelect(plan)} className={`zm-press zm-sheen w-full py-2.5 rounded-xl text-sm font-bold transition-all ${c.btn}`}>{sub?'Mudar para este':'Começar agora'} <ChevronRight size={12} className="inline"/></button>
                  }
                </div>
              )
            })}
          </div>
        </div>
      </>)}

      {/* ESCOLHER MÉTODO */}
      {step==='choose_method' && selPlan && (
        <div className="space-y-4">
          <div className={`${card} p-4 flex items-center justify-between`}>
            <div><p className={`text-xs ${dk('text-gray-500','text-gray-400')}`}>Plano</p><p className={`font-bold ${dk('text-white','text-gray-900')}`}>{selPlan.name}</p></div>
            <p className={`text-xl font-black ${C[selPlan.color].text}`}>{formatMZN(selPlan.price)}<span className={`text-xs font-normal ${dk('text-gray-500','text-gray-400')}`}>/mês</span></p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button onClick={()=>{setPayMethod('card');handleStripeCheckout()}} disabled={stripe.loading} className={`${card} p-5 text-left transition-all hover:border-blue-500/40 disabled:opacity-60 group`}>
              <div className="flex items-start gap-4">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${dk('bg-blue-500/15','bg-blue-50')}`}><CreditCard size={22} className="text-blue-400"/></div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <p className={`font-bold ${dk('text-white','text-gray-900')}`}>Cartão de crédito/débito</p>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${dk('bg-emerald-500/15 text-emerald-400','bg-emerald-100 text-emerald-700')}`}>Automático</span>
                  </div>
                  <p className={`text-xs ${dk('text-gray-400','text-gray-600')}`}>Visa, Mastercard. Activação imediata — sem espera.</p>
                  <p className={`text-xs mt-2 ${dk('text-blue-400','text-blue-600')}`}>Powered by Stripe · Pagamento seguro</p>
                </div>
                <ChevronRight size={16} className={`flex-shrink-0 mt-1 ${dk('text-gray-600 group-hover:text-blue-400','text-gray-300 group-hover:text-blue-600')} transition-colors`}/>
              </div>
            </button>
            <button onClick={()=>{setPayMethod('mobile');setStep('mobile_instructions')}} className={`${card} p-5 text-left transition-all hover:border-orange-500/30 group`}>
              <div className="flex items-start gap-4">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${dk('bg-orange-500/15','bg-orange-50')}`}><Smartphone size={22} className="text-orange-400"/></div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <p className={`font-bold ${dk('text-white','text-gray-900')}`}>M-Pesa · e-Mola · M-Kesh</p>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${dk('bg-orange-500/15 text-orange-400','bg-orange-100 text-orange-700')}`}>Até 2h</span>
                  </div>
                  <p className={`text-xs ${dk('text-gray-400','text-gray-600')}`}>Transferência manual — envias comprovativo por WhatsApp e activamos em até 2 horas.</p>
                  <p className={`text-xs mt-2 ${dk('text-orange-400','text-orange-600')}`}>Sem conta bancária necessária</p>
                </div>
                <ChevronRight size={16} className={`flex-shrink-0 mt-1 ${dk('text-gray-600 group-hover:text-orange-400','text-gray-300 group-hover:text-orange-600')} transition-colors`}/>
              </div>
            </button>
          </div>
          <p className={`text-center text-xs ${dk('text-gray-600','text-gray-400')}`}></p>
        </div>
      )}

      {/* INSTRUÇÕES MÓVEL */}
      {step==='mobile_instructions' && selPlan && (
        <div className="space-y-4">
          <div className={`${card} p-4 flex items-center justify-between`}>
            <div><p className={`text-xs ${dk('text-gray-500','text-gray-400')}`}>Plano</p><p className={`font-bold ${dk('text-white','text-gray-900')}`}>{selPlan.name}</p></div>
            <p className={`text-xl font-black ${C[selPlan.color].text}`}>{formatMZN(selPlan.price)}<span className={`text-xs font-normal ${dk('text-gray-500','text-gray-400')}`}>/mês</span></p>
          </div>
          <div className={`${card} p-5`}>
            <p className={`text-xs font-bold uppercase tracking-wider mb-4 ${dk('text-gray-400','text-gray-500')}`}>Como activar o teu plano</p>
            {[
              { n:'1', title:'Faz o pagamento', desc: PAYMENT_ACCOUNTS.length ? `Envia ${formatMZN(selPlan.price)} para uma das contas ZOMAR abaixo.` : `Pede-nos os dados de pagamento pelo WhatsApp e envia ${formatMZN(selPlan.price)}.` },
              { n:'2', title:'Guarda o comprovativo', desc:'Faz screenshot ou anota o código da transacção gerado após o pagamento.' },
              { n:'3', title:'Regista o pedido aqui', desc:'Geramos uma referência única para o teu pedido. Envia o comprovativo no WhatsApp indicando essa referência.' },
              { n:'4', title:'A equipa activa o plano', desc:'Depois de confirmar o pagamento, activamos o plano e recebes uma notificação na app.' },
            ].map(({n,title,desc})=>(
              <div key={n} className="flex items-start gap-3 mb-4">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold ${dk('bg-emerald-500/20 text-emerald-400','bg-emerald-100 text-emerald-700')}`}>{n}</div>
                <div><p className={`text-sm font-medium ${dk('text-white','text-gray-900')}`}>{title}</p><p className={`text-xs mt-0.5 ${dk('text-gray-400','text-gray-500')}`}>{desc}</p></div>
              </div>
            ))}
            {PAYMENT_ACCOUNTS.length > 0 && (
              <div className={`rounded-xl p-4 mb-4 ${dk('bg-emerald-500/8 border border-emerald-500/15','bg-emerald-50 border border-emerald-200')}`}>
                <p className={`text-xs font-bold mb-3 ${dk('text-emerald-400','text-emerald-700')}`}>Contas para pagamento</p>
                <div className="space-y-2">
                  {PAYMENT_ACCOUNTS.map(({label,value})=>(
                    <div key={label} className="flex justify-between items-center">
                      <span className={`text-xs ${dk('text-gray-400','text-gray-600')}`}>{label}</span>
                      <span className={`text-sm font-mono font-medium ${dk('text-white','text-gray-900')}`}>{value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <a href={whatsappLink(`Olá ZOMAR! Quero subscrever o plano ${selPlan.name} (${formatMZN(selPlan.price)}). Podem enviar-me os dados de pagamento?`)} target="_blank" rel="noopener noreferrer"
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium border mb-4 ${dk('border-white/10 text-gray-200 hover:bg-white/5','border-gray-200 text-gray-700 hover:bg-gray-50')}`}>
              Falar com a ZOMAR no WhatsApp ({WHATSAPP_DISPLAY})
            </a>
            <div className={`flex items-start gap-2 p-3 rounded-xl text-xs mb-5 ${dk('bg-blue-500/8 border border-blue-500/15 text-blue-300','bg-blue-50 border border-blue-200 text-blue-700')}`}>
              <Info size={12} className="flex-shrink-0 mt-0.5"/>
              Ao registar, criamos o teu pedido. O plano fica activo só depois de a equipa ZOMAR confirmar o pagamento.
            </div>
            <button onClick={handleMobileRequest} className={`w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-bold text-sm transition-all ${C[selPlan.color].btn}`}>
              <CheckCircle size={15}/> Já paguei — registar pedido
            </button>
            <p className={`text-center text-xs mt-2 ${dk('text-gray-600','text-gray-400')}`}>Suporte: zomarentregas@gmail.com</p>
          </div>
        </div>
      )}

      {/* A PROCESSAR */}
      {step==='processing' && (
        <div className={`${card} py-16 text-center`}>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 ${dk('bg-blue-500/15','bg-blue-50')}`}><Loader2 size={28} className="text-blue-400 animate-spin"/></div>
          <h3 className={`text-lg font-bold mb-2 ${dk('text-white','text-gray-900')}`}>{payMethod==='card'?'A redirecionar para pagamento…':'A registar pedido…'}</h3>
          <p className={`text-sm ${dk('text-gray-400','text-gray-500')}`}>{payMethod==='card'?'Serás redirecionado para o Stripe. Não feches esta página.':'A criar a tua subscrição…'}</p>
        </div>
      )}

      {/* SUCESSO */}
      {step==='success' && selPlan && (
        <div className={`${card} py-14 px-8 text-center`}>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 ${dk('bg-emerald-500/15','bg-emerald-50')}`}><CheckCircle size={28} className="text-emerald-400"/></div>
          {payMethod==='card'
            ? <><h3 className={`text-xl font-bold mb-2 ${dk('text-white','text-gray-900')}`}>Plano activado!</h3><p className={`text-sm mb-6 ${dk('text-gray-400','text-gray-500')}`}>O plano <strong>{selPlan.name}</strong> foi activado automaticamente. Já podes criar entregas.</p></>
            : <><h3 className={`text-xl font-bold mb-2 ${dk('text-white','text-gray-900')}`}>Pedido registado!</h3>
                <p className={`text-sm mb-3 ${dk('text-gray-400','text-gray-500')}`}>Falta só enviar o comprovativo de pagamento do plano <strong>{selPlan.name}</strong>.</p>
                {reqRef && <p className={`text-xs mb-4 font-mono ${dk('text-gray-300','text-gray-700')}`}>Referência: <strong>{reqRef}</strong></p>}
                <a href={whatsappLink(proofMessage(selPlan.name, selPlan.price, reqRef))} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold bg-green-500 hover:bg-green-400 text-black mb-4">Enviar comprovativo no WhatsApp</a>
                <div className={`flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs mb-6 ${dk('bg-orange-500/10 border border-orange-500/15 text-orange-300','bg-orange-50 border border-orange-200 text-orange-700')}`}><Clock size={11}/> O plano é activado depois de a equipa confirmar o pagamento</div></>
          }
          <div className="flex gap-3 justify-center">
            <button onClick={()=>setStep('plans')} className={`px-5 py-2.5 rounded-xl text-sm font-medium border ${dk('border-white/10 text-gray-300 hover:bg-white/5','border-gray-200 text-gray-600 hover:bg-gray-50')}`}>Ver planos</button>
            <button onClick={()=>navigate('/entrepreneur/overview')} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-black">Ir para o painel <ChevronRight size={12}/></button>
          </div>
        </div>
      )}

      {/* ERRO */}
      {step==='error' && (
        <div className={`${card} py-14 px-8 text-center`}>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 ${dk('bg-red-500/15','bg-red-50')}`}><AlertCircle size={28} className="text-red-400"/></div>
          <h3 className={`text-lg font-bold mb-2 ${dk('text-white','text-gray-900')}`}>Algo correu mal</h3>
          <p className={`text-sm mb-6 ${dk('text-gray-400','text-gray-500')}`}>{errMsg||'Tenta novamente ou contacta o suporte.'}</p>
          <div className="flex gap-3 justify-center">
            <button onClick={()=>setStep('plans')} className={`px-5 py-2.5 rounded-xl text-sm font-medium border ${dk('border-white/10 text-gray-300 hover:bg-white/5','border-gray-200 text-gray-600 hover:bg-gray-50')}`}>Voltar</button>
            <button onClick={()=>{setErrMsg('');setStep(payMethod==='card'?'choose_method':'mobile_instructions')}} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-orange-500 hover:bg-orange-400 text-white"><RefreshCw size={12}/> Tentar novamente</button>
          </div>
        </div>
      )}
    </div>
  )
}