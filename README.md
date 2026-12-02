# ARASAKA HOLO

Chat em **salas abertas a quem chegar**, com o tema Arasaka. Tem:
- salas públicas na lista e salas com senha;
- mensagens privadas;
- **calls de voz** e **compartilhamento de tela**.

Entra **só quem recebe convite** de alguém que já tem conta. A conta é **nick e senha**, e funciona em qualquer aparelho.

Funciona em dois lugares, com a mesma tela:

| Onde | Como |
|---|---|
| **No navegador** | `https://piphin.online/`, no PC ou no celular |
| **Na Arasaka Central** | Explorar › **Arasaka Holo**. O site também tem o botão para baixar a Central |

> **O app antigo (1.x, em Python) foi descontinuado.** Desde a versão 2.5.1 o servidor recusa o login dele, e os
> instaladores (`install.bat`, `install.ps1`, `install.sh`) saíram deste repositório. Quem ainda tem o app antigo vê a
> mensagem "O Holo antigo foi desativado" e pode desinstalá-lo (apagar a pasta onde ele foi instalado).
> **Para manter o nick:** peça um convite, abra o site ou o módulo e, em CRIAR CONTA, use **"Tenho o Holo antigo ou um
> backup da chave"** (na Central, o botão "Criar a conta com o meu nick do Holo antigo" já acha a chave do PC).

## Como funciona

- **Convites:** em Configurações › Convites, qualquer pessoa com conta gera um código ou um link (`…/#convite=CÓDIGO`).
  - Cada convite vale para **uma pessoa** e por **7 dias**. Dá para ter até 5 abertos ao mesmo tempo, e quem convida aparece no painel.
- **Conta:** nick de 2 a 24 letras ou números (pode usar `.`, `_` e `-`) e senha de pelo menos 8 caracteres. "Kuroi" e "kuroi" contam como o mesmo nick.
  - **A senha nunca sai do aparelho.** Dela saem duas chaves (Argon2id): uma prova ao servidor que é você (ele guarda só um hash dela), e a outra abre a sua chave de conversa (Ed25519), que fica no servidor **cifrada**.
  - Por isso você entra de qualquer aparelho, e o servidor continua sem ler nada. Se esquecer a senha, ninguém recupera, nem o administrador.
  - "Lembrar neste aparelho" guarda a chave no navegador (ou no módulo) para entrar direto.
- **E-mail:** pedido no cadastro e confirmado com um código.
  - Em **"Esqueci a senha"**, chega um código no e-mail e você cria uma senha nova.
  - Como a senha protegia a chave de conversa, a conta ganha uma **chave nova**. O nick, as salas e os contatos continuam, mas as mensagens privadas antigas guardadas cifradas deixam de abrir.
  - Os contatos veem o aviso de que você recuperou a conta.
- **Verificação em duas etapas:** em Configurações › Segurança.
  - Leia o QR code com um app autenticador (Google Authenticator, Microsoft Authenticator, Authy, 2FAS...).
  - Daí em diante, o login pede o código de 6 dígitos. A recuperação por e-mail também pede.
  - Você ganha 10 códigos reserva, para quando perder o celular.
- **Administradores:** os nicks definidos na configuração do servidor, mais quem eles promoverem. O item **Administração** da barra lateral tem:
  - **Contas:** quem convidou quem, último acesso, desativar (a pessoa cai na hora), tornar administrador e apagar a conta (libera o nick).
  - **Convites:** todos os convites, com cancelar.
  - **Salas públicas:** tirar da lista e apagar o histórico.
  - **Aviso para todos:** uma mensagem que aparece para quem estiver online e para quem entrar.

  Ninguém lê as mensagens, nem o administrador.
- **Dono da sala:** quem cria a sala é o dono e escolhe o **histórico**:
  - sem histórico: só vê as mensagens quem está na sala na hora;
  - guardar 1, 7 ou 30 dias;
  - guardar sempre (as últimas 1000 mensagens).

  O dono pode mudar o histórico depois, apagar o histórico guardado, tirar ou banir pessoas da sala e colocar ou tirar a sala da lista. Os administradores podem o mesmo em qualquer sala.
- **Salas públicas:** aparecem na lista com o número de pessoas, o assunto e o dono.
- **Salas com senha:** não aparecem na lista. Só quem souber o nome e a senha encontra e lê. Use o botão GERAR para ter uma senha forte.
- **Mensagens privadas:** só os dois leem. Se a pessoa estiver offline, a mensagem fica guardada (cifrada) e chega quando ela entrar.
- **Calls e tela:** CALL na sala (até 6 pessoas) ou LIGAR na privada.
  - Volume de 0 a 200% por pessoa, lembrado nas próximas calls.
  - Microfone com cancelamento de eco do próprio navegador.
  - Tela em três qualidades.
  - **Quem pode ligar** fica nas Configurações. O padrão é quem está nas suas salas ou já falou com você no privado.
- **Autodestruição:** 30 s, 5 min ou 1 h. A mensagem some da tela e também do histórico do servidor.
- **Responder, reagir, editar e apagar:** passe o mouse na mensagem (no celular, os botões ficam ao lado). Reações: 👍 ❤️ 😂 😮 😢 🔥 👀 🎉. Só quem escreveu edita ou apaga (vale para todos). `↑` com o campo vazio edita a sua última mensagem.
- **Imagens e arquivos:** botão 📎, colar (`Ctrl+V`) ou arrastar para a conversa. Até 4 MB, cifrados no aparelho com uma chave nova que vai dentro da mensagem: o servidor guarda só os bytes cifrados, por 30 dias (ou até a mensagem se autodestruir).
- **Digitando…:** aparece para os outros enquanto você escreve (dá para desligar em Configurações › Avisos).
- **Menções:** escreva `@` e escolha a pessoa. Quem é mencionado vê a mensagem destacada, um `@` na lista de salas e um aviso.
- **Status:** clique na bolinha ao lado do seu avatar: online, ausente ou não perturbe (sem som e sem notificação), mais um recado curto. Depois de 10 min sem mexer, fica "ausente" sozinho.
- **Busca:** 🔍 no topo ou `Ctrl+F`. Procura nas mensagens que estão no aparelho (o servidor não consegue ler, então não busca por você).
- **Fixar mensagens:** 📌 na mensagem (quem pode escrever em canal de avisos). As fixadas ficam no 📌 do topo do canal.
- **Tópicos:** 🧵 na mensagem abre uma conversa paralela; no canal aparece só "💬 N respostas".
- **Enquetes:** 📊 (ou no menu do 😀). Uma ou várias escolhas, com o resultado na hora.
- **Mensagem de voz:** 🎤 grava até 2 min; vai cifrada como os arquivos.
- **Lida:** na privada, "entregue" vira "lida" (dá para desligar em Configurações › Privacidade).
- **Silenciar sala:** ⚙ da sala › Silenciar (sem som e sem notificação; menção a você continua avisando).
- **Link de convite:** ⚙ da sala › COPIAR LINK DE CONVITE. Se a sala tem senha, o link leva a senha.
- **Moderação com tempo:** no perfil de alguém na sala: SILENCIAR (10 min a 7 dias) e banir por 1 h, 1 dia, 7 dias ou para sempre.
- **Supressor de ruído forte (2.8.1):** o microfone passa por um filtro de graves, pelo RNNoise (IA que separa a voz de ventilador, chiado e teclado) e por uma "porteira" que deixa silêncio entre as falas. Roda no aparelho de quem fala. Em Configurações › Avisos e calls: forte / leve (do navegador) / desligado, e TESTAR MEU MICROFONE (grava 5 s e toca sem e com o supressor).
- **Calls:** destaque de quem está falando, câmera, supressão de ruído/eco/ganho e "apertar para falar" (tecla à escolha) em Configurações › Avisos e calls.
- **Aparelhos:** Configurações › Aparelhos mostra onde a conta entrou e desconecta um aparelho (ele esquece a chave).
- **Cópia das privadas entre aparelhos:** Configurações › Privacidade. Fica no servidor cifrada com a chave da conta.
- **Bloquear:** no perfil da pessoa. Não chegam privadas, calls nem pedidos dela; nas salas, as mensagens dela ficam escondidas.
- **Temas:** Configurações › Aparência (Arasaka, Militech, Netrunner, alto contraste).
- **Emojis da sala:** ⚙ da sala › Emojis (dono). Use `:nome:` ou o 😀. Nome e imagem vão cifrados com a chave da sala.
- **GIFs:** a chave do GIPHY pode ser colada em Administração › GIFs (sem mexer em arquivo).
- **Sigilo futuro nas privadas:** cada conta tem uma chave que troca toda semana (as 3 últimas valem). Quem roubar a chave da conta depois não lê as privadas antigas. O topo da privada mostra 🔒 sigilo futuro. (Nas salas não dá: a chave vem do nome e da senha da sala.)
- **Verificar contato:** na privada, "verificar" mostra um QR code e os números das duas chaves. Lido com a câmera do celular da outra pessoa, o Holo dela confere sozinho e marca ✔.
- **Trava com PIN:** Configurações › Privacidade. A chave guardada fica cifrada com o PIN; 10 erros apagam a chave do aparelho. Digital/Windows Hello onde o aparelho deixa (precisa da extensão PRF).
- **App instalável:** ícones, abre sem internet (a tela fica guardada; mensagens nunca), atalhos "Nova mensagem privada" e "Salas públicas".
- **Celular:** arrastar a mensagem para a direita responde; toques maiores; o teclado não cobre o campo.
- **Cargos:** fixar, mandar arquivos/áudios, criar enquetes e ignorar o modo lento viraram permissões de cargo. A sala pode restringir arquivos e enquetes a quem tem o cargo.
- **Modo lento:** por canal (5 s a 15 min). Reações, votos e edições não contam.
- **Denunciar:** ⚑ na mensagem. A moderação da sala é avisada e vê em ⚙ › Denúncias (cópia cifrada com a chave da sala).
- **Eventos:** 📅 no menu do 😀: data, hora, quem vai, e lembrete 15 min antes (com o Holo aberto).
- **Pastas de salas:** ⚙ da sala › Pasta (só no aparelho).
- **Prévia de links:** na Central, o próprio PC de quem envia busca título e imagem; o servidor não vê o link.
- **Rascunho por conversa, formatação** (`**negrito**`, `*itálico*`, `~~riscado~~`, `` `código` ``, ```` ```bloco``` ````, `||spoiler||`) **e galeria** (setas entre as imagens da conversa).
- **Aviso no celular/PC com o Holo fechado:** em Configurações › Avisos (só no site). Chega "mensagem privada nova", sem o texto. No iPhone, adicione o site à Tela de Início primeiro.
- **PÂNICO** (`Ctrl+Shift+X`): sai da call e de todas as salas e apaga as conversas e as salas salvas no aparelho.
- **Atalhos:**
  - `Ctrl+J` sala;
  - `Ctrl+D` mensagem privada;
  - `Ctrl+M` liga e desliga o microfone na call;
  - `Enter` envia e `Shift+Enter` quebra a linha.
- **Link direto para uma sala:** `https://piphin.online/#sala=Nome`.

### O que é protegido

| | |
|---|---|
| **Mensagens** | Cifradas no seu aparelho antes de sair (libsodium). Nas salas, a chave vem do nome e da senha: o servidor recebe só um hash como id da sala. Nas privadas, só o destinatário abre |
| **Histórico** | Nas salas com histórico, o servidor guarda as mensagens pelo tempo que o dono escolheu. Também guarda as privadas de quem está offline por até 7 dias. Tudo **cifrado**: ele não consegue ler |
| **Senha** | Não sai do aparelho. Com as duas etapas ligadas, também é preciso o código do app. Tentativas de senha e de convite têm limite (10 por nick e 40 por endereço a cada 15 min), e perguntar o "sal" de um nick não revela se ele tem conta |
| **Quem mandou** | Toda mensagem é assinada. O HOLO confere se a chave que assinou é a registrada para aquele nick. Se não for, a mensagem aparece como **NICK FALSO** |
| **Calls e tela** | Vão direto entre os participantes (WebRTC, DTLS-SRTP). O combinado da conexão viaja dentro das mensagens cifradas, então o servidor não entra no meio |
| **Sem rastreio** | Sem conta, sem e-mail, sem telemetria e sem prévias automáticas de links. O servidor não grava IP |

### Limites

- **Salas públicas e sem senha** são para conversa aberta: quem souber o nome entra e lê. O nome e o assunto das salas públicas aparecem na lista. Para algo reservado, use uma sala com senha ou uma privada.
- **O servidor vê:** quem está online, em quais salas (pelo id), para quem vai cada mensagem privada, e o tamanho e a hora das mensagens.
- **IP nas calls:** como em qualquer call direta, quem está nela vê o seu IP. Para esconder, ligue "Esconder meu IP" nas Configurações, o que exige um servidor TURN, ou use VPN.
- **Senha fraca:** quem rouba os dados do servidor pode tentar adivinhar senhas fracas offline (Argon2id deixa isso lento, mas não impossível). Use uma senha boa.
- **"Lembrar neste aparelho":** quem tiver acesso ao seu navegador entra na sua conta. Em aparelho dos outros, desmarque.
- **Sem forward secrecy:** quem roubar sua chave e tiver gravado o tráfego antigo consegue ler as mensagens privadas antigas.
- **Auditoria:** a criptografia é a da libsodium, que é auditada. O protocolo do HOLO não passou por auditoria independente.

## Servidor

O servidor (PHP, que também entrega o site) é mantido num repositório **privado**. Este repositório tem o que as
pessoas usam: a tela do chat (`web/`, a mesma no site e na Central) e o módulo da Arasaka Central.

## Desenvolvimento

```bash
node scripts/dev-module.js       # a tela no modo "módulo da Central" (http://127.0.0.1:5188/), ligada a um servidor HOLO 2
node scripts/build.js            # dist/piphin-module-holo-X.zip
node tests/compat_js.js          # o backup da chave do app antigo ainda abre (tests/fixtures/compat_py.json)
node tests/denoise_test.js       # supressor de ruído: fala + ventilador (no Windows, a fala é gerada pela voz do sistema)
# no repositório do servidor: tests/server_test.js (servidor), tests/call_test.js (calls) e tests/ui_test.js (a tela, num navegador de verdade)
```

**Versão:**
- Mude `VERSION` em `web/js/app.js` e crie a tag `vX.Y.Z`. O GitHub monta o módulo e publica o Release, e a Central oferece a atualização sozinha.
- **Atualização obrigatória:** o servidor tem `MIN_CLIENT` (versão mínima do app). Quando ela sobe, quem está abaixo vê por 10 min o aviso "atualize" (configurável em `aviso_atualizacao`) e depois a tela "ATUALIZAÇÃO OBRIGATÓRIA", sem conectar: no site, o botão recarrega a página; na Central, a pessoa atualiza o Holo em **Apps**. A cada versão nova, suba `MIN_CLIENT` para ela no servidor.
- **Ordem:** primeiro a tag deste repositório (o Release do módulo precisa existir), depois a hospedagem. Senão, quem usa a Central fica sem versão para a qual atualizar.

## Estrutura

| Caminho | O quê |
|---|---|
| `web/` | A tela, a mesma no site e no módulo. `js/app.js` (interface), `js/crypto.js` (criptografia, no mesmo formato do app antigo), `js/blake2b.js`, `js/net.js` (conexão), `js/calls.js` (WebRTC), `js/avatars.js`, `vendor/sodium.js` (libsodium.js 0.8.4, gerado por `scripts/vendor-sodium.js`) |
| `module/` | Módulo da Arasaka Central: `module.json` e `backend.js`, que leva as requisições, lê a chave do app antigo e escolhe a tela |
| `tests/` | Compatibilidade com o que o app antigo cifrou (sala, privada, backup da chave), guardado em `tests/fixtures/` |

---

Arasaka é marca da CD PROJEKT RED, e a fonte cedge1 usa a licença FontStruct Non-Commercial. A libsodium.js usa a
licença ISC. O supressor de ruído usa o RNNoise (BSD) compilado pelo @jitsi/rnnoise-wasm (Apache 2.0): veja `web/vendor/rnnoise-LICENSE.txt`. Este é um projeto pessoal de fã, sem fins comerciais.
