# API, worker and migration image. The command selects the role.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages packages
COPY services services
COPY apps/api-gateway apps/api-gateway
COPY apps/web/package.json apps/web/package.json
# Only the API and what it depends on; a plain "npm ci" would also install the web application.
RUN npm ci --no-audit --no-fund --workspace @ezcart/api-gateway --include-workspace-root
RUN npx tsc -b
RUN npm prune --omit=dev --workspace @ezcart/api-gateway --include-workspace-root --no-audit --no-fund \
 && find packages services apps/api-gateway -type d -name src -not -path '*/node_modules/*' -prune -exec rm -rf {} + \
 && find packages services apps/api-gateway \( -name '*.test.*' -o -name '*.tsbuildinfo' \) -not -path '*/node_modules/*' -delete

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=224
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages packages
COPY --from=build /app/services services
COPY --from=build /app/apps apps
COPY infrastructure/database infrastructure/database
USER node
CMD ["node", "apps/api-gateway/dist/main.js"]
