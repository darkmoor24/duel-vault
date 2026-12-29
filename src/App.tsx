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
import { SettingsModal } from './shell/SettingsModal';
import { SideNavDrawer } from './shell/SideNavDrawer';
import { usePwaShell } from './shell/usePwaShell';
import { CollectionView } from './vault/CollectionView';
import { DecksView } from './vault/DecksView';

const ACTION_BANNER_TONES = {
  emerald: {
    banner: 'bg-emerald-950/90 border-emerald-700/60 text-emerald-200',
    button: 'bg-emerald-600',
  },
  rose: {
    banner: 'bg-rose-950/90 border-rose-700/60 text-rose-200',
    button: 'bg-rose-600',
  },
} as const;

// Banner de estado con un botón de acción (actualizar / recargar).
function ActionBanner({
  tone,
  message,
  actionLabel,
  onAction,
}: {
  tone: keyof typeof ACTION_BANNER_TONES;
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  const classes = ACTION_BANNER_TONES[tone];
  return (
    <div
      className={`${classes.banner} border-b px-3 py-2 text-xs flex items-center justify-between`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onAction}
        className={`px-2.5 py-1 rounded ${classes.button} text-white font-semibold`}
      >
        {actionLabel}
      </button>
    </div>
  );
}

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
            <ActionBanner
              tone="emerald"
              message="Nueva versión lista para instalar."
              actionLabel="Actualizar"
              onAction={shell.applySwUpdate}
            />
          )}
          {shell.dbNeedsReload && (
            <ActionBanner
              tone="rose"
              message="Base de datos actualizada en otra pestaña."
              actionLabel="Recargar"
              onAction={() => window.location.reload()}
            />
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
        onDataRestored={bumpSync}
        onLicenseChanged={bumpSync}
        updateAvailable={shell.updateAvailable}
        onCheckForUpdates={shell.checkForUpdates}
        onApplyUpdate={shell.applySwUpdate}
      />
    </div>
  );
}
