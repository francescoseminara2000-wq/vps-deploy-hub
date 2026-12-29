import React, { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, Play, Trash2, Square, CornerDownLeft, Loader2 } from 'lucide-react';
import { apiFetch, getToken } from '../api/client';

interface Props {
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface HistoryEntry {
  id: number;
  cwd: string;
  command: string;
  output: Array<{ kind: 'stdout' | 'stderr'; text: string }>;
  exitCode: number | null;
  running: boolean;
}

const QUICK_COMMANDS = [
  'pm2 status',
  'pm2 logs --lines 25 --nostream',
  'nginx -t',
  'df -h',
  'free -h',
  'ss -tulpn',
  'top -b -n 1 | head -n 20',
];

export default function TerminalTab({ onToast }: Props) {
  const [cwd, setCwd] = useState('/var/www');
  const [input, setInput] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [stdinInput, setStdinInput] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const bottomRef = useRef<HTMLDivElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  useEffect(() => {
    if (!activeSessionId) {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [activeSessionId]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  function stripAnsi(text: string): string {
    return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  }

  async function runCommand(rawCmd: string) {
    const cmd = rawCmd.trim();
    if (!cmd || activeSessionId) return;

    if (cmd === 'clear' || cmd === 'cls') {
      setEntries([]);
      setInput('');
      return;
    }

    setCmdHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setInput('');

    const entryId = Date.now();
    setEntries((prev) => [
      ...prev,
      { id: entryId, cwd, command: cmd, output: [], exitCode: null, running: true },
    ]);

    try {
      const { sessionId } = await apiFetch<{ sessionId: string; cwd: string }>(
        '/api/terminal/start',
        {
          method: 'POST',
          body: JSON.stringify({ command: cmd, cwd }),
        }
      );

      setActiveSessionId(sessionId);
      const token = getToken() || '';
      const es = new EventSource(
        `/api/terminal/stream/${sessionId}?token=${encodeURIComponent(token)}`
      );
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        const msg = JSON.parse(event.data) as {
          type: 'stdout' | 'stderr' | 'cwd' | 'exit';
          data: string;
        };

        if (msg.type === 'stdout' || msg.type === 'stderr') {
          const kind = msg.type;
          const cleanText = stripAnsi(msg.data);
          setEntries((prev) =>
            prev.map((e) =>
              e.id === entryId
                ? { ...e, output: [...e.output, { kind, text: cleanText }] }
                : e
            )
          );
        } else if (msg.type === 'cwd') {
          setCwd(msg.data);
        } else if (msg.type === 'exit') {
          const code = parseInt(msg.data, 10);
          setEntries((prev) =>
            prev.map((e) => (e.id === entryId ? { ...e, running: false, exitCode: code } : e))
          );
          setActiveSessionId(null);
          es.close();
          eventSourceRef.current = null;
        }
      };

      es.onerror = () => {
        setEntries((prev) =>
          prev.map((e) => (e.id === entryId && e.running ? { ...e, running: false } : e))
        );
        setActiveSessionId(null);
        es.close();
        eventSourceRef.current = null;
      };
    } catch (err) {
      setEntries((prev) =>
        prev.map((e) =>
          e.id === entryId
            ? {
                ...e,
                running: false,
                exitCode: 1,
                output: [
                  {
                    kind: 'stderr',
                    text: err instanceof Error ? err.message : 'Errore avvio comando',
                  },
                ],
              }
            : e
        )
      );
      onToast('err', err instanceof Error ? err.message : 'Errore avvio comando');
    }
  }

  async function sendStdin(textToSend: string) {
    if (!activeSessionId) return;
    try {
      await apiFetch(`/api/terminal/input/${activeSessionId}`, {
        method: 'POST',
        body: JSON.stringify({ input: textToSend }),
      });
      setStdinInput('');
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore invio input');
    }
  }

  async function killActiveProcess() {
    if (!activeSessionId) return;
    try {
      await apiFetch(`/api/terminal/kill/${activeSessionId}`, { method: 'POST' });
      onToast('ok', 'Segnale di interruzione (Ctrl+C) inviato');
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore interruzione');
    }
  }

  async function handleTabComplete() {
    const parts = input.split(/\s+/);
    const lastToken = parts[parts.length - 1] || '';
    if (!lastToken) return;
    try {
      const { matches } = await apiFetch<{ matches: string[] }>('/api/terminal/complete', {
        method: 'POST',
        body: JSON.stringify({ partial: lastToken, cwd }),
      });
      if (matches.length === 1) {
        parts[parts.length - 1] = matches[0];
        setInput(parts.join(' '));
      } else if (matches.length > 1) {
        onToast('ok', `Suggerimenti: ${matches.slice(0, 6).join('  ')}`);
      }
    } catch {
      // ignore
    }
  }

  function handleTextareaKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Tab') {
      e.preventDefault();
      handleTabComplete();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setEntries([]);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      runCommand(input);
    } else if (e.key === 'ArrowUp' && !input.includes('\n')) {
      e.preventDefault();
      const next = Math.min(cmdHistory.length - 1, historyIdx + 1);
      if (cmdHistory[next] !== undefined) {
        setHistoryIdx(next);
        setInput(cmdHistory[next]);
      }
    } else if (e.key === 'ArrowDown' && !input.includes('\n')) {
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
            Command Line VPS (Live Streaming)
          </h2>
          <p className="text-xs text-slate-400">
            Output in tempo reale, supporto comandi multi-riga (<code>Shift+Invio</code>) e invio
            input interattivo mentre il processo è attivo.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeSessionId ? (
            <span className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              In esecuzione ({elapsedSec}s)
            </span>
          ) : (
            <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono">
              Pronto
            </span>
          )}
          <button
            onClick={() => setEntries([])}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <Trash2 className="w-3.5 h-3.5" /> Pulisci
          </button>
        </div>
      </div>

      {/* Quick commands */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_COMMANDS.map((q) => (
          <button
            key={q}
            onClick={() => runCommand(q)}
            disabled={Boolean(activeSessionId)}
            className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-40"
          >
            $ {q}
          </button>
        ))}
      </div>

      {/* Terminal Output */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs h-[52vh] overflow-auto space-y-4 shadow-inner">
        {entries.length === 0 && (
          <div className="text-slate-500">
            Terminale attivo in <span className="text-emerald-400">{cwd}</span>. Premi{' '}
            <code>Invio</code> per eseguire, <code>Shift+Invio</code> per andare a capo.
          </div>
        )}

        {entries.map((entry) => (
          <div key={entry.id} className="space-y-1">
            <div className="flex items-center gap-2 text-slate-300">
              <span className="text-emerald-400 font-semibold">{entry.cwd}</span>
              <span className="text-slate-500">#</span>
              <span className="text-white whitespace-pre-wrap">{entry.command}</span>
              {entry.running ? (
                <Loader2 className="ml-auto w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
              ) : (
                entry.exitCode !== null && (
                  <span
                    className={`ml-auto text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                      entry.exitCode === 0
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-red-500/20 text-red-300'
                    }`}
                  >
                    exit {entry.exitCode}
                  </span>
                )
              )}
            </div>
            {entry.output.length > 0 && (
              <div className="pl-2 border-l border-slate-800 space-y-0.5">
                {entry.output.map((chunk, idx) => (
                  <span
                    key={idx}
                    className={`whitespace-pre-wrap leading-relaxed ${
                      chunk.kind === 'stderr' ? 'text-amber-300' : 'text-slate-200'
                    }`}
                  >
                    {chunk.text}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Interactive Stdin Bar when a process is running */}
      {activeSessionId ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
          <input
            type="text"
            value={stdinInput}
            onChange={(e) => setStdinInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                sendStdin(`${stdinInput}\n`);
              }
            }}
            placeholder="Invia input al processo in esecuzione (es. y, password, oppure premi Invio)..."
            className="flex-1 bg-transparent text-xs font-mono text-white focus:outline-none min-w-[220px]"
          />
          <button
            type="button"
            onClick={() => sendStdin(`${stdinInput}\n`)}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
          >
            <CornerDownLeft className="w-3.5 h-3.5" /> Invia / Invio
          </button>
          <button
            type="button"
            onClick={killActiveProcess}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 font-semibold text-xs"
          >
            <Square className="w-3.5 h-3.5" /> Stop (Ctrl+C)
          </button>
        </div>
      ) : (
        /* Command Input Bar */
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runCommand(input);
          }}
          className="flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2"
        >
          <span className="text-xs font-mono text-emerald-400 shrink-0 pt-1">{cwd} #</span>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            rows={input.includes('\n') ? Math.min(6, input.split('\n').length) : 1}
            placeholder="Scrivi o incolla comandi (Invio per eseguire, Shift+Invio per nuova riga)..."
            className="flex-1 bg-transparent text-xs font-mono text-white focus:outline-none resize-none py-1"
            autoFocus
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs shrink-0"
          >
            <Play className="w-3.5 h-3.5" /> Esegui
          </button>
        </form>
      )}
    </div>
  );
}
