# Testes automatizados

| Comando | O que roda | Precisa de |
|---|---|---|
| `bun run test:unit` | Testes unitários de backend e frontend | Nada |
| `bun run test:integration` | Backend real em Postgres descartável, com duas empresas | Docker e `postgres:16` |
| `bun run test:browser` | A build web publicada, em dois domínios, no Chromium | Chromium do Playwright |
| `bun run check:company-agnostic` | Regra estática: nenhum cliente fixo no código | Nada |
| `bun run check:deploy <domínio>=<slug> ...` | Verificação somente leitura do que está no ar | Rede |

O pre-commit roda os testes unitários dos pacotes alterados e a regra estática. O workflow `checks.yml` roda tudo em
pull requests e antes de publicar imagens ou apps no CD.

## Integração

`scripts/test-runner.ts` cria um Postgres descartável, aplica as migrações, compila o backend **sem empresa**, como a
imagem publicada, e roda `backend/tests/**/*.integration.test.ts`. Nada é herdado do shell nem dos arquivos `.env`,
que apontam para uma empresa e para serviços reais. `DATABASE_DEV_URL` ou `POSTGRES_DEV_URL` só é usado quando está em
localhost; caso contrário o runner avisa e usa um container.

`backend/tests/support/shared-image.ts` inicia o bundle como um container e oferece SMTP, WhatsApp e provedor de
pagamento falsos.

## Navegador

`bunx --no-install playwright install chromium` dentro de `frontend/`, uma vez. A API é simulada em
`frontend/tests/browser/support`: uma rota sem resposta definida falha o teste, e nenhum pedido sai da máquina.

## Ao corrigir um bug

Adicione o teste que o reproduz e confirme que ele falha sem a correção. Use sempre empresas fictícias, em par e com
marcas diferentes.
