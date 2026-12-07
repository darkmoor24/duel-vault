import React, { useEffect } from 'react';
import type { ShellTab } from './usePwaShell';
import {
  CloseIcon,
  DeckStackIcon,
  GridArchiveIcon,
  SettingsGearIcon,
  SwordsIcon,
} from './Icons';

export interface SideNavDrawerProps {
  open: boolean;
  tab: ShellTab;
  deckCount: number;
  cardCount: number;
  hasSettingsAlert: boolean;
  onClose: () => void;
  onSelectTab: (tab: ShellTab) => void;
  onOpenSettings: () => void;
}

export const SideNavDrawer: React.FC<SideNavDrawerProps> = ({
  open,
  tab,
  deckCount,
  cardCount,
  hasSettingsAlert,
  onClose,
  onSelectTab,
  onOpenSettings,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const navItems: Array<{
    id: ShellTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'duel',
      label: 'Duelo',
      icon: <SwordsIcon className="w-5 h-5" />,
    },
    {
      id: 'decks',
      label: 'Mazos',
      icon: <DeckStackIcon className="w-5 h-5" />,
      badge: deckCount,
    },
    {
      id: 'collection',
      label: 'Colección',
      icon: <GridArchiveIcon className="w-5 h-5" />,
      badge: cardCount,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Navegación principal"
    >
      <div
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="cyber-drawer relative z-10 w-64 max-w-[82vw] h-full border-r flex flex-col safe-pt safe-pb safe-pl">
        <div className="px-4 h-14 border-b border-cyan-400/15 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
              <SwordsIcon className="w-4 h-4" />
            </span>
            <span className="text-xs font-black tracking-[0.2em] uppercase text-cyan-100 truncate">
              DUEL VAULT
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar menú"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900/90 flex items-center justify-center text-slate-300 hover:text-white">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-2">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onClose();
                }}
                className={`w-full px-3.5 py-3 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-100 shadow-[0_0_20px_-8px_rgba(34,211,238,0.65)]'
                    : 'bg-slate-900/50 border-slate-800/80 text-slate-300 hover:bg-slate-800/60 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className={active ? 'text-cyan-300' : 'text-slate-400'}>{item.icon}</span>
                  <span className="text-sm font-bold tracking-wide truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                      active
                        ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/40'
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-cyan-400/15 flex items-center justify-center shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            aria-label="Ajustes"
            title="Ajustes"
            className="cyber-ring-btn relative"
          >
            <span className="w-11 h-11 text-cyan-200 hover:text-amber-300 transition-colors">
              <SettingsGearIcon className="w-5 h-5" />
            </span>
            {hasSettingsAlert && (
              <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-amber-400 border-2 border-[#060e24]" />
            )}
          </button>
        </div>
      </aside>
    </div>
  );
};
