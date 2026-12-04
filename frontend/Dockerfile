# Multi-stage production build for HERITAGE (HEOSL) Next.js Frontend
FROM node:20-alpine AS builder
WORKDIR /app

ARG NEXT_PUBLIC_API_URL=""
ARG NEXT_PUBLIC_MAX_FILE_SIZE_BYTES="1610612736"
ARG NEXT_PUBLIC_TUS_CHUNK_SIZE_BYTES="8388608"

ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_MAX_FILE_SIZE_BYTES=$NEXT_PUBLIC_MAX_FILE_SIZE_BYTES
ENV NEXT_PUBLIC_TUS_CHUNK_SIZE_BYTES=$NEXT_PUBLIC_TUS_CHUNK_SIZE_BYTES
ENV NEXT_TELEMETRY_DISABLED=1
ENV DOCKER_BUILD=true

COPY package.json ./
RUN npm install

COPY next.config.ts tailwind.config.ts postcss.config.mjs tsconfig.json ./
COPY public ./public
COPY src ./src

RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
