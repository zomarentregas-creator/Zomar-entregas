import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface DelivererTier {
  verified: boolean
  status: 'none' | 'pending' | 'approved' | 'rejected'
  reject_reason: string | null
  max_value: number | null // null = sem limite
}

export function useDelivererTier() {
  const [tier, setTier] = useState<DelivererTier | null>(null)
  const reload = useCallback(async () => {
    const { data } = await supabase.rpc('my_deliverer_tier')
    if (data) setTier(data as DelivererTier)
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { tier, reload }
}

export const needsVerification = (t: DelivererTier | null, value: number) =>
  !!t && !t.verified && t.max_value != null && value > t.max_value
