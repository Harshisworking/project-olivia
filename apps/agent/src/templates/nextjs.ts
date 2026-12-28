// apps/agent/src/templates/nextjs.ts
export function buildNextjsDockerfile(
  installCmd: string,
  envKeys: string[] = [],
): string {
  const startCommand = 'if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then ./node_modules/.bin/prisma migrate deploy; elif [ -f prisma/schema.prisma ]; then ./node_modules/.bin/prisma db push --skip-generate; fi && exec npm start';
  const publicEnvKeys = envKeys.filter((k) => k.startsWith("NEXT_PUBLIC_"));
  const buildArgLines = publicEnvKeys.flatMap((k) => [
    `ARG ${k}`,
    `ENV ${k}=$${k}`,
  ]);

  return [
    `FROM node:20-alpine AS builder`,
    `WORKDIR /app`,
    `COPY package*.json ./`,
    `RUN ${installCmd}`,
    `COPY . .`,
    ...buildArgLines,
    `ENV NEXT_TELEMETRY_DISABLED=1`,
    `RUN npm run build`,

    `FROM node:20-alpine AS runner`,
    `WORKDIR /app`,
    `ENV NODE_ENV=production`,
    `ENV NEXT_TELEMETRY_DISABLED=1`,
    `ENV PORT=3000`,
    `COPY --from=builder /app ./`,
    `EXPOSE 3000`,
    `CMD ${JSON.stringify(["sh", "-c", startCommand])}`,
  ].join("\n");
}
