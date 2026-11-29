// Pedidos de pacotes pré-pagos por confirmar: o admin vê o comprovativo recebido por WhatsApp e confirma ou rejeita.
import { useCallback, useEffect, useState } from 'react'
import { CheckCircle, Loader2, MessageCircle, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'

interface Req {
  id: string; user_id: string; pack_name: string; price: number; credit_amount: number
  reference: string; created_at: string; name?: string; phone?: string | null
}

const fmt = (v: number) => new Intl.NumberFormat('pt-MZ', { style: 'currency', currency: 'MZN', maximumFractionDigits: 0 }).format(v)
const when = (s: string) => new Date(s).toLocaleString('pt-MZ', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const waNumber = (p?: string | null) => (p ?? '').replace(/\D/g, '')

export default function PendingCreditPurchases({ isDark, notify }: {
  isDark: boolean; notify: (msg: string, type?: 'ok' | 'err') => void
}) {
  const [rows, setRows] = useState<Req[]>([])
  const [open, setOpen] = useState<{ id: string; mode: 'confirm' | 'reject' } | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('credit_purchases')
      .select('id, user_id, pack_name, price, credit_amount, reference, created_at')
      .eq('status', 'pending').order('created_at')
    const list = (data ?? []) as Req[]
    if (list.length) {
      const { data: ps } = await supabase.from('profiles').select('user_id, full_name, phone').in('user_id', list.map(r => r.user_id))
      const m = new Map((ps ?? []).map(p => [p.user_id, p]))
      list.forEach(r => { r.name = m.get(r.user_id)?.full_name; r.phone = m.get(r.user_id)?.phone })
    }
    setRows(list)
  }, [])

  useEffect(() => {
    void load()
    const ch = supabase.channel('admin-pending-credits')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'credit_purchases' }, () => { void load() })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [load])

  const submit = async (r: Req) => {
    if (!open) return
    setBusy(true)
    const { data, error } = open.mode === 'confirm'
      ? await supabase.rpc('admin_confirm_credit_purchase', { p_id: r.id, p_payment_ref: text || null })
      : await supabase.rpc('admin_reject_credit_purchase', { p_id: r.id, p_reason: text })
    setBusy(false)
    const res = data as { success?: boolean; error?: string } | null
    if (error || res?.success === false) { notify(res?.error || 'Operação falhou. Tente novamente.', 'err'); return }
    notify(open.mode === 'confirm' ? 'Pacote confirmado e saldo adicionado.' : 'Pedido rejeitado.')
    setOpen(null); setText(''); await load()
  }

  if (!rows.length) return null
  const card = isDark ? 'bg-[#1a1a1a] border-orange-500/25' : 'bg-white border-orange-200 shadow-sm'
  const sub = isDark ? 'text-gray-400' : 'text-gray-500'
  const input = `w-full px-3 py-2 rounded-lg border text-sm outline-none ${isDark ? 'bg-white/5 border-white/10 text-white' : 'bg-white border-gray-200 text-gray-900'}`

  return (
    <div className={`rounded-2xl border p-4 space-y-3 ${card}`}>
      <p className={`text-sm font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>
        Pacotes pré-pagos por confirmar ({rows.length})
      </p>
      {rows.map(r => (
        <div key={r.id} className={`rounded-xl border p-3 space-y-2 ${isDark ? 'border-white/8' : 'border-gray-200'}`}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <p className={`text-sm font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
                {r.name || 'Empreendedor'} · {r.pack_name}
              </p>
              <p className={`text-xs ${sub}`}>
                {fmt(r.price)} → saldo +{fmt(r.credit_amount)} · Ref. <span className="font-mono">{r.reference}</span> · {when(r.created_at)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {waNumber(r.phone) && (
                <a href={`https://wa.me/${waNumber(r.phone)}`} target="_blank" rel="noopener noreferrer"
                  className="p-2 rounded-lg text-green-500 hover:bg-green-500/10" aria-label="WhatsApp">
                  <MessageCircle size={15} />
                </a>
              )}
              <button onClick={() => { setOpen({ id: r.id, mode: 'confirm' }); setText('') }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-1">
                <CheckCircle size={12} /> Confirmar
              </button>
              <button onClick={() => { setOpen({ id: r.id, mode: 'reject' }); setText('') }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-500/15 text-red-400 hover:bg-red-500/25 flex items-center gap-1">
                <XCircle size={12} /> Rejeitar
              </button>
            </div>
          </div>
          {open?.id === r.id && (
            <div className="flex gap-2 items-center">
              <input
                value={text} onChange={e => setText(e.target.value)} className={input}
                placeholder={open.mode === 'confirm' ? 'Código da transacção (opcional)' : 'Motivo (mín. 5 caracteres)'}
              />
              <button onClick={() => submit(r)} disabled={busy || (open.mode === 'reject' && text.trim().length < 5)}
                className="px-3 py-2 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 text-white disabled:opacity-50 flex items-center gap-1">
                {busy ? <Loader2 size={12} className="animate-spin" /> : null} OK
              </button>
              <button onClick={() => setOpen(null)} className={`px-2 py-2 text-xs ${sub}`}>Cancelar</button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
