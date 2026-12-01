# Vértice Radio

Vértice voice bot: joins the room, plays **YouTube audio** (link, playlist, or
search by name) and handles `!play`, `!pause`, `!resume`, `!playlist`, and other
commands — in any text channel it can listen to. Without a room argument, it
joins the voice room the caller is in (`autorVoz` from the event).

It is a project of its own, separate from the SDK (`../vertice-bot-sdk`): the bot
process lives here, with the queue, the player and the commands. `Bot`, `Voice`
and the `werift` voice transport come from the SDK; nothing on the server is
changed. The SDK is installed from the registry
(`@openvertice/bot-sdk@^0.4.4`), like the other dependencies.

## Requirements

- **Node 22.18+** (tested on 24) — the bot runs the `.ts` files directly, with no
  build step.
- **ffmpeg** on the `PATH` — it decodes the YouTube audio (and the video, when
  the card button is on).
- A **Vértice server** and a **bot** created in the panel (Bots tab). The panel
  must grant:
  - **text** channels with `escutar` ("listen"), and `falar` ("speak") if it
    should reply there;
  - the **voice rooms** it may join.

## Installation

```bash
pnpm install
```

Runtime dependencies: `@openvertice/bot-sdk@^0.4.4` (registry) and
`youtubei.js`. The voice transport uses `werift` + `opusscript`, both
JavaScript/WASM: there is no native compilation.

### Updating the SDK

The SDK is a regular registry dependency. To bump the version:

```bash
pnpm add @openvertice/bot-sdk@latest
pnpm install
```

`pnpm-workspace.yaml` exempts the versions listed in `minimumReleaseAgeExclude`
from pnpm's minimum release age policy; when adopting a new version, add it to
that list.

To test a local SDK (`../vertice-bot-sdk`) before publishing, pack the tarball
and install straight from it:

```bash
cd ../vertice-bot-sdk
npm pack --pack-destination ../vertice-bot/vendor

cd ../vertice-bot
pnpm add ./vendor/openvertice-bot-sdk-<version>.tgz
```

The SDK's `prepack` generates `dist/` before creating the tarball. When you
finish testing, go back to the registry version so `pnpm-lock.yaml` does not
point at a local file.

> `vendor/` only holds test tarballs. The `openvertice-bot-sdk-0.3.1.tgz` there
> is historical (`wrtc` transport and Portuguese API) and is not used by the
> current `package.json`.

## Configuration

Copy `.env.example` to `.env` and fill it in:

```ini
VERTICE_BOT_TOKEN=vtb_…            # panel → Bots tab (shown once)
VERTICE_URL=http://localhost:8080  # default when missing
# VERTICE_CHANNEL=PATIO            # optional: default room (VERTICE_CANAL is also accepted)
# VERTICE_LANG=pt                  # optional: pt, en (default) or es
# VERTICE_VIDEO_WIDTH=1280         # optional: published picture (default 1280x720 @ 30 fps)
# VERTICE_VIDEO_HEIGHT=720
# VERTICE_VIDEO_FPS=30
# VERTICE_VIDEO_BITRATE=3000       # optional: VP8 target bitrate, kbit/s
# VERTICE_VIDEO_CPU_USED=12        # optional: libvpx speed 0-16 (higher = lighter)
# VERTICE_VIDEO_THREADS=2          # optional: ffmpeg/libvpx threads (default: up to 4)
# VERTICE_VIDEO_ONLY_WITH_VIEWERS=1 # optional: encode only while a non-bot peer is in the room
```

For a sharper picture, 1080p at 30 fps costs about twice the CPU and ~5 Mbit/s:

```ini
VERTICE_VIDEO_WIDTH=1920
VERTICE_VIDEO_HEIGHT=1080
VERTICE_VIDEO_FPS=30
VERTICE_VIDEO_BITRATE=5000
```

On a 2 OCPU VM, 720p is the safe default; `!video 480` (or 854×480 at 24 fps,
~1 Mbit/s) is lighter still. The encoder only runs while there is at least one
non-bot peer in the room (`VERTICE_VIDEO_ONLY_WITH_VIEWERS`, on by default), so
an empty room costs no CPU.

Optional end card (shown when the queue ends):

```ini
# VERTICE_VIDEO_END_IMAGE=./assets/stream-ended.pt.png
# VERTICE_VIDEO_END_TEXT=Transmissão finalizada
# VERTICE_VIDEO_END_SUBTITLE=A fila terminou
```

`.env` is read at startup (`src/env.ts`) with Node's native reader; an
environment variable wins over the file.

## Running

```bash
npm start                 # = npm run radio = node ./src/radio.ts (TS directly)
npm run build             # optional: generates dist/ (JS + .d.ts)
node dist/radio.js        # after the build
```

## Docker

The `Dockerfile` builds a Node 24 image with `ffmpeg` and the production
dependencies installed from the registry through `pnpm-lock.yaml` (SDK
included). The build does not depend on `../vertice-bot-sdk`.
`docker-compose.yml` starts the bot reading the same `.env`:

```bash
cp .env.example .env        # and fill in VERTICE_BOT_TOKEN
docker compose up -d --build
docker compose logs -f bot  # the bot opens no port: the log is the dashboard
docker compose down
```

There is no build stage in the image: Node 24 runs the `.ts` files directly, and
the local `dist/` is left out by `.dockerignore`. `.env` is not baked into the
image either — compose reads it (`env_file`).

**Network.** Inside the container, `localhost` is the container itself, so
compose points `VERTICE_URL` at `http://host.docker.internal:8080` (`extra_hosts`
makes that name resolve on Linux too). Server somewhere else:

```ini
VERTICE_URL_DOCKER=https://vertice.example.com
```

If the bot joins the room and **no sound comes out** (WebRTC from the container
to the host machine without a reachable STUN/TURN), switch the service to
`network_mode: host` — then the `.env` `VERTICE_URL` (`http://localhost:8080`)
applies again.

### Published image (GHCR)

The `Build and publish image` workflow (`.github/workflows/docker-image.yml`)
builds `linux/amd64` and `linux/arm64` and pushes them to
`ghcr.io/team-vertice/vertice-bot`. It runs on pushes to `main` and `feature/**`,
on `v*` tags, and by manual dispatch, using the workflow `GITHUB_TOKEN` — no
extra secret is needed. Tags: `latest` (default branch), the branch name,
`1.2.3`/`1.2` (from `v1.2.3`), and `sha-<commit>`.

The package is private by default. On the server, log in with a token that has
`read:packages` and pull the image:

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
docker pull ghcr.io/team-vertice/vertice-bot:latest
docker tag ghcr.io/team-vertice/vertice-bot:latest vertice-bot:latest
docker compose -f docker-compose.oci.yml up -d --no-build
```

Use `:1.2.3` (or a `sha-…` tag) to pin a version. `build.sh` still works for an
offline `.tar` import into Portainer.

## Deploy on Oracle Cloud (OCI)

For a production VM, use `docker-compose.oci.yml` with **host networking** — the
bot is a WebRTC peer, so UDP must reach the VM directly. The step-by-step is in
[`deploy/oci/README.md`](deploy/oci/README.md): VM shape, Docker install, OCI
Security List and `iptables`, update/autostart, and the **STUN/TURN**
requirement (on OCI the VM only sees its private IP, so the Vértice server must
hand the bot a public STUN/TURN).

```bash
cp .env.example .env        # VERTICE_BOT_TOKEN + VERTICE_URL
docker compose -f docker-compose.oci.yml up -d --build
docker compose -f docker-compose.oci.yml logs -f bot
```

## Commands

| Command | What it does |
|---|---|
| `!play <link>` | plays the video; a playlist link plays the whole playlist; `watch?v=…&list=…` plays only the video |
| `!play <term>` | **searches** and plays the first result (live ones are skipped) |
| `!play <link\|term> <room>` | forces the voice room |
| `!pause` | pauses (the track stays on air, in silence) |
| `!resume` | resumes from where it stopped |
| `!playlist` / `!queue` | shows the room, what is playing, and the next 15 |
| `!next` / `!skip` | skips to the next track |
| `!shuffle` | shuffles the queue |
| `!loop [off\|track\|queue]` | sets the repeat mode: off, current track, or whole queue |
| `!preview` | shows the next track |
| `!video [480\|720\|1080]` | turns the YouTube video on/off; with a size, changes the picture and re-seeks at the current time |
| `!enter [room]` | joins voice without playing anything (no argument: the caller's room) |
| `!stop` | stops playback and clears the queue (stays in the voice room) |
| `!leave` | leaves voice and clears the queue |
| `!help` | lists the available commands |

Out-of-band notices go to the text channel of the last command (or card click):
`now playing: …` when a track starts, `could not play …` when a track fails,
and `the queue ended` when the last track finishes.

### Bot card buttons

On the voice stage, the bot card shows seven buttons that run the same actions as
the text commands:

| Button | Action |
|---|---|
| Pause / Resume | toggles according to the state (`radio.toggle`) |
| Next | `!next` |
| Shuffle | `!shuffle` |
| Video | turns the picture on/off (`radio.video`), starting at the current time |
| Repeat | cycles `off → track → queue` and shows the current mode |
| Stop | `!stop` (stops and clears the queue, stays in the room) |
| Leave | `!leave` |

The pause/resume, video and repeat labels update on the fly
(`bot.buttons([...])`) without reconnecting. Clicks arrive in
`interaction.created` and are answered in the card's text channel.

The card also carries a **text item** — e.g. *Video quality: 720p* — whose
popup has the **480p**, **720p** and **1080p** buttons. Picking a size while the
video is on re-seeks the encoder at the current second, so the picture does not
restart from zero; the text updates to the chosen size.

**Video.** When it is on, the bot publishes a second stream on the `video[0]`
m-line — the same one the clients use for screen sharing — with the YouTube
video of the current track. The picture follows the player clock: turning it on
in the middle of a song starts at that second, pause freezes it, and the next
track restarts it from zero. `ffmpeg` seeks through a loopback `Range` proxy,
encodes VP8 in real time with `libvpx` and the frames go straight into the
werift track, so 720p at 30 fps is light and 1080p is viable on a bigger host.
Size, rate and bitrate come from `VERTICE_VIDEO_WIDTH`, `VERTICE_VIDEO_HEIGHT`,
`VERTICE_VIDEO_FPS` and `VERTICE_VIDEO_BITRATE` (default 1280×720 at 30 fps,
3000 kbit/s); the 480p/720p/1080p presets on the card (or `!video 1080`)
override the size at runtime. Encoder tuning comes from
`VERTICE_VIDEO_CPU_USED` (libvpx 0–16, higher = lighter) and
`VERTICE_VIDEO_THREADS`. The encoder only runs while there is a non-bot peer in
the room; set `VERTICE_VIDEO_ONLY_WITH_VIEWERS=0` to encode even when alone.
When the queue ends, the picture switches to the **broadcast ended**
card (`assets/stream-ended.<lang>.png`, in the bot language) and re-sends it
every few seconds so late joiners see it. To use your own image, point
`VERTICE_VIDEO_END_IMAGE` at a local PNG/JPG. To replace only the text, set
`VERTICE_VIDEO_END_TEXT` and/or `VERTICE_VIDEO_END_SUBTITLE` (drawn over the
card with a fontconfig font; the Docker image installs DejaVu, and an image
without a font falls back to the baked-in text). The mesh sends the video once
per peer.

- **The caller's room wins**: the message event carries `autorVoz` — the voice
  room the author was in when writing — and the bot joins it without needing an
  argument. Applies to `!play` and `!enter`; `!play <link> OTHER` still forces
  another room.

- **All channels** (`*` in the panel): besides the author's room, the room of
  the text channel with the same code (or name) and the room requested in the
  command count even if the room was created **after** the connection — the
  discovery list is a snapshot of the moment, and the server decides whether the
  join is valid.

- **The prefix** is the channel's, set in the panel (`!`, `?`, `/`…). With `/`
  there, the same command becomes `/play` and shows up in the composer
  autocomplete — the bot announces the commands on `identify`.
- **`@bot`** works in any channel, including prefixed ones:
  `@maiconbot play legião urbana`. It is the way to call the bot in a room that
  is not a command channel.

## Where it plays

`message.created` and `mention` carry **`autorVoz`**: the voice room the writer
was in at that instant (`null` = not in voice). It is a snapshot of the event,
not live presence — for voice, the gateway only delivers events for the room the
bot itself is in. With that, `!play` written from inside a call goes straight to
the requester's room. The full order (`src/rooms.ts` + `src/radio.ts`):

1. the room requested in the command (`!play … patio`);
2. the voice room **the caller** was in (`message.autorVoz`) — if it is unlocked
   for the bot;
3. the room the bot is already in;
4. `VERTICE_CHANNEL` (or the legacy `VERTICE_CANAL`);
5. the voice room with the **same code or name** as the source text channel
   (`!play` in `#musica` → `MUSICA`);
6. **joins the unlocked rooms until it finds one with people** (rooms with only
   bots do not count) — for when nobody who asked is in voice;
7. the only unlocked room;
8. if none of that decides, it replies with guidance:
   `não sei em qual sala tocar: diga no comando (ex.: !play <link> PATIO)`.

Switching rooms clears the queue — including when step 2 drags the bot into the
caller's room. In step 6 the bot enters and leaves empty rooms until it finds
someone (takes ~1 s): anyone there sees the bot join/leave once.

**Room listed but refused.** The panel lists the bot's voice rooms, but the
server authorizes the join: in a private room (or one whose permissions changed
after `identify`) `voice.join` is refused with `O bot não tem acesso a esta
sala`. When the choice is automatic, the bot tries the next one in the list and
says in the reply which one it refused (`… em PATIO (SALA2 não aceitou o bot)`)
— the refused one stays out until it reconnects. In a **requested** room
(`!play <link> SALA2`) there is no fallback: it replies with the error, because
switching rooms on its own would be worse. At startup, the log shows
`voice rooms unlocked: …` (or `salas de voz liberadas: …` with
`VERTICE_LANG=pt`) — that is what separates "missing unlock in the panel" from
"the server refused".

## How the audio comes out

```
link/term  →  youtubei.js  →  CDN bytes  →  ffmpeg  →  PCM 48 kHz mono  →  werift source
```

- `youtubei.js` resolves the link/search and returns a CDN audio URL. The client
  used is **`VISIONOS`** (`src/youtube.ts`): with `WEB` the formats come without
  a URL (PO token) and with `IOS`/`ANDROID_VR` the CDN only serves the first
  ~2 MB.
- The download goes in **1 MB `Range` chunks** (the CDN refuses open-ended
  `Range` and 10 MB chunks), and ffmpeg `stdin` pressure throttles the download
  when nobody is consuming the PCM.
- ffmpeg delivers **PCM s16le, 48 kHz, mono**, which is what the `werift` source
  accepts: **480-sample (10 ms)** blocks.
- The `Player` (`src/player.ts`) sends one block every 10 ms **by the clock**
  (`setInterval` drifts ~0.7%), with a per-tick frame cap so a stall does not
  become a burst. While paused, it sends silence — the track never "dies".
- The published track comes from the **same source** the player feeds
  (`track: source.createTrack()`); without that the bot would publish silence.

## Tests

```bash
npm test          # node --test on the five *.test.ts (fake sources and YouTube, no network)
npm run typecheck # tsc --noEmit
npm run build     # generates dist/ (JS + .d.ts)
```

The tests cover command parsing (`commands.test.ts`), room selection
(`rooms.test.ts`), the player with a fake source (`player.test.ts`), video
broadcaster tuning/lifecycle (`video.test.ts`), and link parsing
(`youtube.test.ts`). None of them opens a socket or calls YouTube.

## Structure

```
src/
  radio.ts      commands, room, Bot/Voice wiring and shutdown
  player.ts     queue, pause/resume, loop and the 10 ms clock
  youtube.ts    youtubei.js + ffmpeg (search, playlist and PCM)
  video.ts      published picture: VP8 via ffmpeg, following the player
  range-proxy.ts  loopback HTTP Range proxy so ffmpeg can seek the CDN
  rooms.ts      voice room selection (pure functions)
  commands.ts   command parsing (`!`, `/`, `@bot`, link × term × room)
  env.ts        `.env` with Node's native reader
  i18n.ts       translation (pt/en/es)
  locales/      pt, en and es dictionaries
assets/
  stream-ended.<lang>.png  "broadcast ended" card shown when the queue ends
.github/workflows/docker-image.yml  multi-arch image published to GHCR
vendor/
  openvertice-bot-sdk-0.3.1.tgz  old SDK tarball (historical; unused)
```

## Limits and pitfalls

- **1 `identify` per minute per bot** on the server: restarting the bot right
  after gives `Muitas partidas seguidas; espere um minuto.`
- **Playlist**: the bot takes the first page (**50 tracks**).
- **Search**: takes the first video that is not live. If it is not what the
  person wanted, just be more specific or send the link.
- **`!play` switches rooms** when the chosen room is different — including when
  it comes from `autorVoz` (the caller's room); in that case the queue is
  cleared (it does not mix audio across rooms) and the video goes off.
- **Video** is off by default and the mesh sends it once per peer: the cost
  grows with resolution and frame rate (defaults are 1280×720 at 30 fps,
  3000 kbit/s; 1080p costs ~2× the CPU and ~5 Mbit/s). The picture follows the
  audio position; a pause longer than ~0.4 s re-seeks on resume, and a drift
  above 2 s restarts it. The encoder is paused when nobody else is in the room.
  `ffmpeg` needs `libvpx` (the Debian/Ubuntu builds include it).
- **`autorVoz` is a snapshot**: it means the room the person was in *at the
  instant of the message*. If they leave voice right after (or the room is not
  unlocked for the bot), the choice falls to the next hints.
- Audio depends on the YouTube CDN: a private, region-blocked, or removed video
  hits `não consegui tocar "…"` and the queue moves on to the next one.
- The SDK comes from the registry (`^0.4.4`); if `../vertice-bot-sdk` changes,
  pack a tarball and install from it to test (see **Updating the SDK**), then go
  back to the registry.

## Common problems

The messages below appear in Portuguese with `VERTICE_LANG=pt`; the default is
English.

| Symptom | Likely cause |
|---|---|
| `Falta VERTICE_BOT_TOKEN` | missing `.env` or no token (panel → Bots tab) |
| `não consegui conectar: Token de bot inválido ou revogado.` | token rotated/revoked in the panel |
| `não consegui entrar em SALA2: O bot não tem acesso a esta sala.` (or `O bot não pode entrar em X.`) | room listed in the panel but private, or stale unlock: the bot already tries another one on automatic choices; to use SALA2, adjust access under "voice channels" and restart the bot |
| `não consegui entrar em nenhuma sala (…)` | no unlocked room accepted the bot — check "voice channels" in the panel and the `salas de voz liberadas:` log line |
| `não consegui entrar: A voz não está ligada neste servidor.` | server without the voice module |
| `nada encontrado para "…": nenhum resultado` | search returned nothing (or a very odd term) |
| `o YouTube recusou o áudio (HTTP 403)` | CDN URL expired/blocked; try again |
| Bot joins the room and nothing is heard | `ffmpeg` not on the `PATH` or the published track is not the one from the source in use |
