import { useCallback, useEffect, useState } from 'react'
import { Wallet, Loader2, CheckCircle, Clock, X, Smartphone, History } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { PAYMENT_ACCOUNTS, WHATSAPP_DISPLAY, whatsappLink } from '../../config/payments'

interface Pack { id: string; name: string; price: number; credit_amount: number; coverage_amount?: number }
interface Purchase { id: string; pack_name: string; price: number; reference: string; status: string; reject_reason: string | null; created_at: string }
interface LedgerRow { id: string; delta: number; reason: string; created_at: string }

const fmt = (v: number) =>
  Number(v).toLocaleString('pt-MZ', { style: 'currency', currency: 'MZN', minimumFractionDigits: 0 })

const REASON: Record<string, string> = {
  purchase: 'Pacote adicionado', delivery: 'Taxa de entrega', refund: 'Devolução (entrega cancelada)', adjustment: 'Ajuste',
}

export default function CreditPacks({ isDark }: { isDark: boolean }) {
  const { user } = useAuth()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const card = `rounded-2xl border ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`

  const [packs, setPacks] = useState<Pack[]>([])
  const [balance, setBalance] = useState(0)
  const [pending, setPending] = useState<Purchase | null>(null)
  const [lastRejected, setLastRejected] = useState<Purchase | null>(null)
  const [ledger, setLedger] = useState<LedgerRow[]>([])
  const [showLedger, setShowLedger] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    if (!user?.id) return
    const [p, b, pu, l] = await Promise.all([
      supabase.from('credit_packs').select('id, name, price, credit_amount, coverage_amount').eq('active', true).order('sort_order'),
      supabase.from('delivery_credits').select('balance').eq('user_id', user.id).maybeSingle(),
      supabase.from('credit_purchases').select('id, pack_name, price, reference, status, reject_reason, created_at')
        .eq('user_id', user.id).order('created_at', { ascending: false }).limit(5),
      supabase.from('credit_ledger').select('id, delta, reason, created_at')
        .eq('user_id', user.id).order('created_at', { ascending: false }).limit(15),
    ])
    setPacks((p.data as Pack[]) || [])
    setBalance(Number(b.data?.balance || 0))
    const rows = (pu.data as Purchase[]) || []
    setPending(rows.find(r => r.status === 'pending') || null)
    setLastRejected(rows[0]?.status === 'rejected' ? rows[0] : null)
    setLedger((l.data as LedgerRow[]) || [])
  }, [user?.id])

  useEffect(() => { load() }, [load])

  // Atualiza quando o admin confirma o pagamento
  useEffect(() => {
    if (!user?.id) return
    const ch = supabase.channel('credits-' + user.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'credit_purchases', filter: `user_id=eq.${user.id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_credits', filter: `user_id=eq.${user.id}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id, load])

  const request = async (pack: Pack) => {
    setBusy(pack.id); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('request_credit_pack', { p_pack_id: pack.id })
      if (error) throw error
      if (!data?.success) throw new Error(data?.error || 'Não foi possível registar o pedido.')
      await load()
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || 'Erro ao registar o pedido.' })
    } finally { setBusy(null) }
  }

  const cancel = async () => {
    if (!window.confirm('Cancelar este pedido de pacote?')) return
    setBusy('cancel')
    const { error } = await supabase.rpc('cancel_pending_credit_purchase')
    setBusy(null)
    if (error) setMsg({ ok: false, text: error.message }); else load()
  }

  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className={`p-2.5 rounded-xl ${dk('bg-emerald-500/15', 'bg-emerald-50')}`}><Wallet size={18} className="text-emerald-400" /></div>
          <div>
            <p className={`text-sm font-bold ${dk('text-white', 'text-gray-900')}`}>Pacotes pré-pagos</p>
            <p className={`text-xs ${dk('text-gray-500', 'text-gray-400')}`}>
              Sem mensalidade: compras saldo e cada entrega desconta a sua taxa (150 MT até 4 kg).
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className={`text-[11px] uppercase tracking-wider ${dk('text-gray-500', 'text-gray-400')}`}>Saldo</p>
          <p className="text-2xl font-black text-emerald-400">{fmt(balance)}</p>
        </div>
      </div>

      {msg && (
        <p className={`text-xs ${msg.ok ? 'text-emerald-400' : 'text-red-400'}`}>{msg.text}</p>
      )}

      {lastRejected && !pending && (
        <p className={`text-xs ${dk('text-yellow-300', 'text-yellow-700')}`}>
          O último pedido não foi confirmado{lastRejected.reject_reason ? `: ${lastRejected.reject_reason}` : '.'}
        </p>
      )}

      {pending ? (
        <div className={`rounded-xl p-4 space-y-3 ${dk('bg-orange-500/8 border border-orange-500/20', 'bg-orange-50 border border-orange-200')}`}>
          <div className="flex items-center gap-2">
            <Clock size={14} className="text-orange-400" />
            <p className={`text-sm font-semibold ${dk('text-white', 'text-gray-900')}`}>
              Pedido pendente: {pending.pack_name} ({fmt(pending.price)})
            </p>
          </div>
          <ol className={`text-xs space-y-1 list-decimal pl-4 ${dk('text-gray-300', 'text-gray-700')}`}>
            <li>Envia <strong>{fmt(pending.price)}</strong> para {PAYMENT_ACCOUNTS.length ? 'a conta abaixo' : 'os dados que te enviarmos por WhatsApp'}.</li>
            <li>Manda o comprovativo por WhatsApp com a referência <strong className="font-mono">{pending.reference}</strong>.</li>
            <li>Depois de confirmarmos, o saldo é adicionado e recebes uma notificação.</li>
          </ol>
          {PAYMENT_ACCOUNTS.map(a => (
            <div key={a.label} className="flex justify-between text-xs">
              <span className={dk('text-gray-400', 'text-gray-600')}><Smartphone size={11} className="inline mr-1" />{a.label}</span>
              <span className={`font-mono font-medium ${dk('text-white', 'text-gray-900')}`}>{a.value}</span>
            </div>
          ))}
          <div className="flex gap-2">
            <a
              href={whatsappLink(`Olá ZOMAR! Fiz o pagamento do ${pending.pack_name} (${fmt(pending.price)}). Referência: ${pending.reference}. Segue o comprovativo.`)}
              target="_blank" rel="noopener noreferrer"
              className="flex-1 text-center py-2.5 rounded-xl text-sm font-bold bg-green-500 hover:bg-green-400 text-black"
            >
              Enviar comprovativo ({WHATSAPP_DISPLAY})
            </a>
            <button
              onClick={cancel} disabled={busy === 'cancel'}
              className={`px-3 rounded-xl text-sm border ${dk('border-white/10 text-gray-300 hover:bg-white/5', 'border-gray-200 text-gray-600 hover:bg-gray-50')}`}
              aria-label="Cancelar pedido"
            >
              {busy === 'cancel' ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {packs.map(p => (
            <button
              key={p.id}
              onClick={() => request(p)}
              disabled={!!busy}
              className={`rounded-xl border p-4 text-left transition-all disabled:opacity-60 ${dk('border-white/10 hover:border-emerald-500/40 bg-white/[0.02]', 'border-gray-200 hover:border-emerald-500 bg-gray-50')}`}
            >
              <p className={`text-lg font-black ${dk('text-white', 'text-gray-900')}`}>{fmt(p.price)}</p>
              <p className={`text-xs mt-0.5 ${dk('text-gray-500', 'text-gray-400')}`}>
                {p.credit_amount > p.price ? `Recebes ${fmt(p.credit_amount)}` : 'Saldo para taxas de entrega'}
              </p>
              {p.coverage_amount != null && (
                <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-600')}`}>
                  Cobertura até {fmt(p.coverage_amount)} por entrega
                </p>
              )}
              <p className="text-xs mt-2 font-semibold text-emerald-400 flex items-center gap-1">
                {busy === p.id ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />} Comprar
              </p>
            </button>
          ))}
        </div>
      )}

      <p className={`text-[11px] ${dk('text-gray-600', 'text-gray-400')}`}>
        Cancelar uma entrega antes de haver entregador devolve o saldo.
      </p>

      {ledger.length > 0 && (
        <div>
          <button onClick={() => setShowLedger(v => !v)} className={`text-xs flex items-center gap-1 ${dk('text-gray-400', 'text-gray-500')}`}>
            <History size={12} /> {showLedger ? 'Esconder movimentos' : 'Ver movimentos'}
          </button>
          {showLedger && (
            <div className={`mt-2 divide-y text-xs ${dk('divide-white/5', 'divide-gray-100')}`}>
              {ledger.map(r => (
                <div key={r.id} className="flex justify-between py-1.5">
                  <span className={dk('text-gray-400', 'text-gray-600')}>
                    {REASON[r.reason] || r.reason} · {new Date(r.created_at).toLocaleDateString('pt-MZ')}
                  </span>
                  <span className={Number(r.delta) >= 0 ? 'text-emerald-400 font-semibold' : dk('text-gray-300', 'text-gray-700')}>
                    {Number(r.delta) >= 0 ? '+' : ''}{fmt(r.delta)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
