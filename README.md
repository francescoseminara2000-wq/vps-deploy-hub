# VPS Deploy Hub

Piattaforma self-hosted per:
- **Quick Drop (Mini-Netlify):** caricamento rapido di archivi `.zip` (siti statici / SPA React-Vite) con rilascio atomico (`releases/` + symlink `current`) e **rollback 1-click**.
- **VPS Scanner & Manager:** rilevamento automatico di progetti esistenti in `/var/www`, processi **PM2** e configurazioni **Nginx**, con importazione e controllo (Start/Stop/Restart/Log).
- **Routing senza dominio base:** esposizione immediata tramite sottocartelle su IP (`/sites/<slug>/`) e host dinamici `<slug>.<IP>.nip.io`, pronta per sottodomini `*.tuodominio.it` e domini custom.

## Stack Tecnologico
- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide React
- **Backend:** Node.js, TypeScript, Express, Prisma ORM (SQLite), JWT, Bcrypt, Multer, AdmZip
- **Produzione target:** Ubuntu LTS + Nginx + PM2

## Avvio Rapido in Locale

### 1. Backend
```bash
cd backend
cp .env.example .env
npm install
npm run db:push
npm run dev
```
Il backend parte su `http://localhost:3010` e crea automaticamente l'utente admin iniziale (`ADMIN_EMAIL` / `ADMIN_PASSWORD` da `.env`).

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Apri `http://localhost:5173`.

## Setup su VPS Ubuntu
1. Clona il repo in `/var/www/vps-deploy-hub`.
2. Configura `backend/.env` impostando `DEPLOY_ROOT="/var/www/deployments"`, `PUBLIC_BASE_IP="<IP_DEL_TUO_VPS>"` e `ENABLE_SYSTEM_COMMANDS="true"`.
3. Installa l'helper Nginx per il reload sicuro:
   ```bash
   sudo cp deploy/vps-panel-helper.sh /usr/local/bin/vps-panel-helper
   sudo chmod 755 /usr/local/bin/vps-panel-helper
   ```
   Aggiungi in `/etc/sudoers.d/vps-panel`:
   ```
   <utente_pm2> ALL=(root) NOPASSWD: /usr/local/bin/vps-panel-helper *
   ```
4. Compila backend e frontend (`npm run build` in entrambe le cartelle) e avvia il backend con PM2 (`pm2 start dist/server.js --name vps-deploy-hub`).
