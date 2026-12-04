# Deploying HERITAGE (HEOSL) Live on Vercel + Supabase

This guide puts the full multi-user **HERITAGE (HEOSL) Secure File-Sharing** app online in ~5 minutes using **Supabase** (PostgreSQL + Storage) and **Vercel** (Next.js App + API routes).

---

## Step 1 — Run the One-Click SQL Setup in Supabase
1. Open your Supabase project: **HEOSL Secure File Sharing** (`https://mkmqedyigalhehymyrtx.supabase.co`).
2. In the left sidebar, click **SQL Editor** → **New query**.
3. Copy the entire contents of `infra/supabase/setup.sql` and click **Run**.
   - Creates all tables (`users`, `files`, `recipients`, `otp_tokens`, `download_logs`, `audit_logs`).
   - Installs PostgreSQL immutability triggers on `audit_logs` (blocks `UPDATE`, `DELETE`, `TRUNCATE`).
   - Creates the private Storage bucket `heosl-files` (accepts `.zip`, `.pdf`, and all file types).
   - Creates your initial Admin user: **`admin@heosl.com`** / **`Admin@Heosl2026!`** *(change password after first login!)*.

## Step 2 — Copy Your Supabase Service Role Key
1. In Supabase, go to **Project Settings** (gear icon) → **API**.
2. Copy:
   - **Project URL:** `https://mkmqedyigalhehymyrtx.supabase.co`
   - **`service_role` secret key** *(keep this private — ONLY paste it into Vercel Environment Variables, never in frontend/Git)*.

## Step 3 — Push This Repo to GitHub
Create an empty **Private** repository on https://github.com/new, then push from PowerShell:
```powershell
cd "C:\Users\it.intern\OneDrive - HEOSL\Documents\AYO's work\heosl-file-sharing"
git init
git add .
git status   # Confirm .env is NOT listed!
git commit -m "Initial HERITAGE (HEOSL) secure file-sharing platform"
git branch -M main
git remote add origin https://github.com/<YOUR-USERNAME>/<YOUR-REPO>.git
git push -u origin main
```

## Step 4 — Deploy on Vercel
1. Go to https://vercel.com/new and import your GitHub repository.
2. **CRITICAL:** Set **Root Directory** to **`frontend`** (click *Edit* next to Root Directory and pick `frontend`).
3. Add these **Environment Variables** in Vercel:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://mkmqedyigalhehymyrtx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | *(paste your Supabase `service_role` key)* |
| `SUPABASE_STORAGE_BUCKET` | `heosl-files` |
| `JWT_ACCESS_SECRET` | *(generate any 64+ char random string)* |
| `OTP_HMAC_SECRET` | *(generate a different 64+ char random string)* |
| `DOWNLOAD_URL_SECRET` | *(generate a different 64+ char random string)* |
| `MAX_FILE_SIZE_BYTES` | `52428800` *(50 MB on Supabase Free; change to `1610612736` on Supabase Pro)* |
| `STORAGE_QUOTA_BYTES` | `1073741824` *(1 GB on Supabase Free; change to `322122547200` on Pro)* |
| `NEXT_PUBLIC_MAX_FILE_SIZE_BYTES` | `52428800` |
| `MAIL_DRIVER` | `smtp` |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_SECURE` | `false` |
| `SMTP_USER` | `ajumobiayomipo@gmail.com` |
| `SMTP_PASS` | *(paste a fresh 16-char Google App Password)* |
| `SMTP_FROM_NAME` | `HERITAGE (HEOSL) File Share` |
| `SMTP_FROM_EMAIL` | `ajumobiayomipo@gmail.com` |

4. Click **Deploy**!
5. Once live, open `https://<your-project>.vercel.app/login` and sign in with:
   - **Email:** `admin@heosl.com`
   - **Password:** `Admin@Heosl2026!`
6. Go to **Administration → User Management** to create `User` and `Admin` accounts — anyone you add can now log in from their own laptop or phone anywhere!
