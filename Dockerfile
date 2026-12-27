# Dependencies are plain JavaScript, so one install works for every CPU type.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js game.js packs.js ./
COPY public ./public
COPY packs ./packs
RUN mkdir /data

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PUID=1000 PGID=1000
COPY --from=build /app ./
COPY --from=build --chown=node:node /data /data
# Starts as root to fix ownership of /data, then server.js drops to PUID:PGID.
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1
CMD ["node", "server.js"]
