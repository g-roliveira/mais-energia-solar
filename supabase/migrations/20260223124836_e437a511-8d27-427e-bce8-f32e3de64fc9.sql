-- FIX: o INSERT abaixo referencia user_id 017e125b-... (usuário criado
-- out-of-band em produção) e consultores.user_id tem FK vendedores_user_id_fkey
-- → auth.users(id). Bootstrap local mínimo do usuário pai.
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
SELECT '017e125b-5d87-43ab-8a31-24abc1705334',
       '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated',
       'sebastiao@maisenergiasolar.com.br',
       crypt('bootstrap-local', gen_salt('bf')),
       now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       '{}'::jsonb,
       now(), now()
WHERE NOT EXISTS (SELECT 1 FROM auth.users WHERE id = '017e125b-5d87-43ab-8a31-24abc1705334');

INSERT INTO consultores (nome, slug, codigo, user_id, tenant_id, ativo, telefone)
VALUES (
  'Sebastião',
  'sebastiao',
  'SEB001',
  '017e125b-5d87-43ab-8a31-24abc1705334',
  '00000000-0000-0000-0000-000000000001',
  true,
  'A definir'
);