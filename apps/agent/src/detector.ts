import fs from "node:fs";
import path from "node:path";
import { DetectedRuntime } from "@olivia/shared";
import { buildNextjsDockerfile } from "./templates/nextjs.js";
import { buildStaticDockerfile } from "./templates/static.js";
import { buildNodejsDockerfile } from "./templates/nodejs.js";
import { buildPythonDockerfile } from "./templates/python.js";

export interface DetectionResult {
  runtime: DetectedRuntime;
  containerPort: number;
  generatedDockerfile: boolean;
}

export interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

// 1. Put the try/catch inside a small helper function
function readPackageJson(repoDir: string): PackageJson | null {
  const pkgPath = path.join(repoDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(pkgPath, "utf-8");
    return JSON.parse(raw) as PackageJson;
  } catch {
    return null;
  }
}


export function detectAndPrepareDockerfile(
  repoDir: string,
  envKeys: string[] = []
): DetectionResult 
 {
  const dockerfilePath = path.join(repoDir, "Dockerfile");

  if (fs.existsSync(dockerfilePath)) {
    return {
      runtime: "dockerfile",
      containerPort: 3000,
      generatedDockerfile: false,
    };
  }

  const pkg = readPackageJson(repoDir);


  if (pkg) {
    const hasLockfile = fs.existsSync(path.join(repoDir, "package-lock.json"));
    const installCmd = hasLockfile ? "npm ci" : "npm install";
    
    // Next.js check
    if (pkg.dependencies?.next || pkg.devDependencies?.next) {
      fs.writeFileSync(dockerfilePath, buildNextjsDockerfile(installCmd,envKeys), "utf-8");

      return {
        runtime: "nextjs",
        containerPort: 3000,
        generatedDockerfile: true,
      };
    }else if (pkg.dependencies?.vite || pkg.devDependencies?.vite) {
      fs.writeFileSync(dockerfilePath, buildStaticDockerfile(true, installCmd,envKeys), "utf-8");

      return {
        runtime: "static-vite",
        containerPort: 80,
        generatedDockerfile: true,
      };
    }else if(pkg.scripts?.start){
      const hasBuildScript = !!pkg.scripts?.build;
      fs.writeFileSync(dockerfilePath, buildNodejsDockerfile(installCmd, hasBuildScript), "utf-8");

      return {
        runtime: "nodejs",
        containerPort: 3000,
        generatedDockerfile: true,
      };
    }
  }

  // After `if (pkg) { ... }` closes:
  if (fs.existsSync(path.join(repoDir, "index.html"))) {
    fs.writeFileSync(dockerfilePath, buildStaticDockerfile(false, "npm install"), "utf-8");

    return {
      runtime: "static-vite",
      containerPort: 80,
      generatedDockerfile: true,
    };
  }

  const hasRequirements = fs.existsSync(path.join(repoDir, "requirements.txt"));
  const hasPyproject = fs.existsSync(path.join(repoDir, "pyproject.toml"));
  const pyFiles = fs.readdirSync(repoDir).filter((f) => f.endsWith(".py") && f !== "setup.py");

  if (hasRequirements || hasPyproject || pyFiles.length > 0) {
    const depType = hasRequirements ? "requirements" : hasPyproject ? "pyproject" : "none";
    const entryFile = pyFiles.includes("main.py")
      ? "main.py"
      : pyFiles.includes("app.py")
        ? "app.py"
        : pyFiles[0] ?? "main.py";

    let entrySource = "";
    try {
      entrySource = fs.readFileSync(path.join(repoDir, entryFile), "utf-8");
    } catch {
      entrySource = "";
    }

    const moduleName = entryFile.replace(/\.py$/, "");
    let framework: "fastapi" | "flask" | "script" = "script";
    let cmd = `["python", "${entryFile}"]`;

    if (entrySource.includes("FastAPI(")) {
      framework = "fastapi";
      cmd = `["uvicorn", "${moduleName}:app", "--host", "0.0.0.0", "--port", "8000"]`;
    } else if (entrySource.includes("Flask(")) {
      framework = "flask";
      cmd = `["gunicorn", "-b", "0.0.0.0:8000", "${moduleName}:app"]`;
    }

    fs.writeFileSync(dockerfilePath, buildPythonDockerfile({ depType, framework, cmd }), "utf-8");

    return {
      runtime: "python",
      containerPort: 8000,
      generatedDockerfile: true,
    };
  }

  throw new Error(
    "Unsupported repository layout: no Dockerfile, package.json, index.html, or Python files found."
  );
}