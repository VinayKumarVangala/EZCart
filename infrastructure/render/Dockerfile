# The whole application in one container, for hosts that run a single web service.
FROM node:24-alpine AS api
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages packages
COPY services services
COPY apps/api-gateway apps/api-gateway
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund --workspace @ezcart/api-gateway --include-workspace-root
RUN npx tsc -b
RUN npm prune --omit=dev --workspace @ezcart/api-gateway --include-workspace-root --no-audit --no-fund \
 && find packages services apps/api-gateway -type d -name src -not -path '*/node_modules/*' -prune -exec rm -rf {} + \
 && find packages services apps/api-gateway \( -name '*.test.*' -o -name '*.tsbuildinfo' \) -not -path '*/node_modules/*' -delete

FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm ci --no-audit --no-fund --workspace @ezcart/web --include-workspace-root && npm run build -w @ezcart/web

FROM caddy:2-alpine AS caddy
# A plain copy drops the binary's port-80 capability, which some hosts refuse to execute.
RUN cp /usr/bin/caddy /caddy

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=10000 NEXT_TELEMETRY_DISABLED=1
COPY --from=caddy /caddy /usr/local/bin/caddy
COPY --from=api /app/package.json ./
COPY --from=api /app/node_modules node_modules
COPY --from=api /app/packages packages
COPY --from=api /app/services services
COPY --from=api /app/apps apps
COPY --from=web --chown=node:node /app/apps/web/.next/standalone /web
COPY --from=web --chown=node:node /app/apps/web/.next/static /web/apps/web/.next/static
COPY infrastructure/database infrastructure/database
COPY infrastructure/render/Caddyfile infrastructure/render/start.sh infrastructure/render/
USER node
CMD ["sh", "infrastructure/render/start.sh"]
