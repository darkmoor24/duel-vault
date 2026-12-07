import { useCallback, useEffect, useState } from 'react';
import { migrateFromV1LocalStorage, onSyncEvent } from './core/db';
import { DuelPanel } from './duel/DuelPanel';
import { Fase0SpikeLab } from './shell/Fase0SpikeLab';
import { SettingsModal } from './shell/SettingsModal';
import { usePwaShell, type ShellTab } from './shell/usePwaShell';
import { CollectionView } from './vault/CollectionView';
import { DecksView } from './vault/DecksView';

const MAIN_TABS: Array<{ id: Exclude<ShellTab, 'spike'>; label: string }> = [
  { id: 'duel', label: 'Duelo' },
  { id: 'decks', label: 'Mazos' },
  { id: 'collection', label: 'Colección' },
];

export function App() {
  const shell = usePwaShell('duel');
  const [syncVersion, setSyncVersion] = useState(0);

  const bumpSync = useCallback(() => {
    setSyncVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    void migrateFromV1LocalStorage();
    return onSyncEvent((msg) => {
      if (msg.type === 'cards-changed' || msg.type === 'backup-imported') {
        bumpSync();
      }
    });
  }, [bumpSync]);

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-zinc-950 text-zinc-100 safe-pt overflow-hidden">
      {/* Banners de estado */}
      {shell.isIosBrowserTab && (
        <div className="bg-amber-950/90 border-b border-amber-700/60 px-3 py-2 text-xs text-amber-200 text-center">
          iOS: instala la app en Pantalla de Inicio antes de registrar tu colección (Safari y la app
          instalada no comparten almacenamiento).
        </div>
      )}
      {shell.updateAvailable && (
        <div className="bg-emerald-950/90 border-b border-emerald-700/60 px-3 py-2 text-xs text-emerald-200 flex items-center justify-between">
          <span>Nueva versión lista para instalar.</span>
          <button
            onClick={shell.applySwUpdate}
            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
          >
            Actualizar
          </button>
        </div>
      )}
      {shell.dbNeedsReload && (
        <div className="bg-rose-950/90 border-b border-rose-700/60 px-3 py-2 text-xs text-rose-200 flex items-center justify-between">
          <span>Base de datos actualizada en otra pestaña.</span>
          <button
            onClick={() => window.location.reload()}
            className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold"
          >
            Recargar
          </button>
        </div>
      )}

      {/* DuelPanel permanece montado para conservar temporizador/audio al cambiar pestaña */}
      <div className={shell.activeTab === 'duel' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
        <DuelPanel />
      </div>

      {shell.activeTab === 'decks' && (
        <DecksView syncVersion={syncVersion} onDataChanged={bumpSync} />
      )}

      {shell.activeTab === 'collection' && (
        <CollectionView syncVersion={syncVersion} onDataChanged={bumpSync} />
      )}

      {shell.activeTab === 'spike' && (
        <Fase0SpikeLab
          wakeLockStatus={shell.wakeLockStatus}
          wakeLockDesired={shell.wakeLockDesired}
          onToggleWakeLock={shell.toggleWakeLock}
        />
      )}

      {/* Barra de navegación inferior */}
      <nav className="shrink-0 bg-zinc-900/95 border-t border-zinc-800 safe-pb px-2 py-1.5 flex items-center justify-around gap-1">
        {MAIN_TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => shell.navigateTab(tab.id)}
            className={`flex-1 py-2 rounded-xl text-xs font-semibold transition ${
              shell.activeTab === tab.id
                ? 'bg-zinc-800 text-amber-400'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <button
          onClick={shell.openSettings}
          aria-label="Ajustes"
          className="px-3.5 py-2 rounded-xl text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
        >
          ⚙
        </button>
      </nav>

      <SettingsModal
        open={shell.settingsOpen}
        onClose={shell.closeSettings}
        onOpenSpikeLab={() => shell.navigateTab('spike')}
        onDataRestored={bumpSync}
      />
    </div>
  );
}
