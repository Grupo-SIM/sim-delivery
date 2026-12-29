# 0023 — Testes de todas as telas do frontend

## Objetivo

Toda tela e todo modal abertos e usados no navegador como o usuário usaria, em computador e celular, sobre a build
publicada. Conjunto: [0021](0021-use-case-coverage.md) e [0022](../0022-api-integration-tests.md). Este não depende deles.

## Estado inicial (commit `60739714`)

- 40 telas, 43 modais. Testes de navegador: 30 execuções em `frontend/tests/browser/shared-image.spec.ts`, só da loja e só do
  caminho feliz de leitura. Painel e entregador: nenhum.
- 275 testes de lógica em `frontend/src`, que continuam como estão.
- Já existe em `frontend/tests/browser/support/storefront.ts`: o `dist` servido por interceptação em HTTPS, API simulada
  e falha em qualquer requisição não prevista. `bun run test:browser` compila sem empresa e roda.

## Decisões

- **Tela inteira sobre a build**, e não componentes isolados. O Zaimu monta componentes em páginas de fixture; copiar isso
  só para peças impossíveis de alcançar pela tela. Dele vêm a interceptação total, os papéis por contexto e os dois tamanhos.
- **Mocks presos ao contrato.** Toda resposta simulada e todo corpo enviado passam pelos schemas Zod gerados pelo Kubb em
  `frontend/src/lib/api/generated`. API mudou e o mock não: o teste falha. Rotas sem schema gerado (como
  `GET /customers/me`) usam o tipo do cliente.
- **API simulada com estado**: criar um cupom faz o cupom aparecer na próxima listagem. Assim o teste verifica o que o
  usuário vê, e não a chamada.
- **Seletores por papel e texto visível** (`getByRole`, `getByLabel`). Sem `data-testid`; se faltar nome acessível,
  corrigir o componente em commit próprio.
- **Imagem não é asserção.** Sem comparação de pixels: fontes e versões do Chromium a tornam instável.
- **Nenhuma tela esquecida**: um teste lê as rotas de `routeTree.gen.ts` e os arquivos `*Modal*` e exige que cada um esteja
  declarado em algum spec. Lista de pendências que só pode diminuir, como no 0021.

### O que cada tela precisa provar

1. Carrega e mostra os dados, sem erro no console nem requisição inesperada.
2. Estados de vazio, carregando e erro da API.
3. Cada ação principal: corpo enviado correto e resultado visível.
4. Formulário: erro de validação visível, envio bloqueado, falha do servidor sem perder o que foi digitado.
5. Papéis: quem não pode é redirecionado ou não vê a ação (`src/lib/staff-guard.ts`).
6. 1280 e 390 px: sem rolagem horizontal e com a ação principal alcançável.

Modal: abre, conclui, cancela, fecha com Esc e com voltar do navegador.

## Progresso

### Época 1 — Base
- [x] Dividir `support/storefront.ts` em servidor da build, API simulada com estado, dados e papéis:
      `openApp(page, { role, company, units })`.
- [x] Validação pelos schemas gerados e inclusão de `frontend/tests` na verificação de tipos.
- [x] Verificador de telas e modais, com lista de pendências.
- [x] Verificações comuns a toda tela: console, requisição inesperada e rolagem horizontal.
- [x] `checks.yml`: compilar uma vez, dividir o navegador em shards e publicar o trace quando falhar.

### Época 2 — Loja
- [x] Início, unidade, cardápio e `menuOnly`/`taxes`; detalhes do produto com opções obrigatórias, limites e observação;
      carrinho; loja fechada.
- [x] Identificação: link por email, código por WhatsApp, login desativado, `identify/magic-link` expirado e já usado.
- [x] Checkout: entrega e retirada, endereço novo e trocado, cupom, cashback, frete recusado, preço alterado, PIX e cartão
      (aprovado, recusado, em análise), pedido de valor zero, `thank-you`.
- [x] Pedidos, detalhe com pagamento pendente, avaliação, perfil, preferências, privacidade, `reset-password`, `utm/$`.

### Época 3 — Operação
- [x] `admin/orders`: receber, avançar em cada status, estimar, atribuir cozinha e entregador, cancelar com estorno, recusa
      do estorno, imprimir, pedido novo chegando por evento. Fechar o expediente não tem botão no painel: decisão 31 do
      0022.
- [x] `courier`: entregas e falha na entrega (o código de entrega é informal: `docs/06-pedidos.md`).
- [x] `admin` (início), clientes e detalhe, avaliações.

### Época 4 — Gestão
- [x] Produtos (12 modais), produtos da unidade, categorias, etiquetas.
- [x] Unidades (horário, zonas, bairros, WhatsApp), cupons, descontos, estoque e movimentações.
- [x] Equipe, empresa (tema, notificações, WhatsApp), modelo de recibo.
- [x] Financeiro, produtos do financeiro, saques.
- [x] Plataforma: empresas, taxas, marketing. `design-kit`: apenas abre sem erro.

### Época 5 — Fechamento
- [x] Esvaziar e remover a lista de pendências; atualizar `docs/testing.md`; mover este plano para `plans/done/`.

Um commit por tela ou grupo pequeno. Bug encontrado: teste e correção em commit `fix(frontend)` separado.

## Resultado

- 40 telas e 43 modais cobertos, sem lista de exceções. 816 execuções passam, em computador e celular.
- Repetição de 3 vezes: 2445 de 2448. As 3 falhas eram do teste de arrastar cartas, que media a carta em movimento;
  corrigido, passou 80 de 80. A suíte inteira não foi repetida 3 vezes depois disso, por causa do limite de navegador da
  máquina (`docs/development/browser.md`).
- O roteador foi atualizado por um erro raro, 1 vez em centenas de execuções; não voltou a aparecer.

### Pendente

- `checks.yml` não rodou no GitHub nem inteiro em clone limpo.
- As divergências entre documentação e código aguardam o usuário, listadas no [0022](../0022-api-integration-tests.md).
- Sem cobertura: impressão nativa do aplicativo, conteúdo do PDF do recibo e arrastar grupos de opções.
- Esc com um seletor aberto dentro de uma janela fecha a janela inteira; fechar uma janela não devolve o foco ao botão.

## Inventário

Telas:

- **Loja (15):** `/`, `/$unitId`, `/$unitId/cardapio`, `/$unitId/checkout`, `/$unitId/checkout/thank-you`, `/$unitId/rate`, `/identify`, `/identify/magic-link`, `/orders`, `/orders/$orderId`, `/preferences`, `/privacidade`, `/profile`, `/reset-password`, `/utm/$`
- **Painel (23):** `/admin`, `/admin/categories`, `/admin/company`, `/admin/coupons`, `/admin/customers`, `/admin/customers/$customerId`, `/admin/discounts`, `/admin/finance`, `/admin/finance/products`, `/admin/finance/withdrawals`, `/admin/inventory`, `/admin/inventory/movements`, `/admin/orders`, `/admin/platform/companies`, `/admin/platform/fees`, `/admin/platform/marketing`, `/admin/products`, `/admin/receipt-template`, `/admin/reviews`, `/admin/staff`, `/admin/tags`, `/admin/units`, `/admin/units/$unitId/products`
- **Outras (2):** `/courier`, `/design-kit`

Modais (43): `AddOptionModal`, `AddressFormModal`, `AddressSelectorModal`, `AssignCourierModal`, `AssignKitchenModal`, `CartModal`, `CompanyFeesModal`, `CopyOptionGroupModal`, `CreateInventoryItemModal`, `CreateProductCategoriesModal`, `CreateProductTagsModal`, `CreateProductUnitsModal`, `EditCompanyModal`, `FeeEditModal`, `FinalizeOrderModal`, `InventoryMovementModal`, `MediaGalleryModal`, `MenuPdfModal`, `MenuQrCodeModal`, `NeighborhoodCatalogModal`, `NeighborhoodFormModal`, `NotificationTemplateModal`, `OptionImagePreviewModal`, `OrderSummaryModal`, `PhaseEstimateModal`, `ProductCostBreakdownModal`, `ProductDetailsModal`, `ProductEditModal`, `ProductOptionAvailabilityModal`, `ProductOptionsModal`, `ProductRecipeModal`, `ProductTaxonomyModal`, `ProductUnitOverrideModal`, `ProductUnitsModal`, `ProvisionOwnerModal`, `StaffEditorModal`, `StoreHoursModal`, `ThemePaletteModal`, `UnitProductEditModal`, `UpdateStatusModal`, `UtmLinkModal`, `WithdrawalRequestModal`, `WithdrawalSettingsModal`.

Commit de partida: as listas valem até a época 1; depois, o verificador é a fonte.

## Verificação

- `bun run test:browser --repeat-each=3` sem falha intermitente.
- Remover um spec faz o verificador de telas falhar.
- Alterar um campo de DTO no backend e regenerar o SDK derruba os testes que o simulam.
- Passar pela skill `ui-screenshot-validation` se algum componente for alterado.
- Um clone limpo passa em todos os passos de `checks.yml`.

## Cuidados (já custaram tempo)

- `frontend/.env` define a Zero Grau: rodar sempre por `bun run test:browser`, que esvazia essas variáveis.
- Usar domínios em `https://`: em HTTP não há `crypto.randomUUID` e o carrinho quebra.
- Clique que fica esperando o elemento "estável": o Chromium headless pode parar de gerar quadros numa página parada.
  Antes de culpar o app, medir posição e estado do botão; se estiver estável, acionar com `press("Enter")`.
- O aviso de cookies cobre a página: a decisão já é gravada em `localStorage` pelo suporte.
- Unidades e categorias aparecem também no cabeçalho: escopar o seletor à seção.
- Mocks parciais de `@/lib/api` quebram no Bun do CI; nos testes de lógica, declarar toda função importada.
- `trace` de falha fica em `frontend/test-results/`, fora do Git.
- Sem push.
