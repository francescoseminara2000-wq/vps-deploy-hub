import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: parseInt(process.env.PORT || '3010', 10),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@localhost',
  adminPassword: process.env.ADMIN_PASSWORD || 'changeme123',
  deployRoot: path.resolve(process.env.DEPLOY_ROOT || './storage/deployments'),
  uploadTmpDir: path.resolve(process.env.UPLOAD_TMP_DIR || './storage/uploads'),
  vpsScanRoot: path.resolve(process.env.VPS_SCAN_ROOT || '/var/www'),
  publicBaseIp: process.env.PUBLIC_BASE_IP || '127.0.0.1',
  publicBaseDomain: (process.env.PUBLIC_BASE_DOMAIN || '').trim(),
  enableSystemCommands: process.env.ENABLE_SYSTEM_COMMANDS === 'true',
  nginxSitesAvailable: process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available',
  nginxSitesEnabled: process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled',
  mysqlAdminUrl: (process.env.MYSQL_ADMIN_URL || '').trim(),
  sqliteDbRoot: path.resolve(process.env.SQLITE_DB_ROOT || './storage/databases'),
};
