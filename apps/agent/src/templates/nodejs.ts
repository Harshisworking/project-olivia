export function buildNodejsDockerfile(installCmd: string, hasBuildScript: boolean): string {
  const startCommand = 'if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then ./node_modules/.bin/prisma migrate deploy; elif [ -f prisma/schema.prisma ]; then ./node_modules/.bin/prisma db push --skip-generate; fi && exec npm start';

  return [
    "FROM node:20-alpine",
    "WORKDIR /app",
    "COPY package*.json ./",
    `RUN ${installCmd}`,
    "COPY . .",
    ...(hasBuildScript ? ["RUN npm run build"] : []),
    "ENV NODE_ENV=production",
    "ENV PORT=3000",
    "EXPOSE 3000",
    `CMD ${JSON.stringify(["sh", "-c", startCommand])}`,
  ].join("\n");
}
