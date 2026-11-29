// src/pages/admin/AdminVerifications.tsx
// Fila de documentos de entregadores: ver documento e selfie, aprovar ou rejeitar com motivo.
import { useCallback, useEffect, useState } from 'react'
import AdminLayout from '../../components/Admin/Adminlayout'
import { useTheme } from '../../contexts/ThemeContext'
import { supabase } from '../../lib/supabase'
import { RefreshCw, Check, X, Loader2, ShieldCheck } from 'lucide-react'

interface Row {
  user_id: string; full_name: string | null; phone: string | null
  document_type: string | null; document_number: string | null
  document_url: string | null; document_selfie_url: string | null
  docUrl?: string; selfieUrl?: string
}
const TYPES: Record<string, string> = { bi: 'Bilhete de Identidade', passaporte: 'Passaporte', carta: 'Carta de condução' }

export default function AdminVerifications() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [reject, setReject] = useState<Row | null>(null)
  const [reason, setReason] = useState('')
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const say = (msg: string, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3500) }

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.from('profiles')
      .select('user_id, full_name, phone, document_type, document_number, document_url, document_selfie_url')
      .eq('document_status', 'pending').order('updated_at', { ascending: true }).limit(50)
    if (error) { say('Não foi possível carregar os documentos.', false); setLoading(false); return }
    const list = (data ?? []) as Row[]
    await Promise.all(list.map(async r => {
      if (r.document_url) r.docUrl = (await supabase.storage.from('documents').createSignedUrl(r.document_url, 900)).data?.signedUrl
      if (r.document_selfie_url) r.selfieUrl = (await supabase.storage.from('documents').createSignedUrl(r.document_selfie_url, 900)).data?.signedUrl
    }))
    setRows(list); setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load])

  const decide = async (r: Row, approve: boolean, why?: string) => {
    setBusy(r.user_id)
    const { error } = await supabase.rpc('admin_review_document', { p_user: r.user_id, p_approve: approve, p_reason: why ?? null })
    setBusy(null)
    if (error) { say(error.message, false); return }
    setReject(null); setReason('')
    say(approve ? 'Entregador verificado.' : 'Documento rejeitado.')
    void load()
  }

  const card = `rounded-2xl border p-5 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`
  const lbl = dk('text-gray-400', 'text-gray-500')
  const val = dk('text-white', 'text-gray-900')

  return (
    <AdminLayout>
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <h1 className={`text-xl font-bold flex items-center gap-2 ${val}`}><ShieldCheck size={20} /> Verificações</h1>
          <button onClick={load} aria-label="Actualizar" className={`p-2 rounded-xl ${dk('bg-white/5 text-gray-300', 'bg-gray-100 text-gray-700')}`}>
            {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          </button>
        </div>
        {toast && <p className={`text-sm ${toast.ok ? 'text-emerald-400' : 'text-red-400'}`}>{toast.msg}</p>}
        {!loading && rows.length === 0 && <p className={`text-sm ${lbl}`}>Sem documentos pendentes.</p>}
        {rows.map(r => (
          <div key={r.user_id} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <p className={`font-bold ${val}`}>{r.full_name || 'Entregador'}</p>
                <p className={`text-xs ${lbl}`}>{r.phone || 'sem telefone'}</p>
                <p className={`text-sm mt-1 ${val}`}>{TYPES[r.document_type ?? ''] ?? r.document_type}: <b>{r.document_number}</b></p>
              </div>
              <div className="flex gap-2">
                <button disabled={busy === r.user_id} onClick={() => decide(r, true)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-emerald-500 text-black disabled:opacity-50">
                  {busy === r.user_id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Aprovar
                </button>
                <button disabled={busy === r.user_id} onClick={() => { setReject(r); setReason('') }}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold border disabled:opacity-50 ${dk('border-red-500/30 text-red-400', 'border-red-200 text-red-700')}`}>
                  <X size={14} /> Rejeitar
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[{ u: r.docUrl, l: 'Documento' }, { u: r.selfieUrl, l: 'Selfie' }].map(p => (
                <div key={p.l}>
                  <p className={`text-[11px] mb-1 ${lbl}`}>{p.l}</p>
                  {p.u ? <a href={p.u} target="_blank" rel="noopener noreferrer"><img src={p.u} alt={p.l} className="w-full max-h-72 object-contain rounded-xl border border-white/10" /></a>
                       : <p className="text-xs text-red-400">Foto indisponível</p>}
                </div>
              ))}
            </div>
          </div>
        ))}
        {reject && (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setReject(null)}>
            <div className={`${card} w-full max-w-md`} onClick={e => e.stopPropagation()}>
              <h2 className={`font-bold mb-2 ${val}`}>Rejeitar documento de {reject.full_name || 'entregador'}</h2>
              <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={300} rows={3} placeholder="Motivo (visível para o entregador)"
                className={`w-full px-3 py-2 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`} />
              <div className="flex gap-2 mt-3">
                <button disabled={reason.trim().length < 3 || busy === reject.user_id} onClick={() => decide(reject, false, reason)}
                  className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-red-500 text-white disabled:opacity-40">Rejeitar</button>
                <button onClick={() => setReject(null)} className={`px-4 py-2.5 rounded-xl text-sm border ${dk('border-white/15 text-gray-300', 'border-gray-300 text-gray-700')}`}>Cancelar</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  )
}
