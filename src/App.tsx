import { useEffect } from 'react';
import { migrateFromV1LocalStorage } from './core/db';
import { Fase0SpikeLab } from './shell/Fase0SpikeLab';
import { SettingsModal } from './shell/SettingsModal';
import { usePwaShell, type ShellTab } from './shell/usePwaShell';

const TABS: Array<{ id: ShellTab; label: string }> = [
  { id: 'duel', label: 'Duelo' },
  { id: 'decks', label: 'Mazos' },
  { id: 'collection', label: 'Colección' },
  { id: 'spike', label: 'Lab F0' },
];

export function App() {
  const shell = usePwaShell('spike');

  useEffect(() => {
    void migrateFromV1LocalStorage();
  }, []);

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-zinc-950 text-zinc-100 safe-pt overflow-hidden">
      {/* Banners de estado del shell */}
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

      {/* Contenido de pestañas (manteniendo vivo Lab / vistas al cambiar) */}
      <div className={shell.activeTab === 'spike' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
        <Fase0SpikeLab
          wakeLockStatus={shell.wakeLockStatus}
          wakeLockDesired={shell.wakeLockDesired}
          onToggleWakeLock={shell.toggleWakeLock}
        />
      </div>

      {shell.activeTab === 'duel' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <h2 className="text-lg font-bold">Panel de Duelo v2 (Fase 2A)</h2>
          <p className="text-xs text-zinc-400 max-w-sm">
            Siguiente módulo tras validar el Lab de Fase 0 en tu Android 15. Ya puedes probar el
            teclado 180°, audio y Wake Lock dentro de <strong>Lab F0</strong>.
          </p>
          <button
            onClick={() => shell.navigateTab('spike')}
            className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold"
          >
            Ir a Lab F0
          </button>
        </div>
      )}

      {shell.activeTab === 'decks' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
          <h2 className="text-lg font-bold">Gestor de Mazos Físicos (Fase 2B)</h2>
          <p className="text-xs text-zinc-400 max-w-sm">
            Almacenamiento IndexedDB, validación de zonas y algoritmo &ldquo;Ausente en deck&rdquo;
            ya están implementados y probados en <code>core-storage</code>.
          </p>
        </div>
      )}

      {shell.activeTab === 'collection' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
          <h2 className="text-lg font-bold">Colección y Escáner (Fases 2B y 3)</h2>
          <p className="text-xs text-zinc-400 max-w-sm">
            Prueba desde ya la captura con 1 foto + OCR offline en la pestaña <strong>Lab F0</strong>.
          </p>
        </div>
      )}

      {/* Barra de navegación móvil inferior */}
      <nav className="shrink-0 bg-zinc-900/95 border-t border-zinc-800 safe-pb px-2 py-1.5 flex items-center justify-around gap-1">
        {TABS.map((tab) => (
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
          className="px-3 py-2 rounded-xl text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
        >
          ⚙
        </button>
      </nav>

      <SettingsModal open={shell.settingsOpen} onClose={shell.closeSettings} />
    </div>
  );
}
