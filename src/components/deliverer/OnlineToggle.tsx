import { Loader2 } from 'lucide-react'
import type { PresenceState } from '../../hooks/usePresence'

const LABEL: Record<PresenceState, string> = {
  offline: 'Offline', locating: 'A localizar…', online: 'Online',
  denied: 'Sem localização', unsupported: 'Sem GPS', error: 'Sem ligação',
}

export default function OnlineToggle({ state, onToggle, dark, className = '' }: {
  state: PresenceState; onToggle: () => void; dark: boolean; className?: string
}) {
  const on = state === 'online'
  const warn = state === 'denied' || state === 'unsupported' || state === 'error'
  const tone = on
    ? (dark ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200')
    : warn
      ? (dark ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200')
      : (dark ? 'bg-white/5 text-gray-400 border-white/10' : 'bg-gray-100 text-gray-600 border-gray-200')
  const hint = state === 'denied'
    ? 'Active a localização no navegador para ficar online.'
    : on ? 'Toque para ficar offline' : 'Toque para ficar online e aparecer aos empreendedores perto de si'
  return (
    <button
      type="button" onClick={onToggle} aria-pressed={on} title={hint}
      className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-colors ${tone} ${className}`}
    >
      {state === 'locating'
        ? <Loader2 size={12} className="animate-spin" />
        : <span className={`w-1.5 h-1.5 rounded-full ${on ? 'bg-emerald-400 animate-pulse' : warn ? 'bg-amber-400' : 'bg-gray-400'}`} />}
      {LABEL[state]}
    </button>
  )
}
