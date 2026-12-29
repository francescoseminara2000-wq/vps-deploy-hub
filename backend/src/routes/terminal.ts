import { exec } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { Router } from 'express';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';

const execAsync = promisify(exec);
const router = Router();

router.use(requireAuth);

const CWD_MARKER = '__VPS_HUB_CWD__:';

router.post('/exec', async (req, res) => {
  const { command, cwd } = req.body as { command?: string; cwd?: string };
  if (!command || !command.trim()) {
    res.status(400).json({ error: 'Comando vuoto' });
    return;
  }

  const defaultCwd = fs.existsSync(env.vpsScanRoot) ? env.vpsScanRoot : process.cwd();
  const workingDir = cwd && fs.existsSync(path.resolve(cwd)) ? path.resolve(cwd) : defaultCwd;

  const wrapped = `${command}\n__EXIT_CODE=$?\necho "${CWD_MARKER}$(pwd)"\nexit $__EXIT_CODE`;

  try {
    const { stdout, stderr } = await execAsync(wrapped, {
      cwd: workingDir,
      shell: '/bin/bash',
      timeout: 60000,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, PAGER: 'cat', TERM: 'xterm-256color' },
    });

    const { cleanOut, nextCwd } = extractCwd(stdout, workingDir);
    res.json({
      ok: true,
      exitCode: 0,
      stdout: cleanOut,
      stderr: stderr || '',
      cwd: nextCwd,
    });
  } catch (err) {
    const e = err as {
      code?: number;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const { cleanOut, nextCwd } = extractCwd(e.stdout || '', workingDir);
    res.json({
      ok: false,
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout: cleanOut,
      stderr: e.stderr || e.message || 'Errore esecuzione comando',
      cwd: nextCwd,
    });
  }
});

function extractCwd(stdout: string, fallback: string): { cleanOut: string; nextCwd: string } {
  const idx = stdout.lastIndexOf(CWD_MARKER);
  if (idx === -1) {
    return { cleanOut: stdout, nextCwd: fallback };
  }
  const cleanOut = stdout.slice(0, idx).replace(/\n$/, '');
  const nextCwd = stdout
    .slice(idx + CWD_MARKER.length)
    .trim()
    .split('\n')[0]
    .trim();
  return { cleanOut, nextCwd: nextCwd || fallback };
}

export default router;
