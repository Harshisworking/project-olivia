export function buildStaticDockerfile(
  isVite: boolean,
  installCmd: string,
  envKeys: string[] = []
): string {
  if (isVite) {
    const viteArgs = envKeys
      .filter((k) => k.startsWith("VITE_"))
      .flatMap((k) => [`ARG ${k}`, `ENV ${k}=$${k}`]);

    return [
      "FROM node:20-alpine AS builder",
      "WORKDIR /app",
      "COPY package*.json ./",
      `RUN ${installCmd}`,
      "COPY . .",
      ...viteArgs,
      "RUN npm run build",
      "",
      "FROM nginx:alpine",
      "COPY --from=builder /app/dist /usr/share/nginx/html",
      "EXPOSE 80",
      'CMD ["nginx", "-g", "daemon off;"]',
    ].join("\n");
  }

  return [
    "FROM nginx:alpine",
    "COPY . /usr/share/nginx/html",
    "EXPOSE 80",
    'CMD ["nginx", "-g", "daemon off;"]',
  ].join("\n");
}
