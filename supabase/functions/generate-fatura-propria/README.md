# generate-fatura-propria — contrato de notificação WhatsApp (`notify_whatsapp`)

## Resumo

Quando chamada com `create_recebimento: true` e `notify_whatsapp: true`, a função
gera a fatura própria, cria o `recebimentos` correspondente e deve notificar o
administrador do tenant via WhatsApp chamando a edge function
`notificar-pagamento-wa`.

## ⚠️ Contrato real do `notificar-pagamento-wa` (lido do código)

`supabase/functions/notificar-pagamento-wa/index.ts` **não aceita `recebimento_id`**.
O payload obrigatório é:

```json
{
  "pagamento_id": "<uuid de uma linha da tabela pagamentos>",
  "tipo": "pagamento_recebido"
}
```

- `pagamento_id` — id de um registro em `public.pagamentos` (tabela criada em
  `20260203131116_582eefb2-4ac6-46ad-a649-e8763ba0df24.sql`), cujo campo
  `recebimento_id` aponta para o recebimento gerado pela fatura própria.
  Passar o `recebimento_id` diretamente causa 404 `"Pagamento não encontrado"`.
- `tipo` — strings tratadas especialmente:
  - `"pagamento_recebido"` — respeita o toggle `tenant_premises.wa_notif_pagamento`;
  - `"quitado"` — respeita o toggle `tenant_premises.wa_notif_quitado`;
  - qualquer outra string (ex.: `"fatura_propria"`) — não passa pelos toggles e
    cai no branch genérico de mensagem **"Pagamento Recebido"**.
- Requer header `Authorization` (usado para montar o client autenticado).

### Fluxo recomendado após emitir a fatura

1. Emitir fatura própria e criar o `recebimentos` (`create_recebimento = true`);
2. Inserir linha em `public.pagamentos` com `recebimento_id`, `valor_pago`
   e `forma_pagamento` (campos NOT NULL);
3. Chamar `notificar-pagamento-wa` com o `pagamento_id` dessa linha e
   `tipo: "pagamento_recebido"`.

### Comportamento do `notificar-pagamento-wa`

1. Busca o pagamento em `pagamentos` → 404 se não existir;
2. Busca o `recebimentos` pai (`id`, `descricao`, `valor_total`, `total_pago`,
   `cliente_id`, `tenant_id`) → 404 se não existir;
3. Busca nome do cliente em `clientes` (fallback `"Avulso"`);
4. Lê `tenant_premises` (`wa_notif_pagamento`, `wa_notif_quitado`, `wa_notif_numero`)
   do tenant e pode responder `{ skipped: true }` se a notificação estiver desabilitada;
5. Destino: `wa_notif_numero` do `tenant_premises`, ou o `phone_number` da
   primeira `wa_instances` conectada do tenant; sem número → `{ skipped: true }`;
6. Sem instância WA conectada → `{ skipped: true }`;
7. Enfileira via RPC `enqueue_wa_outbox_item` com chave de idempotência
   `pagamento_notif:{pagamento_id}:{tipo}:{YYYY-MM-DD}` (1 notificação/dia por pagamento).

Respostas: `200 { success: true, tipo, destino }` | `200 { skipped: true, reason }` |
`400` (faltou `pagamento_id`/`tipo`) | `404` | `500`.

## Padrão alternativo: `notify-parcelas-vencidas`

`supabase/functions/notify-parcelas-vencidas/index.ts` usa padrão diferente:
cliente final (não admin), varredura de parcelas em atraso e inserção direta em
`wa_outbox` (`idempotency_key: parcela:{id}:semana:{YYYY-W##}`). Serve como
referência de mensagens ao cliente final; **não** é o canal do
`notify_whatsapp` desta função.

## Referência rápida de payload da cron (migração 20260803150000)

```json
{
  "reference_month": 7,
  "reference_year": 2026,
  "create_recebimento": true,
  "notify_whatsapp": true
}
```

(mês anterior ao disparo, dia 5 de cada mês às 08:00, via pg_cron + pg_net).
