# Deploy na Oracle Cloud (OCI)

Este guia sobe o bot em uma VM da Oracle com Docker. O bot **não é um servidor
HTTP**: ele é um cliente do gateway do Vértice e um peer de WebRTC. Por isso o
container usa `network_mode: host` — os candidatos UDP que ele publica precisam
ser alcançáveis pelos outros participantes da sala.

## VM recomendada

| Uso | Shape |
|---|---|
| 720p30 | Ampere A1, **2 OCPU / 12 GB** |
| 1080p30 | Ampere A1, **4 OCPU / 24 GB** |

- Imagem: **Ubuntu 24.04** (ARM64 ou x86; a imagem Docker é multi-arquitetura).
- Disco de boot: 50 GB já basta (a imagem + dependências ficam em ~1 GB).
- O encode do vídeo é feito por CPU (`libvpx`); shapes pequenos como
  `VM.Standard.E2.1.Micro` não seguram 1080p30.
- O padrão do bot é **720p30 / 3 Mbit/s**; 1080p é opt-in (`VERTICE_VIDEO_*` ou
  `!video 1080`) e custa cerca de 2× a CPU.

## 1. Docker na VM

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
newgrp docker
docker version
```

No Oracle Linux, troque por `sudo dnf install -y docker` e habilite o serviço.
Se o plugin do Compose não vier junto, instale `docker-compose-plugin`.

## 2. Código e configuração

```bash
git clone <url-do-repositorio> vertice-bot
cd vertice-bot
cp .env.example .env
chmod 600 .env
nano .env
```

Preencha no mínimo:

```ini
VERTICE_BOT_TOKEN=vtb_…
VERTICE_URL=http://127.0.0.1:8080
```

- **Servidor do Vértice em outra máquina**: use a URL pública dele
  (`https://vertice.exemplo.com` ou `http://IP:8080`).
- **Servidor na mesma VM**: `http://127.0.0.1:8080` (com host network,
  `localhost` é a própria VM).
- Opcionais: `VERTICE_LANG`, `VERTICE_VIDEO_*`, arte de fim de transmissão.

> Com `network_mode: host`, o `VERTICE_URL` do `.env` é usado como está. Não
> existe o ajuste `host.docker.internal` do compose de desenvolvimento.

## 3. Subir

```bash
docker compose -f docker-compose.oci.yml up -d --build
docker compose -f docker-compose.oci.yml logs -f bot
```

O primeiro build instala Node, `ffmpeg`, `libvpx` e as fontes do card. A saída
esperada no log é `connected as @…` e `voice rooms unlocked: …`.

### Usar a imagem publicada pelo GitHub Actions (GHCR)

O workflow `.github/workflows/docker-image.yml` publica `linux/amd64` e
`linux/arm64` em `ghcr.io/team-vertice/vertice-bot`. Em vez de compilar na VM:

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <usuario-github> --password-stdin
docker pull ghcr.io/team-vertice/vertice-bot:latest
docker tag ghcr.io/team-vertice/vertice-bot:latest vertice-bot:latest
docker compose -f docker-compose.oci.yml up -d --no-build
```

O token precisa de `read:packages` enquanto o pacote estiver privado. Para
fixar uma versão, troque `:latest` por `:1.2.3` (ou por um tag `sha-…`).

## 4. Firewall (as duas camadas)

### Security List / NSG da OCI

Em **VCN → Subnet → Security List** (ou no NSG da VNIC), libere ingress:

| Protocolo | Porta | Origem | Para quê |
|---|---|---|---|
| TCP | 22 | seu IP | SSH |
| UDP | 1024-65535 | 0.0.0.0/0 | WebRTC (o werift escolhe uma porta UDP aleatória por peer) |
| TCP | 8080/443 | 0.0.0.0/0 | só se o servidor do Vértice estiver nesta VM e os clientes forem acessá-lo |

O egress da OCI já é aberto por padrão; o bot precisa sair para o gateway, para
o CDN do YouTube e para os peers.

### Firewall do sistema operacional

As imagens Ubuntu da Oracle vêm com regras de `iptables` que bloqueiam tudo
menos SSH — host network **não** ignora isso:

```bash
sudo apt install -y iptables-persistent
sudo iptables -I INPUT -p udp --dport 1024:65535 -j ACCEPT
sudo netfilter-persistent save
```

Se estiver usando `ufw`:

```bash
sudo ufw allow 1024:65535/udp
sudo ufw reload
```

## 5. WebRTC: STUN/TURN é obrigatório na nuvem

A VM da OCI enxerga um IP **privado** (o IP público é um NAT 1:1 da VCN). Os
candidatos “host” que o werift gera apontam para esse IP privado, que os outros
peers não alcançam.

O bot pega os servidores ICE da descoberta do Vértice (`bot.iceServers`) e
**não** aceita configuração por `.env`. Então, no servidor do Vértice:

- configure um **STUN público** (ex.: `stun:stun.l.google.com:19302`) para o bot
  descobrir o próprio IP público; e
- para NATs restritivos, configure um **TURN** (coturn) — pode rodar nesta mesma
  VM, usando outra porta/UDP e liberando-a na Security List.

Sintoma sem isso: o bot entra na sala, mas **não se ouve nada** (áudio/vídeo não
conectam). Os logs `[Voice]` mostram a falha de ICE.

## 6. Autostart e operação

- `docker compose` + `restart: unless-stopped` + `systemctl enable docker` já
  sobem o bot depois de um reboot.
- Logs: `docker compose -f docker-compose.oci.yml logs -f bot`
- Reiniciar: `docker compose -f docker-compose.oci.yml restart bot`
- Parar: `docker compose -f docker-compose.oci.yml down`
- Atualizar:

  ```bash
  git pull
  docker compose -f docker-compose.oci.yml up -d --build
  ```

  Ou, usando a imagem publicada pelo GitHub Actions:

  ```bash
  docker pull ghcr.io/team-vertice/vertice-bot:latest
  docker tag ghcr.io/team-vertice/vertice-bot:latest vertice-bot:latest
  docker compose -f docker-compose.oci.yml up -d --no-build
  ```

  A fila é perdida no restart (estado em memória).
- O servidor limita **1 `identify` por minuto por bot**: espere antes de
  reiniciar em sequência.

## 7. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| `Missing VERTICE_BOT_TOKEN` | `.env` ausente/inválido; confira `chmod 600 .env` e o `env_file` |
| `could not connect` | `VERTICE_URL` inacessível da VM; teste `curl -I <url>` |
| Bot entra na sala e não sai som | STUN/TURN ausente ou UDP 1024-65535 fechado (Security List **e** iptables) |
| `ffmpeg exited…` / sem imagem | build antigo; refaça `up -d --build` |
| Vídeo travando em 1080p | CPU insuficiente; use 4 OCPU ou baixe para 720p (`VERTICE_VIDEO_*`) |
