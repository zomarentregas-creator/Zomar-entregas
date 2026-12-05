import { supabase } from './supabase'

const KEY = 'zomar_ref'

export interface MyReferral {
  code: string; enabled: boolean; reward: number; max: number
  invited: number; rewarded: number; earned: number; i_was_invited_pending: boolean
}

const clean = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)

/** Guarda o código de convite que vem no link (?ref=CODIGO) até o utilizador criar conta. */
export function captureReferral() {
  try {
    const c = new URLSearchParams(window.location.search).get('ref')
    if (c && clean(c)) localStorage.setItem(KEY, clean(c))
  } catch { /* sem localStorage */ }
}

export const getStoredReferral = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
export const storeReferral = (c: string) => { try { c.trim() ? localStorage.setItem(KEY, clean(c)) : localStorage.removeItem(KEY) } catch { /* ignorar */ } }

/** Tenta registar o código guardado. Devolve true se havia um código (e foi processado). */
export async function claimStoredReferral(): Promise<boolean> {
  const code = getStoredReferral()
  if (!code) return false
  await supabase.rpc('claim_referral', { p_code: code })
  try { localStorage.removeItem(KEY) } catch { /* ignorar */ }
  return true
}

export async function fetchMyReferral(): Promise<MyReferral | null> {
  const { data, error } = await supabase.rpc('my_referral')
  if (error || !data) return null
  return {
    code: data.code, enabled: !!data.enabled, reward: Number(data.reward), max: Number(data.max),
    invited: Number(data.invited), rewarded: Number(data.rewarded), earned: Number(data.earned),
    i_was_invited_pending: !!data.i_was_invited_pending,
  }
}

export const referralLink = (code: string) => `${window.location.origin}/login?ref=${code}`
