# Optional: the witness in a container (Linux hosts; the owner's Windows server uses windows/install-witness.ps1).
# docs/security/witness-vps.md, "Docker (optional)". Run it read-only, its key and state on a volume:
#   docker run -d --name purser-witness --read-only --cap-drop ALL --security-opt no-new-privileges \
#     -p 127.0.0.1:8441:8441 -v purser-witness-data:/data \
#     -e WITNESS_NAME=witness.example.fr/purser -e WITNESS_LOG_VKEYS='<Purser head-log vkey>' purser-witness
# The base image is pinned by digest (node:22.21.1-alpine3.22, the multi-platform index, looked up 4 Dec 2026).
FROM node:22.21.1-alpine3.22@sha256:b2358485e3e33bc3a33114d2b1bdb18cdbe4df01bd2b257198eb51beb1f026c5

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server.mjs witness.mjs ./

RUN mkdir /data && chown node:node /data
VOLUME ["/data"]
USER node
ENV NODE_ENV=production WITNESS_DATA_DIR=/data WITNESS_HOST=0.0.0.0 WITNESS_PORT=8441 WITNESS_TRUST_PROXY=1
EXPOSE 8441
HEALTHCHECK --interval=60s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:8441/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
