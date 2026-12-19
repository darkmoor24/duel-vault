# Licencia offline (Ed25519) — guía de emisión y activación

Ítem 11 del plan v3. La app valida licencias **100% offline**: trae incrustada
una clave pública Ed25519 y comprueba la firma de cada llave. Firmar licencias
exige la llave privada, que vive **solo en tu máquina**, fuera del repo.

## Decisión: sin panel de admin en la PWA

**No se hace panel de administración dentro de la app.** Razones:

- Para firmar desde la PWA, la llave privada tendría que estar en el bundle
  (o pegarse en un input que cualquier usuario puede abrir). Quien extraiga
  la privada puede emitir licencias Pro ilimitadas para siempre: es el único
  secreto del sistema y no puede viajar con la app.
- Un panel "oculto" no es seguridad: el código de una PWA es público.
- Lo que un panel gestionaría (emitir, listar, revocar) no funciona offline:
  sin servidor no hay lista de revocación que la app pueda consultar.

En su lugar, la administración es **tooling local**: dos scripts en `scripts/`
que corren con Node en tu Windows y nunca salen de tu máquina. Si algún día
hay un backend, ahí sí tendría sentido un panel (con la privada en el
servidor, nunca en el cliente).

## Cómo funciona

```text
Tu máquina (privada)                     App del cliente (pública)
─────────────────────                    ─────────────────────────
gen-license-keys.mjs  ── pública ──►     DEFAULT_LICENSE_PUBLIC_KEY_SPKI
  (una sola vez)                         (src/core/licensing.ts)

sign-license.mjs ──► DV1.<payload>.<firma> ──► Ajustes > Licencia > Activar
                     payload: { id, tier: "pro", issuedAt, label? }
```

- Formato: `DV1.` + payload JSON en base64url + `.` + firma Ed25519 en
  base64url. La firma cubre `DV1.<payload>`: cambiar un carácter invalida la
  llave.
- La activación se guarda en IndexedDB; no se hace ninguna petición de red.
- El payload **no tiene expiración ni revocación**: una llave válida vale para
  siempre, en cualquier dispositivo, y se puede copiar. Es el límite conocido
  de validar offline sin servidor (ver "Rotación y revocación").

## Paso 1 — Generar tu par de llaves (una sola vez)

> La clave pública que trae hoy `src/core/licensing.ts` es de desarrollo.
> Antes de vender, genera tu par propio y reemplázala; si no, ninguna
> licencia que firmes validará en la app publicada.

En PowerShell, desde la raíz del repo:

```powershell
cd C:\Users\darkm\OneDrive\Escritorio\yugioh-lp-counter
node scripts\gen-license-keys.mjs --out C:\Users\darkm\duel-vault-keys\license-keypair.private.json
```

- `--out` fuera del repo es lo recomendado. Sin `--out` escribe en
  `keys\license-keypair.private.json` (esa carpeta está en `.gitignore`),
  pero sigue estando dentro de la carpeta del proyecto.
- El script **no sobrescribe** un archivo existente (salvo `--force`): si ya
  generaste tu par, no lo regeneres, o las licencias ya emitidas dejarán de
  validar cuando cambies la pública en la app.
- Imprime la clave **pública**. Pégala en `src/core/licensing.ts`:

  ```ts
  export const DEFAULT_LICENSE_PUBLIC_KEY_SPKI = '<la clave pública impresa>';
  ```

- Respalda el archivo de llaves en un segundo lugar seguro (p. ej. un gestor
  de contraseñas o una USB guardada). Si lo pierdes, no podrás firmar
  licencias nuevas que la app acepte; tendrías que publicar una versión con
  una clave pública nueva y reemitir todas las licencias.
- Nunca subas el archivo a git, ni lo compartas, ni lo pegues en chats o
  issues. En Windows, los permisos `0600` no aplican igual que en Linux:
  protege la carpeta con tu cuenta de usuario y no la sincronices a la nube
  sin cifrar (ojo con OneDrive: fuera de la carpeta del repo no basta si la
  carpeta se sincroniza).

## Paso 2 — Firmar una licencia para un cliente

```powershell
node scripts\sign-license.mjs --key C:\Users\darkm\duel-vault-keys\license-keypair.private.json --label "Nombre del cliente"
```

- Imprime **solo la llave** `DV1....` por stdout (los avisos van a stderr),
  lista para copiar y entregar al cliente por el canal que uses para cobrar.
- `--label` es opcional y queda dentro del payload firmado (máx. 120
  caracteres). Sirve para saber a quién emitiste cada llave; no pongas datos
  sensibles: el payload es legible por cualquiera que tenga la llave.
- Sin `--key` busca `keys\license-keypair.private.json` en el repo, y la
  etiqueta también se acepta posicional (`node scripts\sign-license.mjs Cliente X`),
  como antes.
- Antes de imprimir, el script auto-verifica la firma contra la clave
  pública del archivo; si el par está mezclado o corrupto, falla sin emitir.
- También compara la clave pública del par (derivada de la privada) con
  `DEFAULT_LICENSE_PUBLIC_KEY_SPKI` en `src/core/licensing.ts`: si no
  coinciden, **falla sin emitir**, porque esa licencia no validaría en la app
  publicada. Esto atrapa el error típico de firmar con un par nuevo sin haber
  pegado/publicado su pública. `--allow-mismatch` emite de todos modos, solo
  para preparar una rotación antes de publicar la pública nueva (esas
  licencias no validan en la app actual).
- Cada licencia lleva un `id` único (UUID). Lleva tu propio registro de
  `id`/label/cliente/fecha fuera del repo si quieres trazabilidad; la app no
  lo reporta a ningún servidor.

## Paso 3 — Activar en la app (lo hace el cliente)

1. Abrir la app → **Ajustes** → sección **Licencia** (en "Respaldo y Licencia").
2. Pegar la llave completa `DV1....` y tocar **Activar**.
3. Debe decir "Licencia activada correctamente" y el estado pasa a
   **Activa (Pro)**. Funciona sin conexión.
4. Con una licencia ya activa, la misma sección permite **reemplazarla**
   pegando otra llave o **desactivarla**; no hace falta borrar datos del sitio.

Si dice "Ingresa una llave válida", la llave está alterada/incompleta o fue
firmada con un par distinto al de la clave pública publicada.

## Prueba completa antes de vender

1. Genera el par (paso 1) y pega la pública en `licensing.ts`.
2. `npm run test` y `npm run build` en verde, despliega.
3. Firma una licencia de prueba con `--label "Prueba"`.
4. Actívala en la app desplegada (idealmente en un teléfono, sin red).
5. Altera un carácter de la llave y confirma que la app la rechaza.

Los tests automatizados (`tests/licensing.test.ts`) cubren este flujo con
llaves efímeras generadas en memoria/tmp: llave válida acepta, payload o
firma alterados rechazan, otro par rechaza, payloads malformados rechazan, y
los scripts generan/firman sin sobrescribir ni imprimir la privada.

## Rotación y revocación (límites offline)

- **Revocar una llave concreta: no se puede.** Sin servidor, la app no tiene
  cómo saber que una llave fue revocada, y el formato DV1 no trae expiración.
  Una llave filtrada vale para siempre en las versiones ya publicadas.
- **Rotar el par** (p. ej. si la privada se filtra): genera un par nuevo con
  `--out` a otra ruta, pega la pública nueva en `licensing.ts` y publica una
  versión nueva. Desde esa versión, solo validan licencias del par nuevo:
  hay que **reemitir** la licencia a cada cliente legítimo. Las versiones
  viejas de la app seguirán aceptando las llaves viejas (no se puede evitar
  offline).
- La app **re-verifica la licencia guardada contra la pública actual** cada
  vez que la lee: tras una rotación, la llave vieja deja de contar como activa
  (no se borra sola). Ajustes muestra el aviso y deja pegar la llave reemitida
  para reemplazarla, o desactivarla. Intentar reemplazar con una llave
  inválida conserva la anterior.
- **Perder la privada** equivale a una rotación forzada: sin ella no se
  firman licencias nuevas para la pública publicada. Por eso el respaldo del
  paso 1 no es opcional.

Si en el futuro se necesita expiración o revocación real, hace falta un
backend de validación (o, como mínimo, un formato DV2 con `expiresAt`
firmado); eso es un cambio de formato y queda fuera de este ítem.
