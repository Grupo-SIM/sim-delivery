# 0021 — 100% de cobertura nos use cases do backend

## Objetivo

Todo use case do backend com 100% de linhas e funções cobertas por testes que verificam regra de negócio, e um
verificador que impede a cobertura de cair. Faz parte de um conjunto:

| Plano | Entrega | Depende de |
|---|---|---|
| **0021** (este) | Base da suíte e use cases | — |
| [0022](../0022-api-integration-tests.md) | Integração de todas as rotas da API | Época 1 deste |
| [0023](../0023-frontend-screen-tests.md) | Testes de todas as telas | — (pode correr em paralelo) |

Substitui o plano [0008](../discarded/0008-test-coverage-gaps.md).

## Resultado (2026-12-29, commit `e199db85`)

| Bun | Use cases com 100% de linhas e funções | Clone limpo, sem `.env` e com `COMPANY_SLUG` vazio |
|---|---|---|
| 1.3.12 (CI e imagem) | 132 de 132 | passou |
| 1.5.0 (máquina local) | 132 de 132 | passou |

- 774 testes unitários e 568 de integração, nenhum ignorado. Use cases testados em Postgres real em 27 arquivos.
- No clone limpo rodaram os comandos do job `integration` de `checks.yml`; os demais jobs não fizeram parte desta
  verificação.
- Apagar um único teste de `payments` fez a execução completa falhar com
  `payment-attempts.ts: lines 165`; apagar a suíte de `coupons` apontou arquivo e linhas de três use cases.
- Não há mais lista de pendências: use case incompleto é falha.
- Os bugs encontrados estão em commits `fix(backend)` próprios, com o teste que os reproduz.

### Pendente de decisão do usuário

Não são tarefas concluídas. O código não foi alterado nesses pontos e, quando possível, nenhum teste fixa o
comportamento atual. A lista traz o que foi conferido no fechamento, em dinheiro, estoque e papéis; divergências de
outros módulos ainda sem resposta precisam ser acrescentadas.

| Documento | Código | Recomendação |
|---|---|---|
| `business-rules.md`: após estorno recusado, a equipe pode "registrar o estorno manual" | Bloqueado enquanto o resultado no SimIntPay é desconhecido | Atualizar o documento |
| `business-rules.md`: saques `PENDING` e `APPROVED` "permanecem em processamento" | A carteira soma como em processamento só `PENDING` | Decidir |
| `business-rules.md`: com `UNIT`, a empresa não tem "saldo global" | Sem filtro de unidade, a carteira devolve o saldo inteiro | Decidir |
| `09-pagamentos…md`: cashback só em pedido concluído (e também listado como ponto em aberto) | Creditado na confirmação do pagamento | Decidir |
| `09-pagamentos…md`: cupom com limite por cliente e escopo por categoria ou produto | Só limite total, empresa e unidade | Marcar como não implementado |
| `03-papeis…md`: a matriz de permissões não tem a coluna `unitOwner` | O papel existe | Completar a matriz antes do 0022 |
| Sem regra escrita: cupons inativos ficam por último (decidido) | Descontos e insumos listam os inativos primeiro | Decidir se seguem os cupons |

### Limitações conhecidas

- **Estorno parcial sem resposta do SimIntPay:** o valor fica reservado até alguém conferir lá e corrigir o registro. A
  API não aceita chave idempotente nem informa o total já estornado.
- **Timeout da adquirente no estorno:** chega como o texto "A DOM recusou o estorno", comparado literalmente.
- **Webhook legado** `POST /payments/webhooks/simintpay`: confirma PIX e cartão sem gravar a coprodução. Falta decidir
  o que fazer quando a consulta dos valores falhar.

## Estado inicial (commit `60739714`)

- 129 arquivos em `backend/src/modules/**/useCases/` (sem `index.ts` e testes). 767 testes unitários, quase todos com
  Prisma simulado à mão.
- O número depende da versão do Bun, na **mesma** execução:

  | Bun | Arquivos com 100% das linhas | Nunca carregados | Linhas cobertas dos carregados |
  |---|---|---|---|
  | 1.3.12 (CI e imagem) | 80 | 19 | 89,4% |
  | 1.5.0 (máquina local) | 49 | 19 | 81,0% |

- O lcov do Bun **omite arquivos nunca carregados** e não traz branches. Um percentual geral, portanto, mente.
- `--coverage` com a tabela no terminal falhou de forma intermitente no Bun 1.3.12 (`WriteFailed`). Com
  `--coverage-reporter=lcov` passou nas três execuções feitas: usar só lcov.

## Escopo

Entram, além de `useCases/`, os serviços que são use cases fora da pasta: `inventory/service.ts`,
`inventory/lifecycle.ts`, `withdrawals/service.ts` e `withdrawals/reconcile-payments.ts`. Não mover arquivos.

`modules/example` é sobra do template, exposta em `GET /example/`. Confirmar que nada o usa e **removê-lo** em commit
próprio, atualizando `docs/03-papeis-e-permissoes.md`, que o cita como padrão. Não testar código morto.

Controllers e guards ficam no 0022.

## Decisões

- **Banco real para o que depende de SQL.** Use case com transação, concorrência, unicidade, agregação ou SQL cru é
  testado em processo contra o Postgres descartável, em `backend/tests/use-cases/<modulo>.integration.test.ts`. Decisão
  pura e falha de provedor ficam em teste unitário ao lado do arquivo. O Prisma simulado aceita consulta errada; o real,
  não.
- **A cobertura soma as duas suítes.** Unitários e integração em processo geram lcov; um script junta os dois. O bundle
  `dist` dos testes HTTP não conta: não mapeia para o código-fonte.
- **Só provedores externos são falsos**: SimIntPay, WAHA, SMTP, S3 e CEP. Reaproveitar `backend/tests/support/`.
- **Nada de atalho para chegar a 100%:** proibido comentário de exclusão, teste sem asserção, teste que só confere que o
  mock foi chamado, ou exportar função interna. Linha inalcançável é removida do código, em commit próprio.

### O que é um teste significativo

1. O nome diz a regra, e não o método: "não resgata mais cashback que o saldo".
2. Verifica o efeito observável: retorno, linhas gravadas, mensagem enviada ou erro de domínio.
3. Falha quando a regra é quebrada. Antes de cada commit, inverter a condição principal do código e ver o teste cair.
4. Cada use case cobre: caminho feliz, cada erro de domínio, limites (zero, exato, um a mais) e **outra empresa** não
   vendo nem alterando o dado.

O Bun não mede branches, então 100% de linhas não prova o item 4: `a ?? b` e ternários contam como cobertos com um só
lado. Conferir esses casos lendo o arquivo.

## O que copiar do Zaimu

Referência: `/home/hyoretsu/Projects/@personal/zaimu` (`docs/testing.md`, `scripts/test-runner.ts`, `scripts/testing/`).

| Ideia | Arquivo | Uso aqui |
|---|---|---|
| Banco modelo migrado uma vez, cópia por arquivo | `suite-databases.ts` | Sim |
| Um processo por arquivo de integração | `test-runner.ts` | Sim |
| Bloqueio de rede externa | `network.ts` | Sim |
| Teste ignorado é falha | `validation.ts` | Sim |
| Testes do próprio runner | `lifecycle.test.ts` | Sim, só do que for criado |
| Aviso de arquivo acima de 75 s | `durations.ts` | Sim, sem automação de divisão |
| Manifesto com a classificação dos testes | `test-manifest.json` | Não: o sufixo do arquivo já classifica |
| Redis e RabbitMQ | — | Não: este backend não usa |

## Progresso

### Época 1 — Base (o plano 0022 depende dela)
- [x] `AGENTS.md`, seção "Project conventions (sim-delivery)": registrar que este projeto **tem** testes unitários e
      verificação de cobertura dos use cases. O texto herdado do template proíbe os dois e continua valendo lá; não
      propagar.
- [x] `scripts/test-runner.ts`: banco modelo mais uma cópia por arquivo, um processo por arquivo com paralelismo
      limitado, filtro por caminho (`bun run test:integration orders`), falha com teste ignorado e, no lugar do limite
      global de 180 s, um limite por arquivo.
- [x] `backend/tests/support/network.ts`: em processo, recusar `fetch` fora de loopback.
- [x] `backend/tests/support/factories.ts`: `company`, `unit` (com cadastro completo para vender), `product`,
      `customer`, `order`, `payment` e `staff(role, units)`. Migrar para elas os testes de integração existentes.
- [x] `scripts/check-coverage.ts` e `bun run test:coverage`: roda as duas suítes com lcov, junta por arquivo, lista os use
      cases **a partir do disco** e acusa ausente ou abaixo de 100% em linhas e funções, com as linhas que faltam.
- [x] Lista de pendências do verificador em `backend/tests/coverage-pending.json` (removida na época 4), gerada com o estado atual. Ela só
      pode diminuir: arquivo completo que ainda esteja nela é erro.
- [x] `checks.yml`: cobertura no job de integração. Testes do verificador e do runner em `scripts/tests/`.

### Época 2 — Dinheiro e pedidos
- [x] `orders`, incluindo `CreateOrder` (frete por raio e por bairro, cupom, cashback, pontos, reuso do pedido em 30
      min, idempotência, disputa pelo último item) e `UpdateOrderStatus` (estorno antes do cancelamento, reabertura).
- [x] `payments`: `ConfirmPayment`, reconciliação, webhooks repetidos e fora de ordem, PIX trocado por cartão.
- [x] `platformFees`, `coupons`, `discounts`.
- [x] `inventory` (`service.ts`, `lifecycle.ts`) e `withdrawals`.

### Época 3 — Catálogo e unidades
- [x] `products`, `unitProducts`, `categories`, `tags`, `promotionalImages`, `media`.
- [x] `units`, `neighborhoods`, `deliveries`.

### Época 4 — Restante e fechamento
- [x] `reports`, `marketing`, `branding`, `customers`, `staff`, `reviews`, `productReviews` e os demais módulos.
- [x] Apagar `coverage-pending.json` e o suporte a ele: a partir daí, 100% ou falha.
- [x] Atualizar `docs/testing.md` e mover este plano para `plans/done/`.

Um commit por módulo. Bug encontrado: teste que o reproduz e correção em commit `fix(backend)` separado, citado no
relatório final. Se a documentação e o código divergirem, **perguntar** em vez de fixar o comportamento atual no teste.

## Lacunas medidas (Bun 1.5.0, só unitários)

Nunca carregados:

- `categories/ReorderCategories`
- `customers/DeleteCustomerAddress`
- `deliveries/ListDeliveries`
- `marketing/UtmLinks`
- `neighborhoods/CreateNeighborhood`
- `neighborhoods/DeleteNeighborhood`
- `neighborhoods/ListNeighborhoods`
- `neighborhoods/UpdateNeighborhood`
- `neighborhoods/findManageableNeighborhood`
- `orders/CreateOrderDraft`
- `orders/GetOriginMetrics`
- `reports/ExportReports`
- `unitProducts/ListProductUnits`
- `unitProducts/SetProductUnits`
- `units/ListDeliveryZones`
- `units/ListUnitNeighborhoods`
- `units/SetDeliveryZones`
- `units/SetUnitNeighborhoods`
- `inventory/service`

Parciais:

| Use case | Cobertura | Linhas sem teste |
|---|---|---|
| `media/MediaGallery` | 14% | 12-13, 25-27, 29-33, 40-42, 49-50, 52-57, 59-60, 62, 64-66, 68, 72-73, 96, 98, 100-102, 104-115, 119-120, 123-127 |
| `unitProducts/UpdateUnitProduct` | 15% | 26-57, 63-67, 70-71, 81-90, 93-108, 112-125 |
| `platformFees/PlatformFees` | 18% | 17-18, 21, 27-28, 30-31, 35, 47-58, 69-74, 77-86, 89-101, 113-133, 136-139, 141-156 |
| `coupons/UpdateCoupon` | 25% | 14-18, 21-27, 31-38 |
| `coupons/CreateCoupon` | 33% | 14-19, 22-29 |
| `promotionalImages/PromotionalImages` | 36% | 16-18, 34-37, 39-43, 50-55, 68-77, 96-102, 109-117, 124-127, 129-137, 140-146 |
| `orders/zonedTime` | 36% | 1-13, 26-31, 41-50, 63-66, 76-85 |
| `inventory/lifecycle` | 44% | 28, 31, 46-52, 55-59, 73-76, 79-89, 93-100, 104-107, 121-136, 147-150, 160-170, 174-180, 209-233 |
| `products/ProductOptions` | 52% | 33-40, 42-45, 47-53, 57-61, 63-65, 67-69, 72-75, 77-82, 90-94, 96-97, 137-139, 142-144, 159, 211-214, 217-220, 222-233, 236-242, 245-266, 268, 274-276, 298-300, 305 |
| `coupons/DeleteCoupon` | 53% | 13-17, 20 |
| `branding/CompanyWhatsApp` | 62% | 40-48, 54-59, 77-81, 87-92, 96-100, 103-107 |
| `payments/ReconcilePendingPayments` | 63% | 25-30, 52, 67-69, 71-81, 85-88 |
| `payments/ConfirmPayment` | 65% | 58, 61, 111-114, 116-179, 188, 198, 203-204, 209, 212, 223 |
| `orders/ListCustomerOrders` | 66% | 24-32 |
| `unitProducts/taxonomy` | 68% | 48-54, 73-76, 89, 92-95, 98-101, 116-117 |
| `unitProducts/AssociateProduct` | 68% | 55, 60-62, 65, 69-76, 78-91 |
| `orders/CreateOrder` | 71% | 87-89, 91-95, 176-178, 182-184, 200, 204, 219-232, 235-244, 246-252, 254-261, 263-271, 273-282, 286-287, 290, 298, 348-355, 361-363, 368-370, 386, 397-401, 425-428, 434-438, 441-444, 448-455, 459-466, 483-485, 532, 566-570, 650-652 |
| `products/UpdateProduct` | 74% | 29-33, 38-42 |
| `platformFees/CompanyFees` | 74% | 20-21, 25-41, 43-45, 65-66 |
| `reports/GetBusinessMetrics` | 74% | 39, 44, 72, 115, 170-181, 275-286, 292-311, 314-315, 320-325, 357-359, 364-374, 385, 388 |
| `orders/CancelExpiredUnpaidOrders` | 76% | 46-47, 55-60, 62-65 |
| `units/SimulateFreight` | 76% | 32-34, 36-43, 45-46, 48 |
| `units/ListPublicUnits` | 77% | 11-13, 15-22, 24, 26-31, 84-85, 87-90, 120 |
| `customers/ListCustomers` | 78% | 43, 68-79 |
| `reports/GetProductProfitability` | 80% | 41, 57, 71-74, 88, 100-104, 155-171 |
| `payments/canonical-webhooks` | 81% | 34-35, 49-53, 57-59 |
| `withdrawals/service` | 82% | 36, 51, 83, 89-100, 115, 148-152, 161-165, 205, 209-216, 267-277, 281, 318-320, 322, 354, 377, 401 |
| `reports/GetFinancialAnalytics` | 83% | 52, 215, 222-227, 264-266, 290-292, 330, 334, 349-354, 356-378 |
| `media/SweepUnusedMedia` | 84% | 52-53, 107-109, 111-112, 114-117 |
| `units/UnitWhatsApp` | 84% | 54-62, 113-120, 124-133, 154-156, 225 |
| `unitProducts/RemoveUnitProduct` | 84% | 12, 17 |
| `orders/UpdateOrderStatus` | 86% | 91, 141-150, 171-178, 184-188, 198-202 |
| `payments/GetPaymentStatus` | 86% | 25, 31-32, 35-36 |
| `deliveries/UpdateDeliveryStatus` | 87% | 52-57 |
| `products/CreateProduct` | 87% | 24-27, 36, 51 |
| `products/taxonomy` | 88% | 44, 56-57, 60-61 |
| `branding/UpdateBranding` | 88% | 89-91, 198-218 |
| `units/CreateUnit` | 90% | 24-26 |
| `categories/DeleteCategory` | 90% | 13 |
| `discounts/DeleteDiscount` | 90% | 16 |
| `products/DeleteProduct` | 90% | 13 |
| `tags/DeleteTag` | 90% | 13 |
| `units/UpdateUnit` | 90% | 27-29 |
| `orders/GetCustomerOrder` | 92% | 43-45, 53 |
| `payments/ApplySimpayPaymentStatus` | 93% | 27, 39 |
| `orders/ListOrders` | 93% | 28, 99-102, 152, 164-169 |
| `units/DeleteUnit` | 93% | 13 |
| `payments/CreateCardPayment` | 93% | 32-33, 36-37, 78, 136, 177-179, 188-189 |
| `neighborhoods/SuggestNeighborhoodZipCode` | 93% | 38, 72, 92-93 |
| `payments/DeleteSavedCard` | 95% | 13 |
| `orders/GetOrderReceipt` | 95% | 75-78, 107 |
| `units/ListPublicMenu` | 95% | 20, 29, 35, 92-93, 98, 114, 116, 156, 163 |
| `payments/payment-attempts` | 95% | 42-44, 86, 126 |
| `staff/UpdateStaffUnits` | 95% | 53, 55 |
| `staff/ListStaff` | 96% | 24 |
| `unitProducts/UpdateUnitProductsAvailability` | 97% | 20 |
| `deliveries/AssignDelivery` | 97% | 29 |
| `reviews/CreateReview` | 97% | 32 |
| `payments/CreatePixPayment` | 97% | 36-37 |
| `productReviews/CreateProductReview` | 98% | 45 |
| `payments/resolvePayingCustomer` | 98% | 87 |
| `reports/GetDashboardAnalytics` | 98% | 40 |
| `payments/RefundPayment` | 99% | 34 |

As linhas valem para o commit de partida; depois da época 1, usar `bun run test:coverage`.

## Verificação

- `bun run test:coverage` passa no Bun local e no 1.3.12, com `COMPANY_SLUG` vazio e sem `.env`.
- Apagar um teste qualquer faz o verificador falhar e apontar arquivo e linhas.
- Um clone limpo passa em todos os passos do job `integration` de `checks.yml`.

## Cuidados (já custaram tempo)

- `backend/.env`, `packages/sql/.env` e as variáveis `*_DEV_URL` da máquina apontam para servidores **remotos**. Só usar
  o runner; ele monta o ambiente por lista fechada. Nunca iniciar `src/main.ts` herdando o shell: ele liga os workers de
  pagamento, mídia e Meta.
- O preload `backend/tests/setup.ts` roda `prisma db push --force-reset` quando algum argumento contém `e2e`, e
  `DATABASE_TEST_URL` é remota. **Removido na época 1**; não reintroduzir.
- Bun do CI: `mkdir -p ~/.cache/bun-ci && cd ~/.cache/bun-ci && bun add bun@1.3.12 --trust`, e pôr
  `~/.cache/bun-ci/node_modules/.bin` na frente do `PATH`. Com `env -i`, repassar `DOCKER_HOST`.
- `mock.module` vale para o processo inteiro: evitar no backend, injetar dependência pelo construtor.
- Mensagem de commit: linhas de até 100 caracteres e corpo começando com maiúscula.
- Empresas fictícias, sempre duas. Sem push.
