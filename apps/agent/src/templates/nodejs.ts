export function buildNodejsDockerfile(installCmd: string, hasBuildScript: boolean): string {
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
    'CMD ["npm", "start"]',
  ].join("\n");
}