#!/usr/bin/env bash
# Exporta diretamente no formato Docker; "docker save" pode gerar um tar OCI
# híbrido que o importador do Portainer interpreta como contendo várias imagens.
set -euo pipefail

VERSION="$(node -p "JSON.parse(require('node:fs').readFileSync('package.json', 'utf8')).version")"
OUT="vertice-bot-${VERSION}.tar"

sudo docker buildx build \
  --provenance=false \
  --output "type=docker,dest=${OUT}" \
  --tag vertice-bot:latest \
  .

sudo chown "$(id -u):$(id -g)" "${OUT}"
