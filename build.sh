# Exporta diretamente no formato Docker; "docker save" pode gerar um tar OCI
# híbrido que o importador do Portainer interpreta como contendo várias imagens.
set -e
sudo docker buildx build \
  --provenance=false \
  --output type=docker,dest=vertice-bot-0.2.1.tar \
  --tag vertice-bot:latest \
  .
sudo chown cesar:cesar vertice-bot-0.2.1.tar
