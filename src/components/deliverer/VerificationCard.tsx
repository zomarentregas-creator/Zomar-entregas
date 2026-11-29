// src/components/deliverer/VerificationCard.tsx
// Verificação de identidade do entregador: documento + selfie. Sem verificação, só aceita entregas até ao limite de valor.
import { useState } from 'react'
import { ShieldCheck, ShieldAlert, Clock, Loader2, Camera } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { compressImage } from '../../lib/deliveryProof'
import { useDelivererTier } from '../../lib/delivererTier'

const mt = (v: number) => `${Number(v).toLocaleString('pt-MZ')} MT`

export default function VerificationCard({ dark }: { dark: boolean }) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const { user } = useAuth()
  const { tier, reload } = useDelivererTier()
  const [open, setOpen] = useState(false)
  const [type, setType] = useState('bi')
  const [number, setNumber] = useState('')
  const [doc, setDoc] = useState<File | null>(null)
  const [selfie, setSelfie] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (!tier || tier.verified) {
    return tier?.verified ? (
      <div className={`flex items-center gap-3 p-4 rounded-2xl border ${dk('bg-emerald-500/10 border-emerald-500/20', 'bg-emerald-50 border-emerald-200')}`}>
        <ShieldCheck size={16} className="text-emerald-400 flex-shrink-0" />
        <p className={`text-sm ${dk('text-emerald-300', 'text-emerald-700')}`}>Conta verificada: podes aceitar entregas de qualquer valor.</p>
      </div>
    ) : null
  }

  const box = `p-4 rounded-2xl border ${dk('bg-orange-500/10 border-orange-500/20', 'bg-orange-50 border-orange-200')}`
  const txt = dk('text-orange-300', 'text-orange-700')
  const input = `w-full px-3 py-2.5 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`

  if (tier.status === 'pending') {
    return (
      <div className={`${box} flex items-center gap-3`}>
        <Clock size={16} className="text-orange-400 flex-shrink-0" />
        <p className={`text-sm ${txt}`}>Documento em análise. Enquanto isso, podes aceitar entregas até {mt(tier.max_value ?? 0)}.</p>
      </div>
    )
  }

  const upload = async (file: File, name: string) => {
    const blob = await compressImage(file)
    const path = `${user!.id}/${name}-${Date.now()}.jpg`
    const { error } = await supabase.storage.from('documents').upload(path, blob, { contentType: 'image/jpeg' })
    if (error) throw new Error('Não foi possível enviar a foto. Tenta de novo.')
    return path
  }

  const submit = async () => {
    setErr(null)
    if (!number.trim() || !doc || !selfie) { setErr('Preenche o número e envia as duas fotos.'); return }
    setBusy(true)
    try {
      const p1 = await upload(doc, 'documento')
      const p2 = await upload(selfie, 'selfie')
      const { error } = await supabase.rpc('submit_deliverer_document', { p_type: type, p_number: number, p_path: p1, p_selfie_path: p2 })
      if (error) throw new Error(error.message)
      setOpen(false)
      await reload()
    } catch (e: any) {
      setErr(e.message || 'Erro ao enviar.')
    } finally { setBusy(false) }
  }

  return (
    <div className={box}>
      <div className="flex items-start gap-3">
        <ShieldAlert size={16} className="text-orange-400 flex-shrink-0 mt-0.5" />
        <div className="flex-1">
          <p className={`text-sm font-semibold ${txt}`}>Verifica a tua identidade</p>
          <p className={`text-xs mt-0.5 ${dk('text-gray-400', 'text-gray-600')}`}>
            Sem verificação só podes aceitar entregas até {mt(tier.max_value ?? 0)}. Com o documento aprovado, aceitas qualquer valor.
          </p>
          {tier.status === 'rejected' && tier.reject_reason && (
            <p className="text-xs mt-1 text-red-400">Documento rejeitado: {tier.reject_reason}</p>
          )}
        </div>
      </div>
      {!open ? (
        <button onClick={() => setOpen(true)} className="mt-3 w-full py-2.5 rounded-xl text-sm font-bold bg-orange-500 text-black">
          {tier.status === 'rejected' ? 'Enviar de novo' : 'Enviar documento'}
        </button>
      ) : (
        <div className="mt-3 space-y-3">
          <select className={input} value={type} onChange={e => setType(e.target.value)}>
            <option value="bi">Bilhete de Identidade</option>
            <option value="passaporte">Passaporte</option>
            <option value="carta">Carta de condução</option>
          </select>
          <input className={input} placeholder="Número do documento" maxLength={30} value={number} onChange={e => setNumber(e.target.value)} />
          {[
            { label: 'Foto do documento (frente)', file: doc, set: setDoc },
            { label: 'Selfie a segurar o documento', file: selfie, set: setSelfie },
          ].map(f => (
            <label key={f.label} className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm border border-dashed cursor-pointer ${dk('border-white/20 text-gray-300', 'border-gray-300 text-gray-700')}`}>
              <Camera size={14} />
              <span className="flex-1 truncate">{f.file ? f.file.name : f.label}</span>
              <input type="file" accept="image/*" className="hidden" onChange={e => f.set(e.target.files?.[0] ?? null)} />
            </label>
          ))}
          {err && <p className="text-xs text-red-400">{err}</p>}
          <div className="flex gap-2">
            <button disabled={busy} onClick={submit} className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold bg-orange-500 text-black disabled:opacity-50">
              {busy && <Loader2 size={14} className="animate-spin" />} Enviar para análise
            </button>
            <button onClick={() => setOpen(false)} className={`px-4 py-2.5 rounded-xl text-sm border ${dk('border-white/15 text-gray-300', 'border-gray-300 text-gray-700')}`}>Cancelar</button>
          </div>
          <p className={`text-[11px] ${dk('text-gray-500', 'text-gray-500')}`}>As fotos ficam privadas: só tu e a equipa ZOMAR as veem.</p>
        </div>
      )}
    </div>
  )
}
