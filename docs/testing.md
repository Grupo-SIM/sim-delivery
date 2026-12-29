# Testes automatizados

| Comando | O que roda | Precisa de |
|---|---|---|
| `bun run test:unit` | Testes unitários de backend e frontend | Nada |
| `bun run test:integration [filtro...]` | Backend em Postgres descartável; o filtro é parte do caminho | Docker e `postgres:16` |
| `bun run test:coverage [módulo...]` | Unitários e integração, exigindo 100% dos use cases | Docker e `postgres:16` |
| `bun run test:browser` | A build web publicada, em dois domínios, no Chromium | Chromium do Playwright |
| `bun run check:company-agnostic` | Regra estática: nenhum cliente fixo no código | Nada |
| `bun run check:deploy <domínio>=<slug> ...` | Verificação somente leitura do que está no ar | Rede |

O pre-commit roda os testes unitários dos pacotes alterados e a regra estática. O workflow `checks.yml` roda tudo em
pull requests e antes de publicar imagens ou apps no CD.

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
  (`backend/tests/support/shared-image.ts`, com SMTP, WhatsApp e provedor de pagamento falsos).
- `backend/tests/support/factories.ts` cria empresa, unidade pronta para vender, produto, cliente, endereço, pedido,
  pagamento e equipe. Use sempre duas empresas.
- Em processo, `fetch` para fora da máquina é recusado: injete um provedor falso.

## Cobertura

`bun run test:coverage` soma as duas suítes e compara com os use cases do disco, inclusive os que nenhum teste carrega.
Com módulos (`bun run test:coverage orders payments`), roda e verifica só eles.

- As linhas somam entre processos; as funções, não, porque o Bun só informa a contagem. Por isso a integração de um
  módulo roda junto com os unitários dele, e todas as funções de um arquivo precisam executar em algum processo.
- `backend/tests/coverage-pending.json` lista o que falta, por versão do Bun, pois cada uma conta as linhas de um jeito.
  A lista só diminui: arquivo completo que continua nela é erro. Remova com `--prune`, nas duas versões (1.3.12 é a do CI).
- O Bun não mede branches: confira lendo o arquivo os dois lados de `??` e de ternários.

## Navegador

`bunx --no-install playwright install chromium` dentro de `frontend/`, uma vez. A API é simulada em
`frontend/tests/browser/support`: uma rota sem resposta definida falha o teste, e nenhum pedido sai da máquina.

## Ao corrigir um bug

Adicione o teste que o reproduz e confirme que ele falha sem a correção. Use sempre empresas fictícias, em par e com
marcas diferentes.
