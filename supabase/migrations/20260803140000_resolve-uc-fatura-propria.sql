-- RPCs públicos de "fatura própria" (portal do cliente via token público)
-- Seguem o mesmo padrão dos demais resolve_uc_* (resolve_uc_client_token, resolve_uc_gd_data):
-- validam o token em uc_client_tokens (unit_id + token + ativo + não expirado),
-- são SECURITY DEFINER com search_path = public e retornam JSON.
-- Não há coluna public_token em units_consumidoras; a autenticação é feita via uc_client_tokens.

-- 1. resolve_uc_fatura_propria — fatura própria (apenas emitida/paga) + line items + medições do mês
CREATE OR REPLACE FUNCTION public.resolve_uc_fatura_propria(p_unit_id UUID, p_token TEXT, p_year INT, p_month INT)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tok uc_client_tokens%ROWTYPE;
  v_fatura faturas_proprias%ROWTYPE;
  v_fatura_json JSON;
  v_line_items JSON;
  v_medicoes JSON;
BEGIN
  -- Valida o token público vinculado à UC
  SELECT * INTO v_tok FROM uc_client_tokens
  WHERE token = p_token AND unit_id = p_unit_id
    AND is_active = true AND (expires_at IS NULL OR expires_at > now());
  IF NOT FOUND THEN RETURN json_build_object('error', 'invalid_token'); END IF;

  -- Busca a fatura própria do período, somente se emitida ou paga
  SELECT * INTO v_fatura FROM faturas_proprias
  WHERE uc_id = p_unit_id
    AND reference_year = p_year AND reference_month = p_month
    AND status IN ('emitida', 'paga');
  IF NOT FOUND THEN RETURN json_build_object('error', 'not_found'); END IF;

  v_fatura_json := row_to_json(v_fatura);

  -- Line items da fatura própria
  SELECT COALESCE(json_agg(row_to_json(li)), '[]'::json) INTO v_line_items
  FROM (
    SELECT tipo, label, usina_id, regra_gd, valor_unitario, quantidade, valor_total, ordem
    FROM fatura_propria_line_items
    WHERE fatura_propria_id = v_fatura.id
    ORDER BY ordem, id
  ) li;

  -- Medições da fatura própria
  SELECT COALESCE(json_agg(row_to_json(m)), '[]'::json) INTO v_medicoes
  FROM (
    SELECT label, leitura_anterior, leitura_atual, constante, dias, consumo_registrado
    FROM fatura_propria_medicoes
    WHERE fatura_propria_id = v_fatura.id
    ORDER BY id
  ) m;

  RETURN json_build_object(
    'fatura', v_fatura_json,
    'line_items', v_line_items,
    'medicoes', v_medicoes
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_uc_fatura_propria(UUID, TEXT, INT, INT) TO anon;

-- 2. resolve_uc_fatura_propria_meses — meses com fatura própria disponível (emitida/paga) da UC
CREATE OR REPLACE FUNCTION public.resolve_uc_fatura_propria_meses(p_unit_id UUID, p_token TEXT)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tok uc_client_tokens%ROWTYPE;
  v_meses JSON;
BEGIN
  -- Valida o token público vinculado à UC
  SELECT * INTO v_tok FROM uc_client_tokens
  WHERE token = p_token AND unit_id = p_unit_id
    AND is_active = true AND (expires_at IS NULL OR expires_at > now());
  IF NOT FOUND THEN RETURN json_build_object('error', 'invalid_token'); END IF;

  -- Lista de meses com fatura emitida/paga (mais recentes primeiro)
  SELECT COALESCE(json_agg(row_to_json(m)), '[]'::json) INTO v_meses
  FROM (
    SELECT reference_month, reference_year, status, fatura_com_desconto
    FROM faturas_proprias
    WHERE uc_id = p_unit_id AND status IN ('emitida', 'paga')
    ORDER BY reference_year DESC, reference_month DESC
  ) m;

  RETURN json_build_object('meses', v_meses);
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_uc_fatura_propria_meses(UUID, TEXT) TO anon;
