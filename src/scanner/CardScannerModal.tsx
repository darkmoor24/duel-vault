import type React from 'react';
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CameraIcon, CloseIcon } from '../shell/Icons';
import {
  addNewCardToDeck,
  addPhysicalCopies,
  DuplicateCardError,
  getCardPhysicalSummary,
  searchCardsFuzzy,
  setDeckSlot,
  upsertCard,
  type CardPhysicalSummary,
  type CardSearchMatch,
} from '../core/db';
import {
  BINDER_LOCATION,
  MAX_COPIES_PER_ZONE,
  defaultZoneForCardType,
  type CardZone,
  type CopyAction,
} from '../core/types';
import { CopyQuantitySelector, ZoneSelector } from '../vault/vaultShared';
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
  type QualityResult,
  type Rect,
  type SetCodeEntry,
  type SetCodeRow,
} from './pipeline';
import type { ArtHashEntry, HashMatch, RgbImage } from './types';
import { displayCardName } from './types';
import { TitleOcrClient } from './titleOcrClient';

export interface ScannerDeckContext {
  deckId: string;
  deckName: string;
  zone: CardZone;
  enforceLimits: boolean;
  maxCopiesPerZone: number;
}

export interface CodeSuggestion {
  key: string;
  code: string;
  cardId: number;
  name: string;
  nameEs?: string | null;
  cardType?: string | null;
}

/** Sugerencias en vivo para el campo de código: passcode (prefijo del
 *  card_id en la galería, sin duplicar cartas con varias imágenes) + set
 *  codes (prefijo/contiene). La consulta de set code se normaliza con
 *  `normalizeSetCode` ANTES de buscar: el código impreso en español
 *  (SR14-SP042, LAVD-ENS10) casa con el de la API (SR14-EN042) porque
 *  ambos quedan sin idioma. El passcode numérico no se toca. Máximo 8.
 *  Exportada y pura para poder probarla sin montar el modal. */
export function computeCodeSuggestions(
  rawQuery: string,
  rows: SetCodeEntry[] | null,
  galleryEntries: readonly ArtHashEntry[] = [],
): CodeSuggestion[] {
  const q = normalizeCodeQuery(rawQuery);
  const out: CodeSuggestion[] = [];
  const seenCardIds = new Set<number>();
  const byCardId = new Map<number, ArtHashEntry>();
  for (const e of galleryEntries) {
    if (!byCardId.has(e.cardId)) byCardId.set(e.cardId, e);
  }
  if (/^\d+$/.test(q) && q.length >= 3) {
    for (const e of galleryEntries) {
      if (seenCardIds.has(e.cardId)) continue;
      if (String(e.cardId).startsWith(q)) {
        seenCardIds.add(e.cardId);
        out.push({ key: `pass:${e.cardId}`, code: String(e.cardId), cardId: e.cardId, name: e.name, nameEs: e.nameEs ?? null, cardType: e.cardType ?? null });
        if (out.length >= 4) break;
      }
    }
  }
  if (rows) {
    for (const row of findSetCodeMatches(normalizeSetCode(q), rows, 8)) {
      if (seenCardIds.has(row.cardId)) continue;
      seenCardIds.add(row.cardId);
      const fromGallery = byCardId.get(row.cardId);
      out.push({
        key: `set:${row.code}`,
        code: row.code,
        cardId: row.cardId,
        name: fromGallery?.name ?? row.name,
        nameEs: fromGallery?.nameEs ?? null,
        // set_codes.json no trae tipo: solo la galería puede darlo.
        cardType: fromGallery?.cardType ?? null,
      });
      if (out.length >= 8) break;
    }
  }
  return out;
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
  const [codeSuggestions, setCodeSuggestions] = useState<CodeSuggestion[]>([]);
  // Dropdown tipo select (ítem 14): abierto al enfocar/escribir, opción
  // activa para teclado (flechas + Enter), Escape cierra.
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeActiveIndex, setCodeActiveIndex] = useState(-1);
  const codeListboxId = useId();
  const codeInputRef = useRef('');
  const setCodesRef = useRef<SetCodeEntry[] | null>(null);
  const setCodesFailedRef = useRef(false);
  const [aliasInput, setAliasInput] = useState('');
  // Cantidad con el componente compartido (ítems 9/10): en colección
  // 1|2|3|Personalizado, en mazo 1-3. `null` = personalizado inválido:
  // guardar queda deshabilitado hasta escribir un número válido.
  const [quantity, setQuantity] = useState<number | null>(1);
  // Parte del mazo destino (ítems 7/13), separada del `defaultZone`
  // almacenado de la carta: arranca en la pestaña desde la que se abrió
  // el escáner y el tipo detectado la ajusta (ver applyDetectedZone).
  // Sin deckContext no se muestra selector.
  const [targetZone, setTargetZone] = useState<CardZone>(deckContext?.zone ?? 'MAIN');
  // Tipo de la carta identificada (del índice/fuzzy/código), o null si la
  // fuente no lo trae. Solo decide zona destino y el defaultZone de una
  // carta nueva; nunca sobrescribe el de una existente.
  const [detectedCardType, setDetectedCardType] = useState<string | null>(null);
  // Ítem 16 (corrección): hubo coincidencia real en ESTA captura
  // (hash confiado, acuerdo hash+OCR o fuzzy OCR >= 0.6). Se restablece
  // al iniciar cada captura manual: no arrastra la de la carta anterior.
  // El Top 3 siempre tiene vecinos, así que hashTop.length no basta:
  // tras capturar solo se muestra si esto es true.
  const [hadCoincidence, setHadCoincidence] = useState(false);
  // Candidata solo-OCR de la captura (fuzzy >= 0.6 sin acuerdo con el
  // hash ni hash confiado): no se auto-confirma, pero se ofrece como
  // chip elegible con 1 toque, igual que el Top 3 por imagen.
  const [ocrCandidate, setOcrCandidate] = useState<{
    cardId: number;
    name: string;
    nameEs?: string | null;
    cardType?: string | null;
    matchedLang?: 'en' | 'es';
  } | null>(null);
  // La captura manual espera a que termine el frame en vivo en curso.
  const [captureWaiting, setCaptureWaiting] = useState(false);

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
   *  en cada captura: botón Capturar o confirmación automática (OCR+hash
   *  o coincidencia OCR, vía confirmCandidate).
   *  Usa una animación CSS (corre en el compositor) para que se vea aunque el
   *  hilo principal esté ocupado con el warp/hash de la captura. */
  const triggerFlash = () => {
    setFlash(true);
    if (flashTimeoutRef.current !== null) window.clearTimeout(flashTimeoutRef.current);
    flashTimeoutRef.current = window.setTimeout(() => setFlash(false), 400);
  };
  // Ítem 16: `captured` es el único estado de "foto tomada" para los tres
  // caminos (botón Capturar, OCR+hash y coincidencia OCR vía
  // confirmCandidate, que congela con freezePreview). Al capturar se
  // ocultan el marco, el slider y Centrar; el Top 3 solo sigue visible
  // si hubo coincidencia real en la sesión (hadCoincidence), no basta
  // con que hashTop tenga vecinos (siempre los hay).
  // Aviso tras guardar sin cerrar el modal ("Carta agregada, ...").
  const [savedMsg, setSavedMsg] = useState('');
  const [matches, setMatches] = useState<CardSearchMatch[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<CardSearchMatch | null>(null);
  const [matchSummary, setMatchSummary] = useState<CardPhysicalSummary | null>(null);
  const [updateMatchedPhoto, setUpdateMatchedPhoto] = useState(false);
  const [copyChoice, setCopyChoice] = useState<'none' | 'pull-from-binder'>(
    'none',
  );
  const preselectedQtyKeyRef = useRef('');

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
  /** El usuario tocó el selector de parte del mazo: su elección manda
   *  sobre la pestaña SIDE y sobre el tipo detectado (ítem 7). Se
   *  restablece al reanudar/guardar/reabrir (nueva carta, nueva sesión). */
  const zoneManualRef = useRef(false);
  /** Espejo síncrono de detectedCardType: linkCollectionMatch corre tras
   *  awaits y el estado en su closure puede ser el anterior. */
  const detectedCardTypeRef = useRef<string | null>(null);
  /** Token anti-carrera de linkCollectionMatch: cada vínculo nuevo (o
   *  reset/edición) lo incrementa; una respuesta vieja que llegue tarde
   *  se descarta en vez de vincular la carta anterior. */
  const linkTokenRef = useRef(0);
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

  /** Apaga la cámara: detiene el stream y limpia el estado de captura. */
  const stopCamera = () => {
    stopStream();
    setCameraOn(false);
    cameraOnRef.current = false;
    pausedRef.current = false;
    setCaptured(false);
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

  /** Selecciona (o limpia) la carta existente vinculada. Al cambiar de
   *  carta el resumen físico anterior se descarta al instante: guardar
   *  queda deshabilitado hasta que cargue el de la nueva (en deck), y la
   *  elección de copias no hereda la de la carta anterior. */
  const selectMatch = (match: CardSearchMatch | null) => {
    setSelectedMatch(match);
    setMatchSummary(null);
    setCopyChoice('none');
  };

  /** Limpia los campos del formulario (nombre, código, alias, cantidad,
   *  vínculo con la colección). Lo usan el reset al abrir y el reset tras
   *  guardar. */
  const resetFormFields = () => {
    linkTokenRef.current += 1;
    setCardName('');
    setCodeInput('');
    codeInputRef.current = '';
    setCodeSuggestions([]);
    setCodeOpen(false);
    setCodeActiveIndex(-1);
    setAliasInput('');
    setQuantity(1);
    setTargetZone(deckContext?.zone ?? 'MAIN');
    zoneManualRef.current = false;
    setDetectedCardType(null);
    detectedCardTypeRef.current = null;
    setHadCoincidence(false);
    setOcrCandidate(null);
    setMatches([]);
    selectMatch(null);
    setUpdateMatchedPhoto(false);
  };

  // Reset al abrir/cerrar + cargar galería de hashes en local.
  useEffect(() => {
    if (!open) {
      stopCamera();
      confirmedRef.current = false;
      voterRef.current.reset();
      ocrRef.current?.dispose();
      ocrRef.current = null;
      releaseMedia();
      return;
    }
    setErrorMsg('');
    setOcrError('');
    setScan(EMPTY_SCAN);
    resetFormFields();
    confirmedRef.current = false;
    confirmedCanonicalRef.current = '';
    confirmedDisplayRef.current = '';
    scanNameRef.current = '';
    pausedRef.current = false;
    setCaptured(false);
    setFrameScale(0.86);
    setFrameQuad(centeredQuad(0.86, 360, 480));
    setSavedMsg('');
    setFlash(false);
    if (flashTimeoutRef.current !== null) {
      window.clearTimeout(flashTimeoutRef.current);
      flashTimeoutRef.current = null;
    }
    voterRef.current.reset();
    setGalleryState('loading');
    void loadHashGallery()
      .then((g) => {
        galleryRef.current = g;
        pipelineRef.current = new HybridScannerPipeline(g);
        setGalleryState(g ? 'ready' : 'missing');
      })
      .catch((err: unknown) => {
        // Índice y .bin desincronizados: error claro, no galería corrupta.
        galleryRef.current = null;
        pipelineRef.current = new HybridScannerPipeline(null);
        setGalleryState('missing');
        setErrorMsg(err instanceof Error ? err.message : 'Los datos de las cartas están desincronizados.');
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

  // Resumen físico al seleccionar una carta existente. Mientras carga,
  // matchSummary es null y Guardar queda deshabilitado en deck: sin
  // resumen no se sabe si hay copias que traer ni se debe decidir.
  useEffect(() => {
    if (!selectedMatch) {
      setMatchSummary(null);
      return;
    }
    let cancelled = false;
    setMatchSummary(null);
    void getCardPhysicalSummary(selectedMatch.id)
      .then((sum) => {
        if (!cancelled) {
          setMatchSummary(sum);
          if (sum.inBinder > 0) setCopyChoice('pull-from-binder');
          else setCopyChoice('none');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg('No se pudo cargar dónde están las copias de esta carta. Desvincúlala y vuelve a elegirla.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMatch]);

  // La cantidad en mazo es el total en la zona. Al vincular una carta que
  // ya está en esa zona se preselecciona su total actual: guardar sin
  // tocar nada nunca baja el slot ni libera copias físicas.
  useEffect(() => {
    if (!deckContext || !selectedMatch || !matchSummary) {
      if (!selectedMatch) preselectedQtyKeyRef.current = '';
      return;
    }
    const key = `${selectedMatch.id}:${targetZone}`;
    if (preselectedQtyKeyRef.current === key) return;
    preselectedQtyKeyRef.current = key;
    const current =
      matchSummary.usedInDecks.find((d) => d.deckId === deckContext.deckId)?.byZone[
        targetZone
      ] ?? 0;
    setQuantity(Math.max(1, current));
  }, [deckContext, selectedMatch, matchSummary, targetZone]);

  /** Parte del mazo destino según el tipo detectado (ítem 7).
   *  Precedencia completa: toque manual del usuario > pestaña SIDE (si
   *  abrió desde Side, ahí va aunque el tipo diga otra cosa) > tipo
   *  detectado (`defaultZoneForCardType`: Fusion/Synchro/Xyz/Link ->
   *  EXTRA, resto -> MAIN) > defaultZone almacenado de la carta existente
   *  (applyStoredZone, al vincular) > pestaña actual. Tipo desconocido
   *  (null) conserva la pestaña, no fuerza Main. Sin deckContext no hay
   *  destino que fijar. */
  const applyDetectedZone = (cardType?: string | null) => {
    setDetectedCardType(cardType ?? null);
    detectedCardTypeRef.current = cardType ?? null;
    if (!deckContext || zoneManualRef.current) return;
    if (deckContext.zone === 'SIDE') {
      setTargetZone('SIDE');
    } else if (cardType) {
      setTargetZone(defaultZoneForCardType(cardType));
    } else {
      setTargetZone(deckContext.zone);
    }
  };

  /** defaultZone almacenado de una carta existente vinculada: solo manda
   *  si no hubo toque manual, ni pestaña SIDE, ni tipo detectado (la
   *  precedencia de applyDetectedZone). */
  const applyStoredZone = (storedZone?: CardZone | null) => {
    if (!deckContext || !storedZone) return;
    if (zoneManualRef.current || deckContext.zone === 'SIDE') return;
    if (detectedCardTypeRef.current) return;
    setTargetZone(storedZone);
  };

  const linkCollectionMatch = async (name: string, displayName: string = name) => {
    // Token anti-carrera: si otro vínculo (o un reset/edición) empieza
    // mientras este busca, esta respuesta se descarta al llegar.
    const token = ++linkTokenRef.current;
    // El nombre lo puso el escáner/selección, no el usuario al escribir:
    // el buscador en vivo del campo Nombre no debe rebuscar por él.
    scanNameRef.current = displayName;
    const hits = await searchCardsFuzzy(name, 4);
    if (token !== linkTokenRef.current) return;
    // Solo la misma carta: coincidencia exacta (normalizada) del nombre
    // canónico o de un alias (score 1). Un parecido (score < 1) puede ser
    // otra carta distinta (ej. "Dark Magician Girl" casa 0.97 con
    // "Dark Magician") y no debe ofrecerse como vínculo ni auto-vincularse.
    // Las parecidas quedan fuera de la lista; si el usuario las quiere
    // vincular, que escriba el nombre en el campo y elija de la búsqueda.
    const exact = hits.filter((h) => h.score >= 1);
    setMatches(exact);
    if (exact[0]) {
      selectMatch(exact[0]);
      // Existente: su defaultZone almacenado entra en la precedencia
      // (debajo del tipo detectado, encima de la pestaña).
      applyStoredZone(exact[0].defaultZone);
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
   *  Al confirmar se congela la foto (freezePreview -> captured), así que
   *  marco/slider/Centrar se ocultan igual que con el botón Capturar. */
  const confirmCandidate = async (
    candidate: {
      cardId: number;
      name: string;
      nameEs?: string | null;
      cardType?: string | null;
      matchedLang?: 'en' | 'es';
    },
  ) => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    setOcrCandidate(null);
    applyDetectedZone(candidate.cardType);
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

  /** Recorta un ROI del frame ya corregido a un canvas de trabajo. */
  const drawCropToCanvas = (
    canvas: HTMLCanvasElement,
    src: HTMLCanvasElement,
    rect: Rect,
    outWidth: number,
    outHeight: number,
  ) => {
    canvas.width = outWidth;
    canvas.height = outHeight;
    canvas
      .getContext('2d')
      ?.drawImage(src, rect.x, rect.y, rect.width, rect.height, 0, 0, outWidth, outHeight);
  };

  /** Copia un canvas de trabajo al canvas de debug (mismo tamaño). */
  const copyToDebugCanvas = (src: HTMLCanvasElement | null, dst: HTMLCanvasElement | null) => {
    if (!src || !dst) return;
    dst.width = src.width;
    dst.height = src.height;
    dst.getContext('2d')?.drawImage(src, 0, 0);
  };

  const drawDebug = () => {
    copyToDebugCanvas(artCanvasRef.current, artDebugRef.current);
    copyToDebugCanvas(titleCanvasRef.current, titleDebugRef.current);
  };

  /** Actualiza el panel de estado/debug con el resultado de un frame. */
  const updateScan = (
    quality: QualityResult,
    hashTop: HashMatch[],
    rawOcr: string,
    info: string,
    valid = quality.valid,
  ) => {
    setScan((s) => ({
      ...s,
      laplacian: quality.laplacianVariance,
      glarePct: quality.glarePct,
      valid,
      hashTop,
      rawOcr,
      info,
    }));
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
        updateScan(quality, hashTop, rawOcr, info, false);
        drawDebug();
        return;
      }
    }

    if (gallery && isHashConfident(hashTop)) {
      // Coincidencia real (ítem 16): hash confiado en un frame nítido.
      setHadCoincidence(true);
      const top = hashTop[0]!;
      if (!capture) {
        // En vivo el hash confiado vota; el idioma lo pone el OCR cuando corre.
        updateScan(quality, hashTop, rawOcr, `Coincide con: "${displayCardName(top.name, top.nameEs)}"`);
        drawDebug();
        voterRef.current.push({ cardId: top.cardId, name: top.name, nameEs: top.nameEs ?? null, cardType: top.cardType ?? null });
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
            cardType: e.cardType ?? null,
          }));
          const fuzzy = matchTitleFuzzy(rawOcr, fuzzyEntries, 3);
          const best = fuzzy[0];
          if (best && best.score >= 0.6) {
            // Coincidencia real (ítem 16): fuzzy OCR >= 0.6 (incluye el
            // acuerdo hash+OCR, que es un subconjunto de este caso).
            setHadCoincidence(true);
            const ocrCardId = Number(best.cardId);
            const fused = fuseHashAndOcr(hashTop, ocrCardId);
            const bestDisplay = displayCardName(best.name, best.nameEs, best.matchedLang);
            info = fused
              ? `Coincide con: "${bestDisplay}"`
              : `Título leído: "${rawOcr}" → "${bestDisplay}"`;
            updateScan(quality, hashTop, rawOcr, info);
            drawDebug();
            if (capture) {
              if (fused) {
                await confirmCandidate({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs, cardType: best.cardType ?? null, matchedLang: best.matchedLang });
              } else if (gallery && isHashConfident(hashTop)) {
                // El OCR leyó un título pero no casó con el hash; el hash es
                // confiado, así que se confirma por hash (sin idioma
                // detectado, nombre en el idioma por defecto).
                await confirmCandidate(hashTop[0]!);
              } else {
                // OCR sola (fuzzy >= 0.6, sin acuerdo ni hash confiado):
                // no se auto-confirma, pero la candidata queda elegible
                // como chip de 1 toque junto al Top 3.
                setOcrCandidate({
                  cardId: ocrCardId,
                  name: best.name,
                  nameEs: best.nameEs ?? null,
                  cardType: best.cardType ?? null,
                  matchedLang: best.matchedLang,
                });
              }
            } else {
              voterRef.current.push({ cardId: ocrCardId, name: best.name, nameEs: best.nameEs ?? null, cardType: best.cardType ?? null, matchedLang: best.matchedLang });
              const winner = voterRef.current.winner();
              if (winner) {
                await confirmCandidate(winner);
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
    updateScan(quality, hashTop, rawOcr, info);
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
      drawCropToCanvas(artCanvas, frameCanvas, artRect, artW, artH);

      const titleW = Math.max(1, Math.round((48 * titleRect.width) / titleRect.height));
      drawCropToCanvas(titleCanvas, frameCanvas, titleRect, titleW, 48);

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
    if (!cameraOn || captured || captureWaiting) return;
    if (confirmedRef.current) {
      resumeLive();
      return;
    }
    // Nueva captura: la coincidencia y la candidata OCR son de ESTA foto,
    // no se arrastran de la carta anterior.
    setHadCoincidence(false);
    setOcrCandidate(null);
    setErrorMsg('');
    triggerFlash();
    pausedRef.current = true;
    videoRef.current?.pause();
    setCaptured(true);
    // Espera a que termine el frame en vivo en curso, si lo hay (el bucle
    // ya no arranca otro porque pausedRef está activo). La primera
    // inicialización del OCR puede tardar varios segundos: se espera
    // hasta 20 s con aviso visible, y si ni así termina se descongela
    // para reintentar en vez de fallar en silencio o colgar la UI.
    if (busyRef.current) {
      setCaptureWaiting(true);
      setScan((s) => ({ ...s, info: 'Esperando a que termine el análisis anterior…' }));
      try {
        for (let i = 0; i < 200 && busyRef.current; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
      } finally {
        setCaptureWaiting(false);
      }
      if (busyRef.current) {
        pausedRef.current = false;
        setCaptured(false);
        void videoRef.current?.play().catch(() => {});
        setErrorMsg('El análisis anterior tardó demasiado y no se tomó la foto. Toca Capturar para reintentar.');
        return;
      }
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
    // Nueva sesión de escaneo: sin coincidencia previa, sin candidata
    // OCR, sin tipo y sin toque manual de zona; el destino vuelve a la
    // pestaña actual. Un vínculo en curso queda invalidado.
    linkTokenRef.current += 1;
    setHadCoincidence(false);
    setOcrCandidate(null);
    setDetectedCardType(null);
    detectedCardTypeRef.current = null;
    zoneManualRef.current = false;
    setTargetZone(deckContext?.zone ?? 'MAIN');
    void videoRef.current?.play().catch(() => {});
  };

  /** Tras guardar, NO se cierra el modal: se limpia el formulario, se
   *  reanuda el escaneo en vivo y se avisa para enfocar otra carta. */
  const resetAfterSave = () => {
    resetFormFields();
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
    setOcrCandidate(null);
    // Texto OCR sin coincidencia: tipo desconocido, la zona conserva la
    // pestaña (salvo toque manual o pestaña SIDE).
    applyDetectedZone(null);
    if (cameraOnRef.current) confirmedRef.current = true;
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

  /** Escribir en el campo de código busca en vivo (set code y passcode) y
   *  abre el dropdown con los códigos coincidentes ya filtrados. */
  const onCodeInputChange = (value: string) => {
    codeInputRef.current = value;
    setCodeInput(value);
    setCodeActiveIndex(-1);
    const q = normalizeCodeQuery(value);
    if (q.length < 2) {
      setCodeSuggestions([]);
      setCodeOpen(false);
      return;
    }
    setCodeOpen(true);
    setCodeSuggestions(computeCodeSuggestions(q, setCodesRef.current, galleryRef.current?.entries ?? []));
    void loadSetCodes().then((rows) => {
      // Solo si la consulta no cambió mientras cargaba el archivo. No se
      // reabre el dropdown: si el usuario lo cerró con Escape mientras
      // cargaba, se respeta.
      if (normalizeCodeQuery(codeInputRef.current) !== q) return;
      setCodeSuggestions(computeCodeSuggestions(q, rows, galleryRef.current?.entries ?? []));
      setCodeActiveIndex(-1);
    });
  };

  /** Aplica una elección del escáner (Top 3, código o sugerencia): nombre
   *  visible (ES oficial si existe), refs canónicas, congela la vista y
   *  vincula con la colección. Devuelve el nombre visible. */
  const applyScannedChoice = (
    name: string,
    nameEs?: string | null,
    cardType?: string | null,
    matchedLang?: 'en' | 'es',
  ): string => {
    const display = displayCardName(name, nameEs, matchedLang);
    setOcrCandidate(null);
    applyDetectedZone(cardType);
    confirmedCanonicalRef.current = name;
    confirmedDisplayRef.current = display;
    // Elección explícita del usuario (Top 3 sigue visible tras capturar,
    // ítem 16): manda sobre una identificación aún en curso, que ya no
    // debe sobrescribirla con confirmCandidate. Solo con cámara encendida:
    // sin cámara no hay proceso en curso y confirmedRef bloquearía el
    // escaneo al activarla después.
    if (cameraOnRef.current) confirmedRef.current = true;
    freezePreview();
    setCardName(display);
    // El Top 3 sigue visible tras capturar/confirmar (ítem 16): si el
    // usuario elige otra opción, el texto de estado debe seguirla.
    setScan((prev) => ({ ...prev, info: `"${display}"` }));
    void linkCollectionMatch(name, display);
    return display;
  };

  /** Elegir una sugerencia de código: mismo flujo que el Top 3 (nombre
   *  ES visible, vínculo con la colección por el canónico EN). */
  const selectCodeSuggestion = (s: {
    cardId: number;
    name: string;
    nameEs?: string | null;
    cardType?: string | null;
  }) => {
    applyScannedChoice(s.name, s.nameEs, s.cardType ?? null);
    setCodeInput('');
    codeInputRef.current = '';
    setCodeSuggestions([]);
    setCodeOpen(false);
    setCodeActiveIndex(-1);
  };

  /** Teclado del combobox de código: flechas mueven la opción activa
   *  (cíclico), Enter elige la activa o, sin activa, busca el código
   *  exacto (mismo flujo que Buscar), Escape cierra el dropdown. */
  const onCodeInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (codeSuggestions.length === 0) return;
      e.preventDefault();
      setCodeOpen(true);
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setCodeActiveIndex((i) =>
        i < 0
          ? delta > 0
            ? 0
            : codeSuggestions.length - 1
          : (i + delta + codeSuggestions.length) % codeSuggestions.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const active = codeOpen ? codeSuggestions[codeActiveIndex] : undefined;
      if (active) selectCodeSuggestion(active);
      else void searchByCode();
    } else if (e.key === 'Escape' && codeOpen) {
      e.preventDefault();
      setCodeOpen(false);
      setCodeActiveIndex(-1);
    }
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
      selectCodeSuggestion({ cardId: exact.cardId, name: fromGallery?.name ?? exact.name, nameEs: fromGallery?.nameEs ?? null, cardType: fromGallery?.cardType ?? null });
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
    setCodeOpen(false);
    setCodeActiveIndex(-1);
    const display = applyScannedChoice(entry.name, entry.nameEs, entry.cardType ?? null);
    setScan((s) => ({ ...s, info: `Código ${q}: "${display}"` }));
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

  // Máximo 3 por zona, también en casual. Un exceso histórico se puede
  // mantener o bajar, pero el selector no ofrece subirlo.
  const currentQtyInZone =
    deckContext && matchSummary
      ? (matchSummary.usedInDecks.find((d) => d.deckId === deckContext.deckId)?.byZone[
          targetZone
        ] ?? 0)
      : 0;
  const deckMaxCopies = Math.max(
    deckContext?.maxCopiesPerZone ?? MAX_COPIES_PER_ZONE,
    currentQtyInZone,
  );
  const presentInDeck =
    deckContext && matchSummary
      ? (matchSummary.inDecks.find((d) => d.deckId === deckContext.deckId)?.count ?? 0)
      : 0;
  const otherZonesQty =
    deckContext && matchSummary
      ? (matchSummary.usedInDecks.find((d) => d.deckId === deckContext.deckId)?.quantity ??
          0) - currentQtyInZone
      : 0;
  const missingAfterQty = Math.max(0, otherZonesQty + (quantity ?? 0) - presentInDeck);
  // En deck, con carta existente vinculada, no se guarda hasta que el
  // resumen físico haya cargado (copias disponibles / traer o no).
  const summaryPending = Boolean(deckContext && selectedMatch && !matchSummary);

  const handleSave = async () => {
    // Cantidad personalizada inválida (null): no se guarda nada.
    if (quantity === null) return;
    if (summaryPending) return;
    const qty = quantity;
    if (deckContext && qty > deckMaxCopies) {
      setErrorMsg(`En esta sección el máximo es ${MAX_COPIES_PER_ZONE} copias por carta.`);
      return;
    }
    setErrorMsg('');
    setSaving(true);
    try {
      if (selectedMatch) {
        if (updateMatchedPhoto && thumbBlob) {
          // Solo foto: al omitir aliases/notes, upsertCard preserva los
          // almacenados; el escáner no pisa alias ni notas de la existente.
          await upsertCard({
            id: selectedMatch.id,
            name: selectedMatch.name,
            mediaBlob: thumbBlob,
          });
        }
        if (deckContext) {
          // Ítem 12: desde Mazos no se ofrece agregar copias nuevas a la
          // colección; solo usar las existentes (ausente si están en
          // otro mazo) o traerlas desde la colección. El slot va a la
          // parte elegida (targetZone), no a la pestaña fija, y el
          // defaultZone almacenado de la existente no se sobrescribe.
          const action: CopyAction =
            copyChoice === 'pull-from-binder'
              ? { type: 'pull-from-binder', count: qty }
              : { type: 'none' };
          await setDeckSlot(deckContext.deckId, selectedMatch.id, targetZone, qty, action);
        } else {
          await addPhysicalCopies(selectedMatch.id, qty, BINDER_LOCATION);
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
        // defaultZone almacenado de la nueva: por tipo si se detectó;
        // si no, la parte destino (SIDE nunca es default: cae a MAIN).
        const newDefaultZone = detectedCardType
          ? defaultZoneForCardType(detectedCardType)
          : targetZone === 'SIDE'
            ? 'MAIN'
            : targetZone;
        if (deckContext) {
          // Ítem 12: atómico — crea el registro en la colección y el
          // slot en el mazo en una sola operación, con las copias
          // físicas en mano (physicalCopies = cantidad). Si ya existía,
          // DuplicateCardError y se vincula la existente sin duplicar.
          await addNewCardToDeck({
            deckId: deckContext.deckId,
            zone: targetZone,
            quantity: qty,
            name: finalName,
            aliases,
            defaultZone: newDefaultZone,
            mediaBlob: thumbBlob ?? undefined,
            physicalCopies: qty,
          });
        } else {
          await upsertCard({
            name: finalName,
            aliases,
            defaultZone: newDefaultZone,
            mediaBlob: thumbBlob ?? undefined,
            addPhysicalCopies: qty,
            copyLocationDeckId: BINDER_LOCATION,
          });
        }
      }

      onSaved();
      // No se cierra el modal: se limpia y se sigue escaneando.
      resetAfterSave();
    } catch (err) {
      if (err instanceof DuplicateCardError) {
        const existingName =
          err.existingCard.aliases[0] || confirmedDisplayRef.current || err.existingCard.name;
        selectMatch({
          id: err.existingCard.id,
          name: err.existingCard.name,
          score: 1,
          matchedText: err.existingCard.name,
          aliases: err.existingCard.aliases,
          defaultZone: err.existingCard.defaultZone,
        });
        applyStoredZone(err.existingCard.defaultZone);
        setCardName(existingName);
        setErrorMsg(
          deckContext
            ? `Esta carta ya existe en tu colección como "${existingName}". Revisa las opciones abajo para agregarla a este mazo sin duplicar copias.`
            : `Esta carta ya existe en tu colección como "${existingName}". Revisa las opciones abajo para usarla o añadir copias.`,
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
      {/* Flash de captura: clase .scanner-flash (.refactor-css/scanner.css). */}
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
            <div className="absolute inset-0 z-30 bg-white pointer-events-none scanner-flash" />
          )}
          {captured && (
            <div className="absolute top-2 left-2 z-10 px-2 py-1 rounded-full bg-black/70 text-emerald-200 text-[11px] font-semibold pointer-events-none">
              Foto capturada
            </div>
          )}
          {/* Marco poligonal (se oculta al capturar la foto, por cualquier camino). */}
          <div className={`absolute inset-0 z-10 ${captured ? 'invisible' : ''}`}>
            <svg className="absolute inset-0 h-full w-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polygon
                points={frameQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                fill="rgba(16, 185, 129, 0.06)"
                stroke="rgba(52, 211, 153, 0.9)"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className={`scanner-frame-polygon${cameraOn ? '' : ' scanner-frame-polygon--off'}`}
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
                  className="scanner-corner absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400 border-2 border-white shadow touch-none cursor-grab"
                  style={{ '--corner-x': `${pt.x * 100}%`, '--corner-y': `${pt.y * 100}%` } as React.CSSProperties}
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
            disabled={captureWaiting}
            onClick={() => void (captured ? resumeLive() : handleCapture())}
            className="w-full py-2.5 rounded-xl bg-emerald-600 disabled:opacity-50 text-white font-bold flex items-center justify-center gap-2"
          >
            <CameraIcon className="w-4 h-4 text-white" />
            {captureWaiting
              ? 'Esperando el análisis anterior…'
              : captured
                ? 'Volver a capturar'
                : 'Capturar'}
          </button>
        )}
        {/* Marco ajustable: arrastra las esquinas para cubrir la carta y el
            cuerpo para moverlo; el deslizador y Centrar lo restablecen a un
            rectángulo centrado. Se ocultan al capturar la foto. */}
        {cameraOn && !captured && (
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
              onClick={() => stopCamera()}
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

        {/* Sugerencias por imagen (1 toque). Ítem 16: en vivo se muestran
            para elegir; tras capturar solo siguen si hubo coincidencia
            real en la sesión (hadCoincidence: hash confiado, acuerdo
            hash+OCR o fuzzy >= 0.6). hashTop siempre tiene vecinos, así
            que su longitud no prueba coincidencia. */}
        {scan.hashTop.length > 0 && (!captured || hadCoincidence) && (
          <div className="flex flex-col gap-1.5">
            {captured && (
              <span className="font-semibold text-zinc-300">
                ¿Era otra carta? Toca para cambiar
              </span>
            )}
            <div className="flex flex-wrap gap-1.5">
              {scan.hashTop.map((m) => {
                const chosen = m.name === confirmedCanonicalRef.current;
                return (
                  <button
                    key={`${m.imageId}-${m.cardId}`}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => {
                      // Lo visible es el ES oficial si existe; el vínculo con la
                      // colección y el guardado usan el canónico EN (ver handleSave).
                      // Elegir una opción congela la vista (como una confirmación)
                      // para que no se vuelva a lanzar el reconocimiento.
                      applyScannedChoice(m.name, m.nameEs, m.cardType ?? null);
                    }}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                      chosen
                        ? 'bg-emerald-500 text-zinc-950 border-emerald-300'
                        : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    }`}
                  >
                    {displayCardName(m.name, m.nameEs)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Candidata solo-OCR de la captura (fuzzy >= 0.6 sin acuerdo con
            el hash): elegible con 1 toque, sin auto-confirmar. */}
        {ocrCandidate && captured && (
          <div className="flex flex-col gap-1.5">
            <span className="font-semibold text-zinc-300">
              Por el título leído, ¿es esta carta?
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  applyScannedChoice(
                    ocrCandidate.name,
                    ocrCandidate.nameEs,
                    ocrCandidate.cardType ?? null,
                    ocrCandidate.matchedLang,
                  )
                }
                className="px-2.5 py-1 rounded-full border text-[11px] font-semibold bg-amber-500/15 border-amber-400/40 text-amber-200"
              >
                {displayCardName(ocrCandidate.name, ocrCandidate.nameEs, ocrCandidate.matchedLang)}
              </button>
            </div>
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
            Combobox tipo select (ítem 14): al enfocar/escribir se abre el
            dropdown con los códigos coincidentes filtrados en vivo (set
            code sin importar el idioma: SR14-SP042 casa con SR14-EN042;
            LAVD-ENS10 = Nibiru); click o flechas+Enter eligen uno y
            Buscar/Enter sin opción activa busca el código exacto. */}
        <div
          onBlur={(e) => {
            // Cierra al salir del combobox (input, chevron, Buscar).
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setCodeOpen(false);
              setCodeActiveIndex(-1);
            }
          }}
        >
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                role="combobox"
                aria-expanded={codeOpen && normalizeCodeQuery(codeInput).length >= 2}
                aria-controls={codeSuggestions.length > 0 ? codeListboxId : undefined}
                aria-activedescendant={
                  codeOpen && codeActiveIndex >= 0
                    ? `${codeListboxId}-opt-${codeActiveIndex}`
                    : undefined
                }
                aria-autocomplete="list"
                autoComplete="off"
                value={codeInput}
                onChange={(e) => onCodeInputChange(e.target.value)}
                onFocus={() => {
                  if (normalizeCodeQuery(codeInput).length >= 2) setCodeOpen(true);
                }}
                onKeyDown={onCodeInputKeyDown}
                placeholder="Código de carta (ej. LAVD-ENS10 o 95169481)"
                aria-label="Código de carta"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-700 pl-3 pr-10 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
              />
              <button
                type="button"
                tabIndex={-1}
                aria-label={codeOpen ? 'Ocultar códigos coincidentes' : 'Mostrar códigos coincidentes'}
                aria-expanded={codeOpen}
                disabled={codeSuggestions.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCodeOpen((o) => !o)}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 disabled:opacity-30"
              >
                <svg
                  viewBox="0 0 16 16"
                  className={`w-4 h-4 transition-transform ${codeOpen ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
            </div>
            <button
              type="button"
              onClick={() => void searchByCode()}
              className="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-200 font-semibold"
            >
              Buscar
            </button>
          </div>
          {codeOpen && normalizeCodeQuery(codeInput).length >= 2 &&
            (codeSuggestions.length > 0 ? (
              <ul
                id={codeListboxId}
                role="listbox"
                aria-label="Códigos coincidentes"
                className="mt-2 rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden divide-y divide-zinc-800 max-h-72 overflow-y-auto"
              >
                {codeSuggestions.map((s, i) => (
                  <li
                    key={s.key}
                    id={`${codeListboxId}-opt-${i}`}
                    role="option"
                    aria-selected={i === codeActiveIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setCodeActiveIndex(i)}
                    onClick={() => selectCodeSuggestion(s)}
                    className={`px-3 py-2.5 text-sm cursor-pointer ${
                      i === codeActiveIndex ? 'bg-zinc-800' : ''
                    }`}
                  >
                    <span className="font-mono text-amber-300">{s.code}</span>
                    {' — '}
                    <span className="text-zinc-100">{displayCardName(s.name, s.nameEs)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p
                role="status"
                className="mt-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-zinc-400"
              >
                {setCodesRef.current === null && !setCodesFailedRef.current
                  ? 'Cargando la lista de códigos…'
                  : 'Sin códigos coincidentes. Revisa el código o sigue escribiendo.'}
              </p>
            ))}
        </div>

        {thumbUrl && (
          <img src={thumbUrl} alt="Captura" className="w-24 rounded-lg border border-zinc-700" />
        )}

        {/* Diagnóstico colapsado: cerrado no monta canvas ni copia frames. */}
        <details
          onToggle={(e) => {
            const open = e.currentTarget.open;
            setDebugMode(open);
            if (open) requestAnimationFrame(() => drawDebug());
          }}
          className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3"
        >
          <summary className="min-h-11 flex items-center cursor-pointer font-semibold text-zinc-300">
            Diagnóstico del escáner
          </summary>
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
        </details>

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
                onClick={() => {
                  linkTokenRef.current += 1;
                  selectMatch(null);
                }}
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
              // Editó a mano el nombre que puso el escáner: el tipo
              // detectado ya no es de fiar y el destino revierte a la
              // pestaña, salvo toque manual de zona o pestaña SIDE
              // (revertir a SIDE es quedarse en SIDE).
              if (e.target.value !== scanNameRef.current) {
                linkTokenRef.current += 1;
                setDetectedCardType(null);
                detectedCardTypeRef.current = null;
                if (!zoneManualRef.current) {
                  setTargetZone(deckContext?.zone ?? 'MAIN');
                }
              }
              if (selectedMatch && e.target.value !== selectedMatch.name) {
                selectMatch(null);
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
                  selectMatch(m);
                  applyStoredZone(m.defaultZone);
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
                      `${matchSummary.inBinder} en tu colección (guardadas, sin asignar a ningún mazo)`,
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
                    Traer desde tu colección ({matchSummary.inBinder} disponibles)
                  </label>
                )}
                {/* Ítem 12: desde Mazos no se agregan copias nuevas a la
                    colección; solo se usan o se traen las existentes. */}
                <p className="text-zinc-400">
                  {copyChoice === 'pull-from-binder'
                    ? `Se moverán ${Math.min(matchSummary.inBinder, missingAfterQty)} copia(s) desde tu colección a este mazo; no se crean copias nuevas.`
                    : 'No se mueve ninguna copia física: si están en otro mazo, en este quedará marcada como ausente.'}
                </p>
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
          </div>
        )}

        {/* Parte del mazo destino (ítems 7/13): visible siempre que se
            escanea desde Mazos, haya o no coincidencia con la colección.
            Desde la colección no se muestra: no hay parte que elegir. El
            toque manual manda sobre pestaña SIDE y tipo detectado. */}
        {deckContext && (
          <ZoneSelector
            options={['MAIN', 'EXTRA', 'SIDE'] as const}
            value={targetZone}
            onChange={(z) => {
              zoneManualRef.current = true;
              setTargetZone(z);
            }}
            label="¿En qué parte del mazo?"
          />
        )}

        {/* Cantidad de copias con el componente compartido (ítems 9/10):
            en un mazo 1-3; en la colección 1|2|3 y Personalizado. Un
            personalizado inválido da null y deshabilita Guardar. */}
        <CopyQuantitySelector
          mode={deckContext ? 'deck' : 'collection'}
          value={quantity}
          onChange={setQuantity}
          max={deckMaxCopies}
          label={
            deckContext
              ? 'Total en esta sección del mazo:'
              : selectedMatch
                ? 'Sumar copias nuevas:'
                : 'Copias físicas iniciales:'
          }
        />
        <p className="text-zinc-500">
          {deckContext
            ? `Máximo ${MAX_COPIES_PER_ZONE} copias por sección del mazo, también en casual. En tu colección no hay límite.`
            : `En un mazo el máximo es ${MAX_COPIES_PER_ZONE} copias por sección; en tu colección no hay límite.`}
        </p>
        {deckContext && (
          <p className="text-zinc-500">
            La cantidad es el total que quedará en esta parte del mazo, no se suma a las copias que ya haya ahí.
          </p>
        )}

        {errorMsg && <p className="text-rose-400 font-medium">{errorMsg}</p>}

        <button
          disabled={saving || !cardName.trim() || quantity === null || summaryPending}
          onClick={handleSave}
          className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          {saving
            ? 'Guardando...'
            : summaryPending
              ? 'Cargando copias…'
              : selectedMatch
                ? 'Confirmar y asignar'
                : 'Guardar carta'}
        </button>
      </div>
    </div>
  );
}
