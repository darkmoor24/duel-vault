import type { FuzzyCardIndexEntry, FuzzySearchMatch } from './types';

export function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function assertNonEmptyNormalized(raw: string, fieldLabel: string): string {
  const normalized = normalizeText(raw);
  if (!normalized) {
    throw new Error(`${fieldLabel} no puede quedar vacío tras normalizar.`);
  }
  return normalized;
}

export function normalizeAliases(
  aliases: string[],
  primaryNormalized: string,
): { aliases: string[]; normalizedAliases: string[] } {
  const cleanAliases: string[] = [];
  const cleanNorms: string[] = [];
  const seen = new Set<string>([primaryNormalized]);

  for (const raw of aliases) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = assertNonEmptyNormalized(trimmed, 'Alias');
    if (seen.has(norm)) continue;
    seen.add(norm);
    cleanAliases.push(trimmed);
    cleanNorms.push(norm);
  }

  return { aliases: cleanAliases, normalizedAliases: cleanNorms };
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? 0;
}

/** Similitud por Levenshtein normalizada: 1 = idénticos, 0 = sin parecido. */
function levenshteinSimilarity(a: string, b: string): number {
  const dist = levenshtein(a, b);
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - dist / maxLen);
}

function scoreCandidate(queryNorm: string, targetNorm: string): number {
  if (!queryNorm || !targetNorm) return 0;
  if (queryNorm === targetNorm) return 1;
  if (targetNorm.startsWith(queryNorm)) {
    return 0.92 + 0.07 * (queryNorm.length / targetNorm.length);
  }
  if (targetNorm.includes(queryNorm)) {
    return 0.8 + 0.1 * (queryNorm.length / targetNorm.length);
  }

  const charSim = levenshteinSimilarity(queryNorm, targetNorm);

  const qTokens = queryNorm.split(' ').filter(Boolean);
  const tTokens = targetNorm.split(' ').filter(Boolean);
  let tokenMatches = 0;
  for (const qt of qTokens) {
    if (tTokens.some((tt) => tt === qt || (qt.length >= 3 && tt.includes(qt)))) {
      tokenMatches++;
    }
  }
  const tokenSim = qTokens.length > 0 ? tokenMatches / Math.max(qTokens.length, tTokens.length) : 0;

  return Math.max(charSim, tokenSim * 0.9);
}

export function fuzzySearchCards(
  query: string,
  entries: FuzzyCardIndexEntry[],
  limit = 5,
): FuzzySearchMatch[] {
  const queryNorm = normalizeText(query);
  if (!queryNorm) return [];

  const matches: FuzzySearchMatch[] = [];
  for (const entry of entries) {
    let bestScore = scoreCandidate(queryNorm, entry.normalizedName);
    let matchedText = entry.name;

    for (let idx = 0; idx < entry.normalizedAliases.length; idx++) {
      const aliasNorm = entry.normalizedAliases[idx];
      if (!aliasNorm) continue;
      const aliasScore = scoreCandidate(queryNorm, aliasNorm);
      if (aliasScore > bestScore) {
        bestScore = aliasScore;
        matchedText = entry.aliases[idx] ?? entry.name;
      }
    }

    if (bestScore >= 0.3) {
      matches.push({
        id: entry.id,
        name: entry.name,
        score: Number(bestScore.toFixed(4)),
        matchedText,
        aliases: entry.aliases,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return matches.slice(0, limit);
}

/** Trigramas de caracteres (con padding) para fuzzy bilingüe ES/EN del escáner. */
export function trigrams(text: string): Set<string> {
  const padded = `  ${text} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) {
    out.add(padded.slice(i, i + 3));
  }
  return out;
}

/** Similitud de Jaccard sobre trigramas: 1 = idénticos, 0 = sin trigramas en común. */
export function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) {
    if (tb.has(t)) shared++;
  }
  return shared / (ta.size + tb.size - shared);
}

/** Puntuación fuzzy combinada (trigramas + Levenshtein) para un título OCR. */
export function fuzzyTitleScore(queryNorm: string, targetNorm: string): number {
  if (!queryNorm || !targetNorm) return 0;
  if (queryNorm === targetNorm) return 1;
  const tri = trigramSimilarity(queryNorm, targetNorm);
  const levSim = levenshteinSimilarity(queryNorm, targetNorm);
  return Math.max(tri, levSim);
}

export function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}


/** Normaliza una consulta de código (set code o passcode): mayúsculas, sin espacios. */
export function normalizeCodeQuery(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

/** Fila de public/ml/set_codes.json: [set_code, card_id, english_name]. */
export type SetCodeRow = [string, number, string];

/** Entrada de set code ya cargada: `code` es el código tal como lo trae
 *  la fuente (ej. SR14-EN042) y `norm` su forma sin idioma. */
export interface SetCodeEntry {
  code: string;
  norm: string;
  cardId: number;
  name: string;
}

/** Normaliza un set code quitando el segmento de idioma (2 letras tras
 *  el guion): SR14-SP042 (impreso en la carta en español) y SR14-EN042
 *  quedan igual, "SR14-042". Sin guion o sin idioma (ej. AST-000) queda
 *  tal cual. También tolera el idioma a medias ("SR14-SP" -> "SR14-"). */
export function normalizeSetCode(raw: string): string {
  const code = normalizeCodeQuery(raw);
  const full = /^([A-Z0-9]+)-([A-Z]{2})(.*)$/.exec(code);
  if (full) return `${full[1]}-${full[3]}`;
  const partial = /^([A-Z0-9]+)-([A-Z]{0,2})$/.exec(code);
  if (partial) return `${partial[1]}-`;
  return code;
}

/** Coincidencias de set code para una consulta ya normalizada: primero
 *  prefijo, luego "contiene", hasta `limit`. Mínimo 2 caracteres. */
export function findSetCodeMatches(
  queryNorm: string,
  entries: readonly SetCodeEntry[],
  limit = 8,
): SetCodeEntry[] {
  if (queryNorm.length < 2) return [];
  const prefix: SetCodeEntry[] = [];
  const contains: SetCodeEntry[] = [];
  for (const e of entries) {
    if (e.norm.startsWith(queryNorm)) prefix.push(e);
    else if (e.norm.includes(queryNorm)) contains.push(e);
  }
  return [...prefix, ...contains].slice(0, limit);
}
