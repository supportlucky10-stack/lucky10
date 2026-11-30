import React from 'react';
import { HeaderBanner } from '../../components/HeaderBanner';
import { useApp } from '../../context/AppContext';
import { ShieldAlert } from 'lucide-react';

export const AdminServerMaintenanceView: React.FC = () => {
  const { setCurrentView } = useApp();

  return (
    <div className="w-full min-h-screen bg-black text-white flex flex-col justify-start overflow-y-auto pb-20 select-none font-sans">
      <HeaderBanner
        title="SERVER MAINTENANCE"
        showBack={true}
        onBackClick={() => setCurrentView('ADMIN_DRAWER')}
        showHome={true}
        onHomeClick={() => setCurrentView('ADMIN_DRAWER')}
      />

      <div className="max-w-xl mx-auto w-full px-4 sm:px-6 py-5 space-y-5">
        <div className="p-5 rounded-2xl bg-neutral-950 border-2 border-neutral-800 shadow-xl space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1 max-w-sm">
              <h3 className="text-sm font-black text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-emerald-400" />
                Server Online & Active
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Automatic maintenance lockout is permanently disabled. User portals, billing, and game rounds operate continuously 24/7 without interruption.
              </p>
            </div>

            <div className="px-4 py-2 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-400 font-mono text-xs font-bold uppercase tracking-wider">
              ● ALWAYS ACTIVE
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
