ARG NODE_IMAGE=node:20-alpine
FROM ${NODE_IMAGE} AS base
WORKDIR /app
COPY package*.json ./

# Native dependency fallback uses the image's matching Node headers.
FROM base AS build
RUN apk add --no-cache python3 make g++
ENV npm_config_nodedir=/usr/local

FROM build AS dev
RUN npm ci
COPY src ./src
EXPOSE 3000
CMD ["node_modules/.bin/nodemon", "src/server.js"]

FROM build AS production-deps
# Compile SQLite from lockfile sources without a separate prebuild download.
RUN npm_config_build_from_source=true npm ci --omit=dev --no-audit --no-fund

FROM base AS prod
COPY --from=production-deps /app/node_modules ./node_modules
COPY src ./src
EXPOSE 3000
CMD ["node", "src/server.js"]
