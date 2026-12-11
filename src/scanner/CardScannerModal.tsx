import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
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
import { normalizeText } from '../core/normalize';
import {
  canvasToJpegBlob,
  downscaleImageFile,
  type DownscaledImage,
} from '../shell/imageUtils';
import {
  ART_ROI,
  TITLE_ROI,
  HybridScannerPipeline,
  ML_BASE,
  MultiFrameVoter,
  computeArtHash,
  evaluateQuality,
  findSetCodeMatches,
  fuseHashAndOcr,
  isHashConfident,
  loadHashGallery,
  mapObjectCoverRect,
  matchTitleFuzzy,
  normalizeCodeQuery,
  normalizeSetCode,
  preprocessTitle,
  roiToPixels,
  type HashGallery,
  type SetCodeEntry,
  type SetCodeRow,
} from './pipeline';
import type { HashMatch, RgbImage } from './types';
import { displayCardName } from './types';
import { TitleOcrClient } from './titleOcrClient';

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

interface ScanState {
  laplacian: number;
  glarePct: number;
  valid: boolean;
  hashTop: HashMatch[];
  rawOcr: string;
  info: string;
}

const EMPTY_SCAN: ScanState = {
  laplacian: 0,
  glarePct: 0,
  valid: false,
  hashTop: [],
  rawOcr: '',
  info: '',
};

export function CardScannerModal({
  open,
  deckContext,
  onClose,
  onSaved,
}: CardScannerModalProps) {
  const [thumbBlob, setThumbBlob] = useState<Blob | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [debugMode, setDebugMode] = useState(false);
  const [scan, setScan] = useState<ScanState>(EMPTY_SCAN);
  const [galleryState, setGalleryState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [ocrState, setOcrState] = useState<'unknown' | 'ready' | 'missing'>('unknown');
  const [ocrError, setOcrError] = useState('');

  const [cardName, setCardName] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [codeSuggestions, setCodeSuggestions] = useState<
    Array<{ key: string; code: string; cardId: number; name: string; nameEs?: string | null }>
  >([]);
  const codeInputRef = useRef('');
  const setCodesRef = useRef<SetCodeEntry[] | null>(null);
  const setCodesFailedRef = useRef(false);
  const [aliasInput, setAliasInput] = useState('');
  const [defaultZone, setDefaultZone] = useState<DefaultCardZone>(
    deckContext?.zone === 'EXTRA' ? 'EXTRA' : 'MAIN',
  );
  const [quantity, setQuantity] = useState(1);

  const [scanBusy, setScanBusy] = useState(false);
  const [captured, setCaptured] = useState(false);
  // Marco guía ajustable: escala (fracción de la altura del preview) y
  // desplazamiento en px desde el centro. El aspect 59:86 no cambia.
  const [frameScale, setFrameScale] = useState(0.86);
  const [framePos, setFramePos] = useState({ x: 0, y: 0 });
  const [matches, setMatches] = useState<FuzzySearchMatch[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<FuzzySearchMatch | null>(null);
  const [matchSummary, setMatchSummary] = useState<CardPhysicalSummary | null>(null);
  const [updateMatchedPhoto, setUpdateMatchedPhoto] = useState(false);
  const [copyChoice, setCopyChoice] = useState<'none' | 'pull-from-binder' | 'add-new-copies'>(
    'none',
  );

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const frameDragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const artCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const titleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const artDebugRef = useRef<HTMLCanvasElement | null>(null);
  const titleDebugRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ocrRef = useRef<TitleOcrClient | null>(null);
  const pipelineRef = useRef<HybridScannerPipeline | null>(null);
  const galleryRef = useRef<HashGallery | null>(null);
  const voterRef = useRef<MultiFrameVoter>(new MultiFrameVoter());
  const busyRef = useRef(false);
  const pausedRef = useRef(false); // true tras Capturar: el bucle en vivo no procesa frames
  // Candidato confirmado por el escáner: el canónico EN (para guardar y
  // matchear) y el visible (ES oficial si existe). El campo Nombre muestra
  // el visible, pero al guardar una carta nueva el `name` es el canónico
  // y el ES se guarda como alias (ver handleSave).
  const confirmedCanonicalRef = useRef('');
  const confirmedDisplayRef = useRef('');
  const lastOcrAtRef = useRef(0);
  const confirmedRef = useRef(false);
  const cameraOnRef = useRef(false);
  const downscaledRef = useRef<DownscaledImage | null>(null);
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
  };

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  /** Limita el desplazamiento del marco para que no salga del preview. */
  const clampFramePos = (x: number, y: number, scale: number) => {
    const preview = previewRef.current;
    if (!preview) return { x, y };
    const r = preview.getBoundingClientRect();
    const fh = scale * r.height;
    const fw = (fh * 59) / 86;
    return {
      x: Math.max(-(r.width - fw) / 2, Math.min((r.width - fw) / 2, x)),
      y: Math.max(-(r.height - fh) / 2, Math.min((r.height - fh) / 2, y)),
    };
  };

  /** Arrastre del marco con 1 dedo (pointer events; touch-action none en el marco). */
  const onFramePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    frameDragRef.current = { px: e.clientX, py: e.clientY, x: framePos.x, y: framePos.y };
  };
  const onFramePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = frameDragRef.current;
    if (!d) return;
    setFramePos(clampFramePos(d.x + (e.clientX - d.px), d.y + (e.clientY - d.py), frameScale));
  };
  const onFramePointerUp = () => {
    frameDragRef.current = null;
  };

  // Redimensionado del marco por las esquinas (como un recorte): la esquina
  // opuesta queda fija, el aspect 59:86 no cambia y el marco no sale del
  // preview. El deslizador "Marco" sigue existiendo para ajuste fino.
  const frameResizeRef = useRef<{
    corner: 'tl' | 'tr' | 'bl' | 'br';
    oppositeX: number;
    oppositeY: number;
    previewW: number;
    previewH: number;
  } | null>(null);

  const onFrameResizePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    corner: 'tl' | 'tr' | 'bl' | 'br',
  ) => {
    e.stopPropagation();
    const preview = previewRef.current;
    const overlay = overlayRef.current;
    if (!preview || !overlay) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = preview.getBoundingClientRect();
    const r = overlay.getBoundingClientRect();
    const oppositeX = corner === 'tl' || corner === 'bl' ? r.right - p.left : r.left - p.left;
    const oppositeY = corner === 'tl' || corner === 'tr' ? r.bottom - p.top : r.top - p.top;
    frameResizeRef.current = { corner, oppositeX, oppositeY, previewW: p.width, previewH: p.height };
  };

  const onFrameResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = frameResizeRef.current;
    if (!d) return;
    const preview = previewRef.current;
    if (!preview) return;
    const p = preview.getBoundingClientRect();
    const px = e.clientX - p.left;
    const py = e.clientY - p.top;
    const isTop = d.corner === 'tl' || d.corner === 'tr';
    const isLeft = d.corner === 'tl' || d.corner === 'bl';
    // La esquina arrastrada sigue al puntero; la opuesta queda fija. El
    // tamaño sale del eje que más limita (el aspect es fijo, así que un
    // jalón horizontal también redimensiona).
    const hFromY = isTop ? d.oppositeY - py : py - d.oppositeY;
    const wFromX = isLeft ? d.oppositeX - px : px - d.oppositeX;
    const hFromX = (wFromX * 86) / 59;
    let newH = Math.min(hFromY, hFromX);
    // El ancho también limita (la esquina no sale del preview).
    const xBudget = isLeft ? d.oppositeX : d.previewW - d.oppositeX;
    const yBudget = isTop ? d.oppositeY : d.previewH - d.oppositeY;
    const maxH = Math.min(d.previewH, yBudget, (xBudget * 86) / 59);
    newH = Math.min(maxH, Math.max(d.previewH * 0.3, newH));
    if (!Number.isFinite(newH) || newH <= 0) return;
    const newW = (newH * 59) / 86;
    const cx = d.oppositeX + (isLeft ? -newW / 2 : newW / 2);
    const cy = d.oppositeY + (isTop ? -newH / 2 : newH / 2);
    const scale = newH / d.previewH;
    setFrameScale(scale);
    setFramePos(clampFramePos(cx - d.previewW / 2, cy - d.previewH / 2, scale));
  };

  const onFrameResizePointerUp = () => {
    frameResizeRef.current = null;
  };

  const startStream = async () => {
    // navigator.mediaDevices solo existe en contexto seguro (HTTPS o
    // localhost). Si la app se abre por http://192.168... desde el celular,
    // mediaDevices es undefined y getUserMedia rompe con TypeError antes de
    // siquiera pedir el permiso. Detectarlo aquí para mostrar el motivo real
    // en vez del mensaje genérico de permiso.
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        'La cámara necesita una conexión segura (HTTPS). Si la abres desde el celular por la IP local (http://192.168...), el navegador bloquea la cámara. Prueba en localhost en la PC, o sirve la app por HTTPS.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          // 1080p ideal (no exact: degrada con gracia): a 720p la carta
          // quedaba en ~425x619 px de vídeo y el título en ~45 px de alto;
          // a 1080p el recorte del título es más nítido para el OCR.
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraOn(true);
      cameraOnRef.current = true;
    } catch {
      setErrorMsg('No se pudo abrir la cámara. Revisa el permiso de cámara del navegador.');
    }
  };

  // Reset al abrir/cerrar + cargar galería de hashes en local.
  useEffect(() => {
    if (!open) {
      stopStream();
      setCameraOn(false);
      cameraOnRef.current = false;
      confirmedRef.current = false;
      pausedRef.current = false;
      setCaptured(false);
      voterRef.current.reset();
      ocrRef.current?.dispose();
      ocrRef.current = null;
      releaseMedia();
      return;
    }
    setErrorMsg('');
    setOcrError('');
    setScan(EMPTY_SCAN);
    setCardName('');
    setCodeInput('');
    codeInputRef.current = '';
    setCodeSuggestions([]);
    setAliasInput('');
    setDefaultZone(deckContext?.zone === 'EXTRA' ? 'EXTRA' : 'MAIN');
    setQuantity(1);
    setMatches([]);
    setSelectedMatch(null);
    setMatchSummary(null);
    setUpdateMatchedPhoto(false);
    setCopyChoice('none');
    confirmedRef.current = false;
    pausedRef.current = false;
    setCaptured(false);
    setFrameScale(0.86);
    setFramePos({ x: 0, y: 0 });
    voterRef.current.reset();
    setGalleryState('loading');
    void loadHashGallery().then((g) => {
      galleryRef.current = g;
      pipelineRef.current = new HybridScannerPipeline(g);
      setGalleryState(g ? 'ready' : 'missing');
    });
    return () => {
      stopStream();
      ocrRef.current?.dispose();
      ocrRef.current = null;
      releaseMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Reinicio limpio del MediaStream en visibilitychange (specs §4.5).
  useEffect(() => {
    if (!open) return;
    const onVis = () => {
      if (document.hidden) {
        stopStream();
      } else if (cameraOnRef.current && !streamRef.current) {
        void startStream();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Fuzzy en vivo al escribir el nombre (a menos que ya haya coincidencia exacta).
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

  // Resumen físico al seleccionar una carta existente.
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

  const linkCollectionMatch = async (name: string, displayName: string = name) => {
    const hits = await searchCardsFuzzy(name, 4);
    setMatches(hits);
    if (hits[0] && hits[0].score >= 0.78) {
      setSelectedMatch(hits[0]);
      // Nombre visible: el primer alias guardado si lo hay (suele ser el
      // nombre en español que el usuario usa), si no el visible del escáner
      // (ES oficial de Yugipedia si existe, si no el canónico en inglés).
      // El inglés se conserva como clave canónica: es lo que devuelve
      // YGOPRODeck, lo que va impreso en la mayoría de las cartas y lo
      // único que existe para las 14k; los alias ES son opcionales y
      // varios por carta porque la traducción varía.
      setCardName(hits[0].aliases[0] ?? displayName);
    }
  };

  /** Congela la vista previa en el frame confirmado: pausa el vídeo y
   *  detiene el bucle en vivo para que no se vuelva a lanzar el
   *  reconocimiento tras una confirmación. "Volver a capturar" / "Seguir
   *  escaneando" reanudan (resumeLive). Sin cámara (prueba de sanidad
   *  por archivo) no hay nada que congelar. */
  const freezePreview = () => {
    if (!cameraOnRef.current) return;
    pausedRef.current = true;
    videoRef.current?.pause();
    setCaptured(true);
  };

  /** Candidato identificado por el escáner: `name` es el canónico EN
   *  (para vincular con la colección y guardar) y `nameEs` el ES oficial
   *  del índice, si existe. Lo visible es el ES; lo guardado, el EN. */
  const confirmCandidate = async (
    candidate: { cardId: number; name: string; nameEs?: string | null },
    how: string,
  ) => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    const display = displayCardName(candidate.name, candidate.nameEs);
    confirmedCanonicalRef.current = candidate.name;
    confirmedDisplayRef.current = display;
    freezePreview();
    setCardName(display);
    setScan((s) => ({ ...s, info: `Confirmado por ${how}: "${display}"` }));
    await captureThumbFromVideo();
    await linkCollectionMatch(candidate.name, display);
  };

  const captureThumbFromVideo = async () => {
    const canvas = frameCanvasRef.current;
    if (!canvas || !canvas.width) return;
    const out = document.createElement('canvas');
    const scale = Math.min(1, 420 / canvas.width);
    out.width = Math.max(1, Math.round(canvas.width * scale));
    out.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    const blob = await canvasToJpegBlob(out, 0.75);
    if (thumbUrlRef.current) URL.revokeObjectURL(thumbUrlRef.current);
    const url = URL.createObjectURL(blob);
    thumbUrlRef.current = url;
    setThumbBlob(blob);
    setThumbUrl(url);
  };

  const getCanvasImage = (canvas: HTMLCanvasElement | null): RgbImage | null => {
    if (!canvas || !canvas.width || !canvas.height) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: data.width, height: data.height, data: data.data };
  };

  const drawDebug = () => {
    const art = artCanvasRef.current;
    const title = titleCanvasRef.current;
    const artDbg = artDebugRef.current;
    const titleDbg = titleDebugRef.current;
    if (art && artDbg) {
      artDbg.width = art.width;
      artDbg.height = art.height;
      artDbg.getContext('2d')?.drawImage(art, 0, 0);
    }
    if (title && titleDbg) {
      titleDbg.width = title.width;
      titleDbg.height = title.height;
      titleDbg.getContext('2d')?.drawImage(title, 0, 0);
    }
  };

  /** Evalúa un frame ya dibujado en frameCanvas: calidad, hash, OCR y votación.
   * En modo captura (`capture`) no hay votación multi-frame: el usuario eligió
   * el frame, así que un hash confiado o un acuerdo hash+OCR confirma de
   * inmediato; sin acuerdo se muestra el Top 3 para elegir con 1 toque. */
  const processFrameCanvas = async (capture = false) => {
    const frameCanvas = frameCanvasRef.current;
    if (!frameCanvas || !frameCanvas.width) return;
    const artCanvas = artCanvasRef.current;
    const titleCanvas = titleCanvasRef.current;
    if (!artCanvas || !titleCanvas) return;

    const artImage = getCanvasImage(artCanvas);
    const titleImage = getCanvasImage(titleCanvas);
    if (!artImage || !titleImage) return;

    const quality = evaluateQuality(artImage);
    const hash = computeArtHash(artImage);
    const gallery = galleryRef.current;
    const hashTop: HashMatch[] = pipelineRef.current
      ? pipelineRef.current.searchArt(hash, 3)
      : [];
    let rawOcr = '';
    let info = '';

    // Puerta de calidad: un frame borroso no sirve ni para hash ni para
    // OCR y se descarta. Pero un frame SOLO con reflejo (nítido, con
    // glare) se sigue intentando: en cartas foil el brillo es inherente
    // y el hash confiado o el acuerdo hash+OCR deciden si el frame vale;
    // el aviso de inclinar la carta queda en `info`. Sin este paso, una
    // UR foil nunca llegaba a votar porque el gate la rechazaba antes.
    if (!quality.valid) {
      if (quality.glare) {
        info = 'Inclina ligeramente la carta para evitar el reflejo';
      }
      if (!quality.sharp) {
        setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: false, hashTop, rawOcr, info }));
        drawDebug();
        return;
      }
    }

    if (gallery && isHashConfident(hashTop)) {
      const top = hashTop[0]!;
      setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info: `Hash: "${displayCardName(top.name, top.nameEs)}" (${top.hamming})` }));
      drawDebug();
      if (capture) {
        await confirmCandidate(top, 'captura: hash de arte');
      } else {
        voterRef.current.push({ cardId: top.cardId, name: top.name, nameEs: top.nameEs ?? null });
        const winner = voterRef.current.winner();
        if (winner) {
          await confirmCandidate(winner, 'hash de arte');
        }
      }
      return;
    }

    // Hash con confianza baja/media: OCR quirúrgico del título (throttle 1.5 s
    // en vivo; en captura se corre siempre: el usuario pidió identificar).
    const now = performance.now();
    if (capture || now - lastOcrAtRef.current >= 1500) {
      lastOcrAtRef.current = now;
      try {
        if (!ocrRef.current) ocrRef.current = new TitleOcrClient();
        if (!ocrRef.current.ocrAvailable) {
          await ocrRef.current.init();
          setOcrState('ready');
        }
        const tensor = preprocessTitle(titleImage);
        const res = await ocrRef.current.recognizeTitle(tensor);
        rawOcr = res.text;
        if (rawOcr.trim() && gallery) {
          const fuzzyEntries = gallery.entries.map((e) => ({
            cardId: String(e.cardId),
            name: e.name,
            nameEs: e.nameEs ?? null,
            normalizedEn: normalizeText(e.name),
            normalizedEs: e.nameEs ? normalizeText(e.nameEs) : undefined,
          }));
          const fuzzy = matchTitleFuzzy(rawOcr, fuzzyEntries, 3);
          const best = fuzzy[0];
          if (best && best.score >= 0.6) {
            const ocrCardId = Number(best.cardId);
            const fused = fuseHashAndOcr(hashTop, ocrCardId);
            const bestDisplay = displayCardName(best.name, best.nameEs);
            info = fused
              ? `Hash + OCR coinciden: "${bestDisplay}"`
              : `OCR: "${rawOcr}" -> "${bestDisplay}"`;
            setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info }));
            drawDebug();
            if (capture) {
              if (fused) {
                await confirmCandidate({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs }, 'captura: OCR + hash');
              }
              // Sin fusión no se auto-confirma: el usuario elige 1 toque del Top 3.
            } else {
              voterRef.current.push({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs ?? null });
              const winner = voterRef.current.winner();
              if (winner) {
                await confirmCandidate(winner, 'OCR + hash');
              }
            }
            return;
          }
          info = `OCR: "${rawOcr}" (sin coincidencia clara)`;
        } else if (rawOcr.trim()) {
          info = `OCR: "${rawOcr}"`;
          setCardName(rawOcr);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error en OCR';
        setOcrState('missing');
        setOcrError(msg);
        ocrRef.current?.dispose();
        ocrRef.current = null;
      }
    }
    setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info }));
    drawDebug();
  };

  /** Captura un frame del vídeo, recorta arte/título con las ROIs exactas y lo evalúa. */
  const captureLiveFrame = async (capture = false) => {
    const video = videoRef.current;
    const overlay = overlayRef.current;
    const frameCanvas = frameCanvasRef.current;
    const artCanvas = artCanvasRef.current;
    const titleCanvas = titleCanvasRef.current;
    if (!video || !overlay || !frameCanvas || !artCanvas || !titleCanvas) return;
    if (!video.videoWidth || !video.videoHeight) return;
    if (busyRef.current || confirmedRef.current) return;
    busyRef.current = true;
    setScanBusy(true);
    try {
      frameCanvas.width = video.videoWidth;
      frameCanvas.height = video.videoHeight;
      const fctx = frameCanvas.getContext('2d');
      if (!fctx) return;
      fctx.drawImage(video, 0, 0);

      const vRect = video.getBoundingClientRect();
      const oRect = overlay.getBoundingClientRect();
      const frameInVideo = mapObjectCoverRect(
        video.videoWidth,
        video.videoHeight,
        vRect.width,
        vRect.height,
        { x: oRect.left - vRect.left, y: oRect.top - vRect.top, width: oRect.width, height: oRect.height },
      );
      const artRect = roiToPixels(frameInVideo, ART_ROI);
      const titleRect = roiToPixels(frameInVideo, TITLE_ROI);

      const artW = 128;
      const artH = Math.max(1, Math.round((artW * artRect.height) / artRect.width));
      artCanvas.width = artW;
      artCanvas.height = artH;
      artCanvas.getContext('2d')?.drawImage(frameCanvas, artRect.x, artRect.y, artRect.width, artRect.height, 0, 0, artW, artH);

      const titleW = Math.max(1, Math.round((48 * titleRect.width) / titleRect.height));
      titleCanvas.width = titleW;
      titleCanvas.height = 48;
      titleCanvas.getContext('2d')?.drawImage(frameCanvas, titleRect.x, titleRect.y, titleRect.width, titleRect.height, 0, 0, titleW, 48);

      await processFrameCanvas(capture);
    } finally {
      busyRef.current = false;
      setScanBusy(false);
    }
  };

  /** Captura manual en 2 pasos separados: 1) congela la foto al instante
   * (pausa el vídeo y el bucle en vivo) y 2) DESPUÉS corre la
   * identificación sobre esa foto. El botón solo captura: nunca muestra
   * "Identificando…" ni se bloquea mientras se identifica (el progreso va
   * en el texto "Analizando…" de abajo). */
  const handleCapture = async () => {
    if (!cameraOn || captured) return;
    if (confirmedRef.current) {
      resumeLive();
      return;
    }
    pausedRef.current = true;
    videoRef.current?.pause();
    setCaptured(true);
    // Espera a que termine el frame en vivo en curso, si lo hay (el bucle
    // ya no arranca otro porque pausedRef está activo).
    for (let i = 0; i < 30 && busyRef.current; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await captureLiveFrame(true);
  };

  /** Vuelve al escaneo en vivo tras una captura (o tras una confirmación). */
  const resumeLive = () => {
    pausedRef.current = false;
    confirmedRef.current = false;
    confirmedCanonicalRef.current = '';
    confirmedDisplayRef.current = '';
    voterRef.current.reset();
    setScan(EMPTY_SCAN);
    setCaptured(false);
    void videoRef.current?.play().catch(() => {});
  };

  /** Usa el texto crudo del OCR como nombre cuando no hubo coincidencia
   *  (ej. título en español sin `name_es` en el índice): el usuario lo
   *  toma como punto de partida y lo edita si hace falta. También intenta
   *  vincularlo con la colección (por nombre o alias). Congela la vista
   *  como cualquier otra elección. */
  const useOcrText = () => {
    const text = scan.rawOcr.trim();
    if (!text) return;
    confirmedCanonicalRef.current = '';
    confirmedDisplayRef.current = '';
    freezePreview();
    setCardName(text);
    void linkCollectionMatch(text, text);
  };

  /** Carga perezosa de public/ml/set_codes.json (38k códigos, ~1.7 MB):
   *  solo cuando el usuario escribe en el campo de código. Si el archivo
   *  no está, no se reintenta (el passcode sigue funcionando con la
   *  galería). */
  const loadSetCodes = async (): Promise<SetCodeEntry[] | null> => {
    if (setCodesRef.current) return setCodesRef.current;
    if (setCodesFailedRef.current) return null;
    try {
      const res = await fetch(`${ML_BASE}set_codes.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as SetCodeRow[];
      const entries: SetCodeEntry[] = rows.map(([code, cardId, name]) => ({
        code,
        norm: normalizeSetCode(code),
        cardId,
        name,
      }));
      setCodesRef.current = entries;
      return entries;
    } catch {
      setCodesFailedRef.current = true;
      return null;
    }
  };

  /** Sugerencias en vivo para el campo de código: passcode (prefijo del
   *  card_id en la galería) + set codes (prefijo/contiene, sin importar
   *  el idioma: SR14-SP042 casa con SR14-EN042). Máximo 8. */
  const computeCodeSuggestions = (q: string, rows: SetCodeEntry[] | null) => {
    const out: Array<{ key: string; code: string; cardId: number; name: string; nameEs?: string | null }> = [];
    const gallery = galleryRef.current;
    const byCardId = new Map<number, { name: string; nameEs?: string | null }>();
    if (gallery) {
      for (const e of gallery.entries) byCardId.set(e.cardId, e);
    }
    if (/^\d+$/.test(q) && q.length >= 3 && gallery) {
      for (const e of gallery.entries) {
        if (String(e.cardId).startsWith(q)) {
          out.push({ key: `pass:${e.cardId}`, code: String(e.cardId), cardId: e.cardId, name: e.name, nameEs: e.nameEs ?? null });
          if (out.length >= 4) break;
        }
      }
    }
    if (rows) {
      for (const row of findSetCodeMatches(q, rows, 8)) {
        if (out.some((s) => s.cardId === row.cardId)) continue;
        const fromGallery = byCardId.get(row.cardId);
        out.push({
          key: `set:${row.code}`,
          code: row.code,
          cardId: row.cardId,
          name: fromGallery?.name ?? row.name,
          nameEs: fromGallery?.nameEs ?? null,
        });
        if (out.length >= 8) break;
      }
    }
    return out;
  };

  /** Escribir en el campo de código busca en vivo (set code y passcode). */
  const onCodeInputChange = (value: string) => {
    codeInputRef.current = value;
    setCodeInput(value);
    const q = normalizeCodeQuery(value);
    if (q.length < 2) {
      setCodeSuggestions([]);
      return;
    }
    setCodeSuggestions(computeCodeSuggestions(q, setCodesRef.current));
    void loadSetCodes().then((rows) => {
      // Solo si la consulta no cambió mientras cargaba el archivo.
      if (normalizeCodeQuery(codeInputRef.current) !== q) return;
      setCodeSuggestions(computeCodeSuggestions(q, rows));
    });
  };

  /** Elegir una sugerencia de código: mismo flujo que el Top 3 (nombre
   *  ES visible, vínculo con la colección por el canónico EN). */
  const selectCodeSuggestion = (s: { cardId: number; name: string; nameEs?: string | null }) => {
    const display = displayCardName(s.name, s.nameEs);
    confirmedCanonicalRef.current = s.name;
    confirmedDisplayRef.current = display;
    freezePreview();
    setCardName(display);
    setCodeInput('');
    codeInputRef.current = '';
    setCodeSuggestions([]);
    setScan((prev) => ({ ...prev, info: `"${display}"` }));
    void linkCollectionMatch(s.name, display);
  };

  /** Búsqueda por código con el botón Buscar: acepta el passcode de 8
   *  dígitos (card_id de la galería) o el código de set (ej. LAVD-ENS10
   *  o SR14-SP042: el idioma no importa, SR14-SP042 casa con SR14-EN042).
   *  Todo 100% offline con los datos locales. */
  const searchByCode = async () => {
    const q = normalizeCodeQuery(codeInput);
    if (!q) {
      setErrorMsg('Escribe el código de la carta: el passcode de 8 dígitos o el código de set (ej. LAVD-ENS10).');
      return;
    }
    if (!/^\d+$/.test(q)) {
      const rows = await loadSetCodes();
      if (!rows) {
        setErrorMsg('Falta el archivo local public/ml/set_codes.json (se genera con python ml/build_set_codes.py); el passcode sí funciona sin él.');
        return;
      }
      const exact = rows.find((r) => r.norm === normalizeSetCode(q));
      if (!exact) {
        setErrorMsg(`No hay ninguna impresión con el código ${q}. Revisa el código o elige una sugerencia mientras escribes.`);
        return;
      }
      const fromGallery = galleryRef.current?.entries.find((e) => e.cardId === exact.cardId);
      selectCodeSuggestion({ cardId: exact.cardId, name: fromGallery?.name ?? exact.name, nameEs: fromGallery?.nameEs ?? null });
      setErrorMsg('');
      return;
    }
    const gallery = galleryRef.current;
    if (!gallery) {
      setErrorMsg('La galería local no está instalada (public/ml/art_hashes.bin); el código no se puede buscar sin ella.');
      return;
    }
    const entry = gallery.entries.find((e) => e.cardId === Number(q));
    if (!entry) {
      setErrorMsg(`No hay ninguna carta con el código ${q} en la galería local. Revisa el número (son 8 dígitos).`);
      return;
    }
    setErrorMsg('');
    const display = displayCardName(entry.name, entry.nameEs);
    confirmedCanonicalRef.current = entry.name;
    confirmedDisplayRef.current = display;
    freezePreview();
    setCardName(display);
    setScan((s) => ({ ...s, info: `Código ${q}: "${display}"` }));
    void linkCollectionMatch(entry.name, display);
  };

  // Bucle de cámara: ~300 ms, esperando al frame anterior.
  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (cancelled) return;
      // En pausa (foto capturada) no se procesan frames; el bucle sigue
      // vivo para reanudar al instante con "Volver a capturar".
      if (!pausedRef.current) await captureLiveFrame();
      if (!cancelled) timer = setTimeout(tick, 300);
    };
    timer = setTimeout(tick, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOn]);

  if (!open) return null;

  /** Prueba de sanidad con archivo: la imagen cargada ES la carta completa. */
  const handleSanityFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg('');
    setOcrError('');
    confirmedRef.current = false;
    voterRef.current.reset();
    try {
      const img = await downscaleImageFile(file, 1200);
      downscaledRef.current = img;
      const frameCanvas = frameCanvasRef.current;
      const artCanvas = artCanvasRef.current;
      const titleCanvas = titleCanvasRef.current;
      if (!frameCanvas || !artCanvas || !titleCanvas) return;
      img.drawRegion(frameCanvas, 0, 0, img.width, img.height, 1200);
      const frame = { x: 0, y: 0, width: frameCanvas.width, height: frameCanvas.height };
      const artRect = roiToPixels(frame, ART_ROI);
      const titleRect = roiToPixels(frame, TITLE_ROI);
      const artW = 128;
      const artH = Math.max(1, Math.round((artW * artRect.height) / artRect.width));
      artCanvas.width = artW;
      artCanvas.height = artH;
      artCanvas.getContext('2d')?.drawImage(frameCanvas, artRect.x, artRect.y, artRect.width, artRect.height, 0, 0, artW, artH);
      const titleW = Math.max(1, Math.round((48 * titleRect.width) / titleRect.height));
      titleCanvas.width = titleW;
      titleCanvas.height = 48;
      titleCanvas.getContext('2d')?.drawImage(frameCanvas, titleRect.x, titleRect.y, titleRect.width, titleRect.height, 0, 0, titleW, 48);

      // Miniatura JPEG para guardar (mismo flujo que antes).
      const tCanvas = document.createElement('canvas');
      img.drawRegion(tCanvas, 0, 0, img.width, img.height, 420);
      const tBlob = await canvasToJpegBlob(tCanvas, 0.75);
      if (thumbUrlRef.current) URL.revokeObjectURL(thumbUrlRef.current);
      const url = URL.createObjectURL(tBlob);
      thumbUrlRef.current = url;
      setThumbBlob(tBlob);
      setThumbUrl(url);

      await processFrameCanvas();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al procesar foto.');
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
        // Carta nueva identificada por el escáner: el campo muestra el ES
        // oficial, pero el `name` guardado es el canónico EN; el ES se
        // guarda como alias para que futuros escaneos la vinculen por él.
        // Si el usuario editó el campo a mano, su texto manda como nombre.
        const display = confirmedDisplayRef.current;
        const canonical = confirmedCanonicalRef.current;
        const edited = display !== '' && cardName.trim() !== display;
        const finalName = !edited && canonical ? canonical : cardName.trim();
        if (display && display !== finalName && !aliases.includes(display)) {
          aliases.push(display);
        }
        const created = await upsertCard({
          name: finalName,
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
          aliases: err.existingCard.aliases,
        });
        setCardName(err.existingCard.aliases[0] || confirmedDisplayRef.current || err.existingCard.name);
        setErrorMsg(
          `Esta carta ya existe en tu colección como "${err.existingCard.aliases[0] || confirmedDisplayRef.current || err.existingCard.name}". Revisa las opciones abajo para usarla o añadir copias.`,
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
      <div className="cyber-drawer w-full max-w-md sm:max-w-lg max-h-[92dvh] overflow-y-auto [scrollbar-gutter:stable] border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-4 flex flex-col gap-3 safe-pb text-xs">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-2.5">
          <div>
            <h2 className="font-black text-sm text-white">
              {deckContext ? `Escanear para ${deckContext.deckName} (${deckContext.zone})` : 'Escanear carta'}
            </h2>
            <p className="text-slate-400">Cámara en vivo: centra la carta en el marco 59:86 y toca Capturar</p>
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

        {/* Cámara en vivo + marco guía 59:86. Contenedor vertical 3:4
            (no 16:9): en 16:9 el marco solo ocupaba ~33% del ancho y
            había que alejar mucho el celular, con la carta pequeña y
            poco nítida; en 3:4 ocupa ~79% y el celular se acerca más.
            El shrink-0 es obligatorio: el drawer es flex-col con max-h
            y, sin él, al aparecer el Top 3 el flex encoge este contenedor.
            El aspect va en el contenedor (no en el <video>): la caja queda
            reservada antes de que llegue el stream. */}
        <div ref={previewRef} className="relative w-full aspect-[3/4] shrink-0 bg-black rounded-xl overflow-hidden border border-zinc-800">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="absolute inset-0 h-full w-full object-cover bg-black"
          />
          {captured && (
            <div className="absolute top-2 left-2 px-2 py-1 rounded-full bg-black/70 text-emerald-200 text-[11px] font-semibold pointer-events-none">
              Foto capturada
            </div>
          )}
          <div
            ref={overlayRef}
            onPointerDown={onFramePointerDown}
            onPointerMove={onFramePointerMove}
            onPointerUp={onFramePointerUp}
            onPointerCancel={onFramePointerUp}
            className="absolute left-1/2 top-1/2 border-2 border-emerald-400/90 rounded-md touch-none cursor-grab active:cursor-grabbing"
            style={{
              aspectRatio: '59 / 86',
              height: `${frameScale * 100}%`,
              transform: `translate(calc(-50% + ${framePos.x}px), calc(-50% + ${framePos.y}px))`,
            }}
          >
            {/* Tiradores de esquina: jala una esquina para acomodar el marco
                a la foto (la opuesta queda fija, el aspect 59:86 no cambia).
                El cuerpo del marco se sigue arrastrando para moverlo. */}
            {cameraOn &&
              (['tl', 'tr', 'bl', 'br'] as const).map((corner) => (
                <div
                  key={corner}
                  role="button"
                  aria-label={`Redimensionar marco desde la esquina ${
                    corner === 'tl'
                      ? 'superior izquierda'
                      : corner === 'tr'
                        ? 'superior derecha'
                        : corner === 'bl'
                          ? 'inferior izquierda'
                          : 'inferior derecha'
                  }`}
                  onPointerDown={(e) => onFrameResizePointerDown(e, corner)}
                  onPointerMove={onFrameResizePointerMove}
                  onPointerUp={onFrameResizePointerUp}
                  onPointerCancel={onFrameResizePointerUp}
                  className={`absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400 border-2 border-white shadow touch-none ${
                    corner === 'tl'
                      ? 'left-0 top-0 cursor-nwse-resize'
                      : corner === 'tr'
                        ? 'right-0 top-0 cursor-nesw-resize'
                        : corner === 'bl'
                          ? 'left-0 bottom-0 cursor-nesw-resize'
                          : 'right-0 bottom-0 cursor-nwse-resize'
                  }`}
                />
              ))}
          </div>
          {!cameraOn && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60">
              <button
                type="button"
                onClick={() => void startStream()}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center gap-2"
              >
                <CameraIcon className="w-4 h-4 text-white" />
                Activar cámara en vivo
              </button>
            </div>
          )}
        </div>
        {/* Captura manual: congela el frame y corre la identificación sobre él. */}
        {cameraOn && (
          <button
            type="button"
            onClick={() => void (captured ? resumeLive() : handleCapture())}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-2"
          >
            <CameraIcon className="w-4 h-4 text-white" />
            {captured ? 'Volver a capturar' : 'Capturar'}
          </button>
        )}
        {/* Marco ajustable: arrastra el recuadro para moverlo, desliza para su tamaño. */}
        {cameraOn && (
          <div className="flex items-center gap-2">
            <label htmlFor="frame-size" className="text-zinc-400 whitespace-nowrap">
              Marco
            </label>
            <input
              id="frame-size"
              type="range"
              min={50}
              max={100}
              value={Math.round(frameScale * 100)}
              onChange={(e) => {
                const s = Number(e.target.value) / 100;
                setFrameScale(s);
                setFramePos((p) => clampFramePos(p.x, p.y, s));
              }}
              className="flex-1 accent-emerald-500"
              aria-label="Tamaño del marco"
            />
            <span className="text-zinc-400 w-9 text-right">{Math.round(frameScale * 100)}%</span>
            <button
              type="button"
              onClick={() => {
                setFrameScale(0.86);
                setFramePos({ x: 0, y: 0 });
              }}
              className="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-200 font-semibold"
            >
              Centrar
            </button>
          </div>
        )}
        {cameraOn && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                stopStream();
                setCameraOn(false);
                cameraOnRef.current = false;
                pausedRef.current = false;
                setCaptured(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-200 font-semibold"
            >
              Apagar cámara
            </button>
            {confirmedRef.current && (
              <button
                type="button"
                onClick={() => resumeLive()}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-200 font-semibold"
              >
                Seguir escaneando
              </button>
            )}
            <span className="text-zinc-500">{scanBusy ? 'Analizando…' : ''}</span>
          </div>
        )}

        {galleryState === 'missing' && (
          <p className="text-amber-400">
            Galería de hashes no instalada en local (public/ml/art_hashes.bin). El escáner solo podrá usar OCR del título y el nombre manual.
          </p>
        )}
        {ocrState === 'missing' && ocrError && (
          <p className="text-amber-400">{ocrError}</p>
        )}
        {scan.glarePct > 5 && (
          <p className="text-amber-300 font-medium">
            Inclina ligeramente la carta para evitar el reflejo
          </p>
        )}
        {scan.info && <p className="text-zinc-400">{scan.info}</p>}

        {/* Top 3 por hash (1 toque) */}
        {scan.hashTop.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {scan.hashTop.map((m) => (
              <button
                key={`${m.imageId}-${m.cardId}`}
                type="button"
                onClick={() => {
                  // Lo visible es el ES oficial si existe; el vínculo con la
                  // colección y el guardado usan el canónico EN (ver handleSave).
                  // Elegir una opción congela la vista (como una confirmación)
                  // para que no se vuelva a lanzar el reconocimiento.
                  const display = displayCardName(m.name, m.nameEs);
                  confirmedCanonicalRef.current = m.name;
                  confirmedDisplayRef.current = display;
                  freezePreview();
                  setCardName(display);
                  void linkCollectionMatch(m.name, display);
                }}
                className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold"
              >
                {displayCardName(m.name, m.nameEs)} (Hamming {m.hamming})
              </button>
            ))}
          </div>
        )}

        {/* Texto OCR sin coincidencia: usarlo como nombre (punto de partida editable).
            Cubre el caso en que el OCR lee bien el título pero el fuzzy no casa
            (ej. título ES sin `name_es` en el índice): antes no había forma de
            elegir esa opción. */}
        {scan.rawOcr.trim() !== '' && !selectedMatch && !confirmedRef.current && (
          <button
            type="button"
            onClick={() => void useOcrText()}
            className="w-full py-2 px-3 rounded-xl border border-amber-500/50 bg-amber-950/40 text-amber-200 font-semibold text-left"
          >
            Usar texto OCR como nombre: “{scan.rawOcr.trim()}”
          </button>
        )}

        {/* Rescate por código: passcode de 8 dígitos o código de set.
            Busca en vivo al escribir (set code sin importar el idioma:
            SR14-SP042 casa con SR14-EN042; LAVD-ENS10 = Nibiru). */}
        <div className="flex gap-2">
          <input
            type="text"
            value={codeInput}
            onChange={(e) => onCodeInputChange(e.target.value)}
            placeholder="Código de carta (ej. LAVD-ENS10 o 95169481)"
            aria-label="Código de carta"
            className="flex-1 rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
          />
          <button
            type="button"
            onClick={() => void searchByCode()}
            className="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-200 font-semibold"
          >
            Buscar
          </button>
        </div>
        {codeSuggestions.length > 0 && (
          <div className="rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden">
            {codeSuggestions.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => selectCodeSuggestion(s)}
                className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-800"
              >
                <span className="font-mono text-amber-300">{s.code}</span>
                {' — '}
                <span className="text-zinc-100">{displayCardName(s.name, s.nameEs)}</span>
              </button>
            ))}
          </div>
        )}

        {/* Prueba de sanidad por archivo */}
        <label className="py-2 px-3 rounded-xl border border-dashed border-cyan-500/40 bg-slate-950/80 text-cyan-100 flex items-center justify-center gap-2 font-semibold cursor-pointer hover:border-cyan-300">
          <CameraIcon className="w-4 h-4 text-cyan-300" />
          <span>Probar con una foto (prueba de sanidad)</span>
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void handleSanityFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        {thumbUrl && (
          <img src={thumbUrl} alt="Captura" className="w-24 rounded-lg border border-zinc-700" />
        )}

        {/* Modo Debug */}
        <label className="flex items-center gap-2 text-zinc-300 font-semibold">
          <input
            type="checkbox"
            checked={debugMode}
            onChange={(e) => setDebugMode(e.target.checked)}
          />
          Modo debug
        </label>
        {debugMode && (
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 flex flex-col gap-2 text-zinc-300">
            <div className="flex gap-2 items-start">
              <div>
                <p>Arte (recorte exacto)</p>
                <canvas ref={artDebugRef} className="rounded border border-zinc-700 bg-black max-w-full" />
              </div>
              <div>
                <p>Título (48px)</p>
                <canvas ref={titleDebugRef} className="rounded border border-zinc-700 bg-black max-w-full" />
              </div>
            </div>
            <p>Varianza Laplaciano: {scan.laplacian.toFixed(1)} (mín. 25) · Glare: {scan.glarePct.toFixed(1)}% (máx. 5%) · Válido: {scan.valid ? 'sí' : 'no'}</p>
            <p>
              Top 3 pHash:{' '}
              {scan.hashTop.map((m) => `${displayCardName(m.name, m.nameEs)} (${m.hamming})`).join(' · ') || 'sin galería'}
            </p>
            <p>Texto crudo OCR: {scan.rawOcr || '(vacío)'}</p>
          </div>
        )}

        {/* Canvases ocultos de trabajo */}
        <canvas ref={frameCanvasRef} className="hidden" />
        <canvas ref={artCanvasRef} className="hidden" />
        <canvas ref={titleCanvasRef} className="hidden" />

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
