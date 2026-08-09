-- FIX: o pipeline Comercial (ea4aacc0) do tenant 17de8315 foi criado out-of-band
-- em produção; localmente o seed 20260403131050 criou um 'Comercial' genérico com
-- id aleatório (que quebraria a UNIQUE tenant+name+version se simplesmente
-- bootstrapped). Remove o genérico (e suas etapas — sem deals vinculados) e
-- re-insere com o id de produção usado pelas migrations SM.
DELETE FROM public.pipeline_stages ps
USING public.pipelines p
WHERE ps.pipeline_id = p.id
  AND p.tenant_id = '17de8315-2e2f-4a79-8751-e5d507d69a41'
  AND p.name = 'Comercial'
  AND p.id <> 'ea4aacc0-b75a-4573-bce6-8006dd27a8be';

DELETE FROM public.pipelines
WHERE tenant_id = '17de8315-2e2f-4a79-8751-e5d507d69a41'
  AND name = 'Comercial'
  AND id <> 'ea4aacc0-b75a-4573-bce6-8006dd27a8be';

INSERT INTO public.pipelines (id, tenant_id, name, version, is_active, created_at)
SELECT 'ea4aacc0-b75a-4573-bce6-8006dd27a8be',
       '17de8315-2e2f-4a79-8751-e5d507d69a41',
       'Comercial', 1, true, now()
WHERE NOT EXISTS (SELECT 1 FROM public.pipelines WHERE id = 'ea4aacc0-b75a-4573-bce6-8006dd27a8be');

-- FIX: etapas padrão do funil Comercial de produção (exigidas por asserções de
-- migrations posteriores, ex.: 20260424234047 — "Stages faltando no pipeline").
-- Fechado/Proposta Aprovada/Perdido são criados pela própria migration abaixo.
INSERT INTO public.pipeline_stages (pipeline_id, tenant_id, name, position, is_closed, is_won, probability)
SELECT 'ea4aacc0-b75a-4573-bce6-8006dd27a8be', '17de8315-2e2f-4a79-8751-e5d507d69a41', s.name, s.pos, false, false, s.prob
FROM (VALUES
  ('Recebido', 0, 10.00),
  ('Qualificado', 2, 25.00),
  ('Negociação', 3, 50.00),
  ('Enviar Proposta', 7, 60.00),
  ('Proposta enviada', 8, 75.00)
) s(name, pos, prob)
WHERE NOT EXISTS (
  SELECT 1 FROM public.pipeline_stages ps
  WHERE ps.pipeline_id = 'ea4aacc0-b75a-4573-bce6-8006dd27a8be' AND ps.name = s.name
);

-- Limpeza do pipeline Comercial (ea4aacc0-b75a-4573-bce6-8006dd27a8be)
-- Remover stages que são nomes de pessoas (criados por engano em migração antiga)
DELETE FROM pipeline_stages
WHERE pipeline_id = 'ea4aacc0-b75a-4573-bce6-8006dd27a8be'
  AND name IN ('Bruno', 'Sebastiao', 'Escritório', 'Renan');

-- Reposicionar "Fechado" temporariamente para liberar position=5
UPDATE pipeline_stages
SET position = 99
WHERE pipeline_id = 'ea4aacc0-b75a-4573-bce6-8006dd27a8be'
  AND name = 'Fechado';

-- Inserir "Proposta Aprovada" na posição 5
INSERT INTO pipeline_stages (pipeline_id, tenant_id, name, position, is_closed, is_won, probability)
VALUES (
  'ea4aacc0-b75a-4573-bce6-8006dd27a8be',
  '17de8315-2e2f-4a79-8751-e5d507d69a41',
  'Proposta Aprovada',
  5, false, false, 85.00
);

-- Mover "Fechado" para posição 6
UPDATE pipeline_stages
SET position = 6
WHERE pipeline_id = 'ea4aacc0-b75a-4573-bce6-8006dd27a8be'
  AND name = 'Fechado';

-- Inserir "Perdido" na posição 7
INSERT INTO pipeline_stages (pipeline_id, tenant_id, name, position, is_closed, is_won, probability)
VALUES (
  'ea4aacc0-b75a-4573-bce6-8006dd27a8be',
  '17de8315-2e2f-4a79-8751-e5d507d69a41',
  'Perdido',
  7, true, false, 0.00
);