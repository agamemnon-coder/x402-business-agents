# Purser Cloud's Node server as a container: a second, separate sandbox with test money (docs/node-host.md).
# From the repository's root:   docker build -f cloud/node-host/Dockerfile -t purser-node-host .
#
# Once, on a new and empty data volume:   docker run --rm <the options below> purser-node-host main.mjs init
# Then:
#   docker run -d --stop-timeout 30 --read-only --cap-drop ALL --security-opt no-new-privileges -v purser-data:/data \
#     --env-file <the settings, from a secret store> -p 127.0.0.1:8080:8080 purser-node-host
# One container at a time writes in the volume; a second one waits (cloud/node-host/lease.ts). No secret is in the image.
#
# Both base images are pinned by digest (their multi-platform indexes, looked up 29 Dec 2026).
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /build
# No package's own script runs: better-sqlite3 brings its compiled part with it.
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
# What Dockerfile.dockerignore lets through, and no more.
COPY . .
ENV NODE_OPTIONS=--max-old-space-size=3072
RUN npx tsx cloud/scripts/pdfjs.ts && npx tsx cloud/scripts/nodeHost.ts /app && mkdir /data

# Node and nothing else: no shell, no package manager, no build tools (distroless, Debian 12, Node 22).
FROM gcr.io/distroless/nodejs22-debian12@sha256:13593b7570658e8477de39e2f4a1dd25db2f836d68a0ba771251572d23bb4f8e
WORKDIR /app
ENV NODE_ENV=production PURSER_DATA_DIR=/data PORT=8080
# The program belongs to root and is not writable; the data volume belongs to the user without rights (uid 65532).
COPY --from=build --chown=0:0 --chmod=0555 /app ./
COPY --from=build --chown=65532:65532 --chmod=0700 /data /data
USER 65532:65532
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/-/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# The entry point is node itself.
CMD ["main.mjs"]
