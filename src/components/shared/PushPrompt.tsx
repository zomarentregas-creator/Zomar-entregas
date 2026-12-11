// Convite para activar alertas no telemóvel (notificações push).
// A permissão só pode ser pedida após um toque do utilizador, por isso é um cartão com botão.
import { useEffect, useState } from 'react'
import { Bell, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import {
  enablePush, ensurePushSubscription, needsIosInstall, pushPermission, pushSupported,
} from '../../lib/push'

const SNOOZE_KEY = 'zomar-push-snooze'
// Entregadores e admins são quem tem de responder a pedidos novos: o convite volta no dia seguinte.
const SNOOZE_MS_SHORT = 24 * 3600 * 1000
const SNOOZE_MS_LONG = 7 * 24 * 3600 * 1000

export default function PushPrompt({ isDarkMode }: { isDarkMode: boolean }) {
  const { user } = useAuth()
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const iosInstall = pushSupported() && needsIosInstall()

  useEffect(() => {
    if (!user?.id || !pushSupported()) return
    const perm = pushPermission()
    if (perm === 'granted') { void ensurePushSubscription(); return }   // renova a subscrição em silêncio
    if (perm === 'denied') return
    let until = 0
    try { until = Number(localStorage.getItem(SNOOZE_KEY) || 0) } catch { /* sem storage */ }
    if (Date.now() < until) return
    const t = setTimeout(() => setShow(true), 2500)
    return () => clearTimeout(t)
  }, [user?.id])

  if (!show) return null

  const snooze = () => {
    const ms = user?.role === 'entrepreneur' ? SNOOZE_MS_LONG : SNOOZE_MS_SHORT
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + ms)) } catch { /* sem storage */ }
    setShow(false)
  }
  const activate = async () => {
    setBusy(true); setMsg('')
    const r = await enablePush()
    setBusy(false)
    if (r === 'granted') { setShow(false); return }
    if (r === 'denied') { setMsg('Permissão recusada. Pode activá-la nas definições do navegador.'); return }
    if (r === 'default') { snooze(); return }
    setMsg('Não foi possível activar agora. Tente mais tarde.')
  }

  const dk = <T,>(a: T, b: T) => (isDarkMode ? a : b)
  return (
    <div className={`mb-4 rounded-2xl border p-4 ${dk('bg-emerald-500/10 border-emerald-500/25 text-white', 'bg-emerald-50 border-emerald-200 text-gray-900')}`}>
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-emerald-400 to-green-600 flex items-center justify-center">
          <Bell size={18} className="text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-sm">Receba alertas no telemóvel</p>
          <p className={`text-xs mt-0.5 ${dk('text-white/65', 'text-gray-600')}`}>
            {iosInstall
              ? 'No iPhone: toque em Partilhar → "Adicionar ao ecrã principal", abra a ZOMAR por esse ícone e active os alertas.'
              : user?.role === 'admin'
                ? 'Seja avisado de cada pedido de entrega e de créditos, mesmo com a app fechada.'
                : user?.role === 'deliverer'
                  ? 'Seja avisado logo que há uma entrega para aceitar, mesmo com a app fechada.'
                  : 'Seja avisado de mudanças nas suas entregas, mesmo com a app fechada.'}
          </p>
          {msg && <p className="text-xs mt-1 text-amber-500">{msg}</p>}
          {!iosInstall && (
            <div className="flex gap-2 mt-3">
              <button type="button" onClick={activate} disabled={busy}
                className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 text-white text-sm font-bold disabled:opacity-60">
                {busy ? 'A activar…' : 'Activar alertas'}
              </button>
              <button type="button" onClick={snooze}
                className={`min-h-[44px] px-3 rounded-xl text-sm font-semibold ${dk('text-white/70 hover:bg-white/10', 'text-gray-600 hover:bg-black/5')}`}>
                Agora não
              </button>
            </div>
          )}
        </div>
        <button type="button" aria-label="Fechar" onClick={snooze}
          className={`w-9 h-9 -mr-1 -mt-1 shrink-0 rounded-lg flex items-center justify-center ${dk('text-white/70 hover:bg-white/10', 'text-gray-600 hover:bg-black/5')}`}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
