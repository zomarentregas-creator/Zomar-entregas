-- Cobertura do plano Básico: 30 000 -> 10 000 MZN (valor realista para a fase inicial).
UPDATE public.plans
SET coverage_amount = 10000,
    features = jsonb_build_array(
      '5% de desconto em todas as taxas de entrega',
      'Suporte por e-mail em 24h',
      'Rastreamento básico',
      'Cobertura até 10 000 MZN')
WHERE id = 'plan_basic';
