# Multi-stage Dockerfile for High-Performance Standalone NestJS Fastify Backend
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Install dependencies first for better caching
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# Copy source code and build
COPY tsconfig.json nest-cli.json ./
COPY src/ ./src/
RUN npm run build

# Production image
FROM node:22-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0

# Copy package manifests and install production dependencies only
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund

# Copy built dist from builder stage
COPY --from=builder /app/dist ./dist

# Create non-root user for security
USER node

EXPOSE 3001

CMD ["node", "dist/main"]
