import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  getAppState,
  importBackupZip,
  prepareBackupZip,
  type PreparedBackup,
} from '../core/db';
import {
  activateLicense,
  deactivateLicense,
  getStoredLicenseStatus,
} from '../core/licensing';
import type { LicenseState, MetaState } from '../core/types';
import { CloseIcon } from './Icons';
import {
  UI_SCALE_DEFAULT_PX,
  UI_SCALE_PRESETS,
  applyUiScalePx,
  readUiScalePx,
} from './uiScale';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDataRestored?: () => void;
  onLicenseChanged?: () => void;
  updateAvailable?: boolean;
  onCheckForUpdates?: () => Promise<'available' | 'latest' | 'unsupported' | 'error'>;
  onApplyUpdate?: () => void;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

// Capa de fondo de un modal: cierra solo al pulsar fuera del contenido.
function ModalOverlay({
  className,
  onBackdropClick,
  children,
}: {
  className: string;
  onBackdropClick: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={className}
      onClick={(e) => {
        if (e.target === e.currentTarget) onBackdropClick();
      }}
    >
      {children}
    </div>
  );
}

// Botón de cierre circular usado en la cabecera del modal y del diálogo Acerca de.
function ModalCloseButton({
  label,
  onClick,
  small = false,
}: {
  label: string;
  onClick: () => void;
  small?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="cyber-ring-btn-sm">
      <span
        className={`${small ? 'w-7 h-7' : 'w-8 h-8'} rounded-full bg-zinc-900 flex items-center justify-center text-slate-300 hover:text-white`}
      >
        <CloseIcon className={small ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
      </span>
    </button>
  );
}

export async function shareOrDownloadBlob(
  blob: Blob,
  fileName: string,
): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], fileName, { type: blob.type || 'application/zip' });
  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      // Fall through to anchor download if share fails for non-abort reasons
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return 'downloaded';
}

export function SettingsModal({
  open,
  onClose,
  onDataRestored,
  onLicenseChanged,
  updateAvailable = false,
  onCheckForUpdates,
  onApplyUpdate,
}: SettingsModalProps) {
  const [meta, setMeta] = useState<MetaState>({ changesSinceBackup: 0 });
  const [includeMedia, setIncludeMedia] = useState(true);
  const [prepared, setPrepared] = useState<PreparedBackup | null>(null);
  const [safetyBackup, setSafetyBackup] = useState<PreparedBackup | null>(null);
  const [backupMsg, setBackupMsg] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');

  const [license, setLicense] = useState<LicenseState | null>(null);
  // Licencia guardada que ya no valida contra la clave pública actual
  // (rotación): se muestra para reemplazarla/desactivarla, no se borra sola.
  const [licenseStale, setLicenseStale] = useState(false);
  const [licenseInput, setLicenseInput] = useState('');
  const [licenseMsg, setLicenseMsg] = useState('');
  const [licenseMsgOk, setLicenseMsgOk] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [uiSizePx, setUiSizePx] = useState<number>(
    () => readUiScalePx() ?? UI_SCALE_DEFAULT_PX,
  );

  const handleCheckForUpdates = async () => {
    if (!onCheckForUpdates || checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateMsg('');
    try {
      const result = await onCheckForUpdates();
      setUpdateMsg(
        result === 'available'
          ? 'Hay una nueva versión lista para instalar.'
          : result === 'latest'
            ? 'Ya tienes la versión más reciente.'
            : result === 'unsupported'
              ? 'La búsqueda de actualizaciones solo funciona en la app instalada o publicada.'
              : 'No se pudo buscar. Revisa tu conexión e inténtalo de nuevo.',
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleUiSizeChange = (nextPx: number) => {
    setUiSizePx(applyUiScalePx(nextPx));
  };

  useEffect(() => {
    if (!open) return;
    setPrepared(null);
    setBackupMsg('');
    void getAppState('meta').then((entry) => {
      if (entry?.key === 'meta') setMeta(entry.value);
    });
    void getStoredLicenseStatus().then((status) => {
      setLicense(status.state);
      setLicenseStale(status.stale);
    });
  }, [open]);

  if (!open) return null;

  const handlePrepareBackup = async () => {
    setBusy(true);
    setBackupMsg('');
    try {
      const res = await prepareBackupZip({ includeMedia });
      setPrepared(res);
      setMeta((m) => ({ ...m, lastBackupAt: Date.now(), changesSinceBackup: 0 }));
      setBackupMsg(
        `Listo (${(res.sizeBytes / 1024).toFixed(1)} KB): ${res.cardCount} cartas, ${res.deckCount} mazos, ${res.mediaCount} archivos.`,
      );
    } catch (err) {
      setBackupMsg(errorMessage(err, 'Error preparando respaldo.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSharePrepared = async () => {
    if (!prepared) return;
    try {
      const mode = await shareOrDownloadBlob(prepared.blob, prepared.fileName);
      setBackupMsg(
        mode === 'shared'
          ? 'Respaldo compartido correctamente.'
          : `Archivo descargado: ${prepared.fileName}`,
      );
      setPrepared(null);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setBackupMsg(errorMessage(err, 'No se pudo exportar.'));
    }
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setBackupMsg('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await importBackupZip(bytes);
      setSafetyBackup(res.safetyBackup);
      setBackupMsg(
        `Restaurado: ${res.restoredCards} cartas y ${res.restoredDecks} mazos. Guarda el respaldo de seguridad previo si lo necesitas.`,
      );
      onDataRestored?.();
    } catch (err) {
      setBackupMsg(errorMessage(err, 'Error al importar respaldo ZIP.'));
    } finally {
      setBusy(false);
    }
  };

  const handleActivateLicense = async () => {
    setLicenseMsg('');
    const replacing = license !== null || licenseStale;
    const res = await activateLicense(licenseInput);
    if (res.valid && res.state) {
      setLicense(res.state);
      setLicenseStale(false);
      setLicenseInput('');
      setLicenseMsgOk(true);
      setLicenseMsg(replacing ? 'Licencia reemplazada correctamente.' : 'Licencia activada correctamente.');
      onLicenseChanged?.();
    } else {
      // La licencia anterior (activa o stale) se conserva intacta.
      setLicenseMsgOk(false);
      setLicenseMsg('Ingresa una llave válida.');
    }
  };

  const handleDeactivateLicense = async () => {
    await deactivateLicense();
    setLicense(null);
    setLicenseStale(false);
    setLicenseInput('');
    setLicenseMsgOk(true);
    setLicenseMsg('Licencia desactivada.');
    onLicenseChanged?.();
  };

  return (
    <ModalOverlay
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onBackdropClick={onClose}
    >
      <div className="cyber-drawer w-full max-w-md sm:max-w-lg max-h-[85dvh] overflow-y-auto cyber-scrollbar border border-zinc-700 rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h2 className="font-black text-base tracking-wide text-slate-100">
            Respaldo y Licencia
          </h2>
          <ModalCloseButton label="Cerrar ajustes" onClick={onClose} />
        </div>

        {/* Actualizaciones de la app */}
        <section className="cyber-card flex flex-col gap-2.5 rounded-xl p-4">
          <h3 className="text-sm font-bold text-slate-100">Actualizaciones</h3>
          {updateAvailable ? (
            <button
              type="button"
              onClick={onApplyUpdate}
              className="min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-black active:scale-95 transition"
            >
              Nueva versión lista · Actualizar ahora
            </button>
          ) : (
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleCheckForUpdates()}
              className="min-h-[48px] rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-black active:scale-95 transition"
            >
              {checkingUpdate ? 'Buscando actualizaciones...' : 'Buscar actualizaciones'}
            </button>
          )}
          {updateMsg && <p className="text-xs text-slate-300">{updateMsg}</p>}
        </section>

        {/* Tamaño de interfaz (presets + deslizador personalizado) */}
        <section className="cyber-card flex flex-col gap-3 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-100">Tamaño de interfaz</h3>
            <span className="text-xs font-bold tabular-nums text-amber-300">
              {Math.round((uiSizePx / 16) * 100)}% · {uiSizePx}px
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {UI_SCALE_PRESETS.map(({ px, label }) => (
              <button
                key={px}
                type="button"
                onClick={() => handleUiSizeChange(px)}
                className={`min-h-[44px] py-2 px-2 rounded-lg border text-xs font-bold active:scale-95 transition ${
                  uiSizePx === px
                    ? 'bg-zinc-800 border-amber-400/70 text-amber-200'
                    : 'bg-zinc-900/70 border-zinc-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Personalizado</span>
              <span className="tabular-nums">12px — 22px</span>
            </div>
            <input
              type="range"
              min={12}
              max={22}
              step={0.5}
              value={uiSizePx}
              onChange={(e) => handleUiSizeChange(Number(e.target.value))}
              aria-label="Tamaño personalizado de interfaz"
              className="accent-amber-400 w-full h-7"
            />
          </div>
        </section>

        {/* Respaldo ZIP 2 toques */}
        <section className="cyber-card flex flex-col gap-2.5 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-cyan-100">Respaldo Local (ZIP)</h3>
            <span className="text-xs text-slate-400">
              {meta.lastBackupAt
                ? `Último: ${new Date(meta.lastBackupAt).toLocaleDateString()}`
                : 'Sin respaldos aún'}
            </span>
          </div>
          {meta.changesSinceBackup > 0 && (
            <p className="text-xs text-amber-300 font-medium">
              Tienes {meta.changesSinceBackup} cambios sin respaldar.
            </p>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeMedia}
              onChange={(e) => {
                setIncludeMedia(e.target.checked);
                setPrepared(null);
              }}
              className="rounded border-cyan-500/40 bg-slate-900"
            />
            Incluir fotos de cartas y audio personalizado
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handlePrepareBackup}
              className="py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-cyan-500/30 disabled:opacity-50 text-xs font-semibold text-cyan-100"
            >
              1. Preparar ZIP
            </button>
            <button
              type="button"
              disabled={!prepared}
              onClick={handleSharePrepared}
              className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              2. Compartir / Guardar
            </button>
          </div>
          <label className="text-xs text-slate-300 flex flex-col gap-1 pt-1">
            <span>Restaurar respaldo (reemplaza todos los datos actuales):</span>
            <input
              type="file"
              accept=".zip,application/zip"
              disabled={busy}
              onChange={(e) => {
                void handleRestoreFile(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-cyan-500/30 file:bg-slate-900 file:text-cyan-100"
            />
          </label>
          {safetyBackup && (
            <button
              type="button"
              onClick={() => void shareOrDownloadBlob(safetyBackup.blob, `pre-restore-${safetyBackup.fileName}`)}
              className="text-xs text-amber-300 underline text-left"
            >
              Guardar respaldo automático previo ({(safetyBackup.sizeBytes / 1024).toFixed(1)} KB)
            </button>
          )}
          {backupMsg && <p className="text-xs text-slate-200">{backupMsg}</p>}
        </section>

        {/* Licencia Offline Ed25519 */}
        <section className="cyber-card flex flex-col gap-2.5 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-cyan-100">Licencia</h3>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                license
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              {license ? 'Activa (Pro)' : 'Sin activar'}
            </span>
          </div>
          {license && (
            <p className="text-xs text-slate-300">
              ID: {license.payload.id} · Activada el{' '}
              {new Date(license.activatedAt).toLocaleDateString()}
            </p>
          )}
          {licenseStale && !license && (
            <p className="text-xs text-amber-300 font-medium">
              La licencia guardada ya no valida con la clave actual (pudo rotar).
              Pega la llave nueva para reemplazarla, o desactívala.
            </p>
          )}
          <div className="flex gap-2">
            <input
              type="text"
              value={licenseInput}
              onChange={(e) => setLicenseInput(e.target.value)}
              placeholder={
                license || licenseStale
                  ? 'Pega otra llave para reemplazarla...'
                  : 'Ingresa tu llave de licencia...'
              }
              className="flex-1 min-w-0 text-xs rounded-lg px-2.5 py-2 bg-slate-950/80 border border-cyan-500/30 text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 outline-none"
            />
            <button
              type="button"
              onClick={handleActivateLicense}
              className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shrink-0"
            >
              {license || licenseStale ? 'Reemplazar' : 'Activar'}
            </button>
          </div>
          {(license || licenseStale) && (
            <button
              type="button"
              onClick={handleDeactivateLicense}
              className="self-start text-xs text-rose-300 underline"
            >
              Desactivar licencia
            </button>
          )}
          {licenseMsg && (
            <p
              className={`text-xs font-medium ${
                licenseMsgOk ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {licenseMsg}
            </p>
          )}
        </section>

        <div className="flex items-center justify-between gap-2 border-t border-zinc-800 pt-3">
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-zinc-500 text-xs font-semibold text-slate-300"
          >
            Acerca de
          </button>
          <span className="text-[11px] text-slate-500">Duel Vault v2</span>
        </div>
      </div>

      {aboutOpen && (
        <ModalOverlay
          className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onBackdropClick={() => setAboutOpen(false)}
        >
          <div className="cyber-drawer w-full max-w-xs border border-zinc-700 rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
              <h3 className="font-black text-sm text-slate-100">Acerca de</h3>
              <ModalCloseButton
                label="Cerrar acerca de"
                onClick={() => setAboutOpen(false)}
                small
              />
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Duel Vault v2 es una herramienta independiente para juegos de cartas coleccionables.
              No está afiliada, patrocinada ni respaldada por ningún editor oficial. Todas las
              fotos y audios cargados pertenecen al usuario.
            </p>
            <p className="text-[11px] text-slate-400 leading-relaxed border-t border-zinc-800 pt-2.5">
              Licencias de terceros: componentes de código abierto bajo Licencia MIT.
            </p>
          </div>
        </ModalOverlay>
      )}
    </ModalOverlay>
  );
}
