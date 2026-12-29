import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

const upload = multer({
  dest: env.uploadTmpDir,
  limits: { fileSize: 200 * 1024 * 1024 },
});

const PROTECTED_PATHS = new Set([
  '/',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib64',
  '/opt',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/srv',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
  '/var/www',
]);

router.get('/list', (req, res) => {
  const rawPath = typeof req.query.path === 'string' && req.query.path.trim()
    ? req.query.path.trim()
    : env.vpsScanRoot;

  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: `Percorso non trovato: ${resolved}` });
    return;
  }

  try {
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      res.status(400).json({ error: 'Il percorso non è una directory' });
      return;
    }

    const entries = fs.readdirSync(resolved, { withFileTypes: true }).map((entry) => {
      const full = path.join(resolved, entry.name);
      let sizeBytes = 0;
      let mtime = '';
      let isDir = entry.isDirectory();
      try {
        const s = fs.statSync(full);
        sizeBytes = s.size;
        mtime = s.mtime.toISOString();
        isDir = s.isDirectory();
      } catch {
        // ignore broken symlinks / unreadable
      }
      return {
        name: entry.name,
        path: full,
        isDirectory: isDir,
        isSymlink: entry.isSymbolicLink(),
        sizeBytes,
        mtime,
      };
    });

    entries.sort(
      (a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name)
    );

    res.json({
      currentPath: resolved,
      parentPath: resolved === '/' ? null : path.dirname(resolved),
      entries,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Impossibile leggere la cartella: ${msg}` });
  }
});

router.get('/read', (req, res) => {
  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!rawPath) {
    res.status(400).json({ error: 'Parametro path mancante' });
    return;
  }

  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File non trovato' });
    return;
  }

  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    res.status(400).json({ error: 'Impossibile aprire una directory come testo' });
    return;
  }
  if (stat.size > 1.5 * 1024 * 1024) {
    res.status(400).json({ error: 'File troppo grande per l’editor in-browser (> 1.5 MB)' });
    return;
  }

  const content = fs.readFileSync(resolved, 'utf-8');
  res.json({ path: resolved, sizeBytes: stat.size, content });
});

router.put('/write', (req, res) => {
  const { path: targetPath, content } = req.body as { path?: string; content?: string };
  if (!targetPath || typeof content !== 'string') {
    res.status(400).json({ error: 'path e content obbligatori' });
    return;
  }

  const resolved = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf-8');
  res.json({ ok: true, path: resolved });
});

router.post('/mkdir', (req, res) => {
  const { path: targetPath } = req.body as { path?: string };
  if (!targetPath) {
    res.status(400).json({ error: 'path obbligatorio' });
    return;
  }

  const resolved = path.resolve(targetPath);
  fs.mkdirSync(resolved, { recursive: true });
  res.status(201).json({ ok: true, path: resolved });
});

router.post('/rename', (req, res) => {
  const { oldPath, newPath } = req.body as { oldPath?: string; newPath?: string };
  if (!oldPath || !newPath) {
    res.status(400).json({ error: 'oldPath e newPath obbligatori' });
    return;
  }

  const src = path.resolve(oldPath);
  const dst = path.resolve(newPath);
  if (PROTECTED_PATHS.has(src)) {
    res.status(403).json({ error: 'Percorso di sistema protetto' });
    return;
  }
  if (!fs.existsSync(src)) {
    res.status(404).json({ error: 'Origine non trovata' });
    return;
  }
  fs.renameSync(src, dst);
  res.json({ ok: true, path: dst });
});

router.post('/upload', upload.single('file'), (req, res) => {
  const file = req.file;
  const targetDir = typeof req.body.dir === 'string' ? req.body.dir.trim() : '';
  if (!file || !targetDir) {
    if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    res.status(400).json({ error: 'File o directory di destinazione mancante' });
    return;
  }

  try {
    const resolvedDir = path.resolve(targetDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    const safeName = path.basename(file.originalname);
    const dest = path.join(resolvedDir, safeName);
    fs.renameSync(file.path, dest);
    res.json({ ok: true, path: dest });
  } catch (err) {
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

router.get('/download', (req, res) => {
  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!rawPath) {
    res.status(400).json({ error: 'Parametro path mancante' });
    return;
  }
  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.status(404).json({ error: 'File non trovato' });
    return;
  }
  res.download(resolved, path.basename(resolved));
});

router.delete('/', (req, res) => {
  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!rawPath) {
    res.status(400).json({ error: 'Parametro path mancante' });
    return;
  }
  const resolved = path.resolve(rawPath);
  if (PROTECTED_PATHS.has(resolved)) {
    res.status(403).json({ error: 'Impossibile eliminare un percorso di sistema protetto' });
    return;
  }
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Percorso non trovato' });
    return;
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  res.json({ ok: true });
});

export default router;
