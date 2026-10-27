# Rádio do Vértice

Bot de voz do Vértice: entra na sala, toca o **áudio do YouTube** (link, playlist
ou busca pelo nome) e atende `!play`, `!pause`, `!resume`, `!playlist`, entre
outros comandos — em qualquer canal de texto em que ele possa escutar. Sem
argumento de sala, ele entra na sala de voz de quem chamou (`autorVoz` do evento).

É um projeto à parte do SDK (`../vertice-bot-sdk`): aqui mora o processo do bot,
com a fila, o player e os comandos. Do SDK vêm `Bot`, `Voice` e o transporte de
voz `werift`; nada do servidor é alterado. O SDK usado no build é o tarball
versionado em `vendor/`, então o repositório e a imagem Docker são autossuficientes.

## Requisitos

- **Node 22.18+** (testado no 24) — o bot roda os `.ts` direto, sem build.
- **ffmpeg** no `PATH` — é quem decodifica o áudio do YouTube.
- Um **servidor do Vértice** e um **bot** criado no painel (aba Bots). O painel
  precisa liberar:
  - canais de **texto** com `escutar` (e `falar`, se ele for responder lá);
  - as **salas de voz** em que ele pode entrar.

## Instalação

```bash
pnpm install
```

Dependências de runtime: `@openvertice/bot-sdk` (tarball em
`vendor/openvertice-bot-sdk-0.3.1.tgz`) e `youtubei.js`. O transporte de voz usa
`werift` + `opusscript`, ambos JavaScript/WASM: não há compilação nativa.

### Atualizar o SDK

Com o SDK local em `../vertice-bot-sdk`:

```bash
cd ../vertice-bot-sdk
npm pack --pack-destination ../vertice-bot/vendor

cd ../vertice-bot
# se a versão mudou, ajuste o caminho em package.json
pnpm install
```

O `prepack` do SDK gera o `dist/` antes de criar o tarball. Sempre que o SDK
mudar, gere um tarball novo e rode `pnpm install` para atualizar o lockfile.

> O `0.3.1` publicado no npm ainda é a versão antiga (transporte `wrtc` e API em
> português). O tarball de `vendor/` é gerado do fonte local com a API nova
> (`createWeriftTransport`, `Voice`, `Bot.channels`), por isso o bot não usa a
> versão do registro.

## Configuração

Copie `.env.example` para `.env` e preencha:

```ini
VERTICE_BOT_TOKEN=vtb_…            # painel → aba Bots (aparece uma vez)
VERTICE_URL=http://localhost:8080  # padrão se faltar
# VERTICE_CHANNEL=PATIO            # opcional: sala padrão (VERTICE_CANAL também é aceito)
# VERTICE_LANG=pt                  # opcional: pt, en (padrão) ou es
```

O `.env` é lido na partida (`src/env.ts`), com o leitor nativo do Node; variável
de ambiente ganha do arquivo.

## Rodando

```bash
npm start                 # = npm run radio = node ./src/radio.ts (TS direto)
npm run build             # opcional: gera dist/ (JS + .d.ts)
node dist/radio.js        # depois do build
```

## Docker

O `Dockerfile` monta uma imagem Node 24 com o `ffmpeg` e as dependências de
produção. O SDK entra pelo tarball de `vendor/`, então o build não depende de
`../vertice-bot-sdk` nem de rede para o pacote local. O `docker-compose.yml` sobe
o bot lendo o mesmo `.env`:

```bash
cp .env.example .env        # e preencha VERTICE_BOT_TOKEN
docker compose up -d --build
docker compose logs -f bot  # o bot não abre porta: o log é o painel
docker compose down
```

Não há etapa de build na imagem: o Node 24 roda os `.ts` direto, e o `dist/`
local fica de fora pelo `.dockerignore`. O `.env` também não entra na imagem —
ele é lido pelo compose (`env_file`).

**Rede.** Dentro do container, `localhost` é o próprio container, então o
compose aponta `VERTICE_URL` para `http://host.docker.internal:8080` (o
`extra_hosts` faz esse nome resolver até no Linux). Servidor em outro lugar:

```ini
VERTICE_URL_DOCKER=https://vertice.exemplo.com
```

Se o bot entrar na sala e **não sair som** (WebRTC do container para a máquina
anfitriã sem STUN/TURN alcançável), troque o serviço para `network_mode: host` —
aí o `VERTICE_URL` do `.env` (`http://localhost:8080`) volta a valer.

## Comandos

| Comando | O que faz |
|---|---|
| `!play <link>` | toca o vídeo; um link de playlist toca a playlist inteira; `watch?v=…&list=…` toca só o vídeo |
| `!play <termo>` | **busca** e toca o primeiro resultado (ao vivo fica de fora) |
| `!play <link\|termo> <sala>` | força a sala de voz |
| `!pause` | pausa (a track continua no ar, em silêncio) |
| `!resume` | volta de onde parou |
| `!playlist` / `!queue` | mostra a sala, o que está tocando e as próximas 15 |
| `!next` / `!skip` | pula para a próxima faixa |
| `!shuffle` | embaralha a fila |
| `!loop [off\|track\|queue]` | define a repetição: desligada, faixa atual ou fila inteira |
| `!preview` | mostra a próxima faixa |
| `!enter [sala]` | entra na voz sem tocar nada (sem argumento, na sala de quem chamou) |
| `!stop` | para a reprodução e limpa a fila (continua na sala de voz) |
| `!leave` | sai da voz e limpa a fila |
| `!help` | lista os comandos disponíveis |

### Botões no card do bot

No palco de voz, o card do bot mostra seis botões que executam as mesmas ações
dos comandos de texto:

| Botão | Ação |
|---|---|
| Pausar / Retomar | alterna conforme o estado (`radio.toggle`) |
| Próxima | `!next` |
| Embaralhar | `!shuffle` |
| Repetir | cicla `off → track → queue` e mostra o modo atual |
| Parar | `!stop` (para e limpa a fila, continua na sala) |
| Sair | `!leave` |

O rótulo de pausa/retomar e o de repetição são atualizados na hora
(`bot.buttons([...])`), sem reconectar. Os cliques chegam em
`interaction.created` e respondem no canal de texto do card.

- **A sala de quem chamou manda**: o evento da mensagem traz `autorVoz` — a sala
  de voz em que o autor estava ao escrever — e o bot entra nela sem precisar de
  argumento. Vale para `!play` e `!enter`; `!play <link> OUTRA` ainda força
  outra sala.

- **Todos os canais** (`*` no painel): além da sala do autor, a do canal de texto
  de mesmo código (ou nome) e a pedida no comando entram mesmo que a sala tenha
  nascido **depois** da conexão — a lista da descoberta é uma foto do momento,
  e o servidor é quem decide se a entrada vale.

- **Prefixo** é o do canal, no painel (`!`, `?`, `/`…). Com `/` lá, o mesmo
  comando vira `/play` e aparece no autocompletar do compositor — o bot anuncia
  os comandos no `identify`.
- **`@bot`** funciona em qualquer canal, inclusive nos que têm prefixo:
  `@maiconbot play legião urbana`. É o jeito de chamar o bot numa sala que não é
  de comandos.

## Onde ele toca

`message.created` e `mention` trazem **`autorVoz`**: a sala de voz em que quem
escreveu estava naquele instante (`null` = fora da voz). É um retrato do evento,
não presença ao vivo — da voz o gateway só entrega os eventos da sala em que o
próprio bot está. Com isso, `!play` escrito de dentro de uma chamada entra
direto na sala de quem pediu. A ordem completa (`src/rooms.ts` + `src/radio.ts`):

1. a sala pedida no comando (`!play … patio`);
2. a sala de voz em que **quem chamou** estava (`message.autorVoz`) — se ela
   estiver liberada para o bot;
3. a sala em que o bot já está;
4. `VERTICE_CHANNEL` (ou o legado `VERTICE_CANAL`);
5. a sala de voz com **mesmo código ou nome** do canal de texto de origem
   (`!play` em `#musica` → `MUSICA`);
6. **entra nas salas liberadas até achar uma com gente** (salas só com bots não
   contam) — para quando ninguém que pediu está na voz;
7. a única sala liberada;
8. se nada disso decidir, responde ensinando:
   `não sei em qual sala tocar: diga no comando (ex.: !play <link> PATIO)`.

Trocar de sala limpa a fila — inclusive quando o passo 2 arrasta o bot para a
sala de quem chamou. No passo 6 o bot entra e sai de salas vazias até achar
alguém (leva ~1 s): quem estiver lá vê o bot entrar/sair uma vez.

**Sala listada mas recusada.** O painel lista as salas de voz do bot, mas quem
autoriza a entrada é o servidor: numa sala privada (ou com liberação mudada
depois do `identify`) o `voice.join` é recusado com `O bot não tem acesso a esta
sala`. Quando a escolha é automática, o bot tenta a próxima da lista e diz na
resposta qual recusou (`… em PATIO (SALA2 não aceitou o bot)`) — a recusada fica
de fora até ele reconectar. Numa sala **pedida** (`!play <link> SALA2`) não há
troca: ele responde o erro, porque trocar de sala por conta própria seria pior.
Na partida, o log mostra `voice rooms unlocked: …` (ou `salas de voz liberadas:
…` com `VERTICE_LANG=pt`) — é o que separa "faltou liberar no painel" de "o
servidor recusou".

## Como o áudio sai

```
link/termo  →  youtubei.js  →  bytes do CDN  →  ffmpeg  →  PCM 48 kHz mono  →  fonte do werift
```

- `youtubei.js` resolve o link/busca e entrega uma URL de áudio do CDN. O cliente
  usado é o **`VISIONOS`** (`src/youtube.ts`): com `WEB` os formatos vêm sem URL
  (PO token) e com `IOS`/`ANDROID_VR` o CDN só serve os primeiros ~2 MB.
- O download vai em **blocos de 1 MB com `Range`** (o CDN recusa `Range` aberto e
  blocos de 10 MB), e a pressão do `stdin` do ffmpeg freia o download quando
  ninguém está consumindo o PCM.
- O ffmpeg entrega **PCM s16le, 48 kHz, mono**, que é o que a fonte do `werift`
  aceita: blocos de **480 amostras (10 ms)**.
- O `Player` (`src/player.ts`) manda um bloco a cada 10 ms **pelo relógio** (o
  `setInterval` atrasa ~0,7%), com teto de quadros por tique para um travamento
  não virar rajada. Pausado, ele manda silêncio — a track nunca "morre".
- A track publicada sai da **mesma fonte** que o player alimenta
  (`track: source.createTrack()`); sem isso o bot publicaria silêncio.

## Testes

```bash
npm test          # node --test src/*.test.ts (fonte e YouTube falsos, sem rede)
npm run typecheck # tsc --noEmit
npm run build     # gera dist/ (JS + .d.ts)
```

Os testes cobrem a leitura dos comandos (`commands.test.ts`), a escolha da sala
(`rooms.test.ts`), o player com uma fonte de mentira (`player.test.ts`) e a
leitura de links (`youtube.test.ts`). Nada ali abre socket nem chama o YouTube.

## Estrutura

```
src/
  radio.ts      comandos, sala, ligação com Bot/Voice e encerramento
  player.ts     fila, pausa/resume, loop e o relógio de 10 ms
  youtube.ts    youtubei.js + ffmpeg (busca, playlist e PCM)
  rooms.ts      escolha da sala de voz (funções puras)
  commands.ts   leitura do comando (`!`, `/`, `@bot`, link × termo × sala)
  env.ts        `.env` com o leitor nativo do Node
  i18n.ts       tradução (pt/en/es)
  locales/      dicionários de pt, en e es
vendor/
  openvertice-bot-sdk-0.3.1.tgz  SDK empacotado para instalação e Docker
```

## Limites e armadilhas

- **1 `identify` por minuto por bot** no servidor: reiniciar o bot logo em seguida
  dá `Muitas partidas seguidas; espere um minuto.`
- **Playlist**: o bot pega a primeira página (**50 faixas**).
- **Busca**: pega o primeiro vídeo que não seja ao vivo. Se não for o que a
  pessoa queria, é só ser mais específico ou mandar o link.
- **`!play` troca de sala** quando a sala escolhida é diferente — inclusive
  quando ela vem do `autorVoz` (a sala de quem chamou); nesse caso a fila é
  limpa (não mistura áudio em salas diferentes).
- **`autorVoz` é um retrato**: vale a sala em que a pessoa estava *no instante
  da mensagem*. Se ela sair da voz logo depois (ou a sala não estiver liberada
  para o bot), a escolha cai para as pistas seguintes.
- O áudio depende do CDN do YouTube: vídeo privado, bloqueado por região ou
  removido cai em `não consegui tocar "…"` e a fila segue para a próxima.
- O SDK é instalado do tarball de `vendor/`; se `../vertice-bot-sdk` mudar, gere
  um tarball novo (veja **Atualizar o SDK**) antes de reinstalar.

## Problemas comuns

As mensagens abaixo aparecem em português com `VERTICE_LANG=pt`; o padrão é
inglês.

| Sintoma | Causa provável |
|---|---|
| `Falta VERTICE_BOT_TOKEN` | `.env` ausente ou sem o token (painel → aba Bots) |
| `não consegui conectar: Token de bot inválido ou revogado.` | token girado/revogado no painel |
| `não consegui entrar em SALA2: O bot não tem acesso a esta sala.` (ou `O bot não pode entrar em X.`) | sala listada no painel mas privada, ou liberação antiga: o bot já tenta outra nas escolhas automáticas; para usar SALA2, ajuste o acesso em "canais de voz" e reinicie o bot |
| `não consegui entrar em nenhuma sala (…)` | nenhuma sala liberada aceitou o bot — confira "canais de voz" no painel e a linha `salas de voz liberadas:` do log |
| `não consegui entrar: A voz não está ligada neste servidor.` | servidor sem o módulo de voz |
| `nada encontrado para "…": nenhum resultado` | busca sem resultado (ou termo muito estranho) |
| `o YouTube recusou o áudio (HTTP 403)` | URL do CDN expirada/bloqueada; tentar de novo |
| Bot entra na sala e não se ouve nada | `ffmpeg` fora do `PATH` ou a track publicada não é a da fonte usada |
