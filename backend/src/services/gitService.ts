import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { controlPm2Process } from './pm2Service';

const execFileAsync = promisify(execFile);

export interface GitCommit {
  hash: string;
  message: string;
  author: string;
  date: string;
}

export interface GitStatusInfo {
  isGit: boolean;
  branch?: string;
  remoteUrl?: string;
  dirtyCount?: number;
  commits?: GitCommit[];
}

export function buildAuthRepoUrl(repoUrl: string, token?: string): string {
  if (!token?.trim()) return repoUrl.trim();
  const clean = repoUrl.trim();
  if (clean.startsWith('https://')) {
    return clean.replace('https://', `https://x-access-token:${encodeURIComponent(token.trim())}@`);
  }
  return clean;
}

export async function cloneGitHubRepo(params: {
  repoUrl: string;
  targetDir: string;
  branch?: string;
  token?: string;
}): Promise<string> {
  const { repoUrl, targetDir, branch, token } = params;
  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
    throw new Error(`La cartella di destinazione esiste già e non è vuota: ${targetDir}`);
  }

  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  const authUrl = buildAuthRepoUrl(repoUrl, token);
  const args = ['clone'];
  if (branch?.trim()) {
    args.push('-b', branch.trim());
  }
  args.push(authUrl, targetDir);

  const { stdout, stderr } = await execFileAsync('git', args, { timeout: 120000 });
  // Strip token from remote origin URL if one was embedded so it's never stored in .git/config
  if (token?.trim()) {
    await execFileAsync('git', ['remote', 'set-url', 'origin', repoUrl.trim()], {
      cwd: targetDir,
    }).catch(() => {});
  }
  return (stdout + '\n' + stderr).trim();
}

export async function getGitStatus(projectRoot: string): Promise<GitStatusInfo> {
  if (!fs.existsSync(path.join(projectRoot, '.git'))) {
    return { isGit: false };
  }

  try {
    const [branchRes, remoteRes, statusRes, logRes] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: projectRoot }),
      execFileAsync('git', ['remote', 'get-url', 'origin'], { cwd: projectRoot }).catch(() => ({
        stdout: '',
      })),
      execFileAsync('git', ['status', '--porcelain'], { cwd: projectRoot }),
      execFileAsync(
        'git',
        ['log', '-n', '6', '--pretty=format:%h|%s|%an|%ar'],
        { cwd: projectRoot }
      ).catch(() => ({ stdout: '' })),
    ]);

    const commits: GitCommit[] = logRes.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, message, author, date] = line.split('|');
        return { hash, message, author, date };
      });

    const dirtyCount = statusRes.stdout.split('\n').filter(Boolean).length;

    return {
      isGit: true,
      branch: branchRes.stdout.trim(),
      remoteUrl: remoteRes.stdout.trim(),
      dirtyCount,
      commits,
    };
  } catch {
    return { isGit: false };
  }
}

export async function pullAndDeployProject(project: {
  rootPath: string;
  gitBranch?: string | null;
  deployScript?: string | null;
  buildCommand?: string | null;
  pm2Name?: string | null;
}): Promise<{ ok: boolean; output: string }> {
  const logs: string[] = [];

  try {
    if (fs.existsSync(path.join(project.rootPath, '.git'))) {
      const branch = project.gitBranch?.trim() || '';
      const pullArgs = branch ? ['pull', 'origin', branch] : ['pull'];
      const { stdout, stderr } = await execFileAsync('git', pullArgs, {
        cwd: project.rootPath,
        timeout: 120000,
      });
      logs.push(`$ git ${pullArgs.join(' ')}\n${(stdout + '\n' + stderr).trim()}`);
    }

    if (project.deployScript) {
      const scriptPath = path.resolve(project.rootPath, project.deployScript);
      if (fs.existsSync(scriptPath)) {
        const { stdout, stderr } = await execFileAsync('bash', [scriptPath], {
          cwd: project.rootPath,
          timeout: 180000,
        });
        logs.push(`$ bash ${project.deployScript}\n${(stdout + '\n' + stderr).trim()}`);
      }
    } else if (project.buildCommand) {
      const { stdout, stderr } = await execFileAsync('sh', ['-c', project.buildCommand], {
        cwd: project.rootPath,
        timeout: 180000,
      });
      logs.push(`$ ${project.buildCommand}\n${(stdout + '\n' + stderr).trim()}`);
    }

    if (project.pm2Name) {
      const pm2Res = await controlPm2Process(project.pm2Name, 'restart');
      logs.push(`$ pm2 restart ${project.pm2Name}\n${pm2Res.output || (pm2Res.ok ? 'OK' : 'ERR')}`);
    }

    return { ok: true, output: logs.join('\n\n') };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logs.push(`ERRORE: ${msg}`);
    return { ok: false, output: logs.join('\n\n') };
  }
}
