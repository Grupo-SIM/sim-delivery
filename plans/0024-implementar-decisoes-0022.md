# 0024 — Implementar as 56 decisões do plano 0022

Status: em andamento. As decisões estão anotadas como **Decidido** em
[0022](done/0022-api-integration-tests.md); a tabela de lá é a fonte. Este plano só dá a ordem.

## Escopo

Cada etapa termina com teste que falha sem a mudança e teste de API ou de tela que prova a regra pela rota ou tela.
Documentação e código juntos no mesmo commit por assunto, commit `fix(backend)` ou `fix(frontend)` separado do teste
quando forem dois assuntos. Sem push. O que muda as telas também passa pela skill `ui-screenshot-validation`.

## Etapas

### 1 — Dinheiro e pedidos
- [ ] Créditos devolvidos: cashback, pontos e cupom (1, 2). Cashback creditado ao concluir o pedido (27).
- [ ] Documentação: `docs/06` do fuso da unidade (14); `docs/04` da recuperação do WhatsApp (15); `docs/08` do cupom e frete no checkout (18).
- [ ] Cancelamento com estorno recusado: cancela, marca "estorno pendente", tenta de novo ou registra devolução por fora
      (4).
- [ ] Estorno: qualquer funcionário nas próprias unidades; corrigir `docs/03` (35). Estorno sem resposta bloqueia (29).
- [ ] Saque: `APPROVED` em processamento (25); soma das unidades e divisão automática no saque por unidade (26); recusa
      definitiva vira rejeitada (51); aviso com campo novo conferido pelo texto original (54).
- [ ] Webhook legado removido; antes, confirmar em produção que todas as empresas já recebem o canônico (30, 48). Plano
      no SimIntPay para mandar os valores no canônico.
- [ ] Taxas abaixo do custo recusadas (50). Erros da SimIntPay e do WhatsApp com mensagem própria (55).
- [ ] Pedido: `awaiting_payment` alterável (3), prazo estimado também após sair (5), devolver estoque opcional após o
      preparo (6), valor mínimo e formas de entrega validados (42).

### 2 — Permissões
- [ ] QR do WhatsApp da empresa só dono e superAdmin (36); expediente para quem gerencia e atendente (37); pausa em
      massa (38) e foto, banner e entregas (40) para o atendente nas unidades dele; `GET /staff` aceita atendente;
      métricas de origem só quem gerencia; botão de encerrar o dia (31).
- [ ] Cupons e descontos da empresa toda só o dono (41); Pix e token da empresa só dono e superAdmin (49).
- [ ] `GET /staff` aceita atendente; entregas abertas ao atendente nas unidades dele; métricas de origem só quem gerencia.
- [x] Pedido e recibo limitados às unidades atribuídas; motoboy só às próprias entregas. Já feito antes das decisões.
- [ ] `PUT /staff/{id}/units` limitado às unidades do atendente (8); lista vazia aceita (9).

### 3 — Catálogo, estoque e relatórios
- [ ] Receitas dos adicionais preservadas (21); vários adicionais no mesmo grupo (22); selo "Personalizado" (23).
- [ ] Opção sem insumo ocultada (10); pausa em massa respeita categorias da unidade (45); imagem apagada só quando sem uso
      (47); posição no banner mantida (46).
- [ ] Cupom: limite por cliente e escopo por categoria ou produto (28) — recurso novo, schema e telas.
- [ ] Resumo de receita desconta coprodutores (12); relatório de cancelamentos só pagos (52); "desde o último saque" por
      unidade (53).
- [ ] Insumos, categorias e etiquetas visíveis ao gerente (39); categorias e etiquetas inativas continuam primeiro (7).

### 4 — Cliente e telas
- [ ] Histórico do cliente mostra pedido estornado (13); obrigado breve na primeira exibição do acompanhamento (17).
- [ ] Carrinho por unidade (19); remover `PromoCarousel` (20); aviso de entrega pelas preferências do cliente (11).
- [ ] Marca: apagar campos (33); texto do rodapé exibido (34); senha com motivo claro (24).
- [ ] Fluxo de falha de entrega pede motivo (32).

### 5 — Erros e limites
- [ ] Códigos de erro próprios (16, 44, 56). Limite por destinatário no código por WhatsApp e no link por email (43).

### 6 — Fechamento
- [ ] Atualizar `docs/02`, `04`, `05`, `06`, `08`, `09`, `11`, `business-rules.md` e a matriz de `docs/03` conforme as
      decisões; testes de API e de tela acompanham. Mover este plano para `done/`.
