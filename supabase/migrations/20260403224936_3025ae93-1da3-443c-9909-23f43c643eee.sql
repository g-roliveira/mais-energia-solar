
-- Create overload of get_user_tenant_id() without arguments
-- FIX: criar o overload zero-arg ao lado de get_user_tenant_id(uuid DEFAULT
-- auth.uid()) (foundation 20260208175558) torna QUALQUER chamada sem argumento
-- ambígua (SQLSTATE 42725) — várias migrations criam policies com o formato
-- bare. A versão com DEFAULT já cobre o caso (mesma semântica: auth.uid()).
-- Drop do overload desfaz a ambiguidade; chamadas bare e explícitas resolvem
-- para a versão com default.
DROP FUNCTION IF EXISTS public.get_user_tenant_id();
