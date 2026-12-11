// Estado dos alertas no telemóvel (push) deste dispositivo: activar e enviar um alerta de teste.
// Usado nas Definições (entregador/empresário) e nas Configurações do admin.
import { useEffect, useState } from 'react'
import { BellRing, CheckCircle, AlertCircle, Send } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { enablePush, ensurePushSubscription, needsIosInstall, pushPermission, pushSupported } from '../../lib/push'

type State = 'checking' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on'

export default function PushAlertsCard({ dark }: { dark: boolean }) {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const dk = <T,>(a: T, b: T) => (dark ? a : b)

  useEffect(() => {
    let off = false
    void (async () => {
      if (!pushSupported()) { setState('unsupported'); return }
      if (needsIosInstall()) { setState('ios-install'); return }
      const perm = pushPermission()
      if (perm === 'denied') { setState('denied'); return }
      if (perm !== 'granted') { setState('off'); return }
      const ok = await ensurePushSubscription()
      if (!off) setState(ok ? 'on' : 'off')
    })()
    return () => { off = true }
  }, [])

  const activate = async () => {
    setBusy(true); setMsg(null)
    const r = await enablePush()
    setBusy(false)
    if (r === 'granted') { setState('on'); setMsg({ ok: true, text: 'Alertas activados neste dispositivo.' }); return }
    if (r === 'denied') { setState('denied'); return }
    if (r === 'default') return
    setMsg({ ok: false, text: 'Não foi possível activar agora. Tente mais tarde.' })
  }

  const test = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('send_test_push')
    setBusy(false)
    if (error || !data?.success) {
      setMsg({ ok: false, text: data?.error || 'Não foi possível enviar o teste.' }); return
    }
    setMsg({ ok: true, text: 'Teste enviado. Deve chegar dentro de segundos; feche a app para ver como chega.' })
  }

  const text = {
    checking: 'A verificar…',
    unsupported: 'Este navegador não suporta alertas. No Android use o Chrome; no iPhone instale a app no ecrã principal.',
    'ios-install': 'No iPhone: toque em Partilhar → "Adicionar ao ecrã principal", abra a ZOMAR por esse ícone e volte aqui.',
    denied: 'Os alertas estão bloqueados neste navegador. Toque no cadeado ao lado do endereço (ou nas definições do telemóvel) e permita notificações para a ZOMAR.',
    off: 'Active para ser avisado de pedidos novos mesmo com a app fechada.',
    on: 'Este dispositivo recebe alertas mesmo com a app fechada.',
  }[state]

  const btn = 'min-h-[44px] px-4 rounded-xl text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60'
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center ${state === 'on' ? 'bg-emerald-500/15 text-emerald-500' : dk('bg-white/5 text-gray-300', 'bg-gray-100 text-gray-600')}`}>
          {state === 'on' ? <CheckCircle size={17} /> : <BellRing size={17} />}
        </div>
        <div className="min-w-0">
          <p className={`text-sm font-semibold ${dk('text-white', 'text-gray-900')}`}>
            {state === 'on' ? 'Alertas activos' : 'Alertas no telemóvel'}
          </p>
          <p className={`text-xs mt-0.5 ${dk('text-gray-400', 'text-gray-600')}`}>{text}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {state === 'off' && (
          <button type="button" onClick={activate} disabled={busy}
            className={`${btn} bg-gradient-to-r from-emerald-500 to-green-600 text-white`}>
            <BellRing size={15} /> {busy ? 'A activar…' : 'Activar alertas'}
          </button>
        )}
        {state === 'on' && (
          <button type="button" onClick={test} disabled={busy}
            className={`${btn} border ${dk('border-white/15 text-gray-200 hover:bg-white/5', 'border-gray-300 text-gray-700 hover:bg-gray-100')}`}>
            <Send size={15} /> {busy ? 'A enviar…' : 'Enviar alerta de teste'}
          </button>
        )}
      </div>
      {msg && (
        <p role="status" className={`text-xs flex items-center gap-1.5 ${msg.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
          {msg.ok ? <CheckCircle size={13} /> : <AlertCircle size={13} />} {msg.text}
        </p>
      )}
    </div>
  )
}
