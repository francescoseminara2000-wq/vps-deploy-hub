import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { env } from '../config/env';

const execFileAsync = promisify(execFile);

export function generateSftpPassword(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export function sanitizeSftpUsername(slug: string): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  return `hub_${clean || 'site'}`;
}

export async function provisionSftpAccount(
  username: string,
  homeDir: string,
  password: string
): Promise<{ systemApplied: boolean; message: string }> {
  if (!/^hub_[a-z0-9_]{1,24}$/.test(username)) {
    throw new Error('Username SFTP non valido');
  }

  const resolvedHome = path.resolve(homeDir);
  fs.mkdirSync(resolvedHome, { recursive: true });

  if (!env.enableSystemCommands) {
    return {
      systemApplied: false,
      message:
        'ENABLE_SYSTEM_COMMANDS=false: account registrato nel pannello (utente Linux non creato in modalità dev).',
    };
  }

  try {
    await execFileAsync(
      'sudo',
      ['/usr/local/bin/vps-panel-helper', 'create-sftp', username, resolvedHome],
      { input: `${password}\n` } as never
    );
    return {
      systemApplied: true,
      message: 'Account SFTP di sistema creato e configurato con successo.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      systemApplied: false,
      message: `Errore creazione utente SFTP: ${msg}`,
    };
  }
}

export async function removeSftpAccount(username: string): Promise<{
  systemApplied: boolean;
  message: string;
}> {
  if (!/^hub_[a-z0-9_]{1,24}$/.test(username)) {
    throw new Error('Username SFTP non valido');
  }

  if (!env.enableSystemCommands) {
    return {
      systemApplied: false,
      message: 'Account rimosso dal pannello (modalità dev).',
    };
  }

  try {
    await execFileAsync('sudo', ['/usr/local/bin/vps-panel-helper', 'delete-sftp', username]);
    return { systemApplied: true, message: 'Utente SFTP rimosso dal sistema.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { systemApplied: false, message: `Errore rimozione SFTP: ${msg}` };
  }
}
