-- Add columns to projetos that were in the original schema but missed in earlier foundations
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL;
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS status text DEFAULT 'pendente';
