# HERITAGE (HEOSL) — Self-Hosted Secure File-Sharing Portal

A production-ready, 100% self-hosted enterprise file-sharing web application built for **Heritage Energy Operational Services Limited (HEOSL)**. Runs completely on-premises on your Linux server with zero dependency on AWS or paid cloud services.

---

## Key Features

- **Resumable Chunked Uploads (up to 1.5 GB)**: Built on the open **tus 1.0** protocol (`@tus/server` + `tus-js-client`). Streams chunks directly to disk—never buffers whole files in memory. Supports pause/resume, speed & ETA readouts, and automatic retry over unstable connections.
- **Configurable 300 GB Storage Quota**: Tracks active files + in-flight uploads, emails admins at **80%** and **95%** utilization, and blocks new uploads cleanly at **100%**.
- **Two-Email Security Delivery**:
  1. **Email 1**: Branded HTML email with a unique unguessable 64-character download link.
  2. **Email 2**: Separate email sent immediately after with a single-use **6-digit OTP** (valid 10 minutes, max 5 wrong attempts → 15-minute lockout, 60-second resend cooldown, constant-time HMAC verification).
  3. **Sender Copy**: Copy of recipient OTP(s) automatically emailed to the sender.
- **Streamed Resumable Downloads**: Short-lived signed URLs supporting HTTP `Range` (`206 Partial Content`) with full download logging (recipient, timestamp, IP, user-agent).
- **Monthly Dashboard & Full History**: Month + year selector with 8 KPI cards, Daily Sent vs Received bar chart, Status Breakdown donut chart, searchable/sortable/paginated Sent & Received tables, Admin organization totals, Top Senders, Storage Usage Meter, and CSV export.
- **Strict Deletion & Permanent Immutable Audit Ledger**:
  - **Only the original sender** can delete a file (even admins cannot delete another user's file).
  - Deletion immediately removes the physical file from disk and hard-deletes the `files` record; recipient links immediately show **"Deleted by sender"**.
  - Nightly BullMQ job permanently purges expired files from disk.
  - The `audit_logs` table is **append-only forever**, enforced at the PostgreSQL level via `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers plus a least-privilege `heosl_app` DB role with `SELECT, INSERT` only.
- **Optional Self-Hosted Extensions**: Self-hosted **MinIO** storage (`--profile minio`), **ClamAV** antivirus scanning (`--profile clamav`), and **Cloudflare Tunnel** (`--profile cloudflare`) for zero open inbound firewall ports.

---

## 1. Minimum Server Requirements (On-Premises)

| Resource | Minimum Specification | Recommended |
|---|---|---|
| **Operating System** | Ubuntu 22.04 LTS or 24.04 LTS (64-bit) | Ubuntu 24.04 LTS |
| **CPU** | 4 vCPU / 4 CPU cores | 4–8 cores (8 if running ClamAV) |
| **RAM** | 8 GB RAM | 12–16 GB RAM (if running ClamAV) |
| **Storage Disk** | **500 GB – 1 TB** dedicated disk/partition mounted at `/data/heosl-files` | 1 TB SSD/NVMe RAID for `/data/heosl-files` + separate backup volume |
| **Network** | Company subdomain DNS record (e.g., `files.company.com`) | Static public IP (ports 80/443) or Cloudflare Tunnel (zero inbound ports) |

---

## 2. Step-by-Step Ubuntu Server Setup

### Step 2.1 — Update Ubuntu & Install Docker Engine + Compose
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg ufw git

# Install Docker official repository
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
newgrp docker

docker --version
docker compose version
```

### Step 2.2 — Mount Dedicated Storage Volume (`/data/heosl-files`)
If you attached a dedicated 500 GB–1 TB disk (for example `/dev/sdb`), format and mount it at `/data`:
```bash
# Inspect disks first (DO NOT format the wrong disk)
lsblk

# Example for a brand new unformatted disk /dev/sdb:
sudo mkfs.ext4 /dev/sdb
sudo mkdir -p /data/heosl-files /data/heosl-backups/postgres /var/log/heosl-fileshare

# Persist mount across reboots via /etc/fstab using UUID
UUID=$(sudo blkid -s UUID -o value /dev/sdb)
echo "UUID=${UUID} /data ext4 defaults,nofail 0 2" | sudo tee -a /etc/fstab
sudo mount -a

# Set ownership for container UID 1000 (node user)
sudo chown -R 1000:1000 /data/heosl-files /var/log/heosl-fileshare
sudo chmod 750 /data/heosl-files
```

### Step 2.3 — Deploy Application Files & Configure `.env`
```bash
sudo mkdir -p /opt/heosl-fileshare
sudo chown "$USER:$USER" /opt/heosl-fileshare
cd /opt/heosl-fileshare

# Copy or git clone this repository into /opt/heosl-fileshare
cp .env.example .env
chmod 600 .env
```

Generate strong random secrets (run each command and paste into `.env`):
```bash
openssl rand -hex 48   # -> JWT_ACCESS_SECRET
openssl rand -hex 48   # -> JWT_REFRESH_SECRET
openssl rand -hex 48   # -> OTP_HMAC_SECRET
openssl rand -hex 48   # -> DOWNLOAD_URL_SECRET
openssl rand -hex 24   # -> POSTGRES_PASSWORD
openssl rand -hex 24   # -> POSTGRES_APP_PASSWORD
openssl rand -hex 24   # -> REDIS_PASSWORD
```

Edit `.env` and set:
- `APP_DOMAIN=files.company.com`
- `APP_PUBLIC_URL=https://files.company.com`
- `CORS_ORIGIN=https://files.company.com`
- `COOKIE_SECURE=true`
- `DATABASE_URL` (using `POSTGRES_APP_PASSWORD`) and `POSTGRES_MIGRATOR_URL` (using `POSTGRES_PASSWORD`)
- `STORAGE_QUOTA_BYTES=322122547200` (300 GiB, adjust to match your disk)
- `MAX_FILE_SIZE_BYTES=1610612736` (1.5 GiB)
- SMTP credentials (see Section 4 below)
- `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_NAME`, `INITIAL_ADMIN_PASSWORD`

---

## 3. Domain, HTTPS & Firewall Configuration

### Option A — Standard Public HTTPS with Automatic Let's Encrypt (Recommended)
1. In your DNS provider, create an **A record** pointing `files.company.com` to your Ubuntu server's public IP address.
2. Configure Ubuntu UFW firewall to allow ONLY SSH, HTTP (for Let's Encrypt challenge + HTTPS redirect), and HTTPS:
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw allow 443/udp
   sudo ufw enable
   sudo ufw status
   ```
3. Start the full stack:
   ```bash
   cd /opt/heosl-fileshare
   docker compose up -d --build
   ```
   Caddy automatically obtains and renews a valid TLS certificate from Let's Encrypt for `APP_DOMAIN`.

### Option B — Cloudflare Tunnel (Zero Open Inbound Firewall Ports)
If company network policy forbids opening ports 80/443 on your firewall:
1. In Cloudflare Zero Trust Dashboard → **Networks → Tunnels**, create a tunnel and point `files.company.com` to `http://caddy:80` (or `http://frontend:3000` + `/api/*` → `http://api:4000`).
2. Paste the tunnel token into `CLOUDFLARE_TUNNEL_TOKEN` in `.env`.
3. Keep UFW locked down to SSH only (`22/tcp`) and start with the `cloudflare` profile:
   ```bash
   docker compose --profile cloudflare up -d --build
   ```

### Optional Self-Hosted Add-Ons
- **Enable ClamAV Antivirus Scanning**: Set `CLAMAV_ENABLED=true` in `.env`, then run:
  ```bash
  docker compose --profile clamav up -d --build
  ```
- **Use Self-Hosted MinIO Instead of Local Disk**: Set `STORAGE_DRIVER=minio` and MinIO credentials in `.env`, create bucket `heosl-files`, and run:
  ```bash
  docker compose --profile minio up -d --build
  ```

---

## 4. Email Configuration (Office 365 / Microsoft 365 & Gmail)

The backend supports **all three** Office 365 / Microsoft 365 delivery options so HEOSL IT can pick whichever matches your tenant security policy:

### Office 365 — Option 1: Microsoft Graph API OAuth 2.0 (Recommended — Works With MFA & Security Defaults)
Use this if your Microsoft 365 tenant blocks Basic Auth / SMTP AUTH:
1. Open **Microsoft Entra Admin Center** → **App registrations** → **New registration** (name: `HEOSL File Share Mailer`).
2. Under **API permissions** → **Add a permission** → **Microsoft Graph** → **Application permissions** → add **`Mail.Send`** → click **Grant admin consent**.
3. *(Recommended security hardening)* Restrict the app to ONLY the `fileshare@heosl.com` mailbox using an Exchange Online Application Access Policy.
4. Under **Certificates & secrets**, create a Client Secret and copy the **Tenant ID**, **Client ID**, and **Client Secret** into `.env`:
   ```env
   MAIL_DRIVER=msgraph
   MSGRAPH_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   MSGRAPH_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   MSGRAPH_CLIENT_SECRET=YOUR_CLIENT_SECRET_VALUE
   MSGRAPH_SENDER_EMAIL=fileshare@heosl.com
   ```

### Office 365 — Option 2: Authenticated SMTP (`smtp.office365.com`)
Use this if your IT Admin enables **Authenticated SMTP (SMTP AUTH)** for a licensed sender mailbox (e.g. `fileshare@heosl.com`) in **Microsoft 365 Admin Center → Users → Active users → Mail → Manage email apps → Authenticated SMTP**:
```env
MAIL_DRIVER=smtp
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=fileshare@heosl.com
SMTP_PASS=YOUR_MAILBOX_OR_APP_PASSWORD
SMTP_FROM_NAME="HERITAGE (HEOSL) File Share"
SMTP_FROM_EMAIL=fileshare@heosl.com
```
*(Note: If you see `535 5.7.139 Authentication unsuccessful`, SMTP AUTH or Security Defaults is blocking Basic Auth — switch to Option 1 above or Option 3 below.)*

### Office 365 — Option 3: Exchange Online IP-Based SMTP Relay Connector
No password or MFA required — Exchange authenticates your Ubuntu server's static public IP:
1. In **Exchange Admin Center → Mail flow → Connectors**, create a connector from **Your organization's email server** to **Office 365**, authenticated by your Ubuntu server's static IP, and add your server IP to your domain's SPF record.
2. Configure `.env`:
   ```env
   MAIL_DRIVER=smtp
   SMTP_HOST=heosl-com.mail.protection.outlook.com
   SMTP_PORT=25
   SMTP_SECURE=false
   SMTP_USER=
   SMTP_PASS=
   SMTP_FROM_NAME="HERITAGE (HEOSL) File Share"
   SMTP_FROM_EMAIL=fileshare@heosl.com
   ```

### Gmail / Google Workspace (Quick Testing Option)
1. Enable 2-Step Verification on the Google account and generate a 16-character **App Password** under Google Account → Security → App Passwords.
2. Configure `.env`:
   ```env
   MAIL_DRIVER=smtp
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=fileshare@gmail.com
   SMTP_PASS=xxxx xxxx xxxx xxxx
   SMTP_FROM_NAME="HERITAGE (HEOSL) File Share"
   SMTP_FROM_EMAIL=fileshare@gmail.com
   ```

---

## 5. Create the First Admin User & Verify Health

1. Confirm all containers are healthy:
   ```bash
   docker compose ps
   curl -fsS https://files.company.com/api/health
   ```
2. Run the idempotent admin bootstrap script:
   ```bash
   docker compose exec api npm run prisma:seed
   ```
3. Log in at `https://files.company.com/login` with your `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD`, then immediately remove `INITIAL_ADMIN_PASSWORD` from `.env` (or rotate it in the portal).
4. Use **Administration → User Management** to provision additional Staff and Admin accounts.

---

## 6. Nightly PostgreSQL Backups (Including `audit_logs`) & Restore

### Enable Automated Nightly Backups (30-Day Retention)
```bash
chmod +x /opt/heosl-fileshare/infra/scripts/backup-postgres.sh
chmod +x /opt/heosl-fileshare/infra/scripts/restore-postgres.sh

# Test one manual backup immediately
sudo /opt/heosl-fileshare/infra/scripts/backup-postgres.sh

# Schedule nightly at 02:30 AM via root crontab
sudo crontab -e
# Add this line:
30 2 * * * /opt/heosl-fileshare/infra/scripts/backup-postgres.sh >> /var/log/heosl-backup.log 2>&1
```

Every backup:
- Dumps the full schema, triggers, sequences, operational tables, and the **entire permanent `audit_logs` table**.
- Logs the verified `audit_logs` row count, validates `gzip` integrity, and writes a `.sha256` checksum file.
- Automatically prunes backup files older than 30 days (`BACKUP_RETENTION_DAYS=30`).
- **Recommendation**: Sync `/data/heosl-backups/postgres/` nightly to a secondary NAS or off-server company backup share via `rsync`.

### Restoring from Backup
```bash
sudo /opt/heosl-fileshare/infra/scripts/restore-postgres.sh \
  /data/heosl-backups/postgres/heosl_pg_YYYYMMDDTHHMMSSZ.sql.gz
```
The script verifies the SHA-256 checksum, safely pauses `api` and `worker`, restores the database (including `audit_logs` and its immutability triggers), reports the restored `audit_logs` row count, and restarts the services.

---

## 7. Updating the Application

```bash
cd /opt/heosl-fileshare

# 1. Take a fresh safety backup first
sudo ./infra/scripts/backup-postgres.sh

# 2. Pull latest release code
git pull origin main

# 3. Rebuild containers and apply any new Prisma migrations automatically
docker compose up -d --build

# 4. Verify health
curl -fsS https://files.company.com/api/health
```

---

## 8. Local Development & Automated Tests

```bash
# Install dependencies (Node.js 20+ required)
npm install

# Generate Prisma client & run unit tests (OTP, expiry, deletion rules,
# audit-log immutability, 300 GB storage quota, monthly dashboard filtering)
npm run prisma:generate
npm test

# Optional: run live PostgreSQL immutability trigger integration test
RUN_DB_INTEGRATION_TESTS=1 npm test
```

### Logs & Health Monitoring
- **Health endpoint**: `GET /api/health` (returns HTTP `200` when PostgreSQL, Redis, and `/data/heosl-files` are healthy, or `503` if degraded).
- **Rotating logs**: Stored in `/var/log/heosl-fileshare/` (`heosl-api-YYYY-MM-DD.log` retained 30 days; `heosl-error-YYYY-MM-DD.log` retained 60 days).
- **Live container logs**: `docker compose logs -f api worker caddy`
