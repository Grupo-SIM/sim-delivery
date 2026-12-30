# 03 — Papéis e Permissões

Controle de acesso via **Permix** (já em `backend/package.json`). Toda permissão é
escopada por `companyId`; permissões operacionais podem ainda ser escopadas por
`unitId`.

## Papéis (roles)

| Role | Quem | Escopo |
|---|---|---|
| `superAdmin` | Operador da plataforma (você). Cria empresas, variantes, planos. | Cross-tenant (todas as empresas). |
| `owner` | Dono da empresa. Acesso total ao próprio tenant. | 1 empresa (todas as unidades). |
| `unitOwner` | Dono de unidade(s) — mesmas permissões operacionais e financeiras do `owner` (cardápio, pedidos, equipe, relatórios, recibo, WhatsApp, saques), porém restrito às unidades atribuídas. Não cria/exclui unidades, não altera branding/dados da empresa nem convida `owner`/`unitOwner`. Saldo, histórico e saques mostram só as unidades dele. Ex.: pai dono de 2 unidades empresta a marca ao filho, dono de outra. | 1 empresa, obrigatoriamente 1..N unidades específicas. |
| `manager` | Gerente — gerencia operação, catálogo, equipe e as unidades atribuídas, sem criar unidades nem administrar branding/variante, outros donos ou excluir empresa. | 1 empresa, obrigatoriamente 1..N unidades específicas. |
| `attendant` | Atendente/caixa — acompanha pedidos, consulta catálogo e estoque; pode pausar ou retomar produtos, inclusive em massa por categoria ou etiqueta, nas unidades atribuídas. Pode atribuir cozinheiros e entregadores às unidades em que trabalha. Sem acesso ao dashboard operacional, a relatórios financeiros, edição de cardápio, convites ou mudança de cargo. | 1 empresa, obrigatoriamente 1..N unidades específicas. |
| `kitchen` | Cozinha — vê pedidos em preparo, muda status de produção. Sem finanças nem cadastro. | 1 empresa, obrigatoriamente 1..N unidades específicas. |
| `courier` | Motoboy. Vê e atualiza suas entregas. | Entregas atribuídas. |
| `customer` | Consumidor final (app). | Próprios pedidos/dados. |

Todo funcionário que não seja `owner` (inclui `unitOwner`) é vinculado a pelo menos uma unidade específica
no convite; a edição de unidades aceita lista vazia, deixando o funcionário sem unidades até receber uma.
Não existe vínculo curinga com "todas as unidades": novas unidades não são concedidas automaticamente.
Listagens e mutações operacionais devem ser filtradas por esses vínculos.

## Matriz de permissões (ação × role)

Legenda: ✅ total · 🟡 limitado/escopado · ⛔ nenhum.

| Ação | superAdmin | owner | unitOwner | manager | attendant | kitchen | courier | customer |
|---|---|---|---|---|---|---|---|---|
| Criar/editar empresa | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ |
| Gerir variantes/branding | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ |
| Criar unidades | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ |
| Gerir unidades (dados, horários, entrega) | ✅ | ✅ | ✅ unidades atribuídas | ✅ unidades atribuídas | ⛔ | ⛔ | ⛔ | ⛔ |
| Conectar WhatsApp da unidade | ✅ | ✅ | ✅ unidades atribuídas | ✅ unidades atribuídas | ⛔ | ⛔ | ⛔ | ⛔ |
| Gerir cardápio (produtos/categorias/tags) | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| Pausar/retomar venda de produto | ✅ | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ |
| Gerir cupons/promoções | ✅ | ✅ | 🟡 próprias unidades | 🟡 próprias unidades | 🟡 aplicar | ⛔ | ⛔ | ⛔ |
| Ver/gerir pedidos | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 produção | 🟡 entrega | 🟡 próprios |
| Mudar status de pedido | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 preparo | 🟡 entrega | ⛔ |
| Ver/gerir clientes | ✅ | ✅ | ✅ | ✅ | 🟡 leitura | ⛔ | ⛔ | 🟡 próprio |
| Gerir staff (convites/papéis) | ✅ | ✅ | 🟡 exceto `owner`/`unitOwner` | 🟡 abaixo de si | 🟡 atribuir cozinheiro/entregador às próprias unidades | ⛔ | ⛔ | ⛔ |
| Gerir motoboys / atribuir entregas | ✅ | ✅ | ✅ | ✅ | 🟡 atribuir | ⛔ | ⛔ | ⛔ |
| Ver dashboard operacional | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| Ver relatórios financeiros | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| Config de pagamentos/frete | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| Fazer pedido (app) | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ✅ |

Regra objetiva: `superAdmin` é o único role cross-tenant; todos os demais são
estritamente filtrados por `companyId`.

## Implementação (Permix)

A matriz fica em
[backend/src/shared/permissions/createPermissions.ts](../backend/src/shared/permissions/createPermissions.ts):
`createPermix<Def>()` + `setup(...)` por role, compartilhada pelos módulos. Cada domínio
(`orders`, `menu`, `units`, `customers`, `staff`, `deliveries`, `reports`, `branding`)
define suas ações no schema Permix e um guard em `modules/<x>/guards` que resolve o role
do usuário autenticado (Better Auth) e o `companyId` do contexto.

Esboço do schema:

```ts
interface PermissionSchema extends PermixDefinition {
  units:      { action: "read" | "create" | "update" | "delete" };
  menu:       { action: "read" | "create" | "update" | "updateAvailability" | "delete" };
  orders:     { action: "read" | "create" | "updateStatus" };
  customers:  { action: "read" | "update" };
  staff:      { action: "read" | "invite" | "setRole" | "remove" };
  deliveries: { action: "read" | "assign" | "updateStatus" };
  coupons:    { action: "read" | "create" | "apply" };
  reports:    { action: "dashboard" | "read" };
  branding:   { action: "read" | "update" };
}
```

O `setup` liga cada ação conforme a tabela acima, derivando apenas de `role`. Ações
escopadas por unidade recebem o `unitId` no `check`.

## Autenticação

- Staff/motoboy: Better Auth (email+senha) — ver `backend/src/shared/infra/betterAuth.ts`.
- Cliente: **login passwordless** (email + celular) no checkout — ver
  [08-app-cliente.md](08-app-cliente.md).

## Pontos em aberto

- Se `manager` pode gerir outros `manager` ou só níveis abaixo.
- Papel de "financeiro" dedicado (roadmap, quando entrar módulo financeiro/caixa).

Estorno: qualquer funcionário que pode cancelar pedidos pode registrar estorno nas próprias
unidades. Para `kitchen`, "sem finanças" significa sem relatórios financeiros e saques; o
estorno do cancelamento é permitido nas unidades atribuídas.
- Como `courier` autentica (mesmo Better Auth ou fluxo próprio) — ver [01](01-visao-geral-e-dominio.md).

## Provisionamento de donos pelo superAdmin

Na listagem de empresas, o superAdmin pode criar um dono para a empresa escolhida
informando um email ainda não cadastrado. O nome inicial do dono é o nome da empresa.
A senha é opcional: quando preenchida (6 a 128 caracteres), o acesso fica pronto sem
email de definição; quando omitida, o sistema envia um link para definir a senha.
O redirecionamento usa o `siteUrl` da empresa, com `APP_URL` como fallback. Essa origem
precisa estar autorizada no Better Auth e o provedor de email precisa estar configurado.
A listagem não oferece ação de excluir empresa.
