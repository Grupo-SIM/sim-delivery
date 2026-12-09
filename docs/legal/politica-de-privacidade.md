# Política de Privacidade — MINUTA

> **Minuta para revisão jurídica.** Modelo por loja: os campos da Loja (controladora) vêm do cadastro da empresa; o Grupo SIM aparece fixo como operador. Não publicar sem revisão. Itens entre `[colchetes]` precisam ser preenchidos por loja/empresa. Plano de implementação: `plans/0019-meta-pixel-capi.md` (Etapa 0).

Última atualização: [DD/MM/AAAA]

## 1. Quem somos

Esta Política explica como **[RAZÃO SOCIAL DA EMPRESA]**, CNPJ [00.000.000/0000-00], com sede em [endereço] ("**Loja**", "**nós**"), trata dados pessoais de quem acessa o site [https://delivery.estacao237ac.com] e faz pedidos de delivery, retirada ou consumo no local.

- **Controladora:** a Loja, que decide como e por que seus dados são tratados.
- **Operador:** **Grupo SIM** [razão social e CNPJ], desenvolvedor e provedor da plataforma de pedidos, que trata os dados apenas em nome e conforme as instruções da Loja. O Grupo SIM não usa seus dados para finalidades próprias.
- **Encarregado (DPO):** [NOME], [e-mail de contato].

## 2. Dados que coletamos

| Categoria | Exemplos | Quando |
|---|---|---|
| Identificação e contato | nome, CPF, telefone/WhatsApp, e-mail | cadastro, identificação e checkout |
| Endereço | CEP, rua, número, complemento, bairro, cidade | pedidos para entrega |
| Pedido | itens, observações, valores, cupom, forma de entrega | ao fazer pedido |
| Pagamento | status e identificador da transação Pix/cartão. **Não armazenamos número completo do cartão**: o processamento é feito pelo gateway de pagamento | ao pagar |
| Fidelidade | saldo de cashback e pontos, histórico | ao usar os programas |
| Avaliações | notas e comentários | ao avaliar |
| Navegação e dispositivo | endereço IP, navegador (user-agent), páginas e produtos visualizados, identificadores de cookies, origem da visita (UTMs, `fbclid`) | ao navegar, **com consentimento** quando não essenciais |

## 3. Para que usamos e em que base legal (LGPD, art. 7º)

| Finalidade | Base legal |
|---|---|
| Processar, preparar, entregar e cobrar seu pedido; falar com você sobre ele (WhatsApp/e-mail de status) | Execução de contrato (art. 7º, V) |
| Emitir documentos fiscais, manter registros de transações, prevenir fraudes | Obrigação legal/regulatória e exercício regular de direitos (art. 7º, II e VI) |
| Programas de cashback e pontos | Execução de contrato |
| Segurança do site e prevenção a abusos | Legítimo interesse (art. 7º, IX) |
| Métricas de uso do site (analytics) | **Consentimento** (art. 7º, I) |
| Publicidade e mensuração de campanhas (Meta Pixel e API de Conversões) | **Consentimento** (art. 7º, I) |

Você pode **recusar** cookies não essenciais pelo banner sem perder o acesso ao cardápio ou a possibilidade de pedir.

## 4. Cookies e tecnologias semelhantes

- **Necessários:** sessão, carrinho, preferências e segurança. Sempre ativos.
- **Analytics:** Google Analytics / Google Tag Manager, para entender o uso do site. Só com consentimento.
- **Marketing:** Meta Pixel (Meta Platforms, Inc.), para medir resultados de anúncios e criar públicos. Grava os cookies `_fbp` e `_fbc` e um identificador aleatório do navegador (armazenamento local), usado como identificador externo para associar a navegação anônima ao pedido, mesmo sem login. Só com consentimento.

Você pode mudar sua escolha a qualquer momento em **"Preferências da conta"**, no menu do seu perfil. Também pode bloquear cookies nas configurações do navegador, o que pode afetar algumas funções.

## 5. Mensuração de anúncios (Meta Pixel e API de Conversões)

Se você aceitar cookies de marketing:

1. O Meta Pixel registra no seu navegador ações como visualizar produto, adicionar ao carrinho e iniciar checkout.
2. Quando um pedido é **pago e confirmado**, nosso servidor envia à Meta, pela API de Conversões, um evento de compra contendo: valor e moeda (BRL), itens, forma de pagamento (Pix ou cartão), identificadores de cookie (`_fbp`, `_fbc`), endereço IP e user-agent, e, se informados, **e-mail, telefone e identificador interno em formato criptografado (hash SHA-256)**.
3. A Meta usa esses dados para associar a compra a anúncios e para fins próprios conforme sua política: <https://www.facebook.com/privacy/policy/>.

Se você **recusar** cookies de marketing, não enviamos eventos de compra nem dados de navegação à Meta.

## 6. Com quem compartilhamos

- **Grupo SIM** (operador), que hospeda o sistema em nome da Loja.
- **Gateways e instituições de pagamento** (Pix e cartão): [NOME DO GATEWAY].
- **Provedores de mensagens** (WhatsApp, e-mail) para avisos do pedido.
- **Entregadores**, apenas nome, telefone e endereço necessários à entrega.
- **Meta Platforms** e **Google**, conforme sua escolha de cookies (itens 4 e 5).
- **Autoridades**, quando exigido por lei.

Não vendemos seus dados pessoais.

## 7. Transferência internacional

Meta e Google podem tratar dados em servidores fora do Brasil. Adotamos as salvaguardas previstas na LGPD (art. 33), como cláusulas contratuais e a adesão desses provedores a padrões internacionais de proteção. [Revisar com jurídico.]

## 8. Por quanto tempo guardamos

- Dados de pedidos e fiscais: [5 anos] ou o prazo legal aplicável.
- Dados de cadastro e fidelidade: enquanto a conta existir e [X meses] após inatividade.
- Dados de atribuição de marketing (cookies, `fbclid`, UTMs, IP): [90 dias], salvo exigência legal.
- Registros de eventos enviados à Meta: [X meses] para auditoria.

## 9. Seus direitos (art. 18)

Você pode solicitar, a qualquer tempo: confirmação de tratamento; acesso; correção; anonimização, bloqueio ou eliminação de dados desnecessários; portabilidade; informação sobre compartilhamentos; **revogação do consentimento**; e oposição a tratamento irregular. Escreva para [e-mail do encarregado]. Respondemos em até [15] dias. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).

## 10. Segurança

Usamos controle de acesso, conexão criptografada (HTTPS), armazenamento restrito de credenciais e registro de acessos. Nenhum sistema é totalmente imune, e comunicaremos incidentes relevantes conforme a LGPD.

## 11. Crianças e adolescentes

O serviço não é direcionado a menores de 18 anos. Pedidos de menores devem ser feitos com autorização de responsável legal.

## 12. Alterações

Podemos atualizar esta Política. Alterações relevantes serão avisadas no site. A data de "última atualização" no topo indica a versão vigente.

## 13. Contato

[Razão social] · [e-mail do encarregado] · [telefone] · [endereço]
