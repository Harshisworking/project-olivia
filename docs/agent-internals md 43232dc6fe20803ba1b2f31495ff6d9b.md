# agent-internals.md

# [04-agent-internals.md](http://04-agent-internals.md/) — Host Agent (`apps/agent`) Execution & Linux Spec

## 1. Linux Host Setup & Privileges (Zorin OS / Ubuntu)

- **System User:** `olivia` (`useradd -r -m -d /var/lib/olivia -s /bin/bash olivia`)
- **Group Membership:** `usermod -aG docker olivia` (grants direct Docker daemon access without `sudo`).
- **Nginx Directory Ownership:** `mkdir -p /etc/nginx/conf.d/olivia && chown -R olivia:olivia /etc/nginx/conf.d/olivia`*(Main `/etc/nginx/nginx.conf` includes `include /etc/nginx/conf.d/olivia/*.conf;`)*
- **Passwordless Sudo Rule (`/etc/sudoers.d/olivia`):**
    
    ```
    olivia ALL=(ALL) NOPASSWD: /usr/sbin/nginx -t, /usr/sbin/nginx -s reload
    ```
    

- **Systemd Unit (`/etc/systemd/system/olivia-agent.service`):**
Runs Node.js Fastify daemon on `0.0.0.0:9876` (firewalled via UFW to allow only Tailscale interface `tailscale0`) as `User=olivia`.

## 2. Filesystem Layout on Worker Nodes

```
/var/lib/olivia/
├── builds/
│   └── <deploymentId>/        # Temporary shallow git clone (deleted after build completes)
└── env/                       # Transient .env files (0600 perms, unlinked immediately after docker run)
```

## 3. Auto-Detection & Dockerfile Generator (`detector.ts`)

Evaluation runs in strict priority order on the cloned repository root:

1. **Custom `Dockerfile` (`Dockerfile` exists at root):**
    - `detectedRuntime = "dockerfile"`
    - Uses repository's own `Dockerfile`. Assumes internal port `3000` (or `PORT` env var).
2. **Next.js (`package.json` contains `"next"`):**
    - `detectedRuntime = "nextjs"` | Internal Port: `3000`
    - Generates multi-stage `node:20-alpine` Dockerfile (`npm ci` -> `npm run build` -> `npm start`).
3. **Static / Vite / React SPA (`package.json` contains `"vite"` or root `index.html` exists without `package.json`):**
    - `detectedRuntime = "static-vite"` | Internal Port: `80`
    - If `vite`: multi-stage build (`npm ci && npm run build`) copying `dist/` into `nginx:alpine`.
    - If plain `index.html`: copies root files into `nginx:alpine`.
4. **Node.js Backend (`package.json` has `"scripts.start"`):**
    - `detectedRuntime = "nodejs"` | Internal Port: `3000` (injects `PORT=3000`)
    - Generates `node:20-alpine` Dockerfile (`npm ci --omit=dev` -> `npm start`).
5. **Python (`requirements.txt`, `pyproject.toml`, or root `main.py` / `app.py` exists):**
    - `detectedRuntime = "python"` | Internal Port: `8000`
    - Generates `python:3.11-slim` Dockerfile:
        - If `requirements.txt` exists: `RUN pip install --no-cache-dir -r requirements.txt`
        - Else if `pyproject.toml` exists: `RUN pip install --no-cache-dir .`
        - Else (zero-dependency fallback): skips dependency file install and auto-installs `uvicorn`/`gunicorn` only if `FastAPI(` or `Flask(` is imported.
    - Entrypoint resolution: scans `main.py` / `app.py` for `FastAPI(` -> `uvicorn <module>:app --host 0.0.0.0 --port 8000`; scans for `Flask(` -> `gunicorn -b 0.0.0.0:8000 <module>:app`; otherwise falls back to `python <file>.py`.

## 4. Container Execution, Sandboxing & Zero-Downtime Cutover (`docker.ts`)

- **Image Naming:** `olivia-<projectSlug>:<shortCommitSha>`
- **Container Naming:** `olivia-app-<projectSlug>`
- **Isolated Bridge Network:** `docker network create --opt com.docker.network.bridge.name=br-olivia olivia-apps-net`
- **Build-Time Guardrails:**
    - `docker build --memory="1g" --cpus="1.5" -t <imageTag> .`
    - Wrapped in a **10-minute hard timeout** (`AbortSignal.timeout(600_000)`) to kill hung or malicious builds.
- **Safe Cutover & Sandboxed Run Sequence:**
    1. Build new image first. If build fails or times out, abort immediately—existing container stays untouched.
    2. Write decrypted `envVars` to `/var/lib/olivia/env/<deploymentId>.env` (`chmod 600`).
    3. Stop & remove previous container (`docker rm -f olivia-app-<projectSlug> || true`).
    4. Start new container with strict resource, capability, and filesystem limits (no host volume mounts):*(Note: If `detectedRuntime === "dockerfile"`, omit `--read-only` unless a dedicated XFS loopback `--storage-opt size=5G` mount is active on the host so arbitrary third-party images writing to `/var` or `/app` don't crash on startup.)*
        
        ```bash
        docker run -d \
          --name olivia-app-<projectSlug> \
          --restart unless-stopped \
          --network olivia-apps-net \
          --memory="512m" \
          --memory-swap="512m" \
          --cpus="1.0" \
          --pids-limit=256 \
          --cap-drop=ALL \
          --security-opt=no-new-privileges:true \
          --read-only \
          --tmpfs /tmp:rw,noexec,nosuid,size=512m \
          --tmpfs /app/.next/cache:rw,size=256m \
          --env-file /var/lib/olivia/env/<deploymentId>.env \
          -p 127.0.0.1:<hostPort>:<containerPort> \
          <imageTag>
        ```
        
    5. Immediately `fs.unlinkSync()` the transient `.env` file and prune dangling untagged images (`docker image prune -f`).

## 5. Host Network Isolation (`DOCKER-USER` Firewall Rules)

Prevents deployed containers on `br-olivia` from scanning the host agent (`9876`), local LAN, or non-Postgres Tailscale services:

```bash
# Allow containers to reach pinned Postgres (port 5432) over Tailscale
iptables -I DOCKER-USER -i br-olivia -d 100.64.0.0/10 -p tcp --dport 5432 -j ACCEPT
# Block all other Tailscale and private LAN access from user containers
iptables -I DOCKER-USER -i br-olivia -d 100.64.0.0/10 -j DROP
iptables -I DOCKER-USER -i br-olivia -d 192.168.0.0/16 -j DROP
```

## 6. Nginx Reverse Proxy Template (`proxy.ts`)

Written to `/etc/nginx/conf.d/olivia/olivia-<subdomain>.conf`:

```
server {
    listen 80;
    server_name <subdomain>.dragoleo.site;

    location / {
        proxy_pass [<http://127.0.0.1>](<http://127.0.0.1>):<hostPort>;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

- **Validation & Reload:** Agent runs `sudo nginx -t`. If valid, runs `sudo nginx -s reload`. If invalid, deletes the bad `.conf` file and marks deployment `FAILED`.

## 7. Shared PostgreSQL Provisioning (`databases.ts` — Always-On Nodes Only)

- **Host Container:** `olivia-managed-pg` (`postgres:16-alpine`) bound to `<tailscaleIp>:5432` with persistent volume `/var/lib/olivia/pgdata`.
- **Create Logical DB (`POST /databases`):**
Executes via `docker exec olivia-managed-pg psql -U postgres`:
    
    ```sql
    CREATE USER <dbUser> WITH PASSWORD '<dbPassword>';
    CREATE DATABASE <dbName> OWNER <dbUser>;
    GRANT ALL PRIVILEGES ON DATABASE <dbName> TO <dbUser>;
    ```
    
- **Connection String Returned to User:**`postgresql://<dbUser>:<dbPassword>@<node.tailscaleIp>:5432/<dbName>`
- **Adminer Access:** Shared `adminer` container exposed at `https://db.dragoleo.site` via Nginx + Cloudflare Tunnel.