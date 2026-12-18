// apps/agent/src/templates/nextjs.ts
export function buildNextjsDockerfile(installCmd: string): string {
  return [
    `FROM node:20-alpine AS builder`,
`WORKDIR /app`,
`COPY package*.json ./`,
`RUN ${installCmd}`,
`COPY . .`,
`ENV NEXT_TELEMETRY_DISABLED=1`,
`RUN npm run build`,

`FROM node:20-alpine AS runner`,
`WORKDIR /app`,
`ENV NODE_ENV=production`,
`ENV NEXT_TELEMETRY_DISABLED=1`,
`ENV PORT=3000`,
`COPY --from=builder /app ./`,
`EXPOSE 3000`,
`CMD ["npm", "start"]`
  ].join("\n");
}