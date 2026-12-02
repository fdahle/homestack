# Build the Vue frontend
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.js ./
# vite.config.js imports the kit's page plugin from here
COPY scripts/kit ./scripts/kit
COPY web ./web
COPY shared ./shared
RUN npm run build

# Run the server (which sends the built frontend)
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY shared ./shared
COPY --from=web /app/dist ./dist

# The database stays where it always was, /app/data (./data next to docker-compose.yml): a
# bind-mounted ./data must be writable by this user (uid 1000); see README. Only the data: the
# code stays root's, so the server can't change itself.
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
# Up is up: /healthz answers without a login and says nothing else
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--no-warnings", "server/server.js"]
