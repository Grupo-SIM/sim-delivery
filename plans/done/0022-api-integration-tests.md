# 0022 — Integração de todas as rotas da API

## Objetivo

Cada operação da API exercitada por HTTP contra o servidor real e um Postgres descartável, cobrindo sucesso, validação,
permissão e isolamento entre empresas e unidades. Conjunto: [0021](done/0021-use-case-coverage.md) (a época 1 dele é
pré-requisito) e [0023](done/0023-frontend-screen-tests.md).

## Estado inicial (commit `60739714`)

- `backend/out/openapi.json` lista 195 operações; `backend/tests/shared-image.integration.test.ts` exercita cerca de 14.
- Fora da conta: as 8 operações de `/auth/*` (repasse ao Better Auth; testar os fluxos usados), `GET /static/*` e
  `GET /example/` (removida no 0021). Restam **185**.
- `CompanyScopeGuard`, que separa empresas e unidades, tem 12% de cobertura unitária.
- Já existe: runner descartável, build sem empresa, `startBackend`, SMTP, WAHA e SimIntPay falsos em
  `backend/tests/support/shared-image.ts`.

## Decisões

- **HTTP contra o bundle**, como em produção: valida rota, DTO, guard, cookies, CORS e serialização juntos.
- **Um arquivo por módulo**: `backend/tests/api/<modulo>.integration.test.ts`, com banco próprio e um servidor.
- **Cliente único** em `backend/tests/support/api.ts`: `api.as("manager", { units })`, com sessão obtida por login real.
  Ele **registra** cada operação chamada e **valida toda resposta 2xx** contra o schema do OpenAPI.
- **Matriz de permissões em tabela**, não espalhada: `backend/tests/api/permissions.integration.test.ts` percorre todas
  as operações protegidas para os 8 papéis e sem sessão. A expectativa é escrita à mão a partir de
  `docs/03-papeis-e-permissoes.md`; **nunca** derivada de `shared/permissions`, senão o teste confirma o próprio código.
- **Nenhuma rota esquecida**: ao final, comparar as operações registradas com o OpenAPI. Rota sem sucesso e sem recusa
  testados é falha. Exceções ficam numa lista curta, com motivo.
- Regra detalhada é do 0021; aqui se prova que a rota chega à regra certa com o escopo certo.

### O que cada operação precisa provar

1. Sucesso com o papel mínimo, conferindo a resposta **e** o banco.
2. Corpo ou parâmetro inválido recusado, sem gravar nada.
3. Sem sessão e com papel insuficiente: recusado.
4. Recurso de **outra empresa**: recusado ou inexistente, e inalterado.
5. Papel restrito a unidades: recurso de unidade não atribuída recusado; listagem sem ele.
6. Listagens: filtro, ordenação e paginação que a tela usa.

Escritas do cliente final: também o recurso de **outro cliente** da mesma empresa.

## Progresso

### Época 1 — Base
- [x] Separar `startBackend` e os servidores falsos de `shared-image.ts`; criar `support/api.ts`.
- [x] Registro de operações e comparação com o OpenAPI, com lista de pendências que só pode diminuir (mesmo modelo do
      0021). Testar o comparador em `scripts/tests/`.
- [x] Matriz de permissões completa, comparada por teste com `docs/03-papeis-e-permissoes.md`. Divergência entre documentação e código: listar e **perguntar** antes de corrigir.

### Época 2 — Caminho do pedido
- [x] `auth`, `me`, `users`: magic link, código por WhatsApp, senha, troca de email, limite de tentativas.
- [x] `public` (inclusive cupom e frete), `cep`, `customers`, `cashback`, `loyalty`.
- [x] `orders` e `payments`, com dois cenários de ponta a ponta:
      carrinho, cupom, cashback, frete, taxas, PIX confirmado por webhook, estoque, status e entrega; e
      cancelamento pago com estorno recusado e depois aceito.
- [x] Concorrência por HTTP: mesma chave de idempotência em paralelo, webhook repetido, último item disputado.
- [x] Eventos (SSE) de `/orders/events` e `/payments/status/{token}/events`: recebe o próprio, nunca o de outra empresa.

### Época 3 — Painel
- [x] `products`, `categories`, `tags`, `units`, `neighborhoods`, `promotional-images`, `media`.
- [x] `coupons`, `discounts`, `inventory`, `deliveries`, `staff`, `receipt-template`, `reviews`, `product-reviews`.

### Época 4 — Plataforma e fechamento
- [x] `companies`, `branding`, `platform-fees`, `finance`, `integrations`, `marketing`, `reports` (com a planilha).
- [x] Esvaziar e remover a lista de pendências: só `exceptions` fica, com o motivo.
- [x] `checks.yml`: medido em 2 min 08 s no Bun 1.3.12 com a suíte inteira; abaixo de 10 minutos, sem shards. O runner já publica os tempos por arquivo.
- [x] Atualizar `docs/testing.md` e mover este plano para `plans/done/`.

## Decisões do usuário em aberto

Levantadas nos planos 0021 e 0023. Resolver antes de escrever os testes da rota afetada; nenhum teste fixa o
comportamento atual. Já decidido: gerente gere as unidades atribuídas e não as cria; atendente não vê o dashboard;
cupons inativos por último.

| # | Situação | Recomendação |
|---|---|---|
| 1 | Pedido não pago que expira ou é cancelado, ou pago só com créditos, perde cashback e pontos | Devolver os dois |
| 2 | Uso do cupom nesses casos (sem regra escrita) | Devolver |
| 3 | Equipe tira o pedido de `awaiting_payment` sem pagamento | Permitir só cancelar |
| 4 | `docs/06`: estorno recusado não bloqueia o cancelamento; regras e código bloqueiam | Manter o bloqueio, corrigir `docs/06` |
| 5 | `docs/06`: prazo estimado em `saiu_para_entrega`; código só em `em_preparo` | Corrigir `docs/06` |
| 6 | `docs/05`: cancelar após o preparo não recompõe estoque; código recompõe o de produto sem ficha técnica | Não recompor |
| 7 | Descontos, unidades e insumos listam inativos primeiro | Inativos por último, como nos cupons |
| 8 | Atendente que troca as unidades de um colega apaga vínculos fora do próprio escopo (`PUT /staff/{staffId}/units`) | Limitar às unidades do atendente |
| 9 | `UpdateStaffUnits` aceita funcionário sem nenhuma unidade | Recusar |
| 10 | `docs/05`: opção sem insumo é ocultada; `ListPublicMenu` não oculta | Ocultar |
| 11 | `docs/11`: avisar o cliente quando o entregador sai e entrega; `UpdateDeliveryStatus` não avisa | Avisar |
| 12 | `GetRevenueSummary` não desconta coprodutores | Descontar |
| 13 | Pedido pago e estornado some do histórico do cliente | Mostrar |
| 14 | `docs/05`: janela de horário no fuso do cliente; código usa o da unidade | Corrigir `docs/05` |
| 15 | `docs/04`: recuperação do WhatsApp só na Zero Grau; código faz para todas | Corrigir `docs/04` |
| 16 | Remover funcionário com entregas, excluir empresa com cupom, repetir nome de unidade ou `packageName`: erro cru do banco | Erro de domínio claro, sem apagar histórico |
| 17 | `docs/08`: tela de obrigado após pagar; código abre o acompanhamento | Corrigir `docs/08` |
| 18 | `docs/08`: cupom e frete no carrinho; ficam no checkout | Corrigir `docs/08` |
| 19 | Item de outra unidade descarta o carrinho; `docs/08` manda revalidar | Perguntar antes de descartar |
| 20 | Carrossel de promoções existe e não aparece no cardápio | Exibir |
| 21 | Salvar o produto na unidade apaga as receitas dos adicionais dela (`UpdateUnitProduct`) | Preservar, atualizando por id |
| 22 | Tela permite vários adicionais no mesmo grupo; API recusa | Permitir na API |
| 23 | Categorias e etiquetas alteradas na unidade sem o selo "Personalizado" | Mostrar |
| 24 | Senha atual errada mostra mensagem genérica | "Senha atual incorreta" |
| 25 | Saque `APPROVED` fora de "em processamento" | Incluir |
| 26 | Com saque por unidade, o resumo sem filtro devolve o saldo global | Não devolver |
| 27 | `docs/09`: cashback ao concluir o pedido; código credita ao pagar | Creditar ao concluir |
| 28 | `docs/09`: cupom por cliente, categoria ou produto não existe | Marcar como não implementado |
| 29 | Estorno sem resposta bloqueia o estorno manual; regra sempre permite | Manter o bloqueio, corrigir a regra |
| 30 | Webhook legado da SimIntPay confirma sem coprodução; se a consulta dos valores falhar? | Manter pendente para a reconciliação |
| 31 | `POST /orders/close-day` existe sem botão no painel | Criar o botão em `/admin/orders` |
| 32 | Entregador marca "falhou" sem informar o motivo | Pedir o motivo e mostrá-lo no pedido |
| 33 | Logo, ícone, redes sociais e email de suporte não podem ser apagados: `BrandingInput.ts` recusa vazio | Aceitar `null` |
| 34 | Texto do rodapé é editável, mas `storefront.css` o esconde; `docs/04` prevê rodapé personalizado | Exibir |
| 35 | Quem pode estornar pagamento: cozinha, motoboy e atendente têm a permissão | Só dono, dono de unidade e gerente |
| 36 | QR do WhatsApp da empresa aberto a todo o painel | Só dono e superAdmin |
| 37 | Encerrar o expediente aberto a cozinha, motoboy e atendente | Só quem gerencia |
| 38 | Atendente não pausa produtos em massa; `docs/03` permite | Permitir |
| 39 | Gerente não vê a categoria, etiqueta ou insumo que acabou de criar, por não ter unidade | Listar também os sem unidade |
| 40 | Gerente recebe 403 ao enviar foto da unidade ou banner | Permitir |
| 41 | Gerente altera cupons e descontos da empresa toda | Só dono |
| 42 | Criação do pedido ignora valor mínimo e formas de entrega da unidade | Validar os dois |
| 43 | `POST /auth/request-magic-link` sem limite de tentativas | Limitar, como no código por WhatsApp |
| 44 | Erro 500 ou aceite indevido: insumo repetido, imagem inválida, insumo duas vezes na receita, datas inválidas, horário e fuso inválidos, `unitIds` em `PATCH /products/{productId}`, modelo de recibo inválido (403) | 409 ou 422 com código próprio |
| 45 | Pausa em massa por categoria ignora as categorias próprias da unidade | Respeitar |
| 46 | Salvar as unidades de um banner zera a posição dele em cada carrossel | Manter a posição |
| 47 | Apagar imagem antiga remove arquivo ainda usado por outro registro da mesma empresa | Conferir o uso antes |
| 48 | Webhook legado de pagamento não confere a empresa do pagamento | Conferir |
| 49 | Gerente e dono de unidade alteram Pixel e token do Meta; a documentação proíbe | Só dono da empresa |
| 50 | Taxas abaixo do custo da adquirente são aceitas; a regra manda rejeitar | Recusar |
| 51 | Saque recusado na hora pela SimIntPay fica "enviando" para sempre | Marcar como rejeitado |
| 52 | Cancelamento por unidade conta pedidos não pagos; a documentação diz só os pagos | Contar só pagos |
| 53 | "Desde o último saque" usa o saque da empresa toda para o dono de unidade | Usar só as unidades dele |
| 54 | Aviso de saque válido, mas com campo novo, é recusado (assinatura conferida depois de tirar o campo) | Conferir a assinatura no texto original |
| 55 | Erros da SimIntPay e do WhatsApp chegam crus, às vezes com endereço interno | Mensagem própria (502) |
| 56 | Erros 500 sem código em plataforma e relatórios: data inválida em relatório e exportação, link UTM com empresa inexistente, duas taxas com o mesmo nome, QR e desconexão do WhatsApp sem conexão, WAHA fora do ar | 404, 409 ou 422 com código próprio; 503 sem detalhe interno |

### Permissões em aberto

A matriz de testes não confere estas células. A coluna do código foi medida; nenhuma está decidida.

O documento é explícito e o código faz diferente (`DIVERGENT` no teste):

| Rota | Documento | Código | Recomendação |
|---|---|---|---|
| `PATCH /units/{unitId}/products/availability` | `attendant` pausa em massa nas unidades atribuídas | Recusa | Aceitar |
| `POST /payments/{orderId}/refund` | `kitchen` é "sem finanças" | Aceita | Recusar |
| `POST /payments/{orderId}/refund` | Funcionário só opera as unidades atribuídas | Confere a empresa, não a unidade do pedido | Conferir a unidade |

O documento não diz:

| Rotas | Código | Recomendação |
|---|---|---|
| `POST /payments/{orderId}/refund` | Aceita `attendant` e `courier` | Recusar `courier`; decidir `attendant` |
| `POST /orders/close-day` | Aceita `attendant`, `kitchen` e `courier` | Só quem gerencia |
| `GET /orders/origin-metrics` | Aceita `attendant`, `kitchen` e `courier` | Só quem gerencia, como o dashboard |
| `GET /branding/tracking-settings`, `GET /branding/whatsapp` e `/qr` | Aceita todo o painel; o QR conecta o WhatsApp da empresa | QR só para `owner` e `superAdmin` |
| Consultar unidades, bairros, catálogo, descontos, banners e galeria | Aceita todo o painel | Manter |
| `GET /coupons`, `GET /reviews`, `GET /product-reviews` | Recusa `attendant`, `kitchen` e `courier` | Manter |
| Consultar estoque e receitas | Recusa `kitchen` e `courier` | Manter |
| `GET /staff` | Aceita `kitchen`; recusa `attendant` e `courier` | Aceitar `attendant`, que atribui a equipe |
| `GET /deliveries`, `PATCH /deliveries/{deliveryId}/status` | Recusa `attendant` | Decidir |
| `POST /orders`, `POST /payments/pix` e `/card` | Aceita qualquer conta, como `business-rules.md`; a matriz diz só `customer` | Corrigir a matriz |

## Resultado

- 185 de 185 rotas com sucesso e recusa testados, nos oito papéis e sem sessão, em banco real e no bundle compilado.
- Suíte completa do backend: 2676 testes, 132 de 132 use cases com 100% (roteiro do 0021), nas duas versões do Bun.
- Suíte do navegador: 818 testes em computador e celular (`--repeat-each=3` ficou para o fechamento do 0023; a corrida de cliques após soltar carta do dnd-kit, 2 em 120, foi corrigida no auxiliar de teste).
- Bug do `useEffect` de foco do modal, do arrasto e do clique corrigidos com teste; ver commits `fix(...)` de cada módulo.

### Pendente de decisão do usuário

As tabelas acima (1 a 56 e "Permissões em aberto"). Nenhum teste fixa o comportamento atual nem a recomendação.

## Operações

| Módulo | Qtd. | Rotas |
|---|---|---|
| `auth` | 3 | POST `/request-magic-link`; POST `/set-password`; POST `/change-email` |
| `branding` | 7 | GET/PUT `/`; GET `/tracking-settings`; GET `/whatsapp`; POST `/whatsapp/session`; GET `/whatsapp/qr`; POST `/whatsapp/disconnect` |
| `cashback` | 1 | GET `/me` |
| `categories` | 5 | GET/POST `/`; PUT `/order`; PATCH/DELETE `/{categoryId}` |
| `cep` | 1 | GET `/{cep}` |
| `companies` | 6 | POST/GET `/`; POST `/{companyId}/owner`; PATCH `/{companyId}/withdrawal-settings`; PATCH/DELETE `/{companyId}` |
| `coupons` | 4 | GET/POST `/`; PATCH/DELETE `/{couponId}` |
| `customers` | 9 | GET `/`; GET `/{customerId}`; GET/POST/PATCH `/me`; POST `/me/addresses`; PATCH/DELETE `/me/addresses/{addressId}`; PATCH `/me/notification-preferences` |
| `deliveries` | 3 | GET/POST `/`; PATCH `/{deliveryId}/status` |
| `discounts` | 4 | GET/POST `/`; PATCH/DELETE `/{discountId}` |
| `finance` | 7 | GET `/wallet`; POST `/withdrawals/quote`; POST/GET `/withdrawals`; GET `/withdrawals/{withdrawalId}`; GET `/withdrawals/{withdrawalId}/receipt`; POST `/withdrawals/webhooks/simintpay` |
| `integrations` | 1 | POST `/simintpay/{companyId}/events` |
| `inventory` | 8 | GET/POST `/items`; PATCH `/items/{itemId}`; GET/PATCH `/settings`; GET `/overview`; GET/POST `/movements` |
| `loyalty` | 1 | GET `/me` |
| `marketing` | 5 | GET `/utm-links/resolve`; GET/POST `/utm-links/`; PATCH/DELETE `/utm-links/{id}` |
| `me` | 1 | GET `/` |
| `media` | 4 | GET `/gallery`; GET `/{filename}`; POST `/{asset}`; DELETE `/{asset}/{filename}` |
| `neighborhoods` | 5 | GET/POST `/`; GET `/zip-code`; PATCH/DELETE `/{neighborhoodId}` |
| `orders` | 12 | GET `/events`; POST `/fees/quote`; GET/POST `/`; GET `/origin-metrics`; POST `/close-day`; POST `/drafts`; POST `/drafts/{draftId}/claim`; GET `/mine`; GET `/{orderId}/receipt`; GET `/{orderId}/track`; PATCH `/{orderId}/status` |
| `payments` | 8 | POST `/pix`; POST `/card`; GET `/status/{token}`; GET `/status/{token}/events`; GET `/cards`; DELETE `/cards/{cardId}`; POST `/{orderId}/refund`; POST `/webhooks/simintpay` |
| `platform-fees` | 11 | GET/POST `/`; GET `/by-company-defaults`; GET `/under-covered-companies`; GET/PUT `/by-company/{companyId}`; PATCH/DELETE `/{feeId}`; GET `/{feeId}/companies`; PUT/DELETE `/{feeId}/companies/{companyId}` |
| `product-reviews` | 2 | GET/POST `/` |
| `products` | 20 | GET/PUT `/{productId}/recipe`; GET/POST/PUT `/{productId}/option-groups`; PATCH `/{productId}/options/{optionId}/availability`; POST `/{productId}/option-groups/copy`; PATCH/DELETE `/{productId}/option-groups/{groupId}`; POST `/{productId}/option-groups/{groupId}/options`; PATCH/DELETE `/{productId}/option-groups/{groupId}/options/{optionId}`; GET/POST `/`; PATCH `/availability`; PATCH `/{productId}/availability`; PATCH/DELETE `/{productId}`; GET/PUT `/{productId}/units` |
| `promotional-images` | 6 | GET/POST `/`; PATCH/DELETE `/{promotionalImageId}`; GET/PUT `/{promotionalImageId}/units` |
| `public` | 6 | GET `/units`; GET `/units/{unitSlug}/menu`; POST `/freight/simulate`; POST `/coupons/validate`; GET `/reviews`; GET `/product-reviews` |
| `receipt-template` | 2 | GET/PUT `/` |
| `reports` | 7 | GET `/summary`; GET `/dashboard-analytics`; GET `/financial`; GET `/business`; GET `/product-profitability`; GET `/best-sellers`; GET `/export` |
| `reviews` | 2 | GET/POST `/` |
| `staff` | 6 | GET/POST `/`; GET `/couriers`; PUT `/{staffId}/units`; PATCH/DELETE `/{staffId}` |
| `tags` | 4 | GET/POST `/`; PATCH/DELETE `/{tagId}` |
| `units` | 23 | GET/POST `/`; PATCH/DELETE `/{unitId}`; GET `/{unitId}/whatsapp`; POST `/{unitId}/whatsapp/session`; GET `/{unitId}/whatsapp/qr`; POST `/{unitId}/whatsapp/disconnect`; GET/PUT `/{unitId}/hours`; GET/PUT `/{unitId}/delivery-zones`; GET/PUT `/{unitId}/neighborhoods`; GET/PUT `/{unitId}/promotional-images`; GET/PUT `/{unitId}/products/{unitProductId}/local-options/{localOptionId}/recipe`; GET/POST `/{unitId}/products/`; PATCH `/{unitId}/products/availability`; PATCH/DELETE `/{unitId}/products/{unitProductId}` |
| `users` | 1 | POST `/registration-event` |

## Verificação

- `bun run test:integration` passa no Bun local e no 1.3.12, e o comparador informa 185 de 185 (ajustar se a API mudar).
- Prova do isolamento: remover a comparação de `companyId` em `CompanyScopeGuard.execute` e, separadamente, anular
  `authorizeUnit` precisa derrubar testes de vários módulos. Restaurar depois.
- Um clone limpo passa em todos os passos de `checks.yml`.

## Cuidados (já custaram tempo)

- Ler também os cuidados do [0021](done/0021-use-case-coverage.md#cuidados-já-custaram-tempo): os bancos e credenciais dos
  `.env` são reais e remotos.
- Drivers em minúsculas (`console`, `nodemailer`, `s3`) e `NODE_ENV=production`; `test` é recusado pelo schema.
- Cor de tema incompleta faz `/branding/` responder 422: usar a paleta completa das fábricas.
- Cookies são `Secure`: enviar à mão, com `cookies(response)`. Mandar `Origin` do próprio site.
- O limite de tentativas é por IP: variar `x-forwarded-for`, menos no teste do próprio limite.
- Pedido pago exige cotação da SimIntPay: o provedor falso precisa responder a ela.
- No SMTP falso, desfazer o ponto duplicado no início da linha antes de decodificar.
- O Biome recusa `expect` fora de `test()`: funções auxiliares devolvem os problemas encontrados.
- Bug encontrado: teste e correção em commit `fix(backend)` separado. Sem push.
