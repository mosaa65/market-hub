FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund --fetch-retries=8 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=120000

COPY . .

# These are public browser configuration values. Never pass the service-role key
# through a build argument; it belongs only in the runtime environment.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_TARGET
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_BACKEND_API_URL
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL} \
    VITE_SUPABASE_TARGET=${VITE_SUPABASE_TARGET} \
    VITE_SUPABASE_PUBLISHABLE_KEY=${VITE_SUPABASE_PUBLISHABLE_KEY} \
    VITE_BACKEND_API_URL=${VITE_BACKEND_API_URL}

# This image runs on Node.js in Docker; do not auto-detect a serverless preset.
RUN NITRO_PRESET=node_server npm run build

FROM node:22-bookworm-slim AS runtime
ARG VITE_SUPABASE_TARGET
ARG VITE_BACKEND_API_URL
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    VITE_SUPABASE_TARGET=${VITE_SUPABASE_TARGET} \
    VITE_BACKEND_API_URL=${VITE_BACKEND_API_URL}
WORKDIR /app

COPY --from=build --chown=node:node /app/.output ./.output
USER node
EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
