import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareBackupZip, type PreparedBackup } from '../core/db';
import { fuzzySearchCards, normalizeAliases, normalizeText } from '../core/normalize';
import type { FuzzyCardIndexEntry, FuzzySearchMatch } from '../core/types';
import { AppTopBar } from './AppTopBar';
import { CheckIcon, CloseIcon } from './Icons';
import { shareOrDownloadBlob } from './SettingsModal';
import {
  applyOcrTitlePreprocessing,
  canvasToJpegBlob,
  downscaleImageFile,
  downloadOcrAssets,
  getOcrDownloadStatus,
  recognizeCardTitle,
  terminateOcrWorker,
  type DownscaledImage,
} from './ocrClient';

const DEFAULT_SEED_CARDS = [
  'Ash Guardian | Guardián de Ceniza',
  'Crimson Dragon | Dragón Carmesí',
  'Mirror Shield | Escudo Espejo',
  'Abyss Knight | Caballero del Abismo',
  'Chrono Mage | Mago del Tiempo',
  'Silver Wyvern | Guiverno Plateado',
  'Solar Sentinel | Centinela Solar',
  'Void Stalker | Acechador del Vacío',
  'Iron Golem | Gólem de Hierro',
  'Emerald Phoenix | Fénix Esmeralda',
  'Storm Herald | Heraldo de la Tormenta',
  'Obsidian Paladin | Paladín de Obsidiana',
  'Astral Sage | Sabio Astral',
  'Frost Valkyrie | Valquiria Glacial',
  'Thunder Wyrm | Sierpe del Trueno',
  'Golden Chalice | Cáliz Dorado',
  'Shadow Ambush | Emboscada Sombría',
  'Runic Seal | Sello Rúnico',
  'Starlight Decree | Decreto Estelar',
  'Solemn Vow | Voto Solemne',
].join('\n');

interface Fase0SpikeLabProps {
  wakeLockStatus: string;
  wakeLockDesired: boolean;
  onToggleWakeLock: (enable: boolean) => Promise<void>;
  onOpenMenu: () => void;
  hasAlertDot?: boolean;
}

export function Fase0SpikeLab({
  wakeLockStatus,
  wakeLockDesired,
  onToggleWakeLock,
  onOpenMenu,
  hasAlertDot = false,
}: Fase0SpikeLabProps) {
  // 1. OCR & 1-Photo test state
  const [ocrReady, setOcrReady] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [ocrProgressLabel, setOcrProgressLabel] = useState('');
  const [seedText, setSeedText] = useState(DEFAULT_SEED_CARDS);
  const [topPct, setTopPct] = useState(5);
  const [heightPct, setHeightPct] = useState(14);
  const [invertPolarity, setInvertPolarity] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [thumbKb, setThumbKb] = useState<number | null>(null);
  const [titleCropBlob, setTitleCropBlob] = useState<Blob | null>(null);
  const [ocrResult, setOcrResult] = useState<{
    text: string;
    confidence: number;
    elapsedMs: number;
    matches: FuzzySearchMatch[];
  } | null>(null);
  const [editableName, setEditableName] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState('');
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);

  const downscaledRef = useRef<DownscaledImage | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 3. Audio test state
  const [audioState, setAudioState] = useState<string>('Sin probar');
  const audioCtxRef = useRef<AudioContext | null>(null);

  // 4. Orientation state
  const [viewportInfo, setViewportInfo] = useState('');

  // 5. 180° Keypad test state
  const [keypadPlayer, setKeypadPlayer] = useState<0 | 1 | null>(null);
  const [keypadVal, setKeypadVal] = useState('');
  const [useNativeInput, setUseNativeInput] = useState(false);
  const [testLp, setTestLp] = useState<[number, number]>([8000, 8000]);

  // 6. 2-Tap ZIP Share test
  const [spikeZip, setSpikeZip] = useState<PreparedBackup | null>(null);
  const [zipMsg, setZipMsg] = useState('');

  useEffect(() => {
    void getOcrDownloadStatus().then((st) => setOcrReady(st.ready));
    return () => {
      downscaledRef.current?.release();
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
      void terminateOcrWorker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const updateOrientation = () => {
      const oType = screen.orientation?.type ?? 'desconocida';
      setViewportInfo(`${window.innerWidth}×${window.innerHeight}px · ${oType}`);
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    screen.orientation?.addEventListener('change', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      screen.orientation?.removeEventListener('change', updateOrientation);
    };
  }, []);

  const seedEntries = useMemo<FuzzyCardIndexEntry[]>(() => {
    const entries: FuzzyCardIndexEntry[] = [];
    const lines = seedText.split('\n');
    lines.forEach((line, idx) => {
      const parts = line
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const primary = parts[0];
      if (!primary) return;
      const norm = normalizeText(primary);
      if (!norm) return;
      const { aliases, normalizedAliases } = normalizeAliases(parts.slice(1), norm);
      entries.push({
        id: `seed-${idx}`,
        name: primary,
        normalizedName: norm,
        aliases,
        normalizedAliases,
      });
    });
    return entries;
  }, [seedText]);

  const redrawCropPreview = async () => {
    const img = downscaledRef.current;
    const cropCanvas = cropCanvasRef.current;
    if (!img || !cropCanvas) return;

    const sy = Math.round((img.height * topPct) / 100);
    const sh = Math.max(20, Math.round((img.height * heightPct) / 100));
    img.drawRegion(cropCanvas, 0, sy, img.width, Math.min(sh, img.height - sy), 900);
    applyOcrTitlePreprocessing(cropCanvas, invertPolarity);
    const cropBlob = await canvasToJpegBlob(cropCanvas, 0.9);
    setTitleCropBlob(cropBlob);
  };

  useEffect(() => {
    if (downscaledRef.current) {
      void redrawCropPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topPct, heightPct, invertPolarity]);

  const handleDownloadOcr = async () => {
    setOcrError('');
    setOcrProgress(0);
    try {
      await downloadOcrAssets((pct, label) => {
        setOcrProgress(pct);
        setOcrProgressLabel(label);
      });
      setOcrReady(true);
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'Error descargando OCR.');
    } finally {
      setOcrProgress(null);
    }
  };

  const handlePhotoSelect = async (file: File | undefined) => {
    if (!file) return;
    setOcrError('');
    setOcrResult(null);
    downscaledRef.current?.release();
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);

    try {
      const img = await downscaleImageFile(file, 1200);
      downscaledRef.current = img;

      // Miniatura JPEG <= 420 px en el mismo paso
      const thumbCanvas = document.createElement('canvas');
      img.drawRegion(thumbCanvas, 0, 0, img.width, img.height, 420);
      const tBlob = await canvasToJpegBlob(thumbCanvas, 0.75);
      setThumbUrl(URL.createObjectURL(tBlob));
      setThumbKb(Math.round((tBlob.size / 1024) * 10) / 10);

      await redrawCropPreview();
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'Error procesando foto.');
    }
  };

  const handleRunOcr = async () => {
    if (!titleCropBlob) return;
    setOcrBusy(true);
    setOcrError('');
    try {
      const res = await recognizeCardTitle(titleCropBlob);
      const matches = fuzzySearchCards(res.text, seedEntries, 3);
      setOcrResult({ ...res, matches });
      setEditableName(matches[0]?.name ?? res.text);
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'Error ejecutando OCR.');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleAudioTest = async () => {
    try {
      if (navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new Ctx();
      audioCtxRef.current = ctx;
      if (ctx.state !== 'running') {
        await ctx.resume();
      }
      setAudioState(ctx.state);
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.18);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.27);
    } catch (err) {
      setAudioState(err instanceof Error ? err.message : 'Error AudioContext');
    }
  };

  const totalSamples = hits + misses;
  const hitRate = totalSamples > 0 ? Math.round((hits / totalSamples) * 100) : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      <AppTopBar
        title="Fase 0 · Laboratorio"
        subtitle="Diagnóstico OCR, cámara, audio, Wake Lock y ZIP"
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
      />

      <div className="flex-1 overflow-y-auto px-4 pt-4 pb-8 safe-pb safe-pl safe-pr">
        <div className="max-w-4xl mx-auto w-full flex flex-col gap-4">

      {/* 1. OCR Offline + 1-Foto */}
      <section className="cyber-card rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">1. OCR Offline + 1 Foto</h2>
          <span
            className={`text-xs px-2 py-0.5 rounded font-semibold ${
              ocrReady ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
            }`}
          >
            {ocrReady ? 'OCR listo offline' : 'Sin descargar'}
          </span>
        </div>

        <button
          onClick={handleDownloadOcr}
          disabled={ocrProgress !== null}
          className="py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold"
        >
          {ocrProgress !== null
            ? `Descargando ${ocrProgressLabel}... ${ocrProgress}%`
            : ocrReady
              ? 'Re-verificar / Actualizar OCR (~7 MB)'
              : 'Descargar OCR offline (~7 MB)'}
        </button>

        {ocrProgress !== null && (
          <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${ocrProgress}%` }} />
          </div>
        )}

        <details className="text-xs text-zinc-400">
          <summary className="cursor-pointer font-medium text-zinc-300">
            Lista de prueba para fuzzy match ({seedEntries.length} cartas)
          </summary>
          <textarea
            value={seedText}
            onChange={(e) => setSeedText(e.target.value)}
            rows={5}
            className="mt-2 w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2 text-xs text-zinc-200"
          />
        </details>

        <label className="block py-2.5 px-3 rounded-xl border border-dashed border-zinc-600 bg-zinc-950 text-center text-xs font-semibold cursor-pointer">
          Tomar 1 foto (cámara o galería)
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void handlePhotoSelect(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        {thumbUrl && (
          <div className="grid grid-cols-12 gap-3 items-start">
            <div className="col-span-4 flex flex-col gap-1">
              <img src={thumbUrl} alt="Miniatura" className="w-full rounded-lg border border-zinc-700" />
              <span className="text-xs text-zinc-400 text-center">JPEG {thumbKb} KB</span>
            </div>
            <div className="col-span-8 flex flex-col gap-2">
              <canvas ref={cropCanvasRef} className="w-full rounded-lg border border-zinc-700 bg-black" />
              <div className="grid grid-cols-2 gap-2 text-xs text-zinc-300">
                <label>
                  Inicio Y: {topPct}%
                  <input
                    type="range"
                    min={0}
                    max={40}
                    value={topPct}
                    onChange={(e) => setTopPct(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
                <label>
                  Alto franja: {heightPct}%
                  <input
                    type="range"
                    min={6}
                    max={30}
                    value={heightPct}
                    onChange={(e) => setHeightPct(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={invertPolarity}
                  onChange={(e) => setInvertPolarity(e.target.checked)}
                />
                Invertir contraste (texto blanco / marco oscuro)
              </label>
              <button
                onClick={handleRunOcr}
                disabled={ocrBusy || !ocrReady}
                className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold"
              >
                {ocrBusy ? 'Leyendo...' : 'Leer título (OCR)'}
              </button>
            </div>
          </div>
        )}

        {ocrError && <p className="text-xs text-rose-400">{ocrError}</p>}

        {ocrResult && (
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2 text-xs">
            <div className="flex justify-between text-zinc-400">
              <span>Texto OCR: &ldquo;{ocrResult.text || '(vacío)'}&rdquo;</span>
              <span>
                {ocrResult.confidence}% · {ocrResult.elapsedMs} ms
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-zinc-300">Top-3 coincidencias:</span>
              {ocrResult.matches.length === 0 && (
                <span className="text-zinc-500">Sin coincidencias cercanas en la lista.</span>
              )}
              {ocrResult.matches.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setEditableName(m.name)}
                  className="text-left px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 flex justify-between"
                >
                  <span>{m.name}</span>
                  <span className="text-emerald-400">{Math.round(m.score * 100)}%</span>
                </button>
              ))}
            </div>
            <input
              type="text"
              value={editableName}
              onChange={(e) => setEditableName(e.target.value)}
              placeholder="Nombre final editable"
              className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-100"
            />
            <div className="flex items-center justify-between pt-1">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setHits((h) => h + 1)}
                  className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                >
                  <CheckIcon className="w-3.5 h-3.5" />
                  <span>Acierto Top-3</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMisses((m) => m + 1)}
                  className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold inline-flex items-center gap-1"
                >
                  <CloseIcon className="w-3.5 h-3.5" />
                  <span>Fallo</span>
                </button>
              </div>
              <span className="font-bold">
                {hitRate !== null ? `${hits}/${totalSamples} (${hitRate}%)` : '0/0'}
              </span>
            </div>
          </div>
        )}
      </section>

      {/* 2 & 3 & 4: Wake Lock, Audio & Orientación */}
      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 grid grid-cols-1 gap-3 text-xs">
        <h2 className="text-sm font-bold">2–4. Pantalla, Audio y Orientación</h2>
        <div className="flex items-center justify-between">
          <span>Wake Lock: <strong>{wakeLockStatus}</strong></span>
          <button
            onClick={() => void onToggleWakeLock(!wakeLockDesired)}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-semibold"
          >
            {wakeLockDesired ? 'Liberar' : 'Activar Wake Lock'}
          </button>
        </div>
        {(wakeLockStatus === 'unsupported' || wakeLockStatus === 'denied') && (
          <p className="text-amber-400">
            Fallback: ajusta &ldquo;Bloqueo automático: Nunca&rdquo; en tu teléfono si se apaga.
          </p>
        )}

        <div className="flex items-center justify-between border-t border-zinc-800 pt-2.5">
          <span>
            AudioContext: <strong>{audioState}</strong>
          </span>
          <button
            onClick={() => void handleAudioTest()}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-semibold"
          >
            Probar sonido
          </button>
        </div>
        {audioState !== 'Sin probar' && audioState !== 'running' && (
          <p className="text-amber-400">Silenciado por el sistema o bloqueado ({audioState}).</p>
        )}

        <div className="border-t border-zinc-800 pt-2.5 text-zinc-400">
          Viewport: <span className="text-zinc-200">{viewportInfo}</span>
        </div>
      </section>

      {/* 5: Teclado rotado 180° */}
      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-2.5 text-xs">
        <h2 className="text-sm font-bold">5. Prueba Teclado 180° (J2 / J1)</h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => {
              setKeypadVal('');
              setKeypadPlayer(1);
            }}
            className="py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 font-semibold"
          >
            Probar J2 (180°): {testLp[1]}
          </button>
          <button
            onClick={() => {
              setKeypadVal('');
              setKeypadPlayer(0);
            }}
            className="py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 font-semibold"
          >
            Probar J1 (0°): {testLp[0]}
          </button>
        </div>
      </section>

      {/* 6: Respaldo ZIP 2 toques */}
      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-2.5 text-xs">
        <h2 className="text-sm font-bold">6. Respaldo ZIP en 2 toques (Share API)</h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={async () => {
              const res = await prepareBackupZip({ includeMedia: true });
              setSpikeZip(res);
              setZipMsg(`ZIP preparado (${(res.sizeBytes / 1024).toFixed(1)} KB)`);
            }}
            className="py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 font-semibold"
          >
            1. Preparar ZIP
          </button>
          <button
            disabled={!spikeZip}
            onClick={async () => {
              if (!spikeZip) return;
              const mode = await shareOrDownloadBlob(spikeZip.blob, spikeZip.fileName);
              setZipMsg(`Resultado: ${mode}`);
              setSpikeZip(null);
            }}
            className="py-2 px-3 rounded-xl bg-emerald-600 disabled:opacity-40 text-white font-semibold"
          >
            2. Compartir / Guardar
          </button>
        </div>
        {zipMsg && <p className="text-slate-300">{zipMsg}</p>}
      </section>
        </div>
      </div>

      {/* Modal de teclado 180° */}
      {keypadPlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setKeypadPlayer(null);
          }}
        >
          <div
            className={`w-full max-w-xs bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-3 ${
              keypadPlayer === 1 ? 'rotate-180' : ''
            }`}
          >
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>{keypadPlayer === 1 ? 'Jugador 2 (180°)' : 'Jugador 1 (0°)'}</span>
              <button
                onClick={() => setUseNativeInput((v) => !v)}
                className="underline text-zinc-300"
              >
                {useNativeInput ? 'Usar teclado app' : 'Usar teclado nativo'}
              </button>
            </div>

            {useNativeInput ? (
              <input
                type="number"
                inputMode="numeric"
                autoFocus
                value={keypadVal}
                onChange={(e) => setKeypadVal(e.target.value.slice(0, 5))}
                placeholder="0"
                className="w-full text-center text-3xl font-bold tabular-nums rounded-xl p-2.5 bg-zinc-950 border border-zinc-700"
              />
            ) : (
              <>
                <div className="w-full text-center text-3xl font-bold tabular-nums rounded-xl p-2.5 bg-zinc-950 border border-zinc-700 min-h-[3.2rem]">
                  {keypadVal || '0'}
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-sm font-bold">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '000'].map((k) => (
                    <button
                      key={k}
                      onClick={() =>
                        setKeypadVal((prev) =>
                          prev.length + k.length <= 5 ? (prev === '0' ? k : prev + k) : prev,
                        )
                      }
                      className="py-2.5 rounded-lg bg-zinc-800 active:scale-95"
                    >
                      {k}
                    </button>
                  ))}
                  <button
                    onClick={() => setKeypadVal('')}
                    className="py-2 rounded-lg bg-zinc-950 text-zinc-400 text-xs"
                  >
                    C
                  </button>
                  <button
                    onClick={() => setKeypadVal((p) => p.slice(0, -1))}
                    className="col-span-2 py-2 rounded-lg bg-zinc-950 text-zinc-300 text-xs"
                  >
                    ⌫ Borrar
                  </button>
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                aria-label="Daño"
                onClick={() => {
                  const amt = parseInt(keypadVal, 10) || 0;
                  setTestLp((prev) => {
                    const next: [number, number] = [...prev];
                    next[keypadPlayer] = Math.max(0, next[keypadPlayer] - amt);
                    return next;
                  });
                  setKeypadPlayer(null);
                }}
                className="py-2.5 rounded-xl bg-rose-600 text-white flex items-center justify-center"
              >
                <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/></svg>
              </button>
              <button
                aria-label="Salud"
                onClick={() => {
                  const amt = parseInt(keypadVal, 10) || 0;
                  setTestLp((prev) => {
                    const next: [number, number] = [...prev];
                    next[keypadPlayer] = Math.min(999_999, next[keypadPlayer] + amt);
                    return next;
                  });
                  setKeypadPlayer(null);
                }}
                className="py-2.5 rounded-xl bg-emerald-600 text-white flex items-center justify-center"
              >
                <svg viewBox="0 0 24 24" className="w-7 h-7" fill="currentColor"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
