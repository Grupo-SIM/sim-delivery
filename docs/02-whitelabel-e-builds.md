# 02 — Whitelabel e builds

A imagem web é única e atende todas as empresas; cada empresa tem um container de backend
com seu `COMPANY_SLUG` em runtime. Sem `apiUrl`/`companySlug` em `/config.js`, o frontend
usa `https://api.<domínio atual>` e descobre a empresa pelo `companySlug` de `GET /branding`
antes da primeira renderização. Um `companySlug` fixo em `/config.js` só serve quando aquele
container de frontend atende uma única empresa. Os apps nativos continuam com a empresa
embutida no build (`COMPANY_SLUG` e `DATABASE_URL`).

Falhas conhecidas desta arquitetura e testes de regressão:
[relatório](development/shared-image-regression-tests.md).

O CDN de mídia precisa liberar CORS (`GET`) para o domínio de cada empresa: sem isso o
navegador bloqueia as fontes enviadas pelo painel.

## Configure no superAdmin

Em **Empresas**, edite nome e slug na linha e abra **Configuração de deploy** para
salvar URLs e email de provisionamento. URLs devem ser origens HTTP(S), sem caminho,
credenciais, query string ou fragmento (ex.: `https://api.delivery.empresa.com.br`).

| Cadastro | Configuração da imagem |
|---|---|
| `name` | Nome da marca/app e padrão de `OWNER_NAME`. |
| `slug` | `COMPANY_SLUG` e slug estático do frontend. |
| `apiUrl` | `API_URL`, padrão de `BETTER_AUTH_URL` e URL do cliente frontend. |
| `siteUrl` | `APP_URL`, padrão de `CORS_WHITELIST` e URL pública do frontend. |
| `ownerEmail` (opcional) | Padrão de `OWNER_EMAIL` e preenchimento inicial do modal Criar dono. |

`packageName`, logo, fontes, cores, rodapé e tracking continuam no branding da empresa.
O identificador do app usa `packageName`, com fallback `com.jbmidia.<slug>`; o `packageName` é
único entre empresas e repeti-lo é recusado (`PACKAGE_NAME_TAKEN`). Excluir empresa com
histórico vinculado (como cupons) é recusado (`COMPANY_HAS_HISTORY`) sem apagar o histórico.
O frontend não recebe o email de provisionamento, senhas ou credenciais do banco.

O novo campo `ownerEmail` exige aplicar a migração
`20261018020000_add_company_owner_email` antes de publicar a nova aplicação ou compilar
imagens que consultem esse campo. Editar o cadastro ou executar o build não aplica a
migração; no servidor, o serviço `migrate` de `compose.production.yaml` a aplica no deploy
(veja "Migrações no deploy").
O arquivo `rollback.sql` da mesma pasta desfaz a coluna após rollback da aplicação,
com perda dos emails de provisionamento salvos.

## Migrações no deploy

`compose.production.yaml` define um serviço `migrate` de execução única, que usa a
imagem do backend e roda `bun run migrate:deploy` em `packages/sql`. O serviço `api`
depende dele com `service_completed_successfully`: só sobe depois que as migrações
terminam, e uma migração com falha aborta o `docker compose up` e mantém os containers
anteriores. O compose não conhece a ferramenta de migração, apenas o script do pacote
SQL. `BACKEND_IMAGE` (e `FRONTEND_IMAGE`) sobrescrevem a imagem; sem eles, o compose usa
`latest` da empresa definida em `COMPANY_SLUG`. Em deploys reais, prefira fixar a imagem
por digest. Como a migração roda antes da nova `api`, mantenha-as retrocompatíveis
(expandir agora, contrair em um release posterior).

## Build local e Docker

No desenvolvimento, defina `COMPANY_SLUG` no ambiente do processo ou nos arquivos
locais do backend/frontend. `VITE_COMPANY_SLUG` continua aceito como fallback do frontend.
As URLs do cadastro prevalecem sobre os antigos fallbacks `VITE_API_URL`/`VITE_APP_URL`.

O Turborepo executa os scripts de injeção antes de build/dev. Eles consultam Prisma
por slug e falham se a empresa não existir. O backend gera branding de emails e
padrões de deploy antes de compilar; o frontend gera seu branding, slug, CSS, favicon
e ícones. URLs de backend e frontend precisam estar cadastradas para o build Docker.

Exemplo de builds locais, partindo da raiz do repositório e com `DATABASE_URL` já
exportada no shell:

```sh
docker buildx build --load --no-cache-filter build \
  --secret id=DATABASE_URL,env=DATABASE_URL \
  --build-arg COMPANY_SLUG=zero-grau \
  -f backend/Dockerfile -t jbmidia/sim-delivery_backend_zero-grau:latest .

docker buildx build --load --no-cache-filter build \
  --secret id=DATABASE_URL,env=DATABASE_URL \
  --build-arg COMPANY_SLUG=zero-grau \
  -f frontend/Dockerfile -t jbmidia/sim-delivery_frontend_zero-grau:latest .
```

O secret BuildKit fica disponível apenas durante o build. Arquivos `.env` locais
são excluídos do contexto Docker. Senhas, tokens e conexão de banco de runtime
continuam fora dos padrões gerados.

Os builds e as tarefas de injeção de marca não usam cache Turbo, pois alterações
no banco não aparecem no hash dos arquivos. No Docker, use `--no-cache-filter build`
após alterar o cadastro; secrets não invalidam cache de layers. Alternativamente,
passe um novo `--build-arg BRANDING_REVISION=<revisão>` em cada rebuild.

A configuração local do workflow CD passa uma revisão por execução e precisa
apenas de `VARIANTS`, uma empresa por linha, além do secret `DATABASE_URL`.
Por compatibilidade, se `VARIANTS` estiver ausente, a seleção ainda extrai
slugs das antigas linhas `slug@url` em `APP_URL`; essas URLs e a variável `API_URL`
não configuram mais as imagens. Nenhum build ou publicação é disparado pelo painel.

## Runtime e Compose

A imagem do backend é única. Na inicialização, ele lê no banco a empresa de
`COMPANY_SLUG` (URLs, nome, logo, fonte e cores dos emails) antes de configurar
autenticação, CORS e WhatsApp. Variáveis de runtime não vazias têm prioridade; por isso,
`APP_URL`, `API_URL`, `BETTER_AUTH_URL` e `CORS_WHITELIST` não podem ficar em um `.env`
compartilhado entre empresas. Sem override específico, `BETTER_AUTH_URL` acompanha
`API_URL` e CORS usa a origem de `APP_URL`.

Remova os valores duplicados do `.env` para usar os padrões do cadastro. Mantenha
`DATABASE_URL`, secrets de autenticação, email, storage, pagamentos e demais
integrações necessárias. Overrides de URLs no backend não alteram frontend estático
nem labels Caddy; esses também precisam refletir os domínios usados.

O título da aba e os ícones da vitrine web também vêm do cadastro, em runtime. O HTML inicial é
igual para todas as empresas, então prévias de links (WhatsApp, redes sociais) mostram o texto neutro.

## Provisionamento do dono

Prefira **Criar dono** na listagem de empresas: com senha opcional ou link de
definição por email. O campo `ownerEmail` apenas preenche esse formulário e o
padrão de provisionamento inicial; salvar outro email não muda nenhum usuário.

Para provisionamento no primeiro boot, configure `OWNER_PASSWORD` como secret de
runtime. O backend só cria um usuário novo se a empresa ainda não tiver dono e o
email ainda não existir. Nunca promove ou move usuários existentes, nem substitui
um dono. Sem senha de runtime, não há provisionamento automático. Senhas não são
armazenadas no cadastro da empresa nem incluídas no build.

## Aplicar mudanças do cadastro

Reinicie o container do backend para aplicar novas URLs, nome, logo, fonte e cores aos
emails e links. Os apps nativos congelam esses dados no build e exigem um novo build.
Atualize o Compose do servidor se os domínios ou slug mudarem.
