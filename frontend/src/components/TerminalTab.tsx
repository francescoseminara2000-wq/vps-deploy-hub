import React, { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, Play, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';

interface Props {
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface HistoryEntry {
  id: number;
  cwd: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
}

const QUICK_COMMANDS = [
  'pm2 status',
  'pm2 logs --lines 25 --nostream',
  'nginx -t',
  'df -h',
  'free -h',
  'ss -tulpn',
];

export default function TerminalTab({ onToast }: Props) {
  const [cwd, setCwd] = useState('/var/www');
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  async function runCommand(rawCmd: string) {
    const cmd = rawCmd.trim();
    if (!cmd) return;

    if (cmd === 'clear') {
      setEntries([]);
      setInput('');
      return;
    }

    setRunning(true);
    setCmdHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setInput('');

    try {
      const res = await apiFetch<{
        ok: boolean;
        exitCode: number;
        stdout: string;
        stderr: string;
        cwd: string;
      }>('/api/terminal/exec', {
        method: 'POST',
        body: JSON.stringify({ command: cmd, cwd }),
      });

      setEntries((prev) => [
        ...prev,
        {
          id: Date.now(),
          cwd,
          command: cmd,
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode,
        },
      ]);
      if (res.cwd) setCwd(res.cwd);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore esecuzione comando');
    } finally {
      setRunning(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(cmdHistory.length - 1, historyIdx + 1);
      if (cmdHistory[next] !== undefined) {
        setHistoryIdx(next);
        setInput(cmdHistory[next]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = historyIdx - 1;
      if (next < 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        setHistoryIdx(next);
        setInput(cmdHistory[next] || '');
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <TerminalIcon className="w-5 h-5 text-emerald-400" />
            Command Line VPS
          </h2>
          <p className="text-xs text-slate-400">
            Esegui comandi bash direttamente sul server (supporta <code>cd</code> persistente e
            cronologia con ↑ / ↓).
          </p>
        </div>
        <button
          onClick={() => setEntries([])}
          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
        >
          <Trash2 className="w-3.5 h-3.5" /> Pulisci
        </button>
      </div>

      {/* Quick commands */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_COMMANDS.map((q) => (
          <button
            key={q}
            onClick={() => runCommand(q)}
            disabled={running}
            className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300"
          >
            $ {q}
          </button>
        ))}
      </div>

      {/* Terminal Output */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs h-[55vh] overflow-auto space-y-4 shadow-inner">
        {entries.length === 0 && (
          <div className="text-slate-500">
            Terminale pronto in <span className="text-emerald-400">{cwd}</span>. Scrivi un comando
            qui sotto o clicca uno dei comandi rapidi.
          </div>
        )}

        {entries.map((entry) => (
          <div key={entry.id} className="space-y-1">
            <div className="flex items-center gap-2 text-slate-300">
              <span className="text-emerald-400 font-semibold">{entry.cwd}</span>
              <span className="text-slate-500">#</span>
              <span className="text-white">{entry.command}</span>
              {entry.exitCode !== 0 && (
                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">
                  exit {entry.exitCode}
                </span>
              )}
            </div>
            {entry.stdout && (
              <pre className="whitespace-pre-wrap text-slate-200 leading-relaxed pl-2 border-l border-slate-800">
                {entry.stdout}
              </pre>
            )}
            {entry.stderr && (
              <pre className="whitespace-pre-wrap text-amber-300 leading-relaxed pl-2 border-l border-amber-500/40">
                {entry.stderr}
              </pre>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runCommand(input);
        }}
        className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2"
      >
        <span className="text-xs font-mono text-emerald-400 shrink-0">{cwd} #</span>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Scrivi un comando (es. ls -la, pm2 list, systemctl status nginx)..."
          className="flex-1 bg-transparent text-xs font-mono text-white focus:outline-none"
          disabled={running}
          autoFocus
        />
        <button
          type="submit"
          disabled={running || !input.trim()}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Eseguo...' : 'Esegui'}
        </button>
      </form>
    </div>
  );
}
