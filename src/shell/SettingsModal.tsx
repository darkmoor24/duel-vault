import { useEffect, useState } from 'react';
import {
  getAppState,
  importBackupZip,
  prepareBackupZip,
  type PreparedBackup,
} from '../core/db';
import { activateLicense, getStoredLicense } from '../core/licensing';
import type { LicenseState, MetaState } from '../core/types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSpikeLab?: () => void;
  onDataRestored?: () => void;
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

export function SettingsModal({ open, onClose, onOpenSpikeLab, onDataRestored }: SettingsModalProps) {
  const [meta, setMeta] = useState<MetaState>({ changesSinceBackup: 0 });
  const [includeMedia, setIncludeMedia] = useState(true);
  const [prepared, setPrepared] = useState<PreparedBackup | null>(null);
  const [safetyBackup, setSafetyBackup] = useState<PreparedBackup | null>(null);
  const [backupMsg, setBackupMsg] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const [license, setLicense] = useState<LicenseState | null>(null);
  const [licenseInput, setLicenseInput] = useState('');
  const [licenseMsg, setLicenseMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setPrepared(null);
    setBackupMsg('');
    void getAppState('meta').then((entry) => {
      if (entry?.key === 'meta') setMeta(entry.value);
    });
    void getStoredLicense().then((lic) => setLicense(lic));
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
      setBackupMsg(err instanceof Error ? err.message : 'Error preparando respaldo.');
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
      setBackupMsg(err instanceof Error ? err.message : 'No se pudo exportar.');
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
      setBackupMsg(err instanceof Error ? err.message : 'Error al importar respaldo ZIP.');
    } finally {
      setBusy(false);
    }
  };

  const handleActivateLicense = async () => {
    setLicenseMsg('');
    const res = await activateLicense(licenseInput);
    if (res.valid && res.state) {
      setLicense(res.state);
      setLicenseInput('');
      setLicenseMsg('Licencia activada correctamente.');
    } else {
      setLicenseMsg(res.error ?? 'Clave inválida.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-5 safe-pb">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h2 className="font-bold text-base">Ajustes, Respaldo y Licencias</h2>
          <button
            onClick={onClose}
            className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          >
            Cerrar
          </button>
        </div>

        {/* Respaldo ZIP 2 toques */}
        <section className="flex flex-col gap-2.5 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Respaldo Local (ZIP)</h3>
            <span className="text-xs text-zinc-400">
              {meta.lastBackupAt
                ? `Último: ${new Date(meta.lastBackupAt).toLocaleDateString()}`
                : 'Sin respaldos aún'}
            </span>
          </div>
          {meta.changesSinceBackup > 0 && (
            <p className="text-xs text-amber-400">
              Tienes {meta.changesSinceBackup} cambios sin respaldar.
            </p>
          )}
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={includeMedia}
              onChange={(e) => {
                setIncludeMedia(e.target.checked);
                setPrepared(null);
              }}
              className="rounded"
            />
            Incluir fotos de cartas y audio personalizado
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={busy}
              onClick={handlePrepareBackup}
              className="py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-semibold"
            >
              1. Preparar ZIP
            </button>
            <button
              disabled={!prepared}
              onClick={handleSharePrepared}
              className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              2. Compartir / Guardar
            </button>
          </div>
          <label className="text-xs text-zinc-300 flex flex-col gap-1 pt-1">
            <span>Restaurar respaldo (reemplaza todos los datos actuales):</span>
            <input
              type="file"
              accept=".zip,application/zip"
              disabled={busy}
              onChange={(e) => {
                void handleRestoreFile(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:text-zinc-200"
            />
          </label>
          {safetyBackup && (
            <button
              onClick={() => void shareOrDownloadBlob(safetyBackup.blob, `pre-restore-${safetyBackup.fileName}`)}
              className="text-xs text-amber-400 underline text-left"
            >
              Guardar respaldo automático previo ({(safetyBackup.sizeBytes / 1024).toFixed(1)} KB)
            </button>
          )}
          {backupMsg && <p className="text-xs text-zinc-300">{backupMsg}</p>}
        </section>

        {/* Licencia Offline Ed25519 */}
        <section className="flex flex-col gap-2 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Licencia Offline</h3>
            <span
              className={`text-xs px-2 py-0.5 rounded font-semibold ${
                license ? 'bg-emerald-500/20 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {license ? 'Activa (Pro)' : 'Sin activar'}
            </span>
          </div>
          {license ? (
            <p className="text-xs text-zinc-400">
              ID: {license.payload.id} · Activada el{' '}
              {new Date(license.activatedAt).toLocaleDateString()}
            </p>
          ) : (
            <div className="flex gap-2">
              <input
                type="text"
                value={licenseInput}
                onChange={(e) => setLicenseInput(e.target.value)}
                placeholder="Pega tu clave DV1..."
                className="flex-1 text-xs rounded-lg px-2.5 py-2 bg-zinc-900 border border-zinc-700 outline-none"
              />
              <button
                onClick={handleActivateLicense}
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                Activar
              </button>
            </div>
          )}
          {licenseMsg && <p className="text-xs text-zinc-300">{licenseMsg}</p>}
        </section>

        {/* Licencias Open Source & Aviso Legal */}
        {onOpenSpikeLab && (
          <button
            onClick={() => {
              onClose();
              onOpenSpikeLab();
            }}
            className="py-2 px-3 rounded-xl border border-zinc-800 bg-zinc-950/70 hover:bg-zinc-800 text-xs text-zinc-300 font-semibold"
          >
            Abrir Laboratorio de Pruebas (Fase 0)
          </button>
        )}

        <section className="flex flex-col gap-1.5 text-xs text-zinc-400 border-t border-zinc-800 pt-3">
          <p className="font-semibold text-zinc-300">Aviso de no afiliación y Licencias</p>
          <p>
            Duel Vault es una herramienta genérica independiente para juegos de cartas coleccionables
            (TCG). No está afiliada, patrocinada ni respaldada por ningún editor oficial. Todas las
            fotos y audios cargados pertenecen al usuario.
          </p>
          <p className="text-zinc-500">
            OCR local impulsado por Tesseract.js y tessdata (Licencia Apache 2.0) + React, Vite,
            Tailwind CSS e idb (Licencia MIT).
          </p>
        </section>
      </div>
    </div>
  );
}
