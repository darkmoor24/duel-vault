import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { onDbVersionChange } from '../core/db';

export type ShellTab = 'duel' | 'decks' | 'collection';
export type WakeLockStatus = 'idle' | 'active' | 'unsupported' | 'denied';

interface ShellHistoryState {
  tab?: ShellTab;
  modal?: string | null;
}

// El estado de history solo lleva la pestaña y el modal abierto (si hay).
function asShellState(state: unknown): ShellHistoryState | null {
  return state as ShellHistoryState | null;
}

export function usePwaShell(defaultTab: ShellTab = 'duel') {
  const [activeTab, setActiveTabState] = useState<ShellTab>(defaultTab);
  const [settingsOpen, setSettingsOpenState] = useState(false);
  const [drawerOpen, setDrawerOpenState] = useState(false);
  const [wakeLockStatus, setWakeLockStatus] = useState<WakeLockStatus>('idle');
  const [wakeLockDesired, setWakeLockDesired] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dbNeedsReload, setDbNeedsReload] = useState(false);
  const [isIosBrowserTab, setIsIosBrowserTab] = useState(false);

  const wakeSentinelRef = useRef<WakeLockSentinel | null>(null);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const swRegistrationRef = useRef<ServiceWorkerRegistration | undefined>(undefined);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as { standalone?: boolean }).standalone);
    setIsIosBrowserTab(isIos && !isStandalone);
  }, []);

  useEffect(() => {
    const unsub = onDbVersionChange(() => setDbNeedsReload(true));
    return unsub;
  }, []);

  useEffect(() => {
    const updateSW = registerSW({
      onNeedRefresh() {
        setUpdateAvailable(true);
      },
      onOfflineReady() {
        // App ready offline
      },
      onRegisteredSW(_swUrl, registration) {
        swRegistrationRef.current = registration;
      },
    });
    updateSwRef.current = updateSW;
  }, []);

  const navigateTab = useCallback(
    (tab: ShellTab) => {
      const st = asShellState(window.history.state);
      setDrawerOpenState(false);
      if (tab === activeTab) {
        if (st?.modal === 'drawer') {
          window.history.replaceState({ tab, modal: null }, '');
        }
        return;
      }
      if (st?.modal === 'drawer') {
        window.history.replaceState({ tab, modal: null }, '');
      } else if (tab !== 'duel') {
        window.history.pushState({ tab, modal: null }, '');
      }
      setActiveTabState(tab);
    },
    [activeTab],
  );

  const openDrawer = useCallback(() => {
    const st = asShellState(window.history.state);
    if (st?.modal !== 'drawer') {
      window.history.pushState({ tab: activeTab, modal: 'drawer' }, '');
    }
    setDrawerOpenState(true);
  }, [activeTab]);

  const closeDrawer = useCallback(() => {
    setDrawerOpenState(false);
    const st = asShellState(window.history.state);
    if (st?.modal === 'drawer') {
      window.history.back();
    }
  }, []);

  const openSettings = useCallback(() => {
    setDrawerOpenState(false);
    const st = asShellState(window.history.state);
    if (st?.modal === 'drawer') {
      window.history.replaceState({ tab: activeTab, modal: 'settings' }, '');
    } else {
      window.history.pushState({ tab: activeTab, modal: 'settings' }, '');
    }
    setSettingsOpenState(true);
  }, [activeTab]);

  const closeSettings = useCallback(() => {
    setSettingsOpenState(false);
    const st = asShellState(window.history.state);
    if (st?.modal === 'settings') {
      window.history.back();
    }
  }, []);

  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      const st = asShellState(ev.state);
      if (settingsOpen) {
        setSettingsOpenState(false);
        return;
      }
      if (drawerOpen) {
        setDrawerOpenState(false);
        return;
      }
      setActiveTabState(st?.tab ?? 'duel');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [settingsOpen, drawerOpen]);

  const acquireWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator)) {
      setWakeLockStatus('unsupported');
      return;
    }
    try {
      wakeSentinelRef.current = await navigator.wakeLock.request('screen');
      wakeSentinelRef.current.addEventListener('release', () => {
        wakeSentinelRef.current = null;
      });
      setWakeLockStatus('active');
    } catch {
      setWakeLockStatus('denied');
    }
  }, []);

  const toggleWakeLock = useCallback(
    async (enable: boolean) => {
      setWakeLockDesired(enable);
      if (!enable) {
        await wakeSentinelRef.current?.release().catch(() => {});
        wakeSentinelRef.current = null;
        setWakeLockStatus('idle');
        return;
      }
      await acquireWakeLock();
    },
    [acquireWakeLock],
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && wakeLockDesired) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [wakeLockDesired, acquireWakeLock]);

  const applySwUpdate = useCallback(() => {
    void updateSwRef.current?.(true);
  }, []);

  const checkForUpdates = useCallback(async (): Promise<
    'available' | 'latest' | 'unsupported' | 'error'
  > => {
    if (updateAvailable) return 'available';
    const registration = swRegistrationRef.current;
    if (!registration) return 'unsupported';
    try {
      await registration.update();
      // Dar tiempo a que el nuevo service worker se instale y avise.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return registration.installing || registration.waiting ? 'available' : 'latest';
    } catch {
      return 'error';
    }
  }, [updateAvailable]);

  return {
    activeTab,
    navigateTab,
    drawerOpen,
    openDrawer,
    closeDrawer,
    settingsOpen,
    openSettings,
    closeSettings,
    wakeLockStatus,
    wakeLockDesired,
    toggleWakeLock,
    updateAvailable,
    applySwUpdate,
    checkForUpdates,
    dbNeedsReload,
    isIosBrowserTab,
  };
}
