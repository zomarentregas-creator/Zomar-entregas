import React, { useEffect, useState } from 'react'
import { Gift, Copy, Check, Share2 } from 'lucide-react'
import { claimStoredReferral, fetchMyReferral, referralLink, type MyReferral } from '../../lib/referrals'

export default function ReferralCard({ isDark }: { isDark: boolean }) {
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [r, setR] = useState<MyReferral | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    // Regista primeiro o código de quem convidou (se o link trouxe um), depois carrega o cartão
    claimStoredReferral().finally(() => { fetchMyReferral().then(setR) })
  }, [])

  if (!r || !r.enabled || !r.code) return null
  const link = referralLink(r.code)
  const msg = `Usa a ZOMAR para as tuas entregas. Regista-te com o meu convite e ganhas ${r.reward} MT de saldo na primeira entrega: ${link}`
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignorar */ }
  }

  return (
    <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${dk('bg-[#111a1f] border-white/[0.07]', 'bg-white border-gray-200 shadow-sm')}`}>
      <div className="flex items-center gap-2">
        <Gift size={16} className="text-emerald-500" />
        <h2 className={`font-bold text-sm ${dk('text-white', 'text-gray-900')}`}>Convida e ganha</h2>
      </div>
      {r.i_was_invited_pending && (
        <p className="text-xs text-emerald-500">Foste convidado: ganhas {r.reward} MT de saldo quando concluíres a tua primeira entrega.</p>
      )}
      <p className={`text-xs ${dk('text-gray-400', 'text-gray-500')}`}>
        Quando um amigo se regista com o teu link e conclui a primeira entrega, ambos ganham {r.reward} MT de saldo (até {r.max} convites).
      </p>
      <div className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${dk('bg-black/30', 'bg-gray-100')}`}>
        <span className={`font-mono font-bold tracking-wider ${dk('text-white', 'text-gray-900')}`}>{r.code}</span>
        <button type="button" onClick={copy} className="flex items-center gap-1 text-xs font-semibold text-emerald-500">
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar link'}
        </button>
      </div>
      <a href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"
        className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold bg-emerald-500 text-white">
        <Share2 size={15} /> Partilhar no WhatsApp
      </a>
      <p className={`text-xs ${dk('text-gray-500', 'text-gray-400')}`}>
        Convidados: {r.invited} · Premiados: {r.rewarded} · Ganho: {r.earned.toLocaleString('pt-MZ')} MT
      </p>
    </section>
  )
}
