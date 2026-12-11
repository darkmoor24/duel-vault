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
import { canvasToJpegBlob } from '../shell/imageUtils';
import {
  ART_ROI,
  TITLE_ROI,
  HybridScannerPipeline,
  ML_BASE,
  MultiFrameVoter,
  WARP_OUT_HEIGHT,
  WARP_OUT_WIDTH,
  centeredQuad,
  computeArtHash,
  evaluateQuality,
  findSetCodeMatches,
  fuseHashAndOcr,
  isHashConfident,
  loadHashGallery,
  mapObjectCoverPoint,
  matchTitleFuzzy,
  normalizeCodeQuery,
  normalizeSetCode,
  preprocessTitle,
  quadArea,
  roiToPixels,
  warpQuadToRect,
  type HashGallery,
  type QuadPoint,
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
  // Cantidad personalizada (solo colección, sin límite): el usuario escribe
  // un número >= 4. En un mazo el máximo es 3, así que ahí no se muestra.
  const [qtyCustomOpen, setQtyCustomOpen] = useState(false);
  const [customQtyInput, setCustomQtyInput] = useState('');

  const [scanBusy, setScanBusy] = useState(false);
  const [captured, setCaptured] = useState(false);
  // Marco guía POLIGONAL (perspectiva): 4 vértices en fracciones del
  // preview (0..1), orden [sup-izq, sup-der, inf-der, inf-izq]. Cada
  // esquina se arrastra libre: el marco cubre la carta aunque esté en
  // ángulo y el pipeline corrige la perspectiva con un warp (no el
  // rectángulo envolvente). El deslizador + Centrar lo restablecen a un
  // rectángulo centrado del tamaño del slider (frameScale).
  const [frameScale, setFrameScale] = useState(0.86);
  const [frameQuad, setFrameQuad] = useState<
    [QuadPoint, QuadPoint, QuadPoint, QuadPoint]
  >(() => centeredQuad(0.86, 360, 480));
  // Flash blanco breve al capturar (efecto de obturador).
  const [flash, setFlash] = useState(false);
  const flashTimeoutRef = useRef<number | null>(null);
  /** Efecto de obturador: flash blanco que se desvanece (~350 ms). Se dispara
   *  en cada captura, manual (Capturar) o automática (acuerdo título+imagen).
   *  Usa una animación CSS (corre en el compositor) para que se vea aunque el
   *  hilo principal esté ocupado con el warp/hash de la captura. */
  const triggerFlash = () => {
    setFlash(true);
    if (flashTimeoutRef.current !== null) window.clearTimeout(flashTimeoutRef.current);
    flashTimeoutRef.current = window.setTimeout(() => setFlash(false), 400);
  };
  // true cuando la confirmación fue por acuerdo título+imagen
  // (auto-confirmación): se ocultan el marco, el slider/Centrar y el Top 3.
  const [autoConfirmed, setAutoConfirmed] = useState(false);
  // Aviso tras guardar sin cerrar el modal ("Carta agregada, ...").
  const [savedMsg, setSavedMsg] = useState('');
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
  const previewRef = useRef<HTMLDivElement | null>(null);
  // Arrastre del cuadrilátero: el cuerpo mueve los 4 vértices y cada
  // esquina se mueve libre (pointer events; touch-action none en el marco).
  const quadBodyDragRef = useRef<{ px: number; py: number; quad: QuadPoint[] } | null>(null);
  const quadCornerDragRef = useRef<number | null>(null);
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
  /** Último nombre puesto por el escáner/selección (no por el usuario al
   *  escribir). El buscador en vivo del campo Nombre no debe rebuscar
   *  cuando el nombre es ese: el vínculo ya se resolvió en
   *  linkCollectionMatch (solo la misma carta) y no se quiere ofrecer
   *  otra carta distinta como vínculo. */
  const scanNameRef = useRef('');
  const lastOcrAtRef = useRef(0);
  const confirmedRef = useRef(false);
  const cameraOnRef = useRef(false);
  const thumbUrlRef = useRef<string | null>(null);

  const releaseMedia = () => {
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

  /** Restablece el marco a un rectángulo centrado del tamaño del slider. */
  const resetQuadToScale = (scale: number) => {
    const preview = previewRef.current;
    const r = preview?.getBoundingClientRect();
    // El preview es 3:4 por CSS; si aún no está medido, 360x480 es el mismo aspecto.
    const pw = r?.width ?? 360;
    const ph = r?.height ?? 480;
    setFrameScale(scale);
    setFrameQuad(centeredQuad(scale, pw, ph));
  };

  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  /** Arrastre del cuerpo del marco (1 dedo): mueve los 4 vértices juntos,
   *  sin que el cuadrilátero salga del preview. */
  const onQuadBodyPointerDown = (e: ReactPointerEvent<SVGPolygonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    quadBodyDragRef.current = { px: e.clientX, py: e.clientY, quad: frameQuad };
  };
  const onQuadBodyPointerMove = (e: ReactPointerEvent<SVGPolygonElement>) => {
    const d = quadBodyDragRef.current;
    if (!d) return;
    const preview = previewRef.current;
    if (!preview) return;
    const r = preview.getBoundingClientRect();
    let dx = (e.clientX - d.px) / r.width;
    let dy = (e.clientY - d.py) / r.height;
    // Limita el desplazamiento para que ningún vértice salga del preview.
    const xs = d.quad.map((p) => p.x + dx);
    const ys = d.quad.map((p) => p.y + dy);
    dx += Math.max(0, -Math.min(...xs)) - Math.max(0, Math.max(...xs) - 1);
    dy += Math.max(0, -Math.min(...ys)) - Math.max(0, Math.max(...ys) - 1);
    setFrameQuad(
      d.quad.map((p) => ({ x: p.x + dx, y: p.y + dy })) as [
        QuadPoint,
        QuadPoint,
        QuadPoint,
        QuadPoint,
      ],
    );
  };
  const onQuadBodyPointerUp = () => {
    quadBodyDragRef.current = null;
  };

  /** Arrastre de una esquina (1 dedo): ese vértice se mueve libre, los
   *  demás quedan fijos. No se deja colapsar el cuadrilátero (área mínima). */
  const onQuadCornerPointerDown = (e: ReactPointerEvent<HTMLDivElement>, index: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    quadCornerDragRef.current = index;
  };
  const onQuadCornerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const idx = quadCornerDragRef.current;
    if (idx === null) return;
    const preview = previewRef.current;
    if (!preview) return;
    const r = preview.getBoundingClientRect();
    const nx = clamp01((e.clientX - r.left) / r.width);
    const ny = clamp01((e.clientY - r.top) / r.height);
    setFrameQuad((q) => {
      const next = [...q] as [QuadPoint, QuadPoint, QuadPoint, QuadPoint];
      next[idx] = { x: nx, y: ny };
      return quadArea(next) > 0.002 ? next : q;
    });
  };
  const onQuadCornerPointerUp = () => {
    quadCornerDragRef.current = null;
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
    setFrameQuad(centeredQuad(0.86, 360, 480));
    setAutoConfirmed(false);
    setSavedMsg('');
    setFlash(false);
    if (flashTimeoutRef.current !== null) {
      window.clearTimeout(flashTimeoutRef.current);
      flashTimeoutRef.current = null;
    }
    setQtyCustomOpen(false);
    setCustomQtyInput('');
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
    // Si el nombre es el que puso el escáner/selección (el usuario aún no
    // lo editó), no se busca en vivo: el vínculo ya se resolvió en
    // linkCollectionMatch (solo la misma carta) y no se quiere ofrecer
    // otra carta distinta como vínculo. Al escribir, cardName cambia y
    // la búsqueda en vivo vuelve a funcionar.
    if (cardName === scanNameRef.current) return;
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
    // El nombre lo puso el escáner/selección, no el usuario al escribir:
    // el buscador en vivo del campo Nombre no debe rebuscar por él.
    scanNameRef.current = displayName;
    const hits = await searchCardsFuzzy(name, 4);
    // Solo la misma carta: coincidencia exacta (normalizada) del nombre
    // canónico o de un alias (score 1). Un parecido (score < 1) puede ser
    // otra carta distinta (ej. "Dark Magician Girl" casa 0.97 con
    // "Dark Magician") y no debe ofrecerse como vínculo ni auto-vincularse.
    // Las parecidas quedan fuera de la lista; si el usuario las quiere
    // vincular, que escriba el nombre en el campo y elija de la búsqueda.
    const exact = hits.filter((h) => h.score >= 1);
    setMatches(exact);
    if (exact[0]) {
      setSelectedMatch(exact[0]);
      // Nombre visible: el primer alias guardado si lo hay (suele ser el
      // nombre en español que el usuario usa), si no el visible del escáner
      // (ES oficial de Yugipedia si existe, si no el canónico en inglés).
      // El inglés se conserva como clave canónica: es lo que devuelve
      // YGOPRODeck, lo que va impreso en la mayoría de las cartas y lo
      // único que existe para las 14k; los alias ES son opcionales y
      // varios por carta porque la traducción varía.
      setCardName(exact[0].aliases[0] ?? displayName);
    }
  };

  /** Congela la vista previa en el frame confirmado: pausa el vídeo y
   *  detiene el bucle en vivo para que no se vuelva a lanzar el
   *  reconocimiento tras una confirmación. "Volver a capturar" / "Seguir
   *  escaneando" reanudan (resumeLive). */
  const freezePreview = () => {
    if (!cameraOnRef.current) return;
    pausedRef.current = true;
    videoRef.current?.pause();
    setCaptured(true);
  };

  /** Candidato identificado por el escáner: `name` es el canónico EN
   *  (para vincular con la colección y guardar) y `nameEs` el ES oficial
   *  del índice, si existe. Lo visible es el ES; lo guardado, el EN.
   *  `isFusion` = la confirmación fue por acuerdo entre el título leído y
   *  la imagen (auto-confirmación): entonces se ocultan el marco, el
   *  slider/Centrar y las sugerencias. */
  const confirmCandidate = async (
    candidate: { cardId: number; name: string; nameEs?: string | null; matchedLang?: 'en' | 'es' },
    isFusion = false,
  ) => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    const display = displayCardName(candidate.name, candidate.nameEs, candidate.matchedLang);
    confirmedCanonicalRef.current = candidate.name;
    confirmedDisplayRef.current = display;
    // Antes de los awaits: el nombre lo puso el escáner, no el usuario.
    scanNameRef.current = display;
    // Efecto de obturador también en la captura automática: la foto se
    // "toma" al confirmar, igual que al tocar Capturar.
    triggerFlash();
    freezePreview();
    setCardName(display);
    setAutoConfirmed(isFusion);
    setSavedMsg('');
    setScan((s) => ({ ...s, info: `Obtenido automáticamente: "${display}"` }));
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
      if (!capture) {
        // En vivo el hash confiado vota; el idioma lo pone el OCR cuando corre.
        setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info: `Coincide con: "${displayCardName(top.name, top.nameEs)}"` }));
        drawDebug();
        voterRef.current.push({ cardId: top.cardId, name: top.name, nameEs: top.nameEs ?? null });
        const winner = voterRef.current.winner();
        if (winner) {
          await confirmCandidate(winner);
        }
        return;
      }
      // En captura NO se confirma solo por hash: se corre el OCR para
      // detectar el idioma de la carta (una carta en inglés debe mostrar
      // su nombre en inglés). Si el OCR no casa con el hash, se confirma
      // por hash con el nombre en el idioma por defecto (ver abajo).
      // Se cae al OCR de la siguiente sección.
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
            const bestDisplay = displayCardName(best.name, best.nameEs, best.matchedLang);
            info = fused
              ? `Coincide con: "${bestDisplay}"`
              : `Título leído: "${rawOcr}" → "${bestDisplay}"`;
            setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info }));
            drawDebug();
            if (capture) {
              if (fused) {
                await confirmCandidate({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs, matchedLang: best.matchedLang }, true);
              } else if (gallery && isHashConfident(hashTop)) {
                // El OCR leyó un título pero no casó con el hash; el hash es
                // confiado, así que se confirma por hash (sin idioma
                // detectado, nombre en el idioma por defecto).
                await confirmCandidate(hashTop[0]!);
              }
              // Sin acuerdo y sin hash confiado no se auto-confirma: el usuario elige 1 toque de las sugerencias.
            } else {
              voterRef.current.push({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs ?? null, matchedLang: best.matchedLang });
              const winner = voterRef.current.winner();
              if (winner) {
                await confirmCandidate(winner, fused !== null);
              }
            }
            return;
          }
          info = `Leí "${rawOcr}" pero no encontré esa carta`;
        } else if (rawOcr.trim()) {
          info = `Título leído: "${rawOcr}"`;
          setCardName(rawOcr);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo leer el título.';
        setOcrState('missing');
        setOcrError(msg);
        ocrRef.current?.dispose();
        ocrRef.current = null;
      }
    }
    // En captura, si el hash es confiado pero el OCR no leyó nada útil (o
    // falló), se confirma por hash con el nombre en el idioma por defecto.
    if (capture && gallery && isHashConfident(hashTop) && !confirmedRef.current) {
      await confirmCandidate(hashTop[0]!);
      return;
    }
    setScan((s) => ({ ...s, laplacian: quality.laplacianVariance, glarePct: quality.glarePct, valid: quality.valid, hashTop, rawOcr, info }));
    drawDebug();
  };

  /** Captura un frame del vídeo, corrige la perspectiva del cuadrilátero y
   *  lo evalúa. Solo se procesa lo que está DENTRO del marco: los 4
   *  vértices (fracciones del preview) se mapean a píxeles del vídeo y el
   *  warp transforma ese cuadrilátero a un rectángulo 59:86; arte y título
   *  se recortan de ese rectángulo ya corregido (las ROIs no tocan nada
   *  fuera del marco). El frame se baja a 960 px de ancho antes del warp
   *  para no leer 1080p completo en cada frame del bucle en vivo. */
  const captureLiveFrame = async (capture = false) => {
    const video = videoRef.current;
    const preview = previewRef.current;
    const frameCanvas = frameCanvasRef.current;
    const artCanvas = artCanvasRef.current;
    const titleCanvas = titleCanvasRef.current;
    if (!video || !preview || !frameCanvas || !artCanvas || !titleCanvas) return;
    if (!video.videoWidth || !video.videoHeight) return;
    if (busyRef.current || confirmedRef.current) return;
    busyRef.current = true;
    setScanBusy(true);
    try {
      const srcScale = Math.min(1, 960 / video.videoWidth);
      frameCanvas.width = Math.max(1, Math.round(video.videoWidth * srcScale));
      frameCanvas.height = Math.max(1, Math.round(video.videoHeight * srcScale));
      const fctx = frameCanvas.getContext('2d');
      if (!fctx) return;
      fctx.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);

      const frameImage = getCanvasImage(frameCanvas);
      if (!frameImage) return;
      const vRect = video.getBoundingClientRect();
      const pRect = preview.getBoundingClientRect();
      // El vídeo llena el preview (absolute inset-0), así que las coords
      // del preview son las del elemento <video>.
      const quadVideo = frameQuad.map((pt) =>
        mapObjectCoverPoint(
          frameCanvas.width,
          frameCanvas.height,
          vRect.width,
          vRect.height,
          { x: pt.x * pRect.width, y: pt.y * pRect.height },
        ),
      ) as [QuadPoint, QuadPoint, QuadPoint, QuadPoint];
      const warped = warpQuadToRect(frameImage, quadVideo, WARP_OUT_WIDTH, WARP_OUT_HEIGHT);
      frameCanvas.width = WARP_OUT_WIDTH;
      frameCanvas.height = WARP_OUT_HEIGHT;
      const wctx = frameCanvas.getContext('2d');
      if (!wctx) return;
      const warpedData = wctx.createImageData(WARP_OUT_WIDTH, WARP_OUT_HEIGHT);
      warpedData.data.set(warped.data);
      wctx.putImageData(warpedData, 0, 0);

      const frame = { x: 0, y: 0, width: WARP_OUT_WIDTH, height: WARP_OUT_HEIGHT };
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
   * en el texto "Analizando…" de abajo). Al tocarlo hay un flash blanco
   * breve (efecto de obturador) sobre el preview. */
  const handleCapture = async () => {
    if (!cameraOn || captured) return;
    if (confirmedRef.current) {
      resumeLive();
      return;
    }
    triggerFlash();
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
    setAutoConfirmed(false);
    voterRef.current.reset();
    setScan(EMPTY_SCAN);
    setCaptured(false);
    void videoRef.current?.play().catch(() => {});
  };

  /** Tras guardar, NO se cierra el modal: se limpia el formulario, se
   *  reanuda el escaneo en vivo y se avisa para enfocar otra carta. */
  const resetAfterSave = () => {
    setCardName('');
    setCodeInput('');
    codeInputRef.current = '';
    setCodeSuggestions([]);
    setAliasInput('');
    setQuantity(1);
    setQtyCustomOpen(false);
    setCustomQtyInput('');
    setMatches([]);
    setSelectedMatch(null);
    setMatchSummary(null);
    setUpdateMatchedPhoto(false);
    setCopyChoice('none');
    setErrorMsg('');
    releaseMedia();
    resumeLive();
    setSavedMsg('Carta agregada, enfoca otra para escanear');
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
      setErrorMsg('Escribe el código de la carta: el número de 8 dígitos impreso en la carta o el código de set (ej. LAVD-ENS10).');
      return;
    }
    if (!/^\d+$/.test(q)) {
      const rows = await loadSetCodes();
      if (!rows) {
        setErrorMsg('Falta la lista de códigos de set en este dispositivo. Puedes buscar por el número de 8 dígitos, que no la necesita.');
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
      setErrorMsg('Faltan los datos de las cartas en este dispositivo; sin ellos no puedo buscar por código.');
      return;
    }
    const entry = gallery.entries.find((e) => e.cardId === Number(q));
    if (!entry) {
      setErrorMsg(`No hay ninguna carta con el código ${q}. Revisa el número (son 8 dígitos).`);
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
      // No se cierra el modal: se limpia y se sigue escaneando.
      resetAfterSave();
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
      className="fixed inset-0 z-50 bg-slate-950"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Keyframes del flash de captura (efecto de obturador). */}
      <style>{`@keyframes scanner-flash { from { opacity: 1; } to { opacity: 0; } }`}</style>
      <div className="w-full h-[100dvh] overflow-y-auto [scrollbar-gutter:stable] p-3 sm:p-4 flex flex-col gap-3 safe-pb text-xs">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-2.5">
          <div>
            <h2 className="font-black text-sm text-white">
              {deckContext ? `Escanear para ${deckContext.deckName} (${deckContext.zone})` : 'Escanear carta'}
            </h2>
            <p className="text-slate-400">Escaneo en tiempo real: centra la carta en el marco y toca Capturar</p>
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

        {/* Cámara en vivo + marco guía poligonal. Contenedor vertical 3:4
            (no 16:9): en 16:9 el marco solo ocupaba ~33% del ancho y
            había que alejar mucho el celular, con la carta pequeña y
            poco nítida; en 3:4 ocupa ~79% y el celular se acerca más.
            El shrink-0 es obligatorio: el modal es flex-col con scroll y,
            sin él, al aparecer las sugerencias el flex encoge este
            contenedor. En pantallas anchas el preview se limita a 512 px
            para no crecer de más; en el celular ocupa todo el ancho.
            El marco es un cuadrilátero: cada esquina se arrastra libre
            (perspectiva) y el cuerpo se arrastra para moverlo entero. */}
        <div ref={previewRef} className="relative w-full max-w-lg mx-auto aspect-[3/4] shrink-0 bg-black rounded-xl overflow-hidden border border-zinc-800">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="absolute inset-0 h-full w-full object-cover bg-black"
          />
          {flash && (
            <div
              className="absolute inset-0 z-30 bg-white pointer-events-none"
              style={{ animation: 'scanner-flash 0.35s ease-out forwards' }}
            />
          )}
          {captured && (
            <div className="absolute top-2 left-2 z-10 px-2 py-1 rounded-full bg-black/70 text-emerald-200 text-[11px] font-semibold pointer-events-none">
              Foto capturada
            </div>
          )}
          {/* Marco poligonal (se oculta al confirmar por acuerdo título+imagen). */}
          <div className={`absolute inset-0 z-10 ${autoConfirmed ? 'invisible' : ''}`}>
            <svg className="absolute inset-0 h-full w-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polygon
                points={frameQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                fill="rgba(16, 185, 129, 0.06)"
                stroke="rgba(52, 211, 153, 0.9)"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: cameraOn ? 'all' : 'none', cursor: 'grab', touchAction: 'none' }}
                onPointerDown={onQuadBodyPointerDown}
                onPointerMove={onQuadBodyPointerMove}
                onPointerUp={onQuadBodyPointerUp}
                onPointerCancel={onQuadBodyPointerUp}
              />
            </svg>
            {/* Vértices: arrastra cada esquina libre para cubrir la carta
                aunque esté en ángulo; el pipeline corrige la perspectiva. */}
            {cameraOn &&
              frameQuad.map((pt, i) => (
                <div
                  key={i}
                  role="button"
                  aria-label={`Mover la esquina ${i + 1} del marco`}
                  onPointerDown={(e) => onQuadCornerPointerDown(e, i)}
                  onPointerMove={onQuadCornerPointerMove}
                  onPointerUp={onQuadCornerPointerUp}
                  onPointerCancel={onQuadCornerPointerUp}
                  className="absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400 border-2 border-white shadow touch-none cursor-grab"
                  style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                />
              ))}
          </div>
          {!cameraOn && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60">
              <button
                type="button"
                onClick={() => void startStream()}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center gap-2"
              >
                <CameraIcon className="w-4 h-4 text-white" />
                Activar el escaneo en tiempo real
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
        {/* Marco ajustable: arrastra las esquinas para cubrir la carta y el
            cuerpo para moverlo; el deslizador y Centrar lo restablecen a un
            rectángulo centrado. Se oculta al confirmar por acuerdo título+imagen. */}
        {cameraOn && !autoConfirmed && (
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
              onChange={(e) => resetQuadToScale(Number(e.target.value) / 100)}
              className="flex-1 accent-emerald-500"
              aria-label="Tamaño del marco"
            />
            <span className="text-zinc-400 w-9 text-right">{Math.round(frameScale * 100)}%</span>
            <button
              type="button"
              onClick={() => resetQuadToScale(0.86)}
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
            Faltan los datos de las cartas en este dispositivo. El escáner solo podrá leer el título y usar el nombre manual.
          </p>
        )}
        {ocrState === 'missing' && ocrError && (
          <p className="text-amber-400">{ocrError}</p>
        )}
        {savedMsg && <p className="text-emerald-300 font-semibold">{savedMsg}</p>}
        {scan.glarePct > 5 && (
          <p className="text-amber-300 font-medium">
            Inclina ligeramente la carta para evitar el reflejo
          </p>
        )}
        {scan.info && <p className="text-zinc-400">{scan.info}</p>}

        {/* Sugerencias por imagen (1 toque). Se ocultan al confirmar por
            acuerdo título+imagen. */}
        {!autoConfirmed && scan.hashTop.length > 0 && (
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
                {displayCardName(m.name, m.nameEs)}
              </button>
            ))}
          </div>
        )}

        {/* Título leído sin coincidencia: usarlo como nombre (punto de partida
            editable). Cubre el caso en que el título se lee bien pero no
            casa con ninguna carta (ej. título ES sin nombre ES en los datos):
            antes no había forma de elegir esa opción. */}
        {scan.rawOcr.trim() !== '' && !selectedMatch && !confirmedRef.current && (
          <button
            type="button"
            onClick={() => void useOcrText()}
            className="w-full py-2 px-3 rounded-xl border border-amber-500/50 bg-amber-950/40 text-amber-200 font-semibold text-left"
          >
            Usar este título como nombre: “{scan.rawOcr.trim()}”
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
              En tu colección: {matchSummary.totalCopies}{' '}
              {matchSummary.totalCopies === 1 ? 'copia' : 'copias'} en total
            </p>
            <p className="text-zinc-300">
              {[
                ...matchSummary.inDecks.map((d) => `${d.count} en ${d.deckName}`),
                ...(matchSummary.inBinder > 0
                  ? [
                      `${matchSummary.inBinder} en la carpeta (guardadas, sin asignar a ningún mazo)`,
                    ]
                  : []),
              ].join(' · ') || 'Aún no tienes copias físicas de esta carta'}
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
                    Traer desde la carpeta ({matchSummary.inBinder} disponibles)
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
            {/* Zona a la que se envía: solo cuando se agrega desde el módulo
                de decks. Desde la colección no se muestra: la carta va a la
                colección general y no hay zona que elegir. */}
            {deckContext && (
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

        {/* Cantidad de copias. En un mazo el máximo es 3 (solo 1|2|3). En la
            colección no hay límite: 1|2|3 y "Personalizado" para escribir un
            número >= 4. */}
        <div className="flex items-center justify-between bg-zinc-950/60 border border-zinc-800 rounded-xl p-2.5">
          <span className="font-semibold text-zinc-300">
            {deckContext ? 'Copias en este mazo:' : selectedMatch ? 'Sumar copias nuevas:' : 'Copias físicas iniciales:'}
          </span>
          <div className="flex gap-2">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                onClick={() => {
                  setQuantity(n);
                  setQtyCustomOpen(false);
                  setCustomQtyInput('');
                }}
                className={`w-10 h-9 rounded-lg font-bold text-sm transition ${
                  quantity === n
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                }`}
              >
                {n}
              </button>
            ))}
            {!deckContext && (
              <button
                onClick={() => {
                  setQtyCustomOpen(true);
                  setCustomQtyInput(quantity >= 4 ? String(quantity) : '');
                }}
                className={`px-2.5 h-9 rounded-lg font-bold text-xs transition ${
                  qtyCustomOpen || quantity >= 4
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                }`}
              >
                Personalizado
              </button>
            )}
          </div>
        </div>
        {!deckContext && (qtyCustomOpen || quantity >= 4) && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <label htmlFor="scan-custom-qty" className="text-zinc-300 font-semibold">
                Cantidad personalizada:
              </label>
              <input
                id="scan-custom-qty"
                type="number"
                min={4}
                inputMode="numeric"
                value={customQtyInput}
                onChange={(e) => {
                  const value = e.target.value;
                  setCustomQtyInput(value);
                  const n = parseInt(value, 10);
                  if (!Number.isNaN(n) && n >= 4) setQuantity(n);
                }}
                placeholder="4 o más"
                className="w-24 rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-1.5 text-sm text-zinc-100 outline-none"
              />
            </div>
            {customQtyInput !== '' &&
              (Number.isNaN(parseInt(customQtyInput, 10)) || parseInt(customQtyInput, 10) < 4) && (
                <p className="text-amber-300">El número personalizado debe ser 4 o mayor.</p>
              )}
          </div>
        )}
        <p className="text-zinc-500">
          En un mazo el máximo es 3 copias por carta; en tu colección no hay límite.
        </p>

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
