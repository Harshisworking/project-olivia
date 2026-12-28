export interface PythonTemplateOptions {
  depType: "requirements" | "pyproject" | "none";
  framework: "fastapi" | "flask" | "script";
  cmd: string;
}

export function buildPythonDockerfile(opts: PythonTemplateOptions): string {
  const lines = ["FROM python:3.11-slim", "WORKDIR /app", "COPY . ."];

  if (opts.depType === "requirements") {
    lines.push("RUN pip install --no-cache-dir -r requirements.txt");
  } else if (opts.depType === "pyproject") {
    lines.push("RUN pip install --no-cache-dir .");
  }

  if (opts.framework === "fastapi") {
    lines.push('RUN python -c "import uvicorn" 2>/dev/null || pip install --no-cache-dir uvicorn');
  } else if (opts.framework === "flask") {
    lines.push('RUN python -c "import gunicorn" 2>/dev/null || pip install --no-cache-dir gunicorn');
  }

  lines.push(
    "ENV PORT=8000",
    "EXPOSE 8000",
    `CMD ${JSON.stringify(["sh", "-c", opts.cmd])}`,
  );
  return lines.join("\n");
}
