# Production API image. The build context is backend/.
#
#   runtime (default): the API, production dependencies only, non-root.
#   migrate: Prisma CLI plus migrations and the category bootstrap. It is run
#            on purpose, once per release, and never by the API at startup.
FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
# argon2 falls back to compiling when it has no prebuilt binary.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.34.3 --activate
COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile
COPY nest-cli.json tsconfig.json ./
COPY src ./src
# prisma generate reads DATABASE_URL from the schema and does not connect.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm exec prisma generate \
  && pnpm build

FROM build AS production-dependencies
# Pruning keeps the generated Prisma client, which a fresh install would not.
RUN CI=true pnpm prune --prod

FROM base AS migrate
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/prisma ./prisma
USER node
# Marketplace categories are reference data that listings and requests need.
# prisma/seed.ts loads demo users and must never run here.
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && node node_modules/tsx/dist/cli.mjs prisma/bootstrap.ts"]

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/package.json ./package.json
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
