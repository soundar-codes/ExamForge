FROM node:24-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 gcc g++ default-jdk bubblewrap && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/worker ./apps/worker
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @exam/db generate && pnpm --filter @exam/db build && pnpm --filter @exam/shared build && pnpm --filter @exam/worker build
CMD ["node", "apps/worker/dist/index.js"]
