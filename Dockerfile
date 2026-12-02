# Образ Signal для продакшена: только нужные зависимости, запуск не от root.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY db ./db
COPY scripts ./scripts
COPY src ./src
COPY public ./public

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

# Миграции применяются при каждом старте (безопасно: уже применённые пропускаются)
CMD ["sh", "-c", "node scripts/migrate.js && (node scripts/seed.js || true) && node src/server.js"]
