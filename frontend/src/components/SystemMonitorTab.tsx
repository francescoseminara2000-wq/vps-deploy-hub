import { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Trash2,
  Network,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatBytes, type FolderUsage, type SystemOverview } from '../types';

interface Props {
  onToast: (type: 'ok' | 'err', text: string) => void;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d}g ${h}h ${m}m`;
}

export default function SystemMonitorTab({ onToast }: Props) {
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [folders, setFolders] = useState<FolderUsage[]>([]);
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [ov, st] = await Promise.all([
        apiFetch<SystemOverview>('/api/system/overview'),
        apiFetch<{ folders: FolderUsage[] }>('/api/system/storage'),
      ]);
      setOverview(ov);
      setFolders(st.folders);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore caricamento risorse');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCleanup() {
    setCleaning(true);
    try {
      const res = await apiFetch<{ removedCount: number; freedBytes: number }>(
        '/api/system/cleanup',
        { method: 'POST', body: JSON.stringify({ keepCount: 3 }) }
      );
      onToast(
        'ok',
        `Pulite ${res.removedCount} vecchie release (${formatBytes(res.freedBytes)} liberati)`
      );
      await loadAll();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore pulizia');
    } finally {
      setCleaning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Risorse & Stato VPS</h2>
          {overview && (
            <p className="text-xs text-slate-400 font-mono">
              {overview.hostname} • {overview.platform} ({overview.arch}) • Uptime:{' '}
              {formatUptime(overview.uptimeSeconds)}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCleanup}
            disabled={cleaning}
            className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Pulisci vecchie release
          </button>
          <button
            onClick={loadAll}
            disabled={loading}
            className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
        </div>
      </div>

      {overview && (
        <>
          {/* KPI Cards */}
          <div className="grid gap-4 md:grid-cols-3">
            {/* CPU */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-emerald-400" /> CPU ({overview.cpu.cores} core)
                </span>
                <span className="text-lg font-bold text-white">{overview.cpu.usagePercent}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${Math.min(100, overview.cpu.usagePercent)}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-400 font-mono truncate">
                Load: {overview.cpu.loadAvg.join(' / ')}
              </div>
            </div>

            {/* RAM */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
                  <MemoryStick className="w-4 h-4 text-sky-400" /> RAM
                </span>
                <span className="text-lg font-bold text-white">{overview.memory.usedPercent}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all"
                  style={{ width: `${Math.min(100, overview.memory.usedPercent)}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                {formatBytes(overview.memory.usedBytes)} / {formatBytes(overview.memory.totalBytes)}
                {overview.memory.swapTotalBytes > 0 &&
                  ` • Swap: ${formatBytes(overview.memory.swapUsedBytes)}/${formatBytes(
                    overview.memory.swapTotalBytes
                  )}`}
              </div>
            </div>

            {/* Services */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-2.5">
              <div className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-violet-400" /> Servizi di Sistema
              </div>
              <div className="grid grid-cols-2 gap-2">
                {overview.services.map((s) => (
                  <div
                    key={s.name}
                    className="flex items-center justify-between rounded-lg bg-slate-950/70 border border-slate-800 px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-mono text-slate-200">{s.name}</span>
                    {s.active ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Disks & /var/www usage */}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-400" /> Partizioni Disco
              </h3>
              <div className="space-y-3">
                {overview.disks.map((d) => (
                  <div key={d.mountpoint} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-mono text-slate-200">
                        {d.mountpoint}{' '}
                        <span className="text-slate-500">({d.filesystem})</span>
                      </span>
                      <span className="font-mono text-slate-300">
                        {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)} ({d.usedPercent}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${
                          d.usedPercent > 85 ? 'bg-red-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.min(100, d.usedPercent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-400" /> Spazio Occupato in /var/www
              </h3>
              {folders.length === 0 ? (
                <p className="text-xs text-slate-500">Nessuna cartella rilevata.</p>
              ) : (
                <div className="max-h-56 overflow-auto space-y-2">
                  {folders.map((f) => (
                    <div
                      key={f.path}
                      className="flex items-center justify-between text-xs rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                    >
                      <span className="font-mono text-slate-200 truncate">{f.path}</span>
                      <span className="font-mono text-emerald-300 shrink-0 ml-2">
                        {formatBytes(f.sizeBytes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Listening Ports */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
              <Network className="w-4 h-4 text-sky-400" /> Porte di Rete in Ascolto
            </h3>
            <div className="max-h-60 overflow-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 pr-3">Proto</th>
                    <th className="py-2 pr-3">Indirizzo</th>
                    <th className="py-2 pr-3">Porta</th>
                    <th className="py-2">Processo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {overview.ports.map((p, idx) => (
                    <tr key={`${p.port}-${idx}`} className="text-slate-300">
                      <td className="py-1.5 pr-3">{p.protocol}</td>
                      <td className="py-1.5 pr-3">{p.localAddress}</td>
                      <td className="py-1.5 pr-3 text-emerald-300">{p.port}</td>
                      <td className="py-1.5">{p.process}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
