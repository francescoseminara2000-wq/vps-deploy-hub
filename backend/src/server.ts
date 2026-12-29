import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express from 'express';
import { env } from './config/env';
import authRoutes, { ensureInitialAdmin } from './routes/auth';
import databaseRoutes from './routes/databases';
import filesRoutes from './routes/files';
import ftpRoutes from './routes/ftp';
import githubRoutes from './routes/github';
import projectRoutes from './routes/projects';
import scannerRoutes from './routes/scanner';
import systemRoutes from './routes/system';
import terminalRoutes from './routes/terminal';
import { sanitizeSlug } from './services/zipDeployService';

const app = express();

app.use(cors());
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'vps-deploy-hub',
    deployRoot: env.deployRoot,
    vpsScanRoot: env.vpsScanRoot,
    publicBaseIp: env.publicBaseIp,
    publicBaseDomain: env.publicBaseDomain || null,
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/scanner', scannerRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/ftp', ftpRoutes);
app.use('/api/databases', databaseRoutes);
app.use('/api/files', filesRoutes);
app.use('/api/github', githubRoutes);
app.use('/api/terminal', terminalRoutes);

// Built-in static preview server for /sites/:slug (useful in dev or without Nginx)
app.use('/sites/:slug', (req, res, next) => {
  const safeSlug = sanitizeSlug(req.params.slug);
  if (!safeSlug) {
    res.status(404).send('Progetto non trovato');
    return;
  }

  const currentDir = path.join(env.deployRoot, safeSlug, 'current');
  if (!fs.existsSync(currentDir)) {
    res.status(404).send('Nessuna release attiva trovata per questo progetto');
    return;
  }

  express.static(currentDir)(req, res, () => {
    const indexHtml = path.join(currentDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      res.sendFile(indexHtml);
    } else {
      next();
    }
  });
});

async function bootstrap(): Promise<void> {
  await ensureInitialAdmin();
  app.listen(env.port, () => {
    console.log(`[vps-deploy-hub] Backend in ascolto su http://localhost:${env.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Errore avvio server:', err);
  process.exit(1);
});
