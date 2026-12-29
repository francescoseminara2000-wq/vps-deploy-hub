import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface Pm2ProcessInfo {
  name: string;
  pm_id: number;
  status: string;
  memoryBytes: number;
  cpuPercent: number;
  cwd?: string;
  script?: string;
  uptimeMs?: number;
}

export async function listPm2Processes(): Promise<{ available: boolean; processes: Pm2ProcessInfo[] }> {
  try {
    const { stdout } = await execFileAsync('pm2', ['jlist'], { timeout: 5000 });
    const parsed = JSON.parse(stdout || '[]') as Array<{
      name?: string;
      pm_id?: number;
      pm2_env?: {
        status?: string;
        pm_cwd?: string;
        pm_exec_path?: string;
        pm_uptime?: number;
      };
      monit?: {
        memory?: number;
        cpu?: number;
      };
    }>;

    const processes: Pm2ProcessInfo[] = parsed.map((p) => ({
      name: p.name || 'unknown',
      pm_id: p.pm_id ?? -1,
      status: p.pm2_env?.status || 'unknown',
      memoryBytes: p.monit?.memory ?? 0,
      cpuPercent: p.monit?.cpu ?? 0,
      cwd: p.pm2_env?.pm_cwd,
      script: p.pm2_env?.pm_exec_path,
      uptimeMs: p.pm2_env?.pm_uptime ? Date.now() - p.pm2_env.pm_uptime : undefined,
    }));

    return { available: true, processes };
  } catch {
    return { available: false, processes: [] };
  }
}

export async function controlPm2Process(
  pm2Name: string,
  action: 'start' | 'stop' | 'restart'
): Promise<{ ok: boolean; output: string }> {
  if (!/^[a-zA-Z0-9_.-]+$/.test(pm2Name)) {
    throw new Error('Nome processo PM2 non valido');
  }

  try {
    const { stdout, stderr } = await execFileAsync('pm2', [action, pm2Name], { timeout: 10000 });
    return { ok: true, output: (stdout || stderr || '').trim() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, output: msg };
  }
}

export async function getPm2Logs(pm2Name: string, lines = 80): Promise<{ ok: boolean; logs: string }> {
  if (!/^[a-zA-Z0-9_.-]+$/.test(pm2Name)) {
    throw new Error('Nome processo PM2 non valido');
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      'pm2',
      ['logs', pm2Name, '--lines', String(lines), '--nostream'],
      { timeout: 5000 }
    );
    return { ok: true, logs: (stdout + '\n' + stderr).trim() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, logs: `Impossibile leggere i log PM2: ${msg}` };
  }
}
