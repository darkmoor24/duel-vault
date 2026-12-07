import { useCallback, useEffect, useState } from 'react';
import {
  getAppState,
  listCardsWithLocations,
  listDecksWithSummaries,
  migrateFromV1LocalStorage,
  onSyncEvent,
} from './core/db';
import { getStoredLicense } from './core/licensing';
import { DuelPanel } from './duel/DuelPanel';
import { Fase0SpikeLab } from './shell/Fase0SpikeLab';
import { SettingsModal } from './shell/SettingsModal';
import { SideNavDrawer } from './shell/SideNavDrawer';
import { usePwaShell } from './shell/usePwaShell';
import { CollectionView } from './vault/CollectionView';
import { DecksView } from './vault/DecksView';

export function App() {
  const shell = usePwaShell('duel');
  const [syncVersion, setSyncVersion] = useState(0);
  const [deckCount, setDeckCount] = useState(0);
  const [cardCount, setCardCount] = useState(0);
  const [hasSettingsAlert, setHasSettingsAlert] = useState(false);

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

  useEffect(() => {
    let cancelled = false;
    const loadCounts = async () => {
      try {
        const [decks, cards, metaEntry, lic] = await Promise.all([
          listDecksWithSummaries(),
          listCardsWithLocations(),
          getAppState('meta'),
          getStoredLicense(),
        ]);
        if (cancelled) return;
        setDeckCount(decks.length);
        setCardCount(cards.length);
        const pendingBackup =
          metaEntry?.key === 'meta' ? metaEntry.value.changesSinceBackup > 0 : false;
        setHasSettingsAlert(pendingBackup || !lic);
      } catch {
        // Ignore read failure during early init
      }
    };
    void loadCounts();
    return () => {
      cancelled = true;
    };
  }, [syncVersion]);

  const hasTopBanner = shell.isIosBrowserTab || shell.updateAvailable || shell.dbNeedsReload;

  return (
    <div className="flex flex-col h-[100dvh] w-full cyber-arena-bg text-slate-100 overflow-hidden">
      {/* Banners de estado */}
      {hasTopBanner && (
        <div className="safe-pt shrink-0">
          {shell.isIosBrowserTab && (
            <div className="bg-amber-950/90 border-b border-amber-700/60 px-3 py-2 text-xs text-amber-200 text-center">
              iOS: instala la app en Pantalla de Inicio antes de registrar tu colección (Safari y la
              app instalada no comparten almacenamiento).
            </div>
          )}
          {shell.updateAvailable && (
            <div className="bg-emerald-950/90 border-b border-emerald-700/60 px-3 py-2 text-xs text-emerald-200 flex items-center justify-between">
              <span>Nueva versión lista para instalar.</span>
              <button
                type="button"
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
                type="button"
                onClick={() => window.location.reload()}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold"
              >
                Recargar
              </button>
            </div>
          )}
        </div>
      )}

      {/* DuelPanel permanece montado para conservar temporizador/audio al cambiar pestaña */}
      <div className={shell.activeTab === 'duel' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
        <DuelPanel onOpenMenu={shell.openDrawer} hasSettingsAlert={hasSettingsAlert} />
      </div>

      {shell.activeTab === 'decks' && (
        <DecksView syncVersion={syncVersion} onDataChanged={bumpSync} onOpenMenu={shell.openDrawer} hasAlertDot={hasSettingsAlert} />
      )}

      {shell.activeTab === 'collection' && (
        <CollectionView syncVersion={syncVersion} onDataChanged={bumpSync} onOpenMenu={shell.openDrawer} hasAlertDot={hasSettingsAlert} />
      )}

      {shell.activeTab === 'spike' && (
        <Fase0SpikeLab
          wakeLockStatus={shell.wakeLockStatus}
          wakeLockDesired={shell.wakeLockDesired}
          onToggleWakeLock={shell.toggleWakeLock}
          onOpenMenu={shell.openDrawer}
          hasAlertDot={hasSettingsAlert}
        />
      )}

      <SideNavDrawer
        open={shell.drawerOpen}
        tab={shell.activeTab}
        deckCount={deckCount}
        cardCount={cardCount}
        hasSettingsAlert={hasSettingsAlert}
        onClose={shell.closeDrawer}
        onSelectTab={shell.navigateTab}
        onOpenSettings={shell.openSettings}
      />

      <SettingsModal
        open={shell.settingsOpen}
        onClose={shell.closeSettings}
        onOpenSpikeLab={() => shell.navigateTab('spike')}
        onDataRestored={bumpSync}
        onLicenseChanged={bumpSync}
      />
    </div>
  );
}
