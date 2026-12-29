# Imagem compartilhada: falhas e testes de regressão

Relatório para quem vai implementar os testes. Contexto: dezembro de 2026, quando as imagens por empresa viraram
uma imagem web e uma imagem de backend para todas. Leia antes [Whitelabel e builds](../02-whitelabel-e-builds.md).

## Causa comum

Nome, URLs, slug e marca eram gravados no build. Sem empresa no build, o código não falhava: usava um padrão
neutro (`Delivery`, `http://localhost:3000`, slug vazio) e seguia. Nada acusou o erro antes dos clientes.

**Invariante a proteger:** a mesma imagem, construída sem `COMPANY_SLUG`, serve corretamente qualquer empresa, e
nenhuma saída contém valor neutro, `localhost` ou dado de outra empresa.

## Falhas encontradas

| # | Sintoma | Causa | Correção | Teste atual | Falta |
|---|---|---|---|---|---|
| 1 | Perfil, preferências e endereço vazios; "Fazer pedido" desabilitado | Slug vazio desligava as consultas (`enabled: !!slug`) | `4c2c17c9` | `frontend/src/lib/variant.test.ts` | Navegador, imagem sem slug |
| 2 | Email de login "Delivery" com link para `localhost` | Marca e `APP_URL` vinham do build | `616ac1dc` | `backend/src/shared/infra/runtime-deployment.test.ts` | Servidor real, duas empresas |
| 3 | Código por WhatsApp não chegava | Sessão WAHA com nome do slug, inexistente | `616ac1dc` | `WahaPhoneOtpProvider.test.ts` | Rota HTTP com WAHA falso |
| 4 | Fonte bloqueada por CORS | O bucket não liberava os domínios | Regra no Tofu (`382446e3`), não aplicada ao `grupo-sim` | Nenhum | Verificação pós-deploy |
| 5 | Aba "Delivery" e ícone quebrado | HTML único; `favicon.png` não existe na imagem e devolvia a página | `5c7db005` | `use-branding-head.test.ts` | Navegador; os ícones do HTML existem |
| 6 | Uma falha momentânea da API no início deixava a loja sem empresa (só sem slug no `config.js`) | Descoberta do slug sem nova tentativa | `5c7db005` | `variant.test.ts` | Navegador, primeira chamada falhando |
| 7 | Marca neutra antes da real | Primeira pintura não esperava o branding | `5c7db005` | Nenhum | Primeira pintura já com a marca |
| 8 | Recuperação do WhatsApp só na Zero Grau | `slug === "zero-grau"` fixo no código | `cbdfa737` | `UnitWhatsApp.test.ts`, `CompanyWhatsApp.test.ts` | Bloqueio de slug de cliente no código |
| 9 | Dono convidado pela API de outra empresa recebia link recusado | Redirecionamento só aceita o site da própria API | `cbdfa737` | `backend/src/shared/password-reset-link.test.ts` | Fluxo HTTP entre duas empresas |
| 10 | Avaliações vazias sem `?slug=` | Rotas ignoravam `COMPANY_SLUG` | `cbdfa737` | Nenhum | HTTP com e sem slug |

As falhas 1 a 4 apareceram em produção. As falhas 5 a 10 saíram da auditoria do código.

## Por que nada barrou

- `ci.yml` só roda em `pull_request`, e o CD roda a cada push na `main`. Com push direto, a imagem é publicada sem testes.
- O CI fixa `COMPANY_SLUG=zero-grau`. O CD constrói sem slug. A configuração publicada nunca é testada.
- O pre-commit roda só os testes do backend. Havia um teste de frontend falhando sem ninguém ver (`3df5ad02`).
- `turbo test:e2e` não executa nada: nenhum pacote define `test:e2e`.
- `frontend/playwright.config.ts` aponta para `tests/browser`, que não existe, e o Playwright não é dependência.
- `scripts/test-runner.ts` (`bun run test:integration`) veio do template e não foi validado neste projeto.
- Testes de email dependiam da marca gerada localmente ("Zero Grau"), escondendo o caso neutro.

## O que implementar, em ordem

### 1. Barreira no deploy

- Rodar os testes antes de publicar as imagens no `cd.yml`, inclusive em push direto; `ghcr-backend` e
  `ghcr-frontend` dependem deles.
- Testar a build **sem** `COMPANY_SLUG`, `VITE_COMPANY_SLUG`, `VITE_API_URL` e `VITE_APP_URL`.
- Incluir os testes do frontend no pre-commit.

### 2. Backend de duas empresas (integração)

Construir `backend/dist` uma vez, sem slug. Subir **dois processos do mesmo build** em Postgres descartável, com
`COMPANY_SLUG` diferente, um SMTP local e um WAHA falso. Para cada empresa:

- `GET /branding` sem slug devolve o próprio `companySlug`.
- `POST /auth/request-magic-link`: remetente, nome, logo e cor corretos; link no `siteUrl`; o token abre sessão.
- Email de redefinição de senha, status do pedido e reconexão do WhatsApp: mesma verificação de marca e domínio.
- `POST /auth/phone-number/send-otp`: sessão da unidade acessada, do último pedido, da empresa e de outra unidade
  conectada, nessa ordem; sem nenhuma, `PHONE_LOGIN_NOT_ENABLED` e nenhuma chamada de envio.
- CORS e origens confiáveis aceitam o próprio domínio e recusam o da outra empresa.
- Convite de dono da empresa B enviado pela API da empresa A abre o site da B e define a senha.
- `GET /public/reviews` e a rota de avaliações de produto funcionam com e sem `slug`.
- Outbox do WhatsApp, conciliação de pagamentos e cancelamento de pedidos só tocam a própria empresa.
- Empresa inexistente ou sem `siteUrl`: registrar o comportamento esperado. Hoje o servidor sobe, registra erro no
  log e os links caem em `localhost`; decidir com o dono do projeto se deve impedir a inicialização.

### 3. Web compartilhada (navegador)

Servir **o mesmo `dist`** em dois domínios locais, com a API simulada, em 1280 e 390 px. Repetir com `config.js`
vazio e com `companySlug` por domínio.

- Início, cardápio, perfil, preferências, pedidos e endereços carregam os dados da empresa certa.
- Checkout mostra o endereço e habilita "Fazer pedido". Interceptar o envio; nunca criar pedido real.
- Título, ícones, cores e fontes são da empresa; "Delivery" não aparece na primeira pintura.
- Primeira chamada a `/branding/` falhando: a loja se recupera. API fora: a página ainda abre.
- Todo `href` e `src` local do `index.html` existe em `dist` e não devolve HTML.

O navegador aceita `--host-resolver-rules="MAP delivery.* 127.0.0.1"`; assim `api.<domínio>` é derivado como em
produção. Foi como a correção 5 a 7 foi conferida, manualmente.

### 4. Regra estática

Falhar quando o código de produção (`backend/src`, `frontend/src`, sem testes) comparar com slug ou domínio de
cliente, ou importar `emailBranding`/`deploymentDefaults` fora dos pontos previstos.

### 5. Verificação pós-deploy (somente leitura)

Script que recebe os domínios e confere em cada um: página 200, `companySlug` esperado em `/branding`, unidades não
vazias, CORS da API e da fonte (`Access-Control-Allow-Origin` no CDN) e ícones com tipo de imagem. Não envia
email, WhatsApp nem pedido. Rodar após atualizar os containers.

## Regras para os testes

- Provar cada teste contra a versão anterior à correção: ele precisa falhar lá.
- Usar empresas fictícias, nunca `zero-grau` ou `estacao-237`, e sempre duas com marcas diferentes.
- O `DATABASE_URL` local aponta para um **banco remoto**. Usar só banco descartável em `localhost` e conferir o host.
- Não herdar o `.env` local: ele define `COMPANY_SLUG`, `APP_URL` e `WAHA_SESSION` e esconde estas falhas.
- `mock.module` do Bun vale para o processo inteiro; mocks de um arquivo já quebraram testes de outro.
- Seguir a localização dos testes em `AGENTS.md`.

## Limites conhecidos

- Prévias de links (WhatsApp, redes sociais) mostram "Delivery", porque o HTML é o mesmo para todas as empresas.
- O convite de dono enviado pela API de outra empresa abre o site certo, mas o email leva a marca de quem enviou.
- Envio real por WhatsApp não foi testado.
- Apps nativos ainda embutem a empresa no build e não foram testados nesta auditoria.

## Pronto quando

1. As falhas 1 a 10 têm teste automatizado que falha sem a correção.
2. Nenhuma imagem é publicada com teste falhando, mesmo em push direto na `main`.
3. A suíte roda sem empresa no build e com duas empresas em runtime.
