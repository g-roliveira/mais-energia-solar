-- Add missing columns to projetos table that were in the original manually-created schema
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS instalador_id uuid;
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL;
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS status text DEFAULT 'pendente';
