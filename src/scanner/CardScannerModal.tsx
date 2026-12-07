import { useEffect, useRef, useState } from 'react';
import { CameraIcon, CloseIcon } from '../shell/Icons';
import {
  addPhysicalCopies,
  DuplicateCardError,
  getCardPhysicalSummary,
  searchCardsFuzzy,
  setDeckSlot,
  upsertCard,
  type CardPhysicalSummary,
} from '../core/db';
import {
  BINDER_LOCATION,
  type CardZone,
  type CopyAction,
  type DefaultCardZone,
  type FuzzySearchMatch,
} from '../core/types';
import {
  applyOcrTitlePreprocessing,
  canvasToJpegBlob,
  downscaleImageFile,
  downloadOcrAssets,
  getOcrDownloadStatus,
  recognizeCardTitle,
  terminateOcrWorker,
  type DownscaledImage,
} from '../shell/ocrClient';

export interface ScannerDeckContext {
  deckId: string;
  deckName: string;
  zone: CardZone;
  enforceLimits: boolean;
  maxCopiesPerCard: number;
}

interface CardScannerModalProps {
  open: boolean;
  deckContext?: ScannerDeckContext;
  onClose: () => void;
  onSaved: () => void;
}

export function CardScannerModal({
  open,
  deckContext,
  onClose,
  onSaved,
}: CardScannerModalProps) {
  const [ocrReady, setOcrReady] = useState(false);
  const [ocrDlPct, setOcrDlPct] = useState<number | null>(null);
  const [ocrDlLabel, setOcrDlLabel] = useState('');

  const [thumbBlob, setThumbBlob] = useState<Blob | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [cropBlob, setCropBlob] = useState<Blob | null>(null);
  const [topPct, setTopPct] = useState(5);
  const [heightPct, setHeightPct] = useState(14);
  const [invertPolarity, setInvertPolarity] = useState(false);

  const [cardName, setCardName] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [defaultZone, setDefaultZone] = useState<DefaultCardZone>(
    deckContext?.zone === 'EXTRA' ? 'EXTRA' : 'MAIN',
  );
  const [quantity, setQuantity] = useState(1);

  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrInfo, setOcrInfo] = useState('');
  const [matches, setMatches] = useState<FuzzySearchMatch[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<FuzzySearchMatch | null>(null);
  const [matchSummary, setMatchSummary] = useState<CardPhysicalSummary | null>(null);
  const [updateMatchedPhoto, setUpdateMatchedPhoto] = useState(false);
  const [copyChoice, setCopyChoice] = useState<'none' | 'pull-from-binder' | 'add-new-copies'>(
    'none',
  );

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const downscaledRef = useRef<DownscaledImage | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbUrlRef = useRef<string | null>(null);

  const releaseMedia = () => {
    downscaledRef.current?.release();
    downscaledRef.current = null;
    if (thumbUrlRef.current) {
      URL.revokeObjectURL(thumbUrlRef.current);
      thumbUrlRef.current = null;
    }
    setThumbUrl(null);
    setThumbBlob(null);
    setCropBlob(null);
  };

  useEffect(() => {
    if (!open) {
      releaseMedia();
      void terminateOcrWorker();
      return;
    }
    setErrorMsg('');
    setOcrInfo('');
    setCardName('');
    setAliasInput('');
    setDefaultZone(deckContext?.zone === 'EXTRA' ? 'EXTRA' : 'MAIN');
    setQuantity(1);
    setMatches([]);
    setSelectedMatch(null);
    setMatchSummary(null);
    setUpdateMatchedPhoto(false);
    setCopyChoice('none');
    void getOcrDownloadStatus().then((st) => setOcrReady(st.ready));
    return () => {
      releaseMedia();
      void terminateOcrWorker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Live fuzzy match whenever cardName changes (unless exact match already selected)
  useEffect(() => {
    if (!open) return;
    if (!cardName.trim()) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    void searchCardsFuzzy(cardName, 4).then((hits) => {
      if (!cancelled) setMatches(hits);
    });
    return () => {
      cancelled = true;
    };
  }, [cardName, open]);

  // Load physical summary whenever user selects a matching card
  useEffect(() => {
    if (!selectedMatch) {
      setMatchSummary(null);
      return;
    }
    let cancelled = false;
    void getCardPhysicalSummary(selectedMatch.id).then((sum) => {
      if (!cancelled) {
        setMatchSummary(sum);
        if (sum.inBinder > 0) setCopyChoice('pull-from-binder');
        else setCopyChoice('none');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedMatch]);

  const redrawCrop = async () => {
    const img = downscaledRef.current;
    const canvas = cropCanvasRef.current;
    if (!img || !canvas) return;
    const sy = Math.round((img.height * topPct) / 100);
    const sh = Math.max(20, Math.round((img.height * heightPct) / 100));
    img.drawRegion(canvas, 0, sy, img.width, Math.min(sh, img.height - sy), 900);
    applyOcrTitlePreprocessing(canvas, invertPolarity);
    const blob = await canvasToJpegBlob(canvas, 0.9);
    setCropBlob(blob);
  };

  useEffect(() => {
    if (downscaledRef.current) {
      void redrawCrop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topPct, heightPct, invertPolarity]);

  if (!open) return null;

  const handlePhotoPick = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg('');
    setOcrInfo('');
    releaseMedia();
    try {
      const img = await downscaleImageFile(file, 1200);
      downscaledRef.current = img;

      const tCanvas = document.createElement('canvas');
      img.drawRegion(tCanvas, 0, 0, img.width, img.height, 420);
      const tBlob = await canvasToJpegBlob(tCanvas, 0.75);
      const url = URL.createObjectURL(tBlob);
      thumbUrlRef.current = url;
      setThumbBlob(tBlob);
      setThumbUrl(url);

      // Draw crop after canvas mounts
      setTimeout(() => {
        void redrawCrop();
      }, 20);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al procesar foto.');
    }
  };

  const handleDownloadOcr = async () => {
    setErrorMsg('');
    setOcrDlPct(0);
    try {
      await downloadOcrAssets((pct, lbl) => {
        setOcrDlPct(pct);
        setOcrDlLabel(lbl);
      });
      setOcrReady(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error descargando OCR.');
    } finally {
      setOcrDlPct(null);
    }
  };

  const handleRunOcr = async () => {
    if (!cropBlob) return;
    setOcrBusy(true);
    setErrorMsg('');
    try {
      const res = await recognizeCardTitle(cropBlob);
      setOcrInfo(`OCR: "${res.text || '(sin texto)'}" · ${res.confidence}% (${res.elapsedMs} ms)`);
      if (res.text) {
        setCardName(res.text);
        const hits = await searchCardsFuzzy(res.text, 4);
        setMatches(hits);
        if (hits[0] && hits[0].score >= 0.78) {
          setSelectedMatch(hits[0]);
          setCardName(hits[0].name);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error ejecutando OCR.');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleSave = async () => {
    setErrorMsg('');
    setSaving(true);
    try {
      if (selectedMatch) {
        if (updateMatchedPhoto && thumbBlob) {
          await upsertCard({
            id: selectedMatch.id,
            name: selectedMatch.name,
            mediaBlob: thumbBlob,
          });
        }
        if (deckContext) {
          const action: CopyAction =
            copyChoice === 'add-new-copies'
              ? { type: 'add-new-copies', count: quantity }
              : copyChoice === 'pull-from-binder'
                ? { type: 'pull-from-binder', count: quantity }
                : { type: 'none' };
          await setDeckSlot(
            deckContext.deckId,
            selectedMatch.id,
            deckContext.zone,
            quantity,
            action,
          );
        } else {
          await addPhysicalCopies(selectedMatch.id, quantity, BINDER_LOCATION);
        }
      } else {
        const aliases = aliasInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const created = await upsertCard({
          name: cardName,
          aliases,
          defaultZone,
          mediaBlob: thumbBlob ?? undefined,
          addPhysicalCopies: quantity,
          copyLocationDeckId: deckContext ? deckContext.deckId : BINDER_LOCATION,
        });
        if (deckContext) {
          await setDeckSlot(deckContext.deckId, created.id, deckContext.zone, quantity);
        }
      }

      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof DuplicateCardError) {
        setSelectedMatch({
          id: err.existingCard.id,
          name: err.existingCard.name,
          score: 1,
          matchedText: err.existingCard.name,
        });
        setCardName(err.existingCard.name);
        setErrorMsg(
          `Esta carta ya existe en tu colección como "${err.existingCard.name}". Revisa las opciones abajo para usarla o añadir copias.`,
        );
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-md sm:max-w-lg max-h-[92dvh] overflow-y-auto border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-4 flex flex-col gap-3 safe-pb text-xs">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-2.5">
          <div>
            <h2 className="font-black text-sm text-white">
              {deckContext ? `Escanear para ${deckContext.deckName} (${deckContext.zone})` : 'Escanear carta'}
            </h2>
            <p className="text-slate-400">1 foto guarda miniatura y lee el nombre offline</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar escáner"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        {!ocrReady && (
          <div className="cyber-card border-amber-500/40 rounded-xl p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-amber-200">Motor OCR offline no descargado (~7 MB)</span>
              <button
                type="button"
                onClick={handleDownloadOcr}
                disabled={ocrDlPct !== null}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold shrink-0"
              >
                {ocrDlPct !== null ? `${ocrDlPct}%` : 'Descargar OCR'}
              </button>
            </div>
            {ocrDlPct !== null && (
              <div className="text-amber-300 text-xs">
                {ocrDlLabel} ({ocrDlPct}%)
              </div>
            )}
          </div>
        )}

        <label className="py-2.5 px-3 rounded-xl border border-dashed border-cyan-500/40 bg-slate-950/80 text-cyan-100 flex items-center justify-center gap-2 font-semibold cursor-pointer hover:border-cyan-300">
          <CameraIcon className="w-4 h-4 text-cyan-300" />
          <span>{thumbUrl ? 'Tomar otra foto' : 'Tomar 1 foto de la carta'}</span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void handlePhotoPick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        {thumbUrl && (
          <div className="grid grid-cols-12 gap-2.5 items-start bg-zinc-950/60 border border-zinc-800 rounded-xl p-2.5">
            <img
              src={thumbUrl}
              alt="Captura"
              className="col-span-4 w-full rounded-lg border border-zinc-700"
            />
            <div className="col-span-8 flex flex-col gap-2">
              <canvas ref={cropCanvasRef} className="w-full rounded border border-zinc-700 bg-black" />
              <div className="grid grid-cols-2 gap-1.5 text-zinc-400">
                <label>
                  Y: {topPct}%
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
                  Alto: {heightPct}%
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
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={invertPolarity}
                    onChange={(e) => setInvertPolarity(e.target.checked)}
                  />
                  Invertir
                </label>
                <button
                  onClick={handleRunOcr}
                  disabled={!ocrReady || ocrBusy}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 disabled:opacity-40 text-white font-semibold"
                >
                  {ocrBusy ? 'Leyendo...' : 'Leer título (OCR)'}
                </button>
              </div>
            </div>
          </div>
        )}

        {ocrInfo && <p className="text-zinc-400">{ocrInfo}</p>}

        {/* Editable Name */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-zinc-300">Nombre de carta</label>
            {selectedMatch && (
              <button
                onClick={() => setSelectedMatch(null)}
                className="text-amber-400 underline"
              >
                Registrar como carta nueva
              </button>
            )}
          </div>
          <input
            type="text"
            value={cardName}
            onChange={(e) => {
              setCardName(e.target.value);
              if (selectedMatch && e.target.value !== selectedMatch.name) {
                setSelectedMatch(null);
              }
            }}
            placeholder="Nombre de la carta (editable)"
            className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
          />
        </div>

        {/* Fuzzy Match Suggestions */}
        {!selectedMatch && matches.length > 0 && (
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 flex flex-col gap-1.5">
            <span className="font-semibold text-amber-400">
              ¿Ya existe en tu colección? Toca para vincular:
            </span>
            {matches.map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  setSelectedMatch(m);
                  setCardName(m.name);
                }}
                className="text-left px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 flex items-center justify-between"
              >
                <span>{m.name}</span>
                <span className="text-emerald-400 font-semibold">{Math.round(m.score * 100)}%</span>
              </button>
            ))}
          </div>
        )}

        {/* Existing Card Physical Location & Decision */}
        {selectedMatch && matchSummary && (
          <div className="bg-amber-950/40 border border-amber-700/50 rounded-xl p-3 flex flex-col gap-2">
            <p className="font-semibold text-amber-200">
              En tu colección ({matchSummary.totalCopies} copias):{' '}
              {[
                ...matchSummary.inDecks.map((d) => `${d.count}× ${d.deckName}`),
                ...(matchSummary.inBinder > 0 ? [`${matchSummary.inBinder}× Carpeta`] : []),
              ].join(' · ') || '0 copias físicas aún'}
            </p>
            {thumbBlob && (
              <label className="flex items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={updateMatchedPhoto}
                  onChange={(e) => setUpdateMatchedPhoto(e.target.checked)}
                />
                Actualizar foto con esta captura
              </label>
            )}
            {deckContext && (
              <div className="flex flex-col gap-1 pt-1 text-zinc-200">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="scanCopyChoice"
                    checked={copyChoice === 'none'}
                    onChange={() => setCopyChoice('none')}
                  />
                  Usar copias existentes (marcar Ausente si están en otro mazo)
                </label>
                {matchSummary.inBinder > 0 && (
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="scanCopyChoice"
                      checked={copyChoice === 'pull-from-binder'}
                      onChange={() => setCopyChoice('pull-from-binder')}
                    />
                    Traer disponibles desde Carpeta ({matchSummary.inBinder} disp.)
                  </label>
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="scanCopyChoice"
                    checked={copyChoice === 'add-new-copies'}
                    onChange={() => setCopyChoice('add-new-copies')}
                  />
                  Agregar +{quantity} copia(s) nueva(s) a mi colección
                </label>
              </div>
            )}
          </div>
        )}

        {/* New Card Fields */}
        {!selectedMatch && (
          <div className="grid grid-cols-1 gap-2">
            <input
              type="text"
              value={aliasInput}
              onChange={(e) => setAliasInput(e.target.value)}
              placeholder="Alias opcional ES/EN (separados por coma)"
              className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-xs text-zinc-100 outline-none"
            />
            {!deckContext && (
              <div className="flex items-center justify-between text-zinc-300">
                <span>Zona por defecto:</span>
                <div className="flex gap-1.5">
                  {(['MAIN', 'EXTRA'] as const).map((z) => (
                    <button
                      key={z}
                      onClick={() => setDefaultZone(z)}
                      className={`px-3 py-1 rounded-lg font-semibold ${
                        defaultZone === z ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800'
                      }`}
                    >
                      {z}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Quick 1 | 2 | 3 Copy Selector */}
        <div className="flex items-center justify-between bg-zinc-950/60 border border-zinc-800 rounded-xl p-2.5">
          <span className="font-semibold text-zinc-300">
            {deckContext ? 'Copias en este mazo:' : selectedMatch ? 'Sumar copias nuevas:' : 'Copias físicas iniciales:'}
          </span>
          <div className="flex gap-2">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                onClick={() => setQuantity(n)}
                className={`w-10 h-9 rounded-lg font-bold text-sm transition ${
                  quantity === n
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {errorMsg && <p className="text-rose-400 font-medium">{errorMsg}</p>}

        <button
          disabled={saving || !cardName.trim()}
          onClick={handleSave}
          className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          {saving ? 'Guardando...' : selectedMatch ? 'Confirmar y asignar' : 'Guardar carta'}
        </button>
      </div>
    </div>
  );
}
