// Envia avisos à equipa para um grupo do Telegram. Chamada só pelo servidor (pg_net) com
// o cabeçalho secreto `x-hook-secret`. Sem TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID não faz nada.
// O texto é simples (sem formatação) e sem dados pessoais: nada de nomes, telefones ou códigos.
import { createClient } from 'npm:@supabase/supabase-js@2'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
const short = (id: string) => id.slice(0, 8).toUpperCase()
const cut = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const mzn = (v: unknown) => `${Number(v ?? 0).toLocaleString('pt-MZ')} MZN`

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  )

  const { data: cfg } = await admin.rpc('get_push_config')
  const secret = cfg?.hook_secret as string | undefined
  const given = req.headers.get('x-hook-secret') ?? ''
  if (!secret || !safeEqual(given, secret)) return json({ error: 'forbidden' }, 403)

  const token = Deno.env.get('TELEGRAM_BOT_TOKEN')
  const chat = Deno.env.get('TELEGRAM_CHAT_ID')
  if (!token || !chat) return json({ skipped: 'telegram não configurado' })

  let event = '', ref = ''
  try { const b = await req.json(); event = String(b?.event ?? ''); ref = String(b?.ref ?? '') } catch { /* corpo inválido */ }
  if (!/^[0-9a-f-]{36}$/i.test(ref)) return json({ error: 'bad request' }, 400)

  let text = ''
  if (['new_delivery', 'unaccepted', 'delivery_completed', 'delivery_problem'].includes(event)) {
    const { data: d } = await admin
      .from('deliveries')
      .select('id, item_type, origin_address, estimated_value, delivery_fee, current_status')
      .eq('id', ref).maybeSingle()
    if (!d) return json({ sent: 0 })
    const line = `"${cut(d.item_type, 50)}" · ${cut(d.origin_address, 60)} · valor ${mzn(d.estimated_value)} · taxa ${mzn(d.delivery_fee)}`
    if (event === 'new_delivery') text = `🚚 Novo pedido (#${short(d.id)})\n${line}`
    if (event === 'unaccepted') {
      if (d.current_status !== 'created') return json({ sent: 0 }) // já foi aceite
      text = `⚠️ Sem entregador há mais de 5 min (#${short(d.id)})\n${line}\nAlguém pode ligar a um entregador?`
    }
    if (event === 'delivery_completed') text = `✅ Entrega concluída (#${short(d.id)})\n${line}`
    if (event === 'delivery_problem') text = `🚨 Problema na entrega (#${short(d.id)})\n${line}\nVer no painel e contactar as partes.`
  } else if (event === 'credit_request') {
    const { data: c } = await admin.from('credit_purchases').select('id, pack_name, price, reference').eq('id', ref).maybeSingle()
    if (!c) return json({ sent: 0 })
    text = `🧾 Pedido de créditos: ${cut(c.pack_name, 40)} · ${mzn(c.price)}\nRef. ${cut(c.reference, 30)}\nConfirmar o comprovativo no painel de admin.`
  } else if (event === 'plan_request') {
    const { data: s } = await admin.from('subscriptions').select('id, plan_name, price, notes').eq('id', ref).maybeSingle()
    if (!s) return json({ sent: 0 })
    text = `🧾 Pedido de plano: ${cut(s.plan_name, 40)} · ${mzn(s.price)}\nRef. ${cut(s.notes, 40)}\nConfirmar o comprovativo no painel de admin.`
  } else {
    return json({ error: 'evento desconhecido' }, 400)
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
  })
  return json({ sent: res.ok ? 1 : 0, status: res.status })
})
