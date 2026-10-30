# syntax=docker/dockerfile:1

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S bank && adduser -S bank -G bank
COPY --from=build --chown=bank:bank /app/node_modules ./node_modules
COPY --from=build --chown=bank:bank /app/dist ./dist
COPY --chown=bank:bank package.json prisma.config.ts ./
COPY --chown=bank:bank prisma ./prisma
USER bank
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
