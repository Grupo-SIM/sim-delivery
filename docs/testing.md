# Testes automatizados

| Comando | O que roda | Onde |
|---|---|---|
| `bun run test:unit` | Testes unitários de backend e frontend | Qualquer máquina |
| `bun run test:integration [filtro...]` | Backend em Postgres descartável; o filtro é parte do caminho | CI |
| `bun run test:coverage [módulo...]` | Unitários e integração, exigindo 100% dos use cases | CI |
| `bun run test:browser <spec...>` | A build web publicada, em dois domínios, no Chromium | Chromium do Playwright |
| `bun run check:company-agnostic` | Regra estática: nenhum cliente fixo no código | Qualquer máquina |
| `bun run check:deploy <domínio>=<slug> ...` | Verificação somente leitura do que está no ar | Rede |

Vários agentes dividem a máquina, então as suítes que iniciam serviços (integração, E2E e cobertura) recusam rodar fora
do CI. O CI roda tudo em pull requests e push na `main`, e a publicação em produção exige que o CI tenha passado; só o
hotfix explícito descrito abaixo pula essa espera. O pre-commit roda os testes unitários dos pacotes alterados e a
regra estática. O workflow `checks.yml` roda tudo em pull requests e antes de publicar imagens ou apps no CD.

Escolha o teste mais leve que falha quando a regra quebra: um teste unitário (`bun run test:unit`), depois markup
estático com `renderToStaticMarkup`, e só então um cenário de navegador, para interação, layout, navegação e foco.

## Hotfix sem esperar os testes

Duas formas de publicar imagens e apps logo, sem esperar o `checks.yml`:

- **Push na `main`** com `[skip tests]` na primeira linha do commit: `git commit -m "fix(backend): ... [skip tests]"`. O
  corpo da mensagem não conta. `[skip ci]` é outra coisa: o GitHub não roda nada, então nada é publicado.
- **Commit que já está na `main`**: `gh workflow run cd.yml --ref main -f skip-tests=true`.

Os testes ainda rodam em paralelo, em `Checks (not awaited)`: se falharem, a execução fica vermelha, mas a versão já
saiu. Execuções anteriores do CD ainda em andamento são canceladas, para não publicarem código antigo por cima do
hotfix, e nesse caso o hotfix publica todos os serviços. Com `variants` preenchido nada é cancelado: cancele à mão
as execuções anteriores, se houver.

## Integração

`scripts/test-runner.ts` cria um Postgres descartável e aplica as migrações uma vez, num banco modelo. Cada arquivo
`backend/tests/**/*.integration.test.ts` roda em processo próprio, com uma cópia desse banco. Nada é herdado do shell
nem dos arquivos `.env`, que apontam para uma empresa e para serviços reais. `DATABASE_DEV_URL` ou `POSTGRES_DEV_URL`
só é usado quando está em localhost; caso contrário o runner avisa e usa um container.

- **Falha** com teste ignorado ou `todo`, filtro que não seleciona nada e arquivo acima de 180 s
  (`TEST_FILE_TIMEOUT_MS`). Acima de 75 s ele avisa: divida o arquivo.
- **Paralelismo:** até 4 arquivos por vez (`TEST_CONCURRENCY`). Várias execuções podem correr juntas, mas edições e
  commits simultâneos pedem um worktree por pessoa ou agente: o pre-commit regenera arquivos que os testes importam.
- `backend/tests/use-cases/<módulo>.integration.test.ts` chama o código em processo e conta para a cobertura. Os demais
  usam o bundle compilado **sem empresa**, como a imagem publicada, por `startBackend`
  (`backend/tests/support/server.ts`, com SMTP, WhatsApp e provedor de pagamento falsos).
- `backend/tests/support/factories.ts` cria empresa, unidade pronta para vender, produto, cliente, endereço, pedido,
  pagamento e equipe. Use sempre duas empresas.
- Em processo, `fetch` para fora da máquina é recusado: injete um provedor falso.

## Cobertura

`bun run test:coverage` soma as duas suítes e compara com os use cases do disco, inclusive os que nenhum teste carrega.
Com módulos (`bun run test:coverage orders payments`), roda e verifica só eles.

- As linhas somam entre processos; as funções, não, porque o Bun só informa a contagem. Por isso a integração de um
  módulo roda junto com os unitários dele, e todas as funções de um arquivo precisam executar em algum processo.
- Não há lista de exceções: use case incompleto é falha, com o arquivo e as linhas que faltam. Cada versão do Bun conta
  as linhas de um jeito; confira na local e na 1.3.12, a do CI.
- O Bun não mede branches: confira lendo o arquivo os dois lados de `??` e de ternários.

## API por HTTP

`backend/tests/api/<módulo>.integration.test.ts`, com um servidor e um banco por arquivo. O módulo é o primeiro trecho do
caminho: `/units/{unitId}/products` é de `units`. Um módulo grande pode ter vários arquivos: `orders-events`.

```ts
const api = await startApi(); // em beforeAll; api.stop() em afterAll
const manager = await api.as("manager", { units: [unit] }); // login real; também api.asCustomer() e api.visitor
const { body, status } = await manager.call("PATCH /units/{unitId}", { params: { unitId }, body: { name } });
api.backend.simpay.reply = ({ method, path }) => ({ ... }); // também waha e outside; undefined responde 503
api.backend.simpay.requests; api.backend.mail.mails; api.backend.storage.objects;
```

- **Nada sai da máquina:** `startBackend` cria os próprios SimIntPay, WAHA, SMTP e S3 falsos e recusa iniciar com um
  endereço externo. Endereços fixos no código (CEP, mapas, Meta) chegam a `api.backend.outside`.
- **Contrato:** toda resposta 2xx é comparada com o OpenAPI; a diferença falha o teste.
- **Nenhuma rota esquecida:** cada operação precisa de um sucesso e de uma recusa, sem lista de pendências. Só o que
  não tem como ser testado fica em `backend/tests/api/operations/<módulo>.json`, em `exceptions`, com o motivo. Uma
  execução filtrada (`bun run test:integration api/coupons`) confere os módulos cujos arquivos rodaram todos.
- **Permissões:** `permissions.integration.test.ts` percorre os 8 papéis em todas as rotas e é comparado com a matriz de
  `docs/03-papeis-e-permissoes.md`. Rota nova precisa entrar em uma das tabelas.

## Navegador

`bunx --no-install playwright install chromium` dentro de `frontend/`, uma vez. Nenhum pedido sai da máquina: a build é
servida em domínios `https://` fictícios e a API é simulada, com estado, em `frontend/tests/browser/support`.

| Comando | O que faz |
|---|---|
| `cd frontend && bun run test:browser coupons` | Compila se algo mudou desde a última build e roda só os specs `coupons` |
| `cd frontend && bun run test:browser --all` | Compila e roda tudo (o CI roda sem nome) |
| `cd frontend && bun run test:browser --no-build coupons` | Roda só os specs `coupons` sobre a última build |

Fora do CI é preciso nomear os specs (ou passar `--all`); o CI roda tudo. A build passa pelo pool de trabalho pesado
(`scripts/machine-budget.ts`) e o Playwright pelo orçamento de navegador (`scripts/browser-budget.ts`), um depois do
outro. A última build é reaproveitada enquanto nada do que ela é feita mudar. Dentro de `frontend/` várias execuções
podem ocorrer ao mesmo tempo: cada build e cada resultado têm pasta própria. O trace de uma falha fica em
`frontend/test-results/<execução>/`.

- **Abrir:** `const app = await openApp(page, { role: "manager", units: ["centro", "praia"], assignedUnits: ["praia"] })`,
  preparar o estado e chamar `app.goto("/admin/coupons")`. `role: "visitor"` é ninguém conectado.
- **Estado:** `app.api.state(coupons).coupons = [makeCoupon({ code: "X" })]`, importando o domínio de
  `support/api/domains/`. Um arquivo novo nessa pasta, com `export default defineDomain(...)`, já é registrado.
- **Conferir envios:** `app.api.callsTo("POST /coupons")`. **Falhar:** `app.api.fail("GET /coupons", 500)` ou
  `"offline"`. **Segurar o carregamento:** `const liberar = app.api.hold("GET /coupons")`. **Eventos do servidor:**
  `app.events.emit("/orders/events", "orders-changed")`.
- **Contrato:** respostas e corpos passam pelos schemas gerados da API; campo fora do contrato falha o teste.
- **Conferido sozinho ao fim de cada teste:** console, erro não tratado, requisição não prevista, contrato e rolagem
  horizontal. Problema provocado de propósito: `app.expectProblem(/.../)`.
- **Telas e modais:** o spec declara no topo o que prova, com `covers({ screens: ["/admin/tags"], modals: [] })`.
  `frontend/scripts/screen-coverage.ts`, que roda nos testes unitários, recusa tela ou modal que ninguém declarou, sem
  lista de exceções.

## Ao corrigir um bug

Adicione o teste que o reproduz e confirme que ele falha sem a correção. Use sempre empresas fictícias, em par e com
marcas diferentes.
