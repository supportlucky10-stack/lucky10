import React, { useEffect, useState } from 'react';
import { HeaderBanner } from '../../components/HeaderBanner';
import { useApp } from '../../context/AppContext';
import { adminService } from '../../services/adminService';
import type { AccountStatusItem, LoginLogItem, OnlineUserItem } from '../../types';
import { RefreshCw, ShieldCheck, ShieldAlert, Smartphone, Globe, Clock, Wifi, Users } from 'lucide-react';

export const AdminLoginLogsView: React.FC = () => {
  const { setCurrentView } = useApp();
  const [logs, setLogs] = useState<LoginLogItem[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUserItem[]>([]);
  const [accounts, setAccounts] = useState<AccountStatusItem[]>([]);
  const [activeTab, setActiveTab] = useState<'ONLINE' | 'ACCOUNTS' | 'LOGS'>('ONLINE');
  const [logRoleFilter, setLogRoleFilter] = useState<'ALL' | 'ADMIN' | 'CUSTOMER'>('ALL');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  const fetchLogs = async () => {
    setIsLoading(true);
    setError('');
    try {
      const data = await adminService.getLoginLogs();
      setLogs(Array.isArray(data?.logs) ? data.logs : []);
      setOnlineUsers(Array.isArray(data?.onlineUsers) ? data.onlineUsers : []);
      setAccounts(Array.isArray(data?.accounts) ? data.accounts : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load master login logs');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  const filteredLogs = logs.filter((l) => {
    if (logRoleFilter === 'ALL') return true;
    return (l.role || '').toUpperCase() === logRoleFilter;
  });

  const activeAccountCount = accounts.filter((a) => a.isActive).length;
  const deactivatedAccountCount = accounts.filter((a) => !a.isActive).length;

  return (
    <div className="w-full min-h-screen bg-black text-white flex flex-col justify-start overflow-y-auto pb-20 select-none font-sans">
      <HeaderBanner
        title="MASTER MONITOR & LOGS"
        showBack={true}
        onBackClick={() => setCurrentView('ADMIN_DRAWER')}
        showHome={true}
        onHomeClick={() => setCurrentView('ADMIN_DRAWER')}
      />

      <div className="max-w-xl mx-auto w-full px-4 sm:px-6 py-5 space-y-4">
        <div className="flex items-center justify-between gap-3 bg-neutral-950 p-3.5 rounded-2xl border border-neutral-800 shadow-md">
          <div>
            <h2 className="text-sm font-black text-white uppercase tracking-wider">
              Live Users &amp; Login Activity
            </h2>
            <p className="text-[11px] text-neutral-400">
              Online now: <strong className="text-emerald-400">{onlineUsers.length}</strong> &bull; Active accounts: <strong className="text-gold">{activeAccountCount}</strong>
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

        {/* Section Tabs */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('ONLINE')}
            className={`py-2 px-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'ONLINE'
                ? 'bg-gold text-black border-gold shadow-md'
                : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            <span>Online ({onlineUsers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ACCOUNTS')}
            className={`py-2 px-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'ACCOUNTS'
                ? 'bg-gold text-black border-gold shadow-md'
                : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Active ({activeAccountCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('LOGS')}
            className={`py-2 px-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'LOGS'
                ? 'bg-gold text-black border-gold shadow-md'
                : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Logs ({logs.length})</span>
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/60 text-rose-200 text-xs font-bold">
            {error}
          </div>
        )}

        {/* TAB 1: ONLINE NOW */}
        {activeTab === 'ONLINE' && (
          <div className="space-y-2.5">
            {onlineUsers.length === 0 ? (
              <div className="p-8 rounded-2xl bg-neutral-950 border border-neutral-800 text-center text-xs text-neutral-400 font-mono">
                No active WebSocket connections detected right now.
              </div>
            ) : (
              onlineUsers.map((u) => (
                <div
                  key={u.id}
                  className="p-3.5 rounded-xl bg-neutral-950 border border-emerald-900/70 flex items-center justify-between gap-3 shadow-md"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="font-black text-sm text-white">{u.name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase bg-neutral-900 border border-neutral-700 text-gold">
                        {u.role}
                      </span>
                    </div>
                    <div className="text-xs text-neutral-400 font-mono">
                      Username: <strong className="text-neutral-200">{u.username}</strong>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-950/80 border border-emerald-500/50 text-emerald-300 font-mono text-xs font-black">
                    {u.deviceCount} {u.deviceCount === 1 ? 'device' : 'devices'}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: ACCOUNT ACTIVATION STATUS */}
        {activeTab === 'ACCOUNTS' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono px-1 text-neutral-400">
              <span>Activated: <strong className="text-emerald-400">{activeAccountCount}</strong></span>
              <span>Deactivated: <strong className="text-rose-400">{deactivatedAccountCount}</strong></span>
            </div>
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className={`p-3 rounded-xl bg-neutral-950 border flex items-center justify-between gap-3 ${
                  acc.isActive ? 'border-neutral-800' : 'border-rose-900/70'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-sm text-white">{acc.name}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase bg-neutral-900 border border-neutral-700 text-neutral-300">
                      {acc.role}
                    </span>
                  </div>
                  <div className="text-xs text-neutral-400 font-mono">{acc.username}</div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border ${
                    acc.isActive
                      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/50'
                      : 'bg-rose-950/70 text-rose-300 border-rose-500/50'
                  }`}
                >
                  {acc.isActive ? 'Activated' : 'Deactivated'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* TAB 3: LOGIN LOGS */}
        {activeTab === 'LOGS' && (
          <div className="space-y-3">
            <div className="flex items-center justify-center gap-2">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'ADMIN', label: 'Master' },
                { id: 'CUSTOMER', label: 'Users' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLogRoleFilter(opt.id as any)}
                  className={`px-3.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                    logRoleFilter === opt.id
                      ? 'bg-gold text-black border-gold'
                      : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {isLoading && filteredLogs.length === 0 ? (
              <div className="p-8 rounded-2xl bg-neutral-950 border border-neutral-800 text-center text-xs text-neutral-400 font-mono">
                Loading login logs...
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-8 rounded-2xl bg-neutral-950 border border-neutral-800 text-center text-xs text-neutral-400 font-mono">
                No login records yet. New logins will appear here automatically.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredLogs.map((log) => {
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
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase bg-neutral-900 border border-neutral-700 text-gold">
                            {log.role}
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
        )}
      </div>
    </div>
  );
};
