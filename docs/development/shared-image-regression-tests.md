# Imagem compartilhada: falhas e testes de regressão

Relatório para quem vai implementar os testes. Contexto: dezembro de 2026, quando as imagens por empresa viraram
uma imagem web e uma imagem de backend para todas. Leia antes [Whitelabel e builds](../02-whitelabel-e-builds.md).

## Causa comum

Nome, URLs, slug e marca eram gravados no build. Sem empresa no build, o código não falhava: usava um padrão
neutro (`Delivery`, `http://localhost:3000`, slug vazio) e seguia. Nada acusou o erro antes dos clientes.

**Invariante a proteger:** a mesma imagem, construída sem `COMPANY_SLUG`, serve corretamente qualquer empresa, e
nenhuma saída contém valor neutro, `localhost` ou dado de outra empresa.

## Falhas encontradas

| # | Sintoma | Causa | Correção | Teste que a acusa |
|---|---|---|---|---|
| 1 | Perfil, preferências e endereço vazios; "Fazer pedido" desabilitado | Slug vazio desligava as consultas (`enabled: !!slug`) | `4c2c17c9` | Navegador: páginas do cliente e checkout |
| 2 | Email de login "Delivery" com link para `localhost` | Marca e `APP_URL` vinham do build | `616ac1dc` | Integração: emails das duas empresas |
| 3 | Código por WhatsApp não chegava | Sessão WAHA com nome do slug, inexistente | `616ac1dc` | Integração: ordem das sessões do código |
| 4 | Fonte bloqueada por CORS | O bucket não liberava os domínios | Regra no Tofu (`382446e3`), não aplicada ao `grupo-sim` | `check:deploy`, depois de publicar |
| 5 | Aba "Delivery" e ícone quebrado | HTML único; `favicon.png` não existia na imagem | `5c7db005` | Navegador: primeira pintura e arquivos do HTML |
| 6 | Falha momentânea da API no início deixava a loja sem empresa | Descoberta do slug sem nova tentativa | `5c7db005` | Navegador: primeiras respostas falhando |
| 7 | Marca neutra antes da real | Primeira pintura não esperava o branding | `5c7db005` | Navegador: primeira pintura |
| 8 | Recuperação do WhatsApp só na Zero Grau | `slug === "zero-grau"` fixo no código | `cbdfa737` | Regra estática e testes unitários |
| 9 | Dono convidado pela API de outra empresa recebia link recusado | Redirecionamento só aceita o site da própria API | `cbdfa737` | Integração: convite entre empresas |
| 10 | Avaliações vazias sem `?slug=` | Rotas ignoravam `COMPANY_SLUG` | `cbdfa737` | Integração: avaliações com e sem slug |

As falhas 1 a 4 apareceram em produção. As falhas 5 a 10 saíram da auditoria do código. As suítes de integração e de
navegador foram executadas sem as correções `616ac1dc`, `cbdfa737` e `5c7db005`, e sem a descoberta da empresa (falha
1), e falharam em todos os casos.

## Como a publicação é protegida

`checks.yml` roda em pull requests e, no CD, antes de publicar imagens e o app de desktop, inclusive em push direto na
`main`. Nenhum job recebe empresa ou segredo. Comandos e requisitos: [testes automatizados](../testing.md).

- **Integração** (`backend/tests/shared-image.integration.test.ts`): um bundle sem empresa, dois processos. A empresa A
  sobe sozinha primeiro, para provar que ela não cancela, notifica nem concilia pedidos da B.
- **Navegador** (`frontend/tests/browser/shared-image.spec.ts`): uma build sem empresa em dois domínios, em 1280 e
  390 px, com `config.js` vazio e com slug.
- **Regra estática** (`scripts/check-company-agnostic.ts`): recusa cliente fixo no código e leitura de valor do build.
- **App de desktop**: o CD recusa um instalador que tenha ficado sem empresa ou com outra.
- **Depois de publicar**: `bun run check:deploy <domínio>=<slug> ...`, somente leitura.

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
- Envio real por WhatsApp e por email não é testado.
- Empresa inexistente ou sem `siteUrl`: o servidor sobe, registra o erro e os links caem em `localhost`. Falta decidir
  se isso deve impedir a inicialização.
- A interface dos apps nativos não é testada; só a empresa embutida e o atualizador em Rust.
