# The Purser approval notary as a container (an option; the primary deployments are the Windows service and systemd:
# docs/security/approval-notary.md). Build from the notary folder:  docker build -t purser-notary notary/
# Base image pinned by digest (node:26.13.1-bookworm-slim, the multi-arch index, checked 4 Dec 2026).
FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS build
WORKDIR /build
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
# "owner" (N1, N2, N3) or "partner" (a bank or payment partner's notary: docs/security/partner-notaries.md):
#   docker build --build-arg NOTARY_ROLE=partner -t purser-partner-notary notary/
ARG NOTARY_ROLE=owner
ENV NODE_ENV=production NOTARY_DATA_DIR=/data NOTARY_HOST=0.0.0.0 NOTARY_PORT=8787 NOTARY_ROLE=${NOTARY_ROLE}
WORKDIR /app
COPY --from=build --chown=root:root /build/package.json ./
COPY --from=build --chown=root:root /build/node_modules ./node_modules
COPY --from=build --chown=root:root /build/dist ./dist
# The data volume belongs to the unprivileged "node" user (uid 1000); the code does not.
RUN mkdir -p /data && chown node:node /data && chmod 0700 /data
# By uid, so an orchestrator's "run as non-root" check can verify it without reading /etc/passwd.
USER 1000:1000
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
