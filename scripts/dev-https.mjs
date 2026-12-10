// Dev server expuesto por HTTPS con ngrok, para probar en el celular sin
// subir nada a hosting (la cámara exige contexto seguro: HTTPS o localhost).
//
// Uso:
//   npm run dev:https
//
// Requisitos (una sola vez, en tu PC):
//   1. Instalar ngrok:  winget install Ngrok.Ngrok
//      (o descargarlo de https://ngrok.com/download)
//   2. Cuenta gratis y guardar el token:
//        ngrok config add-authtoken <tu-token>
//      El token está en https://dashboard.ngrok.com/get-started/your-authtoken
//
// Al arrancar, ngrok muestra en la terminal la URL https
// (https://xxxx.ngrok-free.app): ábrela en el celular. `dev` sigue
// existiendo tal cual por si ngrok no está configurado; este script solo
// es el atajo con túnel.
//
// Nota: no sube nada a hosting; el túnel apunta a tu localhost y muere
// cuando cierras el script (Ctrl+C).
import { spawn, spawnSync } from 'node:child_process';

// Solo dígitos: PORT se interpola en un comando de shell.
const PORT = /^\d+$/.test(process.env.PORT ?? '') ? process.env.PORT : '5173';

// Igual que `predev` de `npm run dev`: copia el WASM de onnxruntime-web a
// public/ml/ antes de arrancar Vite (este script no pasa por el hook
// predev porque lanza vite directamente).
const setup = spawnSync('node', ['scripts/copy-ml-assets.mjs'], {
  stdio: 'inherit',
  shell: true,
});
if (setup.status !== 0) {
  console.error('No se pudo preparar el WASM ML (setup:ml).');
  process.exit(setup.status ?? 1);
}

const vite = spawn(`npx vite --host --port ${PORT}`, {
  stdio: 'inherit',
  shell: true,
});
const tunnel = spawn(`ngrok http ${PORT}`, {
  stdio: 'inherit',
  shell: true,
});

console.log(
  'Si ngrok se queja del authtoken, crea tu cuenta gratis y corre\n' +
    '  ngrok config add-authtoken <tu-token>\n' +
    'La URL https aparece en la salida de ngrok (https://xxxx.ngrok-free.app).',
);

let shuttingDown = false;
const shutdown = (code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  vite.kill();
  tunnel.kill();
  process.exit(code);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
vite.on('exit', (code) => {
  if (!shuttingDown) {
    console.log('El dev server terminó; cerrando el túnel.');
    shutdown(code ?? 0);
  }
});
tunnel.on('exit', (code) => {
  if (!shuttingDown) {
    if (code === 127) {
      console.error(
        'ngrok no está instalado o no está en el PATH.\n' +
          'Instálalo con:  winget install Ngrok.Ngrok\n' +
          'Y guarda tu token con:  ngrok config add-authtoken <tu-token>',
      );
    } else {
      console.log('ngrok terminó; cerrando el dev server.');
    }
    shutdown(code ?? 0);
  }
});
