# 08 — App do Cliente

Fluxos de tela do app do consumidor final (Tauri Android/iOS). Sem landing page: abre
direto na escolha de unidade.

## 1. Tela de escolher unidade

- **Tela inicial**, sem landing page.
- Lista as unidades da empresa (da variante) com disponibilidade (aberto/fechado — ver
  [04](04-unidades.md)).
- A seleção de unidades exibe a apresentação da empresa, sem banners próprios.
- Selecionar unidade leva ao cardápio dela.

## 2. Tela de cardápio

- **Barra de pesquisa**.
- **Carrossel de banners da unidade** no topo.
- **Categoria de destaques (invisível)**: "peça novamente" (por usuário) + destaques
  configurados (ver [05](05-cardapio.md)).
- **Card de produto**: título, imagem, descrição, indicador de promoção e **botões
  rápidos** (quantidade, preço total, adicionar ao carrinho).
- **Troca de unidade** (cada unidade mantém o próprio carrinho).
- **Sumário rápido lateral** de categorias (navegação).

## 3. Tela de carrinho

- Lista de itens: nome, **valor unitário**, **quantidade editável**, valor total, campo
  de **observação** e botões editar/excluir item.
- **Sugestões de produtos**: até 6 produtos da unidade que ainda não estejam no carrinho;
  produtos com cashback aparecem primeiro e os demais preservam a ordem do cardápio.
- Ao adicionar uma sugestão com customizações obrigatórias ou opcionais, abrir o mesmo modal de
  produto usado no cardápio. Somente produto sem opções pode ser adicionado diretamente.
- Botão **concluir pedido** → checkout #1.

## 4. Checkout #1 — Identificação

- **Email e celular** para **login sem senha** (passwordless).
- Se **não houver conta**, exibe formulário: nome completo, CPF e **cadastro de endereço**:
  - CEP, Logradouro, Nº (com opção **S/N**), Complemento (opcional), Bairro, Ponto de
    referência (opcional).
  - Campos deduzidos automaticamente do CEP (API de CEP), exceto o número.
- Regra objetiva: preencher o formulário **salva tudo no banco, cria a conta e loga** o
  cliente naquele dispositivo. Ver [07](07-clientes.md).
- Após preenchido → checkout #2.

## 5. Checkout #2 — Pagamento

- **Listagem dos itens** do pedido + **simulação de frete** + **cupom de desconto** (total final); frete e cupom ficam no checkout, não no carrinho.
- **Formas de pagamento** (da unidade) e **cashback** (acúmulo previsto e resgate — ver
  [09](09-pagamentos-cashback-cupons-frete.md)).
- Após pago: **abre o acompanhamento do pedido** (ver [06](06-pedidos.md)). A primeira
  exibição do acompanhamento mostra um obrigado breve; ele não se repete para o mesmo
  pedido no mesmo dispositivo.

## Regras comportamentais

- Checkout (identificação, resumo e pagamento) exige carrinho com itens, inclusive no
  acesso direto por URL. Esvaziar o carrinho durante o checkout retorna ao cardápio,
  substituindo a entrada no histórico.
- Confirmação exige referência a um pedido. Pedidos já criados continuam acessíveis
  após limpar o carrinho; concluir o pedido abre seu acompanhamento antes da limpeza.

- Cada unidade mantém um carrinho próprio; trocar de unidade não descarta o carrinho
  das outras. Ao fazer um pedido, só o carrinho da unidade usada é esvaziado.
- Persistir carrinho por dispositivo/sessão.
- "Peça novamente" e destaques dependem de cliente logado com histórico.

## Pontos em aberto

- **Entregue:** passwordless por magic link no e-mail ou código de 6 dígitos pelo WhatsApp
  via WAHA. O código expira em 5 minutos e permite até 3 tentativas.
- Pagamento in-app (online) vs na entrega vs ambos.
- Acompanhamento do pedido dentro do app (status ao vivo) além do WhatsApp.
