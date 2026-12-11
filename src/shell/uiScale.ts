// Escala de interfaz (tamaño base en px): una sola fuente de verdad para
// main.tsx (aplica la escala guardada al arrancar) y SettingsModal
// (presets + deslizador personalizado).

export const UI_SCALE_MIN_PX = 12;
export const UI_SCALE_MAX_PX = 22;
export const UI_SCALE_DEFAULT_PX = 16;

export const UI_SCALE_PRESETS = [
  { px: 14, label: 'Compacto' },
  { px: 16, label: 'Normal' },
  { px: 18, label: 'Grande' },
] as const;

const UI_SCALE_STORAGE_KEY = 'duel-vault-ui-scale-v1';
const UI_SCALE_PRESET_BY_NAME: Record<string, number> = { sm: 14, md: 16, lg: 18 };

// Acepta un nombre de preset antiguo ('sm' | 'md' | 'lg') o un número en px.
// Devuelve null si el valor no es válido.
export function parseUiScalePx(saved: string | null | undefined): number | null {
  if (!saved) return null;
  const px = UI_SCALE_PRESET_BY_NAME[saved] ?? Number(saved);
  if (!Number.isFinite(px) || px < UI_SCALE_MIN_PX || px > UI_SCALE_MAX_PX) return null;
  return px;
}

// Lee la escala guardada; null si no hay nada guardado, es inválida o falla el storage.
export function readUiScalePx(): number | null {
  try {
    return parseUiScalePx(globalThis.localStorage?.getItem(UI_SCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

// Aplica la escala (limitada a [12, 22] px) y la guarda. Devuelve el valor aplicado.
export function applyUiScalePx(px: number): number {
  const clamped = Math.max(UI_SCALE_MIN_PX, Math.min(UI_SCALE_MAX_PX, px));
  document.documentElement.style.fontSize = `${clamped}px`;
  try {
    globalThis.localStorage?.setItem(UI_SCALE_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}
