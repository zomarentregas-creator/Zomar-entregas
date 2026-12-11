-- Cobertura por pacote de créditos (fase sem planos).
-- Cada pacote passa a ter uma cobertura máxima por entrega. A cobertura do vendedor é a
-- maior entre a base (10 000 MT), a do maior pacote já confirmado e a do plano activo (se houver).
-- Quando o valor da encomenda passa a cobertura, a app propõe o pacote que a cobre
-- em vez de recusar. O tecto absoluto continua a ser o da restrição
-- deliveries_estimated_value_range (30 000 MT).

ALTER TABLE public.credit_packs
  ADD COLUMN IF NOT EXISTS coverage_amount numeric(12,2) NOT NULL DEFAULT 10000
  CHECK (coverage_amount > 0);

UPDATE public.credit_packs SET coverage_amount = 10000 WHERE id = 'pack_750';
UPDATE public.credit_packs SET coverage_amount = 20000 WHERE id = 'pack_1500';
UPDATE public.credit_packs SET coverage_amount = 30000 WHERE id = 'pack_3000';
