-- Coberturas por pacote mais realistas para uma empresa a começar sem capital
-- (a cobertura é o que a ZOMAR teria de devolver se a encomenda se perder).
-- Base sem pacote: 3 000 MT (definida na app, src/lib/coverage.ts).
ALTER TABLE public.credit_packs ALTER COLUMN coverage_amount SET DEFAULT 3000;

UPDATE public.credit_packs SET coverage_amount = 3000  WHERE id = 'pack_750';
UPDATE public.credit_packs SET coverage_amount = 6000  WHERE id = 'pack_1500';
UPDATE public.credit_packs SET coverage_amount = 10000 WHERE id = 'pack_3000';
