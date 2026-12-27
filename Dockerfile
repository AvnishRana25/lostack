FROM node:22-bookworm-slim AS base
# Prisma's migration tool needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY prisma ./prisma

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
# The files come without their history, so the host says which commit they are.
ARG LOSTACK_COMMIT=""
RUN LOSTACK_COMMIT="$LOSTACK_COMMIT" pnpm build

FROM base
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod
COPY next.config.ts ./
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3100
# exec, so that the server itself hears the host's request to stop.
CMD ["sh", "-c", "exec node_modules/.bin/next start -p ${PORT:-3100}"]
