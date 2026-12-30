# 09 — Pagamentos, Cashback, Cupons e Frete

Regras financeiras aplicadas no checkout e no pedido.

## Formas de pagamento

- Configuradas **por unidade** (ver [04](04-unidades.md)).
- Exemplos: Pix, cartão (crédito/débito), dinheiro (na entrega), cashback.
- Exibidas no checkout #2 (ver [08](08-app-cliente.md)).
- Roadmap: pagamento online integrado (Pix/Mercado Pago/Cielo) — ver [12](12-referencias-e-benchmark.md).
- Pagamento com cartão sempre identifica explicitamente o **CPF do titular**; ele não substitui o
  CPF cadastral do cliente quando o cartão pertence a terceiro.
- Salvar cartão é opt-in. O sistema guarda somente token, metadados de exibição e CPF do titular;
  nunca armazena PAN ou CVC. Cliente pode listar e excluir os próprios cartões no perfil.
- Erros de tokenização e cobrança mostram a mensagem segura fornecida pelo provedor quando
  disponível, mantendo código de erro estável como fallback.

## Cashback

- **Acúmulo**: percentual sobre o valor do pedido. Default vem da **unidade**, com
  **override por produto** (ver [05](05-cardapio.md)).
- **Resgate**: saldo do cliente abatido no total de um pedido futuro.
- Registrado num **ledger** (CashbackLedger) por cliente: entradas (acúmulo) e saídas
  (resgate), com referência ao pedido.
- Saldo do cliente = Σ(acúmulos) − Σ(resgates).

Regras objetivas:
- Cashback e pontos só acumulam em pedido **concluído** (entregue/retirado), incluindo
  quando o pagamento foi confirmado antes.
- Resgate não pode exceder o saldo nem o total do pedido.
- Cancelamento, expiração sem pagamento e cancelamento de pedido pago só com créditos
  devolvem cashback e pontos resgatados, devolvem o uso do cupom e revertem o que foi
  acumulado no pedido; estorno total faz o mesmo.

## Cupons

- Desconto aplicável no checkout (0..1 por pedido).
- Atributos: código, **tipo** (percentual ou valor fixo), valor, **validade** (janela),
  **escopo** (empresa/unidade/categoria/produto), limite de uso (total e por cliente),
  pedido mínimo.
- Aplicação: `attendant` pode aplicar; `owner`/`manager` gerenciam (ver [03](03-papeis-e-permissoes.md)).

Regras objetivas:
- Cupom **expirado**, sem usos restantes ou fora de escopo é **rejeitado** no fechamento.
- O limite **por cliente** (`maxUsesPerCustomer`) conta os pedidos não cancelados e não encerrados por
  falta de pagamento daquele cliente; pedidos cancelados não gastam o limite.
- O **escopo por categoria ou produto** aceita o pedido quando ele contém ao menos um item do produto
  escolhido ou de uma categoria efetiva da unidade (inclusive categorias sobrescritas na unidade). Sem
  produto/categoria informados, vale para o cardápio inteiro. O desconto continua incidindo sobre o
  subtotal do pedido.
- Desconto não torna o total negativo.

## Frete

- Configuração de frete **por unidade**. Estratégias possíveis:
  - **Fixo** (taxa única).
  - **Por zona/bairro** (tabela).
  - **Por distância/raio** (coordenadas da unidade × endereço do cliente).
  - **Grátis** acima de um valor mínimo (regra comportamental promocional).
- **Simulação de frete** no carrinho antes do checkout (ver [08](08-app-cliente.md)).
- **Frete por bairro** (por unidade, `neighborhoodDeliveryEnabled`): os bairros formam um
  **catálogo global** (nome + CEP base, único por cidade/UF), compartilhado por todas as empresas e
  unidades: cadastrar o mesmo bairro de novo devolve o existente. Cada unidade associa os bairros da
  própria cidade que atende com **taxa e tempo (mín./máx.)**, na mesma tela de faixas do modo por raio, trocando o campo de raio por um seletor de bairro (só isso é por unidade). Editar ou excluir
  um bairro do catálogo só é permitido enquanto nenhuma unidade de outra empresa o usa. O bairro do
  endereço do cliente é casado pelo nome normalizado (sem acento, caixa ou pontuação) e, se não
  bater, pelo CEP base. Fora dos bairros atendidos vale a taxa fixa da unidade (se habilitada);
  senão a entrega é recusada. O servidor recalcula a taxa no pedido a partir do endereço salvo.
  - Cada bairro da unidade fica **incluído** (taxa e tempo próprios) ou **excluído**
    (`UnitNeighborhood.excluded`, nunca atendido). Os dois podem coexistir na mesma unidade.
  - Bairro sem linha usa a **taxa fixa** da unidade (se `deliveryFeeFallbackEnabled`); bairro excluído
    é sempre recusado (`OUT_OF_DELIVERY_RANGE`), mesmo com o fallback ligado. Para "atender tudo
    menos alguns": fallback ligado + só bairros excluídos.
  - **Tempo de entrega padrão** (`deliveryEtaMinMinutes`/`deliveryEtaMaxMinutes`): vale para faixas
    de raio, bairros e taxa fixa que não tenham tempo próprio.
  - A vitrine mostra o mínimo/máximo entre os bairros incluídos e, com fallback, a taxa fixa.
- Antes de o cliente informar o endereço, a vitrine e o checkout mostram o **mínimo e o máximo**
  de taxa e de tempo entre os bairros da unidade; com endereço, mostram o valor exato.
- Retirada no balcão = frete zero.

## Cálculo do total (regra objetiva)

```
total = Σ(itens) + frete − desconto(cupom) − cashback_resgatado
```

Onde `total ≥ 0`. O `cashback_acumulado` é calculado à parte e creditado conforme a
política (não abate o total do pedido atual, salvo resgate explícito).

## Pontos em aberto

- Provedor de pagamento online e conciliação.
- Frete por zona vs distância vs integração externa (roteirização — [11](11-entregas-motoboy.md)).
- Empilhamento cupom + cashback (permitido juntos? limites?).
