# 04 — Unidades

Uma **unidade** é uma loja física de uma empresa. Uma empresa tem 1..N unidades. Gestão
restrita a `owner`/`manager` (ver [03-papeis-e-permissoes.md](03-papeis-e-permissoes.md)).

## Dados da unidade

- **Nome** (ex.: "JB Centro").
- **Telefone** / WhatsApp de atendimento.
- **WhatsApp transacional**: sessão WAHA própria, conectada por QR Code no painel. O número
  público de atendimento pode ser configurado separadamente; sem valor explícito, usa o
  número identificado na sessão conectada.
- **Localização**: endereço completo + coordenadas (para frete/mapa).
- **Horário de funcionamento**:
  - **Geral** (padrão semanal).
  - **Por dia específico** (override por data — feriados, eventos).
- **Formas de entrega**: entrega (delivery), retirada no balcão, encomenda (roadmap: mesa/QR).
- **Taxa de entrega**: fixa, por bairro/zona ou por distância (ver [09](09-pagamentos-cashback-cupons-frete.md)).
- **Cashback**: percentual padrão da unidade (produto pode sobrepor — ver [05](05-cardapio.md)).
- **Aberto/Fechado**:
  - **Automático** por horário (calcula de acordo com o funcionamento).
  - **Manual** (override: fechar mesmo dentro do horário, ou abrir excepcionalmente).
- **Formas de pagamento** aceitas (por unidade — ver [09](09-pagamentos-cashback-cupons-frete.md)).
- **Banners do cardápio**: até 10 imagens ordenadas, exibidas em carrossel na página da unidade.
  Salvar as unidades de um banner mantém a posição que ele já tem no carrossel de cada unidade; um
  banner novo entra no fim.

## Regras objetivas

- Unidade **fechada** (manual ou por horário) **não aceita novos pedidos**; o app a exibe
  como indisponível.
- Override manual **prevalece** sobre o cálculo automático de aberto/fechado.
- Uma unidade pertence a exatamente uma empresa (`companyId`); nunca compartilhada. O nome da
  unidade é único dentro da empresa; repetir o nome é recusado (`UNIT_NAME_TAKEN`).
- Cada unidade possui no máximo uma sessão WAHA transacional. Owner, manager atribuído à
  unidade e superAdmin podem conectá-la ou desconectá-la.
- Um watchdog no backend (60s) reinicia sessões WAHA `FAILED`/`STOPPED` com backoff (máx. 5 tentativas
  seguidas). Se a sessão exigir novo QR Code (`SCAN_QR_CODE`, `PASSKEY_*`), o dono da empresa recebe e-mail
  (no máx. a cada 6h por sessão) e o painel admin exibe toast de aviso a cada minuto até reconectar.
- Recuperação de uma sessão WAHA existente usa seu próprio nome e endpoint de reinício.
  Conflitos de metadados não criam sessões alternativas; criação ocorre apenas se WAHA
  confirmar que a sessão vinculada não existe (HTTP 404).
- Em todas as empresas, consultar status de sessão `FAILED` tenta recuperação
  automática da conexão da empresa ou unidade. Tentativas têm intervalo mínimo de
  60 segundos por sessão em cada instância do backend; sessões `STOPPED` não reiniciam
  automaticamente. Ao abrir modal WhatsApp, frontend também envia uma tentativa
  explícita de recuperação se consulta atual retornar `FAILED`, uma vez por abertura.
- Sessão falha vinculada localmente pode recuperar seu nome canônico
  quando metadados apontam IDs antigos removidos do banco. A configuração WAHA é
  preservada, os IDs são atualizados e a própria sessão reiniciada. Se empresa ou unidade
  anterior ainda existe, a sessão não é reassociada. Modal de unidade controla sessão
  da unidade; modal global controla sessão da empresa.
- Unidade sem CNPJ próprio, quando pedidos ou saques usam a origem `UNIT`, é **incompleta**: não aparece para clientes nem recebe pedidos/saques até ter CNPJ; o painel sinaliza com bolinha vermelha (ver business-rules, "CPF/CNPJ por unidade").
- Taxa de entrega e cashback da unidade são o **default**; produto pode sobrepor cashback.

## Regras comportamentais

- Fora do horário, o app pode permitir **agendamento** (roadmap) em vez de bloquear.
- Cada unidade tem seu próprio carrinho no app (ver [08](08-app-cliente.md)); os itens
  usam a disponibilidade e o preço da unidade.

## Associação de cardápio

Produtos são associados a unidades por **categoria** (ou avulsos). Isso permite que
unidades diferentes ofereçam subconjuntos do catálogo com preço próprio. Detalhes em
[05-cardapio.md](05-cardapio.md).

## Footer / branding da unidade

Cada unidade/loja tem um **footer personalizado**: texto livre, formas de pagamento, redes
sociais, atendimento, localização e horário. Editável no painel do dono, aplicado em runtime
(sem rebuild). Ver [10-painel-do-dono.md](10-painel-do-dono.md).

## Pontos em aberto

- Taxa por zona/bairro vs por distância (raio) vs integração externa de frete.
- Se horário por dia específico suporta múltiplas faixas (ex.: almoço e jantar).
- Estoque por unidade (roadmap — ver [12](12-referencias-e-benchmark.md)).
