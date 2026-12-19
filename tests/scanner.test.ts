import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeCodeSuggestions } from '../src/scanner/CardScannerModal';
import { resetDbConnectionForTests, searchCardsFuzzy, upsertCard } from '../src/core/db';
import { fuzzyTitleScore, normalizeText, trigramSimilarity } from '../src/core/normalize';
import {
  ART_ROI,
  HybridScannerPipeline,
  MultiFrameVoter,
  TITLE_ROI,
  WARP_OUT_HEIGHT,
  WARP_OUT_WIDTH,
  centeredQuad,
  computeArtHash,
  ctcGreedyDecode,
  evaluateQuality,
  findSetCodeMatches,
  findTopKHashes,
  glarePercent,
  hammingDistance,
  isHashConfident,
  laplacianVariance,
  loadHashGallery,
  mapObjectCoverPoint,
  mapObjectCoverRect,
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
} from '../src/scanner/pipeline';
import type { RgbImage } from '../src/scanner/types';
import { displayCardName } from '../src/scanner/types';
import { defaultZoneForCardType } from '../src/core/types';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number]): RgbImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

const uniform = (v: number) => makeImage(16, 16, () => [v, v, v]);
const halfSplit = () => makeImage(16, 16, (x) => (x < 8 ? [0, 0, 0] : [255, 255, 255]));
// Textura rica (damero 2px en grises 200/40, sin píxeles quemados):
// varianza del Laplaciano alta en toda la imagen.
const checker = () => makeImage(16, 16, (x, y) => ((x >> 1) + (y >> 1)) % 2 === 0 ? [40, 40, 40] : [200, 200, 200]);

describe('Etapa 0: quality gates', () => {
  it('varianza del Laplaciano: 0 en imagen plana, alta en borde nítido', () => {
    expect(laplacianVariance(uniform(128))).toBe(0);
    expect(laplacianVariance(halfSplit())).toBeGreaterThan(100);
  });

  it('glare: 100% en blanco quemado, 0% en negro', () => {
    expect(glarePercent(uniform(255))).toBe(100);
    expect(glarePercent(uniform(0))).toBe(0);
    expect(glarePercent(uniform(240))).toBe(0);
  });

  it('evaluateQuality marca válido solo si nítido y sin reflejo', () => {
    expect(evaluateQuality(checker()).valid).toBe(true);
    expect(evaluateQuality(uniform(128)).valid).toBe(false); // borroso/plano
    expect(evaluateQuality(uniform(255)).valid).toBe(false); // glare
  });

  it('ROIs del título (corregido, ver pipeline.ts) y de arte, y mapeo object-cover', () => {
    expect(TITLE_ROI).toEqual({ top: 0.062, height: 0.072, left: 0.065, width: 0.875 });
    expect(ART_ROI).toEqual({ top: 0.218, height: 0.446, left: 0.138, width: 0.724 });
    const frame = { x: 100, y: 50, width: 590, height: 860 };
    const art = roiToPixels(frame, ART_ROI);
    expect(art.x).toBe(Math.round(100 + 590 * 0.138));
    expect(art.width).toBe(Math.round(590 * 0.724));
    // Vídeo 1280x720 mostrado en 640x360 sin recorte: factor 0.5 exacto.
    const mapped = mapObjectCoverRect(1280, 720, 640, 360, { x: 64, y: 36, width: 320, height: 180 });
    expect(mapped.x).toBeCloseTo(128);
    expect(mapped.width).toBeCloseTo(640);
  });
});

describe('Etapa 1: dHash 64 bits + Hamming', () => {
  it('hash determinista, distancia 0 consigo mismo; el negativo solo invierte el borde', () => {
    const a = halfSplit();
    const h1 = computeArtHash(a);
    const h2 = computeArtHash(a);
    expect(h1).toBe(h2);
    expect(hammingDistance(h1, h2)).toBe(0);
    // En half-split las celdas son [0,0,0,0,128,255,255,255,255]: solo
    // cambian las 2 comparaciones del borde por fila (16 bits en total).
    const neg = makeImage(16, 16, (x) => (x < 8 ? [255, 255, 255] : [0, 0, 0]));
    expect(hammingDistance(h1, computeArtHash(neg))).toBe(16);
    // Gradiente invertido: las 64 comparaciones cambian.
    const grad = makeImage(16, 16, (x) => [x * 16, x * 16, x * 16]);
    const gradNeg = makeImage(16, 16, (x) => [(15 - x) * 16, (15 - x) * 16, (15 - x) * 16]);
    expect(hammingDistance(computeArtHash(grad), computeArtHash(gradNeg))).toBe(64);
  });

  it('hammingDistance cuenta bits (popcount)', () => {
    expect(hammingDistance(0b1010n, 0b1000n)).toBe(1);
    expect(hammingDistance(0n, 0xffffffffffffffffn)).toBe(64);
  });

  it('findTopKHashes ordena por distancia y isHashConfident exige margen', () => {
    const gallery: HashGallery = {
      hashes: new BigUint64Array([0b0000n, 0b0001n, 0b1111n]),
      entries: [
        { imageId: 1, cardId: 1, name: 'A', hash: 0n },
        { imageId: 2, cardId: 2, name: 'B', hash: 0n },
        { imageId: 3, cardId: 3, name: 'C', hash: 0n },
      ],
    };
    const top = findTopKHashes(0b0000n, gallery.hashes, gallery.entries, 3);
    expect(top.map((t) => t.name)).toEqual(['A', 'B', 'C']);
    expect(top[0]!.hamming).toBe(0);
    expect(top[1]!.hamming).toBe(1);
    expect(isHashConfident(top)).toBe(false); // margen 1 < 4
    expect(isHashConfident([{ ...top[0]!, hamming: 2 }, { ...top[1]!, hamming: 20 }])).toBe(true);
    expect(isHashConfident([{ ...top[0]!, hamming: 9 }, { ...top[1]!, hamming: 40 }])).toBe(false);
  });

  it('findTopKHashes propaga nameEs (ES oficial) y null cuando el índice no lo trae', () => {
    const gallery: HashGallery = {
      hashes: new BigUint64Array([0b0000n, 0b0001n]),
      entries: [
        { imageId: 1, cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro', hash: 0n },
        { imageId: 2, cardId: 2, name: 'Blue-Eyes White Dragon', hash: 0n },
      ],
    };
    const top = findTopKHashes(0b0000n, gallery.hashes, gallery.entries, 2);
    expect(top[0]?.nameEs).toBe('Mago Oscuro');
    expect(top[1]?.nameEs).toBeNull();
  });
});

describe('Etapa 2: preproceso del título (BGR, 48px, [-1,1], NCHW) + CTC', () => {
  it('preprocessTitle: altura 48, aspecto conservado, rango [-1,1] y canal 0 = B', () => {
    // Imagen 2x1 totalmente roja (255,0,0): ancho resultante 96.
    const red = makeImage(2, 1, () => [255, 0, 0]);
    const t = preprocessTitle(red);
    expect(t.height).toBe(48);
    expect(t.width).toBe(96);
    expect(t.data.length).toBe(3 * 48 * 96);
    // Canal 0 (B) = -1, canal 1 (G) = -1, canal 2 (R) = +1.
    expect(t.data[0]).toBeCloseTo(-1);
    expect(t.data[48 * 96]).toBeCloseTo(-1);
    expect(t.data[2 * 48 * 96]).toBeCloseTo(1);
    for (const v of t.data) {
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('ctcGreedyDecode colapsa repeticiones y quita el blank (0)', () => {
    const dict = ['a', 'b'];
    // seqLen 5, numClasses 3: argmax [a, a, blank, b, b] -> "ab".
    const logits = new Float32Array([
      0, 9, 0,
      0, 9, 0,
      9, 0, 0,
      0, 0, 9,
      0, 0, 9,
    ]);
    expect(ctcGreedyDecode(logits, 5, 3, dict)).toBe('ab');
    expect(ctcGreedyDecode(new Float32Array([9, 0, 0, 9, 0, 0]), 2, 3, dict)).toBe('');
  });
});

describe('Etapa 2: fuzzy bilingüe (trigramas + Levenshtein)', () => {
  it('trigramSimilarity: 1 idéntico, 0 sin solape', () => {
    expect(trigramSimilarity('dark magician', 'dark magician')).toBe(1);
    expect(trigramSimilarity('abc', 'xyz')).toBe(0);
    expect(fuzzyTitleScore('dark magician', 'dark magician')).toBe(1);
  });

  it('matchTitleFuzzy tolera errores de OCR y prefiere el nombre ES/EN correcto', () => {
    const entries = [
      { cardId: '1', name: 'Dark Magician', normalizedEn: normalizeText('Dark Magician'), normalizedEs: normalizeText('Mago Oscuro') },
      { cardId: '2', name: 'Blue-Eyes White Dragon', normalizedEn: normalizeText('Blue-Eyes White Dragon') },
    ];
    const hits = matchTitleFuzzy('dark magican', entries, 3);
    expect(hits[0]?.cardId).toBe('1');
    expect(hits[0]?.nameEs).toBeNull(); // la entrada no trae nameEs
    const es = matchTitleFuzzy('mago oscuro', entries, 3);
    expect(es[0]?.cardId).toBe('1');
    expect(matchTitleFuzzy('', entries)).toEqual([]);
  });

  it('matchTitleFuzzy devuelve nameEs de la carta casada (ES oficial del índice)', () => {
    const entries = [
      { cardId: '1', name: 'Dark Magician', nameEs: 'Mago Oscuro', normalizedEn: normalizeText('Dark Magician'), normalizedEs: normalizeText('Mago Oscuro') },
      { cardId: '2', name: 'Blue-Eyes White Dragon', normalizedEn: normalizeText('Blue-Eyes White Dragon') },
    ];
    const hits = matchTitleFuzzy('mago oscuro', entries, 3);
    expect(hits[0]?.cardId).toBe('1');
    expect(hits[0]?.name).toBe('Dark Magician');
    expect(hits[0]?.nameEs).toBe('Mago Oscuro');
    const en = matchTitleFuzzy('dark magician', entries, 3);
    expect(en[0]?.nameEs).toBe('Mago Oscuro');
    const noEs = matchTitleFuzzy('blue-eyes white dragon', entries, 3);
    expect(noEs[0]?.nameEs).toBeNull();
  });

  it('matchTitleFuzzy registra el idioma que casó (matchedLang): ES solo si el título leído es español', () => {
    const entries = [
      { cardId: '1', name: 'Dark Magician', nameEs: 'Mago Oscuro', normalizedEn: normalizeText('Dark Magician'), normalizedEs: normalizeText('Mago Oscuro') },
      { cardId: '2', name: 'Diamond Dire Wolf', nameEs: 'Lobo Terrible de Diamantes', normalizedEn: normalizeText('Diamond Dire Wolf'), normalizedEs: normalizeText('Lobo Terrible de Diamantes') },
    ];
    // Título en español -> 'es' (se muestra el ES oficial).
    expect(matchTitleFuzzy('mago oscuro', entries, 3)[0]?.matchedLang).toBe('es');
    expect(matchTitleFuzzy('lobo terrible de diamantes', entries, 3)[0]?.matchedLang).toBe('es');
    // Título en inglés -> 'en' (se muestra el inglés aunque haya name_es).
    expect(matchTitleFuzzy('dark magician', entries, 3)[0]?.matchedLang).toBe('en');
    expect(matchTitleFuzzy('diamond dire wolf', entries, 3)[0]?.matchedLang).toBe('en');
  });
});

describe('Búsqueda por código (set code y passcode)', () => {
  it('normalizeSetCode quita el idioma: SR14-SP042 casa con SR14-EN042', () => {
    expect(normalizeSetCode('SR14-SP042')).toBe('SR14-042');
    expect(normalizeSetCode('SR14-EN042')).toBe('SR14-042');
    expect(normalizeSetCode('LAVD-ENS10')).toBe('LAVD-S10');
    expect(normalizeSetCode('AST-000')).toBe('AST-000');
    expect(normalizeSetCode('  lavd-ens10 ')).toBe('LAVD-S10');
    // Idioma a medias mientras se escribe.
    expect(normalizeSetCode('SR14-SP')).toBe('SR14-');
    expect(normalizeSetCode('SR14-EN')).toBe('SR14-');
    expect(normalizeCodeQuery('  lavd-ens10 ')).toBe('LAVD-ENS10');
  });

  it('findSetCodeMatches: prefijo antes que contiene, mínimo 2 caracteres', () => {
    const rows: SetCodeEntry[] = [
      { code: 'LAVD-ENS10', norm: normalizeSetCode('LAVD-ENS10'), cardId: 27204311, name: 'Nibiru, the Primal Being' },
      { code: 'LAVD-EN001', norm: normalizeSetCode('LAVD-EN001'), cardId: 1, name: 'A' },
      { code: 'MP22-EN261', norm: normalizeSetCode('MP22-EN261'), cardId: 27204311, name: 'Nibiru, the Primal Being' },
      { code: 'SR14-EN042', norm: normalizeSetCode('SR14-EN042'), cardId: 95169481, name: 'Diamond Dire Wolf' },
    ];
    expect(findSetCodeMatches('LAVD', rows, 8).map((r) => r.code)).toEqual(['LAVD-ENS10', 'LAVD-EN001']);
    // El código en español de la carta física casa con el EN de la API.
    expect(findSetCodeMatches(normalizeSetCode('SR14-SP042'), rows, 8).map((r) => r.code)).toEqual(['SR14-EN042']);
    expect(findSetCodeMatches(normalizeSetCode('LAVD-ENS10'), rows, 8).map((r) => r.code)).toEqual(['LAVD-ENS10']);
    expect(findSetCodeMatches('L', rows, 8)).toEqual([]);
  });
});

describe('Etapa 3: votación multi-frame', () => {
  it('gana con 3 votos en los últimos 5, no con 2, y la ventana descarta viejos', () => {
    const voter = new MultiFrameVoter();
    voter.push({ cardId: 1, name: 'A' });
    voter.push({ cardId: 1, name: 'A' });
    expect(voter.winner()).toBeNull();
    voter.push({ cardId: 2, name: 'B' });
    voter.push({ cardId: 1, name: 'A' });
    expect(voter.winner()?.cardId).toBe(1);
    expect(voter.winner()?.votes).toBe(3);
    voter.reset();
    expect(voter.winner()).toBeNull();
    expect(voter.size).toBe(0);
  });

  it('MultiFrameVoter conserva nameEs del ganador (si no, el vivo mostraría inglés)', () => {
    const voter = new MultiFrameVoter();
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro' });
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro' });
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro' });
    expect(voter.winner()?.cardId).toBe(1);
    expect(voter.winner()?.name).toBe('Dark Magician');
    expect(voter.winner()?.nameEs).toBe('Mago Oscuro');
  });

  it('MultiFrameVoter conserva matchedLang del ganador (idioma detectado por el OCR)', () => {
    const voter = new MultiFrameVoter();
    // Votos por hash (sin idioma) + un voto por OCR en inglés: el ganador
    // lleva 'en' para que una carta en inglés no se muestre en español.
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro' });
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro', matchedLang: 'en' });
    voter.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro' });
    expect(voter.winner()?.cardId).toBe(1);
    expect(voter.winner()?.matchedLang).toBe('en');
    // Y si el OCR leyó español, el ganador lleva 'es'.
    const voterEs = new MultiFrameVoter();
    voterEs.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro', matchedLang: 'es' });
    voterEs.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro', matchedLang: 'es' });
    voterEs.push({ cardId: 1, name: 'Dark Magician', nameEs: 'Mago Oscuro', matchedLang: 'es' });
    expect(voterEs.winner()?.matchedLang).toBe('es');
  });

  it('displayCardName muestra el nombre en el idioma detectado por el OCR', () => {
    // Título leído en español -> ES oficial.
    expect(displayCardName('Dark Magician', 'Mago Oscuro', 'es')).toBe('Mago Oscuro');
    // Título leído en inglés -> inglés, aunque haya name_es.
    expect(displayCardName('Dark Magician', 'Mago Oscuro', 'en')).toBe('Dark Magician');
    // Sin idioma detectado (hash solo, sin OCR) -> ES si existe, si no inglés.
    expect(displayCardName('Dark Magician', 'Mago Oscuro')).toBe('Mago Oscuro');
    expect(displayCardName('Blue-Eyes White Dragon', null)).toBe('Blue-Eyes White Dragon');
    expect(displayCardName('Dark Magician', null, 'es')).toBe('Dark Magician');
  });

  it('matchTitleFuzzy casa "Guerrero Regenesis" (OCR sin tilde) con su nameEs', () => {
    const entries = [
      { cardId: '96540807', name: 'Regenesis Warrior', nameEs: 'Guerrero Regénesis', normalizedEn: normalizeText('Regenesis Warrior'), normalizedEs: normalizeText('Guerrero Regénesis') },
      { cardId: '46986414', name: 'Dark Magician', nameEs: 'Mago Oscuro', normalizedEn: normalizeText('Dark Magician'), normalizedEs: normalizeText('Mago Oscuro') },
    ];
    const hits = matchTitleFuzzy('Guerrero Regenesis', entries, 3);
    expect(hits[0]?.cardId).toBe('96540807');
    expect(hits[0]?.score).toBe(1);
    // Sin nameEs en el índice, el mismo OCR queda en 0.32 (< 0.6): sin coincidencia.
    const sinEs = [
      { cardId: '96540807', name: 'Regenesis Warrior', normalizedEn: normalizeText('Regenesis Warrior') },
    ];
    expect(matchTitleFuzzy('Guerrero Regenesis', sinEs, 3)[0]?.score).toBeLessThan(0.6);
  });

  it('HybridScannerPipeline sin galería no rompe: busca vacío y evalúa calidad', () => {
    const pipeline = new HybridScannerPipeline(null);
    expect(pipeline.searchArt(0n)).toEqual([]);
    expect(pipeline.evaluateQuality(checker()).valid).toBe(true);
    expect(pipeline.voter).toBeInstanceOf(MultiFrameVoter);
  });
});

describe('Base ML: el worker necesita la base ABSOLUTA de la pagina', () => {
  // ML_BASE en produccion es './ml/' (vite base './'). En Vitest
  // import.meta.env.BASE_URL es '/' y ML_BASE queda '/ml/', asi que el test
  // usa el literal de produccion para no depender del entorno de test.
  const prodMlBase = './ml/';
  it('resuelve ML_BASE contra la URL de la pagina (GitHub Pages, Netlify, local)', () => {
    // Es lo que hace TitleOcrClient.init(): new URL(ML_BASE, location.href).
    expect(new URL(prodMlBase, 'https://darkmoor24.github.io/duel-vault/').href).toBe(
      'https://darkmoor24.github.io/duel-vault/ml/',
    );
    expect(new URL(prodMlBase, 'https://llama-bc8796.netlify.app/').href).toBe(
      'https://llama-bc8796.netlify.app/ml/',
    );
    expect(new URL(prodMlBase, 'http://localhost:5173/').href).toBe('http://localhost:5173/ml/');
  });

  it('la ruta relativa NO se puede resolver contra el script del worker (vive en /assets/)', () => {
    // Regresion: el worker esta en …/assets/scanner.worker-*.js. Si el worker
    // usara ML_BASE ('./ml/') tal cual, fetch() lo resolveria contra su
    // propio script y daria 404 bajo un subpath, aunque la galeria (hilo
    // principal, resuelta contra la pagina) si cargue. Por eso el hilo
    // principal le pasa la base ya resuelta en el mensaje 'init'.
    expect(
      new URL(prodMlBase, 'https://darkmoor24.github.io/duel-vault/assets/scanner.worker-Ckc9pH8x.js')
        .href,
    ).toBe('https://darkmoor24.github.io/duel-vault/assets/ml/');
    expect(
      new URL(prodMlBase, 'https://darkmoor24.github.io/duel-vault/').href,
    ).not.toBe('https://darkmoor24.github.io/duel-vault/assets/ml/');
  });
});

describe('Marco poligonal: warp de perspectiva (homografía)', () => {
  // Patrón determinista: cada píxel es único (r=x, g=y, b=(x+y)%256).
  const pattern = (w: number, h: number) =>
    makeImage(w, h, (x, y) => [x % 256, y % 256, (x + y) % 256]);

  it('cuadrilátero identidad = misma imagen (salida 59:86)', () => {
    const src = pattern(59, 86);
    const quad: [QuadPoint, QuadPoint, QuadPoint, QuadPoint] = [
      { x: 0, y: 0 },
      { x: 59, y: 0 },
      { x: 59, y: 86 },
      { x: 0, y: 86 },
    ];
    const out = warpQuadToRect(src, quad, 59, 86);
    expect(out.width).toBe(59);
    expect(out.height).toBe(86);
    // Mapeo inverso en coords enteras = muestreo exacto (sin interpolación).
    expect(Array.from(out.data)).toEqual(Array.from(src.data));
  });

  it('salida con aspecto 59:86 y contenido del cuadrilátero (traslación exacta)', () => {
    // Fuente 118x172; el cuadrilátero es el rectángulo central de 59x86.
    // A salida 59x86 el mapeo es traslación pura 1:1 (sin interpolación).
    const src = pattern(118, 172);
    const quad: [QuadPoint, QuadPoint, QuadPoint, QuadPoint] = [
      { x: 59, y: 43 },
      { x: 118, y: 43 },
      { x: 118, y: 129 },
      { x: 59, y: 129 },
    ];
    const at = (img: RgbImage, x: number, y: number) => {
      const p = (y * img.width + x) * 4;
      return [img.data[p], img.data[p + 1], img.data[p + 2]];
    };
    const out = warpQuadToRect(src, quad, 59, 86);
    expect(out.width).toBe(59);
    expect(out.height).toBe(86);
    expect(at(out, 0, 0)).toEqual(at(src, 59, 43));
    expect(at(out, 30, 40)).toEqual(at(src, 89, 83));
    expect(at(out, 58, 85)).toEqual(at(src, 117, 128));
  });

  it('salida de trabajo 59:86 (354x516) y color sólido preservado', () => {
    const solid = makeImage(200, 200, () => [12, 34, 56]);
    const quad: [QuadPoint, QuadPoint, QuadPoint, QuadPoint] = [
      { x: 10, y: 20 },
      { x: 190, y: 30 },
      { x: 180, y: 180 },
      { x: 20, y: 170 },
    ];
    const out = warpQuadToRect(solid, quad, WARP_OUT_WIDTH, WARP_OUT_HEIGHT);
    expect(out.width).toBe(WARP_OUT_WIDTH);
    expect(out.height).toBe(WARP_OUT_HEIGHT);
    expect(out.width / out.height).toBeCloseTo(59 / 86, 3);
    // Cualquier cuadrilátero de una imagen sólida es sólido.
    expect(out.data[0]).toBe(12);
    expect(out.data[1]).toBe(34);
    expect(out.data[2]).toBe(56);
    const mid = ((100 * out.width + 100) * 4);
    expect(out.data[mid]).toBe(12);
    expect(out.data[mid + 1]).toBe(34);
    expect(out.data[mid + 2]).toBe(56);
  });

  it('cuadrilátero degenerado no rompe: devuelve imagen negra del tamaño pedido', () => {
    const src = pattern(59, 86);
    const quad: [QuadPoint, QuadPoint, QuadPoint, QuadPoint] = [
      { x: 10, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 10 },
    ];
    const out = warpQuadToRect(src, quad, 59, 86);
    expect(out.width).toBe(59);
    expect(out.height).toBe(86);
    expect(out.data[0]).toBe(0);
    expect(out.data[3]).toBe(255);
  });

  it('mapObjectCoverPoint coincide con las esquinas del rect', () => {
    // Vídeo 1280x720 mostrado en 640x360 sin recorte: factor 0.5 exacto.
    const tl = mapObjectCoverPoint(1280, 720, 640, 360, { x: 64, y: 36 });
    expect(tl.x).toBeCloseTo(128);
    expect(tl.y).toBeCloseTo(72);
    const br = mapObjectCoverPoint(1280, 720, 640, 360, { x: 384, y: 216 });
    expect(br.x).toBeCloseTo(768);
    expect(br.y).toBeCloseTo(432);
  });

  it('centeredQuad: rectángulo centrado con aspecto 59:86', () => {
    const q = centeredQuad(0.86, 360, 480);
    // Centro en (0.5, 0.5) y alto = 86% del preview.
    const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
    const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
    expect(cx).toBeCloseTo(0.5);
    expect(cy).toBeCloseTo(0.5);
    const wFrac = q[1].x - q[0].x;
    const hFrac = q[3].y - q[0].y;
    expect(hFrac).toBeCloseTo(0.86);
    expect((wFrac * 360) / (hFrac * 480)).toBeCloseTo(59 / 86, 3);
    expect(quadArea(q)).toBeGreaterThan(0.5);
    // Un cuadrilátero colapsado tiene área ~0 (el modal no lo acepta).
    expect(quadArea([q[0], q[0], q[0], q[0]])).toBe(0);
  });
});

describe('Ítem 7: tipo de carta -> zona por defecto', () => {
  it('Fusion/Synchro/Xyz/Link van a EXTRA, también combinados con Pendulum', () => {
    for (const t of [
      'Fusion Monster',
      'Synchro Monster',
      'XYZ Monster',
      'Link Monster',
      'Pendulum Effect Fusion Monster',
      'Synchro Pendulum Effect Monster',
      'XYZ Pendulum Effect Monster',
      'fusion',
      'synchro',
      'xyz',
      'link',
      'Monstruo de Fusión',
      'Monstruo de Sincronía',
      'Monstruo Xyz',
      'Monstruo de Enlace',
    ]) {
      expect(defaultZoneForCardType(t), t).toBe('EXTRA');
    }
  });

  it('el resto y lo desconocido van a MAIN; SIDE nunca es default automático', () => {
    for (const t of [
      'Effect Monster',
      'Normal Monster',
      'Ritual Monster',
      'Pendulum Effect Monster',
      'Spell Card',
      'Trap Card',
      'Monster',
      'Spell',
      'Trap',
      'Token',
      'Skill Card',
      'Side Deck',
      '',
      '   ',
      'tipo inventado',
    ]) {
      expect(defaultZoneForCardType(t), t).toBe('MAIN');
    }
    expect(defaultZoneForCardType(null)).toBe('MAIN');
    expect(defaultZoneForCardType(undefined)).toBe('MAIN');
    expect(defaultZoneForCardType()).toBe('MAIN');
  });

  it('findTopKHashes, matchTitleFuzzy y el voter propagan cardType (null si no hay)', () => {
    const gallery: HashGallery = {
      hashes: new BigUint64Array([0b0000n, 0b0001n]),
      entries: [
        { imageId: 1, cardId: 1, name: 'Fusion A', cardType: 'Fusion Monster', hash: 0n },
        { imageId: 2, cardId: 2, name: 'Spell B', hash: 0n },
      ],
    };
    const top = findTopKHashes(0b0000n, gallery.hashes, gallery.entries, 2);
    expect(top[0]?.cardType).toBe('Fusion Monster');
    expect(top[1]?.cardType).toBeNull();

    const hits = matchTitleFuzzy('Fusion A', [
      {
        cardId: '1',
        name: 'Fusion A',
        cardType: 'Fusion Monster',
        normalizedEn: normalizeText('Fusion A'),
      },
    ]);
    expect(hits[0]?.cardType).toBe('Fusion Monster');

    const voter = new MultiFrameVoter();
    voter.push({ cardId: 1, name: 'Fusion A', cardType: 'Fusion Monster' });
    voter.push({ cardId: 1, name: 'Fusion A' });
    voter.push({ cardId: 1, name: 'Fusion A', cardType: 'Fusion Monster' });
    expect(voter.winner()?.cardType).toBe('Fusion Monster');
  });

  describe('loadHashGallery lee type/card_type opcional del índice', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('acepta `type`, `card_type` y su ausencia sin romper índices viejos', async () => {
      const index = [
        { image_id: 1, card_id: 1, name: 'A', name_es: null, type: 'Link Monster' },
        { image_id: 2, card_id: 2, name: 'B', card_type: 'Spell Card' },
        { image_id: 3, card_id: 3, name: 'C', name_es: 'Ce' },
        { image_id: 4, card_id: 4, name: 'D', type: '', card_type: 'Trap Card' },
      ];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) =>
          url.endsWith('.bin')
            ? { ok: true, arrayBuffer: async () => new BigUint64Array([1n, 2n, 3n, 4n]).buffer }
            : { ok: true, json: async () => index },
        ),
      );
      const gallery = await loadHashGallery('./ml/');
      expect(gallery?.entries.map((e) => e.cardType)).toEqual([
        'Link Monster',
        'Spell Card',
        null,
        'Trap Card',
      ]);
      expect(gallery?.entries[2]?.nameEs).toBe('Ce');
    });
  });
});

describe('Dropdown de código: idioma en la consulta y passcode sin duplicados', () => {
  const rows: SetCodeEntry[] = [
    { code: 'LAVD-ENS10', norm: normalizeSetCode('LAVD-ENS10'), cardId: 27204311, name: 'Nibiru, the Primal Being' },
    { code: 'MP22-EN261', norm: normalizeSetCode('MP22-EN261'), cardId: 27204311, name: 'Nibiru, the Primal Being' },
    { code: 'SR14-EN042', norm: normalizeSetCode('SR14-EN042'), cardId: 95169481, name: 'Diamond Dire Wolf' },
  ];
  const galleryEntries = [
    { imageId: 1, cardId: 27204311, name: 'Nibiru, the Primal Being', nameEs: 'Nibiru, el Ser Primigenio', cardType: 'Effect Monster', hash: 0n },
    // Misma carta, segunda imagen: el passcode no debe duplicarla.
    { imageId: 2, cardId: 27204311, name: 'Nibiru, the Primal Being', hash: 0n },
    { imageId: 3, cardId: 95169481, name: 'Diamond Dire Wolf', nameEs: 'Lobo Terrible de Diamantes', cardType: 'XYZ Monster', hash: 0n },
  ];

  it('el set code en español sugiere la impresión EN (SR14-SP042, LAVD-ENS10)', () => {
    expect(computeCodeSuggestions('SR14-SP042', rows, galleryEntries).map((s) => s.code))
      .toEqual(['SR14-EN042']);
    expect(computeCodeSuggestions('LAVD-ENS10', rows, galleryEntries).map((s) => s.code))
      .toEqual(['LAVD-ENS10']);
    // Idioma a medias mientras se escribe.
    expect(computeCodeSuggestions('SR14-SP', rows, galleryEntries).map((s) => s.code))
      .toEqual(['SR14-EN042']);
    // Nombre ES y tipo vienen de la galería.
    const [s] = computeCodeSuggestions('SR14-SP042', rows, galleryEntries);
    expect(s?.nameEs).toBe('Lobo Terrible de Diamantes');
    expect(s?.cardType).toBe('XYZ Monster');
  });

  it('passcode intacto y deduplicado por cardId', () => {
    const hits = computeCodeSuggestions('2720', rows, galleryEntries);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.code).toBe('27204311');
    expect(hits[0]?.cardId).toBe(27204311);
  });
});

describe('loadHashGallery valida la sincronía índice/binario', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('index.length !== hashes.length da un error claro, no una galería corrupta', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('.bin')
          ? { ok: true, arrayBuffer: async () => new BigUint64Array([1n]).buffer }
          : {
              ok: true,
              json: async () => [
                { image_id: 1, card_id: 1, name: 'A' },
                { image_id: 2, card_id: 2, name: 'B' },
              ],
            },
      ),
    );
    await expect(loadHashGallery('./ml/')).rejects.toThrow(/desincronizado.*2 entradas.*1 hashes/);
  });
});

describe('upsertCard preserva alias/notas si el input los omite (foto existente)', () => {
  beforeEach(async () => {
    await resetDbConnectionForTests();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('duel-vault-db');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => resolve();
    });
  });

  afterEach(async () => {
    await resetDbConnectionForTests();
  });

  it('actualizar solo la foto no borra alias, notas ni defaultZone', async () => {
    const card = await upsertCard({
      name: 'Diamond Dire Wolf',
      aliases: ['Lobo Terrible de Diamantes'],
      notes: 'copia foil',
      defaultZone: 'EXTRA',
    });
    const updated = await upsertCard({
      id: card.id,
      name: card.name,
      mediaBlob: new Blob(['jpeg'], { type: 'image/jpeg' }),
    });
    expect(updated.aliases).toEqual(['Lobo Terrible de Diamantes']);
    expect(updated.notes).toBe('copia foil');
    expect(updated.defaultZone).toBe('EXTRA');
    // El vínculo del escáner trae el defaultZone almacenado.
    const hits = await searchCardsFuzzy('Diamond Dire Wolf');
    expect(hits[0]?.id).toBe(card.id);
    expect(hits[0]?.defaultZone).toBe('EXTRA');
  });

  it('un valor presente sí reemplaza: aliases [] y notes "" limpian', async () => {
    const card = await upsertCard({
      name: 'Dark Magician',
      aliases: ['Mago Oscuro'],
      notes: 'nota',
    });
    const cleared = await upsertCard({ id: card.id, name: card.name, aliases: [], notes: '' });
    expect(cleared.aliases).toEqual([]);
    expect(cleared.notes).toBeUndefined();
  });
});
