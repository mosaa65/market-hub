ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund --fetch-retries=8 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=120000

COPY . .

# Browser-specific Supabase settings are served by the runtime-config endpoint.
# Only the same-origin API path is fixed at build time for every installation.
ARG VITE_BACKEND_API_URL
ENV VITE_BACKEND_API_URL=${VITE_BACKEND_API_URL}

# This image runs on Node.js in Docker; do not auto-detect a serverless preset.
RUN NITRO_PRESET=node_server npm run build

FROM ${NODE_IMAGE} AS runtime
ARG VITE_BACKEND_API_URL
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    VITE_BACKEND_API_URL=${VITE_BACKEND_API_URL}
WORKDIR /app

ARG VORTEX_RELEASE=local
LABEL org.opencontainers.image.title="Vortex ERP Frontend" \
      org.opencontainers.image.version=${VORTEX_RELEASE}

COPY --from=build --chown=node:node /app/.output ./.output
USER node
EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
