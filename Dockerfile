# ---- Build Stage ----
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache openssl

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
COPY assets ./assets
COPY tsconfig*.json nest-cli.json ./
COPY src ./src

# Generate Prisma Client for PostgreSQL schema in container builds
RUN npx prisma generate --schema=./prisma/schema.postgres.prisma
RUN npm run build

# ---- Production Stage ----
FROM node:22-alpine AS runner
WORKDIR /app

# Install OpenSSL (Prisma) + Noto Thai fonts for Server-Side Thai PDF Certificate rendering
RUN apk add --no-cache openssl font-noto-thai

ENV NODE_ENV=production
ENV PORT=3001
ENV PDF_FONT_REGULAR=/usr/share/fonts/noto/NotoSansThai-Regular.ttf
ENV PDF_FONT_BOLD=/usr/share/fonts/noto/NotoSansThai-Bold.ttf

COPY --from=builder /app/package*.json ./
COPY --from=builder /app/tsconfig.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/assets ./assets

RUN mkdir -p /app/uploads/videos /app/uploads/images /app/uploads/avatars && chown -R node:node /app
USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3001}/api/v1/portal/health" || exit 1'

# Do NOT auto-seed demo credentials in production unless explicitly opted in via RUN_SEED=true
CMD ["sh", "-c", "npx prisma db push --schema=./prisma/schema.postgres.prisma && if [ \"$RUN_SEED\" = \"true\" ]; then npx ts-node --transpile-only prisma/seed.ts; fi && node dist/main.js"]
