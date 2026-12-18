FROM node:24-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/realtime ./apps/realtime
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @exam/shared build && pnpm --filter @exam/realtime build
EXPOSE 3001
CMD ["node", "apps/realtime/dist/index.js"]
