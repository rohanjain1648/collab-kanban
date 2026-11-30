# One container: the Express API, the live event stream and the built frontend on a single port.
# Data lives in an embedded PGlite database under /data unless DATABASE_URL points at Postgres.
FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build:web

ENV NODE_ENV=production \
    PORT=3001 \
    SERVE_STATIC=web/dist \
    PGLITE_DIR=/data/pglite

VOLUME ["/data"]
EXPOSE 3001
CMD ["node", "--import", "tsx", "server/src/index.ts"]
