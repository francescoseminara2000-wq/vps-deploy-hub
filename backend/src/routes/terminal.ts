import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { requireAuth, type AuthPayload } from '../middleware/auth';

const router = Router();
const CWD_MARKER = '__VPS_HUB_CWD__:';

interface TerminalEvent {
  type: 'stdout' | 'stderr' | 'cwd' | 'exit';
  data: string;
}

interface TerminalSession {
  id: string;
  proc: ChildProcessWithoutNullStreams;
  cwd: string;
  done: boolean;
  exitCode: number | null;
  buffer: TerminalEvent[];
  clients: Set<Response>;
}

const sessions = new Map<string, TerminalSession>();

function emitEvent(session: TerminalSession, ev: TerminalEvent) {
  session.buffer.push(ev);
  if (session.buffer.length > 1000) {
    session.buffer.shift();
  }
  const payload = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of session.clients) {
    res.write(payload);
  }
}

function cleanupSessionLater(id: string) {
  setTimeout(() => {
    sessions.delete(id);
  }, 5 * 60 * 1000);
}

// SSE stream endpoint (accepts ?token=... because EventSource cannot send Authorization header)
router.get('/stream/:sessionId', (req, res) => {
  const token =
    typeof req.query.token === 'string'
      ? req.query.token
      : req.headers.authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    res.status(401).json({ error: 'Token mancante' });
    return;
  }
  try {
    jwt.verify(token, env.jwtSecret) as AuthPayload;
  } catch {
    res.status(401).json({ error: 'Token non valido' });
    return;
  }

  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: 'Sessione terminale non trovata' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  for (const ev of session.buffer) {
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
  }

  if (session.done) {
    res.end();
    return;
  }

  session.clients.add(res);
  req.on('close', () => {
    session.clients.delete(res);
  });
});

router.use(requireAuth);

router.post('/start', (req, res) => {
  const { command, cwd } = req.body as { command?: string; cwd?: string };
  if (!command || !command.trim()) {
    res.status(400).json({ error: 'Comando vuoto' });
    return;
  }

  const defaultCwd = fs.existsSync(env.vpsScanRoot) ? env.vpsScanRoot : process.cwd();
  const workingDir = cwd && fs.existsSync(path.resolve(cwd)) ? path.resolve(cwd) : defaultCwd;
  const sessionId = crypto.randomBytes(12).toString('hex');

  const psAliases = `shopt -s expand_aliases\nalias dir='ls -la'\nalias where='which'\nalias copy='cp'\nalias move='mv'\nalias del='rm -i'`;
  const wrapped = `${psAliases}\n${command}\n__EXIT_CODE=$?\necho "${CWD_MARKER}$(pwd)"\nexit $__EXIT_CODE`;
  const proc = spawn('/bin/bash', ['-c', wrapped], {
    cwd: workingDir,
    env: {
      ...process.env,
      PAGER: 'cat',
      TERM: 'xterm-256color',
      FORCE_COLOR: '0',
    },
  });

  const session: TerminalSession = {
    id: sessionId,
    proc,
    cwd: workingDir,
    done: false,
    exitCode: null,
    buffer: [],
    clients: new Set(),
  };
  sessions.set(sessionId, session);

  proc.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf-8');
    const idx = text.indexOf(CWD_MARKER);
    if (idx !== -1) {
      const before = text.slice(0, idx);
      if (before) emitEvent(session, { type: 'stdout', data: before });
      const nextCwd = text
        .slice(idx + CWD_MARKER.length)
        .trim()
        .split('\n')[0]
        .trim();
      if (nextCwd) {
        session.cwd = nextCwd;
        emitEvent(session, { type: 'cwd', data: nextCwd });
      }
    } else {
      emitEvent(session, { type: 'stdout', data: text });
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    emitEvent(session, { type: 'stderr', data: chunk.toString('utf-8') });
  });

  proc.on('close', (code) => {
    session.done = true;
    session.exitCode = code ?? 0;
    emitEvent(session, { type: 'exit', data: String(session.exitCode) });
    for (const client of session.clients) {
      client.end();
    }
    session.clients.clear();
    cleanupSessionLater(sessionId);
  });

  proc.on('error', (err) => {
    emitEvent(session, { type: 'stderr', data: `${err.message}\n` });
    session.done = true;
    session.exitCode = 1;
    emitEvent(session, { type: 'exit', data: '1' });
    cleanupSessionLater(sessionId);
  });

  res.status(201).json({ sessionId, cwd: workingDir });
});

router.post('/input/:sessionId', (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session || session.done) {
    res.status(404).json({ error: 'Nessun processo attivo per questa sessione' });
    return;
  }

  const input = typeof req.body?.input === 'string' ? req.body.input : '\n';
  session.proc.stdin.write(input);
  res.json({ ok: true });
});

router.post('/kill/:sessionId', (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session || session.done) {
    res.json({ ok: true, alreadyDone: true });
    return;
  }

  session.proc.kill('SIGINT');
  setTimeout(() => {
    if (!session.done) session.proc.kill('SIGKILL');
  }, 1500);
  res.json({ ok: true });
});

router.post('/complete', (req, res) => {
  const { partial, cwd } = req.body as { partial?: string; cwd?: string };
  const workingDir = cwd && fs.existsSync(path.resolve(cwd)) ? path.resolve(cwd) : process.cwd();
  const token = (partial || '').trim();
  if (!token) {
    res.json({ matches: [] });
    return;
  }

  try {
    const isAbs = token.startsWith('/');
    const baseDir = isAbs
      ? path.dirname(token.endsWith('/') ? token + 'x' : token)
      : path.resolve(workingDir, path.dirname(token));
    const prefix = token.endsWith('/') ? '' : path.basename(token);

    if (!fs.existsSync(baseDir)) {
      res.json({ matches: [] });
      return;
    }

    const matches = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((e) => e.name.startsWith(prefix))
      .slice(0, 20)
      .map((e) => {
        const dirPart = token.includes('/') ? token.slice(0, token.lastIndexOf('/') + 1) : '';
        return `${dirPart}${e.name}${e.isDirectory() ? '/' : ''}`;
      });

    res.json({ matches });
  } catch {
    res.json({ matches: [] });
  }
});

export default router;
