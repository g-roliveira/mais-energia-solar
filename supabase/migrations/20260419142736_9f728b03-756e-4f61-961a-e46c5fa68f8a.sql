-- FIX: os consultores abaixo existiam em produção com ids FIXOS (out-of-band);
-- localmente o seed 20260403131050 os criou com ids aleatórios (que nenhuma
-- migration referencia) — a FK sm_consultor_mapping.consultor_id falharia.
-- Remove os aleatórios do tenant 17de8315 e re-insere com os ids de produção.
DELETE FROM public.consultores
WHERE tenant_id = '17de8315-2e2f-4a79-8751-e5d507d69a41'
  AND nome IN ('BRUNO BANDEIRA', 'Claudia', 'Diego', 'Renan', 'Sebastião');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT 'c0ecc5e7-0efd-41d7-a25e-e3aff106ab67', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Bruno Bandeira', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = 'c0ecc5e7-0efd-41d7-a25e-e3aff106ab67');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT '4138b8e1-93dd-47ae-ab29-1da96cb72d51', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Renan', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = '4138b8e1-93dd-47ae-ab29-1da96cb72d51');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT '07849427-3e0f-4688-8d9d-515a03090e77', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Sebastião', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = '07849427-3e0f-4688-8d9d-515a03090e77');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT '5e1a5c68-c5b2-43da-a90e-d47a7c197fa9', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Diego', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = '5e1a5c68-c5b2-43da-a90e-d47a7c197fa9');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT '45c1cb06-601b-49c8-a04c-dec5ab209b0c', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Claudia', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = '45c1cb06-601b-49c8-a04c-dec5ab209b0c');

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT '67153740-7b73-406a-83e8-41ce8d9e456d', '17de8315-2e2f-4a79-8751-e5d507d69a41', 'Escritório', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = '67153740-7b73-406a-83e8-41ce8d9e456d');

-- Seed sm_consultor_mapping para tenant maisenergia (idempotente)
INSERT INTO public.sm_consultor_mapping (tenant_id, sm_name, canonical_name, consultor_id, is_ex_funcionario)
VALUES
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Bruno',      'Bruno Bandeira', 'c0ecc5e7-0efd-41d7-a25e-e3aff106ab67', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Renan',      'Renan',          '4138b8e1-93dd-47ae-ab29-1da96cb72d51', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Sebastiao',  'Sebastião',      '07849427-3e0f-4688-8d9d-515a03090e77', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Diego',      'Diego',          '5e1a5c68-c5b2-43da-a90e-d47a7c197fa9', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Claudia',    'Claudia',        '45c1cb06-601b-49c8-a04c-dec5ab209b0c', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Escritório', 'Escritório',     '67153740-7b73-406a-83e8-41ce8d9e456d', false),
  ('17de8315-2e2f-4a79-8751-e5d507d69a41', 'Ricardo',    'Escritório',     '67153740-7b73-406a-83e8-41ce8d9e456d', true)
ON CONFLICT (tenant_id, sm_name) DO UPDATE
  SET canonical_name      = EXCLUDED.canonical_name,
      consultor_id        = EXCLUDED.consultor_id,
      is_ex_funcionario   = EXCLUDED.is_ex_funcionario,
      updated_at          = now();