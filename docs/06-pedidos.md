# 06 — Pedidos

Um **pedido** (Order) é uma compra de um cliente em uma unidade. Contém itens, status,
pagamento e (quando delivery) uma entrega.

## Ciclo de vida (status)

```
recebido → em_preparo → pronto → saiu_para_entrega → entregue
                                └───────────────────→ (retirada) entregue
qualquer_estado_ativo → cancelado
```

- `recebido` — pedido criado e pago/confirmado; aguardando aceite da loja.
- `em_preparo` — cozinha produzindo (visível ao role `kitchen`).
- `pronto` — pronto para sair/retirar.
- `saiu_para_entrega` — a caminho (delivery); atribuição de motoboy é opcional.
- `entregue` — concluído; em retirada, registra que cliente retirou na unidade.
- `cancelado` — encerrado sem conclusão (com motivo).

Ao iniciar uma fase com duração operacional (`em_preparo` ou `saiu_para_entrega`), inclusive
depois de o pedido sair para entrega, a equipe pode informar uma estimativa em minutos para concluir essa fase. A estimativa é
registrada no pedido como prazo absoluto e substitui, no acompanhamento, a faixa geral
configurada na unidade. Ao mover o pedido para a fase seguinte, o prazo anterior é
removido. Em pedidos de retirada, `pronto` informa ao cliente que ele já pode buscar o
pedido; a conclusão segue diretamente para `entregue` e não inclui tempo de entrega.

## Código de entrega

Todo pedido nasce com um **código de entrega** aleatório de 4 dígitos (`Order.deliveryCode`,
com zeros à esquerda, imutável). Ele aparece para o cliente no acompanhamento do pedido e
na comanda impressa, logo abaixo do número do pedido, em tamanho normal. O entregador pode
pedir o código ao receptor para confirmar, de modo informal, que quem recebe é quem pediu.
Não é validado pelo sistema nem muda o status do pedido.

Qualquer cargo pode mover manualmente o pedido entre quaisquer etapas operacionais,
inclusive reabrir pedidos concluídos ou cancelados e retirar um pedido de `awaiting_payment`
sem pagamento. Movimentos para trás não notificam o cliente.
Enum de status é **traduzível no frontend** (nunca renderizar valor cru — ver `AGENTS.md`
› i18n).

## Estrutura

- Itens (**OrderItem**): produto, **quantidade**, **observação** por item, valor unitário
  e total (snapshot do preço no momento do pedido).
- **Unidade** de origem.
- **Cliente** + **endereço** de entrega (snapshot) ou retirada.
- **Frete** (valor calculado) e **cupom** aplicado (0..1).
- **Cashback**: gerado (acúmulo) e/ou resgatado no pedido.
- **Forma de pagamento**.
- **Entrega** (Delivery): motoboy atribuído + status — ver [11](11-entregas-motoboy.md).

## Regras objetivas

- Pedido sem itens não é criado.
- Unidade fechada não aceita pedido (ver [04](04-unidades.md)).
- Cupom inválido/expirado é rejeitado no fechamento (ver [09](09-pagamentos-cashback-cupons-frete.md)).
- Total = Σ(itens) + frete − desconto(cupom) − cashback resgatado.

## Listagem e filtros (painel)

Listagem de pedidos com **filtragem compreensiva**:
- Por status, unidade, período (data/hora), forma de pagamento, forma de entrega,
  motoboy, cliente, valor (ticket), com/sem cupom.
- Busca por id/cliente/telefone.
- Ordenação por data, valor, status.

Visões por role: `kitchen` vê fila de produção; `attendant` vê pedidos ativos;
`owner`/`manager` veem tudo + histórico/relatórios (ver [10](10-painel-do-dono.md)).

## Atualização por WhatsApp (regra comportamental)

Quando o pedido avança no fluxo, o cliente é **notificado pelas preferências de
comunicação dele (e-mail e/ou WhatsApp)** (recebido, em preparo, pronto, saiu para
entrega, entregue). Os avisos de saiu para entrega e entregue também são enviados quando
o entregador atualiza a entrega (ver [11](11-entregas-motoboy.md)). Retornos de etapa
não disparam mensagens. Ao concluir o pedido no app, o acompanhamento do pedido abre e
mostra um obrigado breve na primeira exibição (ver [08](08-app-cliente.md)).

O canal WhatsApp usa WAHA. Com `WHATSAPP_DRIVER=waha`, mensagens entram em uma outbox
transacional e são reenviadas com backoff até entrega; `console` envia ao log local e
`disabled` ignora o canal. A instância WAHA é externa ao projeto e configurada por
`WAHA_BASE_URL` e, quando exige autenticação, `WAHA_API_KEY`. `WAHA_SESSION`
(opcional, sem padrão) identifica uma sessão geral para o OTP. Sem ela, o login por celular usa a
sessão conectada da unidade acessada, do último pedido, da empresa ou de outra unidade da empresa,
nessa ordem, e só informa que não está habilitado se nenhuma existir. Cada unidade pode criar pelo
painel uma sessão
`sim-delivery_<company-slug>_<unit-slug>` para seus pedidos. Se essa sessão não estiver
operacional, a entrega usa a sessão geral; falhas transitórias ao consultar WAHA continuam
na política de retry da outbox.
Cada status aceita texto de até 1.000 caracteres com quebras de linha e até três anexos
(JPEG, PNG, WebP ou PDF, com 10 MB cada). Quando há anexos, o texto vira legenda do primeiro;
os demais são enviados na sequência. Texto e anexos são congelados juntos na outbox.

## Reembolso em cancelamento

Cancelar um pedido com pagamento `confirmed` pode registrar um estorno (`Refund`), opcional
e informado junto com a transição para `cancelado`:

- **Forma**: `gateway` (via SimIntPay), `manual` (fora do sistema, apenas registrado) ou
  `cashback` (crédito ao cliente).
- **Valor**: total por padrão; aceita estorno parcial.
- **Estorno recusado**: o pedido é cancelado mesmo assim e fica com "estorno pendente"; a
  tentativa recusada fica registrada como falha e a equipe pode tentar de novo pela
  SimIntPay ou registrar uma devolução por fora.
- **Estorno sem resposta**: enquanto a SimIntPay não confirma o resultado, novo estorno —
  inclusive manual — fica bloqueado até a consulta/espera de 2 minutos.
- **Créditos e fidelidade**: estorno total e cancelamento devolvem cashback e pontos
  resgatados e revertem os acumulados no pedido; o uso do cupom também é devolvido.
- Pedido não pago cancelado ou expirado, e pedido pago apenas com créditos cancelado,
  devolvem cashback, pontos resgatados e o uso do cupom.
- Cashback e pontos são creditados quando o pedido é concluído (`entregue`/`retirado`).

## Pontos em aberto

- Aceite manual da loja vs auto-aceite ao pagar.
- Agendamento de pedidos e KDS de cozinha (roadmap — ver [12](12-referencias-e-benchmark.md)).
