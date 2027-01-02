# Multi-stage Dockerfile for High-Performance Standalone NestJS Fastify Backend
ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
FROM ${NODE_IMAGE} AS builder

WORKDIR /app

# Install dependencies first for better caching
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# Copy source code and build
COPY tsconfig.json nest-cli.json ./
COPY src/ ./src/
RUN npm run build

# Production image
FROM ${NODE_IMAGE} AS runner

ARG VORTEX_RELEASE=local
LABEL org.opencontainers.image.title="Vortex ERP Backend" \
      org.opencontainers.image.version=${VORTEX_RELEASE}

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0

# Copy package manifests and install production dependencies only
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --no-audit --no-fund \
      --fetch-retries=8 \
      --fetch-retry-mintimeout=10000 \
      --fetch-retry-maxtimeout=120000

# Copy built dist from builder stage
COPY --from=builder /app/dist ./dist

# Create non-root user for security
USER node

EXPOSE 3001

CMD ["node", "dist/main"]
