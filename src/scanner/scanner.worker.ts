// Worker OCR quirúrgico del título (specs §4.3 y §4.5).
// - Sin OffscreenCanvas (prohibido en WebKit worker): el hilo principal hace
//   los recortes/resize en <canvas> oculto y transfiere el ArrayBuffer del
//   tensor ya preprocesado (BGR, 48px, [-1,1], NCHW [1,3,48,W]).
// - ONNX Runtime WebKit: executionProviders ['wasm'], numThreads 1, simd
//   true, proxy false, wasmPaths ML_BASE (assets locales, sin CDN).
// - Si el modelo o el dict no están instalados en local (public/ml/ es
//   flujo local del usuario y no está en el repo), falla con mensaje claro;
//   el pipeline sigue en modo solo-hash.
// - dispose() de cada tensor tras cada inferencia.
//
// FORMATO VERIFICADO (PaddleOCR release/2.8 + inspección del ONNX):
// `latin_PP-OCRv4_rec` NO existe oficialmente: el modelo latino de la era
// v4 es `latin_PP-OCRv3_rec` (y en v5, `latin_PP-OCRv5_rec`). PaddleOCR no
// distribuye .onnx oficial: se convierte el .tar Paddle con Paddle2ONNX
// (las conversiones RapidOCR/ModelScope son las que circulan). Por eso se
// prueban ambos nombres de archivo en local. Entrada BGR [1,3,48,W]
// dinámica, salida softmax [1, T, numClasses] con T = W/8, blank CTC = 0.
// latin_dict.txt oficial: 185 líneas; numClasses = 185 + blank + espacio
// extra (use_space_char) = 187, con el espacio duplicado en los índices 1 y 186.
// Import wasm-only (onnxruntime-web/wasm): el import por defecto arrastra
// el backend WebGPU y emite el wasm jsep de ~30 MB en el build. Solo
// necesitamos el backend wasm single-thread.
import * as ort from 'onnxruntime-web/wasm';
import { ML_BASE, ctcGreedyDecode } from './pipeline';

// La base ML que usa el worker. Por defecto es ML_BASE ('./ml/'), pero esa
// ruta relativa se resuelve contra la URL del SCRIPT del worker
// (…/assets/scanner.worker-*.js), no contra la pagina, asi que en un
// subpath como GitHub Pages (/duel-vault/) quedaria en
// …/assets/ml/… (404) aunque la galeria (hilo principal) si cargue.
// Por eso el hilo principal pasa la base ABSOLUTA en el mensaje 'init'
// (resuelta contra la URL de la pagina) y el worker la usa aqui.
let resolvedMlBase = ML_BASE;

export function ocrModelUrls(base = resolvedMlBase): string[] {
  return [`${base}latin_PP-OCRv3_rec.onnx`, `${base}latin_PP-OCRv4_rec.onnx`];
}

export function ocrDictUrl(base = resolvedMlBase): string {
  return `${base}latin_dict.txt`;
}

export const OCR_MODEL_MISSING_MSG =
  'Modelo OCR no instalado en local: falta /ml/latin_PP-OCRv3_rec.onnx (el modelo latino de la era v4; ' +
  'latin_PP-OCRv4_rec no existe oficialmente) o /ml/latin_dict.txt. ' +
  'Copia los assets a public/ml/ con tu flujo local y reconstruye. El escáner sigue funcionando solo por hash de arte.';

let session: ort.InferenceSession | null = null;
let dict: string[] | null = null;
let initError: string | null = null;

async function ensureReady(): Promise<void> {
  if (session && dict) return;
  if (initError) throw new Error(initError);
  try {
    ort.env.wasm.wasmPaths = resolvedMlBase;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;

    const dictRes = await fetch(ocrDictUrl());
    if (!dictRes.ok) throw new Error(OCR_MODEL_MISSING_MSG);
    const dictText = await dictRes.text();
    const lines = dictText.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length === 0) throw new Error(OCR_MODEL_MISSING_MSG);
    // use_space_char añade un espacio extra al final: clase 186 = ' '.
    dict = [...lines, ' '];

    let lastErr: unknown = null;
    for (const url of ocrModelUrls()) {
      try {
        session = await ort.InferenceSession.create(url, {
          executionProviders: ['wasm'],
        });
        break;
      } catch (err) {
        lastErr = err;
        session = null;
      }
    }
    if (!session) {
      throw new Error(
        `${OCR_MODEL_MISSING_MSG} (detalle: ${lastErr instanceof Error ? lastErr.message : 'desconocido'})`,
      );
    }
  } catch (err) {
    initError =
      err instanceof Error && err.message === OCR_MODEL_MISSING_MSG
        ? err.message
        : `${OCR_MODEL_MISSING_MSG} (detalle: ${err instanceof Error ? err.message : 'desconocido'})`;
    throw new Error(initError);
  }
}

export interface TitleInput {
  buffer: ArrayBuffer;
  width: number;
  height: number;
}

self.onmessage = async (
  ev: MessageEvent<{
    id: number;
    type: 'init' | 'recognize';
    title?: TitleInput;
    mlBase?: string;
  }>,
) => {
  const { id, type, title } = ev.data;
  try {
    if (type === 'init') {
      // Base ML absoluta resuelta por el hilo principal contra la URL de la
      // pagina. Sin ella, './ml/' se resolveria contra la URL del script del
      // worker (…/assets/…) y el modelo/dict darian 404 bajo un subpath.
      if (typeof ev.data.mlBase === 'string' && ev.data.mlBase.length > 0) {
        resolvedMlBase = ev.data.mlBase;
      }
      await ensureReady();
      self.postMessage({ id, ok: true, ocrAvailable: true });
      return;
    }
    if (type === 'recognize' && title) {
      await ensureReady();
      const inputData = new Float32Array(title.buffer);
      const inputTensor = new ort.Tensor('float32', inputData, [
        1,
        3,
        title.height,
        title.width,
      ]);
      let outputs: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        // El modelo PaddleOCR llama a su entrada 'x', no 'input': pasar
        // { input: ... } hace que run falle con "input 'x' is missing in
        // 'feeds'" y el OCR devuelva vacío siempre. Se lee el nombre de
        // la sesión para que valga con cualquier variante del modelo.
        const inputName = session!.inputNames[0] ?? 'x';
        outputs = await session!.run({ [inputName]: inputTensor });
        const firstKey = Object.keys(outputs)[0];
        if (!firstKey) throw new Error('El modelo OCR no devolvió salidas.');
        const out = outputs[firstKey]!;
        const logits = out.data as Float32Array;
        const dims = out.dims as number[];
        // Salida esperada [1, seqLen, numClasses]; si viniera transpuesta
        // ([1, numClasses, seqLen]) el CTC greedy no sería válido: fallar
        // claro en vez de devolver texto basura.
        const seqLen = dims[1] ?? 0;
        const numClasses = dims[2] ?? 0;
        if (dims.length !== 3 || dims[0] !== 1 || seqLen === 0 || numClasses === 0) {
          throw new Error(
            `Formato de salida OCR inesperado: [${dims.join(', ')}]. Se esperaba [1, seqLen, numClasses].`,
          );
        }
        // numClasses debe ser len(dict) + 1 (blank): 187 para latin v3.
        // Si el .onnx local es de otra versión (p. ej. v5, 504 clases),
        // el dict no corresponde: fallar claro en vez de devolver basura.
        if (numClasses !== dict!.length + 1) {
          throw new Error(
            `El modelo OCR devuelve ${numClasses} clases pero latin_dict.txt tiene ${dict!.length - 1} caracteres (+1 espacio). ` +
              'Usa el .onnx y el dict de la misma versión (latin v3: 187 clases).',
          );
        }
        const text = ctcGreedyDecode(logits, seqLen, numClasses, dict!);
        self.postMessage({ id, ok: true, text });
      } finally {
        inputTensor.dispose();
        if (outputs) {
          for (const v of Object.values(outputs)) {
            (v as ort.Tensor).dispose?.();
          }
        }
      }
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Error en inferencia OCR',
    });
  }
};
