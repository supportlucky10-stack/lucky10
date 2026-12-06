import React, { useEffect, useState } from 'react';
import { HeaderBanner } from '../../components/HeaderBanner';
import { useApp } from '../../context/AppContext';
import { adminService } from '../../services/adminService';
import type { LoginLogItem } from '../../types';
import { RefreshCw, ShieldCheck, ShieldAlert, Smartphone, Globe, Clock } from 'lucide-react';

export const AdminLoginLogsView: React.FC = () => {
  const { setCurrentView } = useApp();
  const [logs, setLogs] = useState<LoginLogItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  const fetchLogs = async () => {
    setIsLoading(true);
    setError('');
    try {
      const data = await adminService.getLoginLogs();
      setLogs(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load master login logs');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  return (
    <div className="w-full min-h-screen bg-black text-white flex flex-col justify-start overflow-y-auto pb-20 select-none font-sans">
      <HeaderBanner
        title="MASTER LOGIN LOGS"
        showBack={true}
        onBackClick={() => setCurrentView('ADMIN_DRAWER')}
        showHome={true}
        onHomeClick={() => setCurrentView('ADMIN_DRAWER')}
      />

      <div className="max-w-xl mx-auto w-full px-4 sm:px-6 py-5 space-y-4">
        <div className="flex items-center justify-between gap-3 bg-neutral-950 p-3.5 rounded-2xl border border-neutral-800 shadow-md">
          <div>
            <h2 className="text-sm font-black text-white uppercase tracking-wider">
              Recent Master Logins ({logs.length})
            </h2>
            <p className="text-[11px] text-neutral-400">
              Shows IST time, device/browser, IP address, and login status.
            </p>
          </div>
          <button
            type="button"
            onClick={fetchLogs}
            disabled={isLoading}
            className="px-3 py-2 rounded-xl bg-neutral-900 border border-gold/50 text-gold hover:bg-gold/10 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/60 text-rose-200 text-xs font-bold">
            {error}
          </div>
        )}

        {isLoading && logs.length === 0 ? (
          <div className="p-8 rounded-2xl bg-neutral-950 border border-neutral-800 text-center text-xs text-neutral-400 font-mono">
            Loading master login logs...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-8 rounded-2xl bg-neutral-950 border border-neutral-800 text-center text-xs text-neutral-400 font-mono">
            No master login records yet. New logins will appear here automatically.
          </div>
        ) : (
          <div className="space-y-2.5">
            {logs.map((log) => {
              const isSuccess = log.status === 'SUCCESS';
              return (
                <div
                  key={log.id}
                  className={`p-3.5 rounded-xl bg-neutral-950 border space-y-2 shadow-md ${
                    isSuccess ? 'border-neutral-800' : 'border-rose-900/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isSuccess ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <span className="font-mono font-black text-sm text-white">
                        {log.username}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${
                        isSuccess
                          ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/50'
                          : 'bg-rose-950/70 text-rose-300 border-rose-500/50'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-neutral-300 font-mono">
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-gold shrink-0" />
                      <span>{log.createdAt} IST</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>IP: {log.ipAddress}</span>
                    </div>
                    <div className="flex items-center gap-1.5 sm:col-span-2">
                      <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-bold text-white">{log.deviceInfo}</span>
                    </div>
                  </div>

                  {log.userAgent && (
                    <div className="text-[10px] text-neutral-500 font-mono break-all pt-1 border-t border-neutral-900 select-text">
                      {log.userAgent}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
