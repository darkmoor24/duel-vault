# Yu-Gi-Oh! LP Counter · PWA Cara a Cara

Aplicación web instalable (PWA) de contador de Puntos de Vida (LP) para duelos de Yu-Gi-Oh!, diseñada para jugar en mesa cara a cara.

## Características
- **Pantalla dividida (Cara a Cara):** Mitad superior rotada 180° para tu oponente, mitad inferior para ti.
- **Responsive total:** Adaptación vertical y horizontal (`landscape`) para celulares y tablets.
- **Entrada limpia:** Al tocar cualquier contador se abre el panel con teclado numérico nativo del celular.
- **Botones con íconos:** Espada (⚔️) para daño y cruz (✚) para salud/buff.
- **Color de barras personalizable:** Selector con 12 colores clásicos y rueda de color libre por jugador.
- **Efectos de sonido:**
  - **Daño (⚔️):** Reproduce tu audio personalizado en `assets/sfx.mp3` (o el sonido sintetizado de daño si aún no colocas el archivo).
  - **Salud (✚):** Reproduce el efecto clásico ascendente y brillante de recuperación de LP de Yu-Gi-Oh! (Web Audio API).
- **Instalable y Offline:** Funciona 100% sin internet una vez cargada gracias a su Service Worker.
- **Reinicio rápido:** Botón central para reiniciar a 8000 LP con confirmación.

---

## Cómo usarla

### Opción 1: Probar en tu PC o en tu celular por Wi-Fi (Sin instalar nada)
1. Haz doble clic en el archivo `iniciar_servidor.bat`.
2. Se abrirá automáticamente en tu navegador (`http://localhost:8080`).
3. La ventana te mostrará también una dirección IP (por ejemplo `http://192.168.1.XX:8080/`).
4. Abre esa misma dirección en el navegador Chrome de tu teléfono conectado al mismo Wi-Fi.
5. En el menú de Chrome de tu teléfono, selecciona **"Agregar a la pantalla principal"** o **"Instalar aplicación"** para tenerla como app nativa.

### Opción 2: Publicar gratis en Internet para ti y tus amigos
Para que tus amigos puedan abrirla desde cualquier lugar mediante un link:
1. **Netlify Drop (Sin cuenta ni comandos):**
   - Entra en tu navegador a [app.netlify.com/drop](https://app.netlify.com/drop).
   - Arrastra la carpeta `yugioh-lp-counter` completa a la ventana.
   - En segundos obtendrás un enlace público (`https://tu-duelo.netlify.app`) listo para compartir por WhatsApp.
2. **GitHub Pages:**
   - Sube esta carpeta a un repositorio de GitHub y activa GitHub Pages en `Settings -> Pages`.

---

## Cómo poner tu audio personalizado
1. Consigue tu archivo de audio en formato `.mp3`.
2. Renómbralo como `sfx.mp3`.
3. Cópialo dentro de la carpeta `assets/` (es decir: `assets/sfx.mp3`).
4. ¡Listo! La próxima vez que apliques daño o buff se reproducirá tu audio en broma.

---

## Modificaciones y Compilación de Estilos
El proyecto incluye el binario standalone de Tailwind CSS en `vendor/tailwindcss.exe`. Si modificas clases en `index.html` o `app.js`, puedes regenerar `style.css` ejecutando:
```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```
*(No requiere Node.js ni npm).*
