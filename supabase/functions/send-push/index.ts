// Envia a notificação push (Web Push / VAPID) aos dispositivos do utilizador.
// Chamada pelo trigger de base de dados `notify_push_on_insert` (pg_net), com o
// cabeçalho secreto `x-hook-secret`. Não é chamável por utilizadores.
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const VAPID_PUBLIC = 'BAUcqtBMghtc6-V8imnhSoYV-cXre5TylYN9Rm2ljuBrS4r_egGbfF0L8ybsDWHjnLgN93OncgbPKKE76eSm0Jw'
const SITE = 'https://zomar-entregas.vercel.app'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  )

  const { data: cfg } = await admin.rpc('get_push_config')
  const secret = cfg?.hook_secret as string | undefined
  const vapidPrivate = cfg?.vapid_private as string | undefined
  const given = req.headers.get('x-hook-secret') ?? ''
  if (!secret || !safeEqual(given, secret)) return json({ error: 'forbidden' }, 403)
  if (!vapidPrivate) return json({ error: 'vapid não configurado' }, 500)

  let id: string | undefined
  try { id = (await req.json())?.notification_id } catch { /* corpo inválido */ }
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'bad request' }, 400)

  const { data: n } = await admin
    .from('notifications')
    .select('id, user_id, title, message, type, delivery_id')
    .eq('id', id)
    .maybeSingle()
  if (!n) return json({ sent: 0 })

  const { data: subs } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', n.user_id)
  if (!subs?.length) return json({ sent: 0 })

  webpush.setVapidDetails(SITE, VAPID_PUBLIC, vapidPrivate)

  // Destino ao tocar: entrega disponível → lista; entrega própria → detalhes; admin → página do pedido; senão → notificações
  const { data: prof } = await admin.from('profiles').select('role').eq('user_id', n.user_id).maybeSingle()
  const role = prof?.role === 'deliverer' ? 'deliverer' : prof?.role === 'entrepreneur' ? 'entrepreneur' : null
  let url = '/'
  if (prof?.role === 'admin') {
    // Admin: pedido de entrega → Entregas; pedido de créditos/plano → Subscrições; resto → painel
    url = n.delivery_id ? '/admin/deliveries' : n.type === 'payment' ? '/admin/subscriptions' : '/admin/dashboard'
  } else if (role) {
    url = `/${role}/notifications`
    if (n.delivery_id) {
      const { data: d } = await admin.from('deliveries').select('deliverer_id').eq('id', n.delivery_id).maybeSingle()
      url = role === 'deliverer' && d && !d.deliverer_id
        ? '/deliverer/available-deliveries'
        : `/${role}/delivery/${n.delivery_id}`
    }
  }

  const payload = JSON.stringify({
    title: String(n.title ?? 'ZOMAR').slice(0, 80),
    body: String(n.message ?? '').slice(0, 160),
    url,
    tag: n.delivery_id ? `delivery-${n.delivery_id}` : `notif-${n.id}`,
  })

  let sent = 0
  const dead: string[] = []
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 60 * 60 * 24, urgency: 'high' },
      )
      sent++
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.id)
    }
  }))
  if (dead.length) await admin.from('push_subscriptions').delete().in('id', dead)

  return json({ sent, removed: dead.length })
})
