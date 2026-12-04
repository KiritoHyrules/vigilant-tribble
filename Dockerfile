# TRASU production image: one HTTPS origin serving the built frontend and the API.
# The API only listens on loopback; nginx is the only public listener and proves
# itself to the API with a shared secret header (see deploy/nginx.conf.template).

FROM node:24-bookworm-slim AS build

WORKDIR /build

COPY backend/package.json backend/package-lock.json ./backend/
COPY frontend/package.json frontend/package-lock.json ./frontend/

RUN cd backend && npm ci --no-audit --no-fund \
 && cd ../frontend && npm ci --no-audit --no-fund

COPY backend/ ./backend/
COPY frontend/ ./frontend/

RUN cd backend && npm run build \
 && cd ../frontend && npm run build \
 && cd ../backend && npm prune --omit=dev


FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    TRASU_API_PORT=3000 \
    PORT=10000

RUN apt-get update \
 && apt-get install -y --no-install-recommends nginx-light gettext-base \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /build/backend/dist ./backend/dist
COPY --from=build /build/backend/node_modules ./backend/node_modules
COPY --from=build /build/backend/package.json ./backend/package.json
COPY --from=build /build/frontend/dist ./frontend/dist
COPY deploy ./deploy

RUN chmod 0755 deploy/entrypoint.sh deploy/migrate.sh deploy/backup.sh deploy/restore.sh \
 && mkdir -p /tmp/nginx \
 && chown -R node:node /app /tmp/nginx

USER node

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "require('http').get({host:'127.0.0.1',port:process.env.TRASU_API_PORT,path:'/health',timeout:4000},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["/app/deploy/entrypoint.sh"]
