# Chaucha

Aplicación personal de finanzas: gastos, ingresos, deudas entre personas, transacciones recurrentes, compras en cuotas, ahorros y presupuestos mensuales por categoría. Funciona sin cuenta y sin conexión, y sincroniza entre dispositivos si el usuario se registra.

- **Web:** [chaucha.vercel.app](https://chaucha.vercel.app)
- **Android:** [chaucha.vercel.app/descargar](https://chaucha.vercel.app/descargar)

## Qué hace

Los trece requisitos están implementados. Sus criterios de aceptación, y lo que falta por probar a mano de cada uno, están en [`FEATURES.md`](FEATURES.md).

| | Requisito |
|---|---|
| RF1 | Crear cuenta o usar la aplicación sin una |
| RF2 | Cuentas bancarias, tarjetas de crédito y sus facturaciones |
| RF3 | Categorías y presupuestos mensuales |
| RF4 | Transacciones, con su desglose |
| RF5 | Traspasos entre cuentas |
| RF6 | Movimientos contra presupuesto |
| RF7 | Pagos recurrentes |
| RF8 | Personas, y conexión con las que también usan la aplicación |
| RF9 | Deudas, a favor y en contra |
| RF10 | Ahorros |
| RF11 | Múltiples monedas |
| RF12 | Sincronización entre dispositivos |
| RF13 | Compras en cuotas |

## Documentación

Son la fuente de verdad del proyecto. Léelos antes de implementar una funcionalidad o tocar el esquema.

| Archivo | Contiene |
|---|---|
| [`FEATURES.md`](FEATURES.md) | Los requisitos funcionales, con sus criterios de aceptación y su verificación |
| [`MODEL.md`](MODEL.md) | El modelo de datos: entidades, reglas de borrado, fórmulas de presupuesto, sincronización y las decisiones de diseño con su porqué |
| [`CLAUDE.md`](CLAUDE.md) | Las convenciones de código y de pruebas, y cómo está organizado el código |

## Stack

- **Frontend:** React 19 + TypeScript + Vite
- **Estilos:** Tailwind CSS v4, vía `@tailwindcss/vite` (sin `tailwind.config`)
- **Estado:** Zustand
- **Formularios:** React Hook Form + Zod
- **Router:** React Router v7
- **Fechas:** date-fns
- **Datos locales:** Dexie sobre IndexedDB
- **Nube y cuentas:** Supabase (Postgres con RLS)
- **Android:** Capacitor 8, con notificaciones push por Firebase Cloud Messaging

La aplicación trabaja siempre contra la réplica de IndexedDB, y sincroniza después con Supabase. La sincronización es propia y no un motor de terceros: los datos de un usuario caben enteros en el dispositivo, y las reglas para resolver conflictos son del dominio (ver `MODEL.md`).

Sin implementar: instalarla como PWA, y una versión de escritorio con Tauri, solo si aparece una necesidad nativa concreta.

## Setup local

1. Clonar el repo e instalar dependencias:

```bash
npm install
```

2. Opcional: copiar `.env.example` a `.env` y completar con las credenciales de Supabase. Sin ellas la aplicación funciona en modo local, sin cuentas.

3. Correr en modo desarrollo:

```bash
npm run dev
```

## Comandos

```bash
npm run dev           # servidor de desarrollo
npm run build         # tsc -b && vite build
npm run lint          # eslint
npm run lint:fix      # eslint --fix
npm run test          # vitest: unitarios, persistencia e integración
npm run test:watch    # vitest en modo watch, mientras desarrollas
npm run test:coverage # cobertura, para mirar qué quedó sin cubrir
npm run test:e2e      # playwright: el modo local, en un navegador real
npm run test:e2e:cloud # playwright: dos dispositivos contra el stack local (necesita `supabase start`)
npm run format        # prettier --write .
npm run check         # tipos + lint + formato + tests
npm run audit         # falla con una vulnerabilidad alta o crítica en las dependencias
npm run preview       # preview del build
npm run android:sync  # build de la web y copia al proyecto de Android
```

El estilo lo define Prettier (4 espacios, comillas dobles, punto y coma) y las reglas de corrección, seguridad y documentación las define ESLint con tipos. `npm run check` es lo que tiene que pasar antes de dar por terminado un cambio; las convenciones están en [`CLAUDE.md`](CLAUDE.md).

## Testing

De la más rápida a la más lenta:

| Capa | Herramienta | Qué cubre |
|---|---|---|
| Unitaria | Vitest | Las reglas y los cálculos de `src/lib`: montos, fechas, presupuestos, facturaciones, cuotas y ahorros |
| Persistencia | Vitest + `fake-indexeddb` | Esquema y versiones de Dexie, repositorios, borrado y purgado |
| Integración | Vitest + Testing Library | Los stores contra la réplica real, la sincronización y las pantallas |
| End-to-end local | Playwright | Cada requisito sin cuenta, en Chromium |
| Base de datos | pgTAP | Las políticas RLS, los triggers y lo que se comparte entre usuarios |
| End-to-end con la nube | Playwright | Dos dispositivos, y dos usuarios conectados, contra un Supabase real |

Los tests viven junto al código que cubren (`src/**/*.test.ts`), los end-to-end en [`e2e/`](e2e) y [`e2e/cloud/`](e2e/cloud), y los de la base en [`supabase/tests/`](supabase/tests).

Las tres primeras capas están dentro de `npm run check`. Las demás se corren aparte:

- `npm run test:e2e` levanta Vite en modo `test`, que lee [`.env.test`](.env.test), sin credenciales, para no depender del `.env` de nadie.
- `supabase test db` y `npm run test:e2e:cloud` necesitan Docker y `supabase start`.

Todas corren en CI en cada pull request ([`ci.yml`](.github/workflows/ci.yml)), y `master` solo acepta un pull request que las pase.

## Vulnerabilidades en las dependencias

`npm run audit` falla si alguna dependencia, también las de desarrollo, tiene una vulnerabilidad conocida alta o crítica (decisión 170). Corre en tres lugares, porque ninguno espera a los otros:

- en el CI de cada pull request;
- en el build de Vercel (`buildCommand` de [`vercel.json`](vercel.json)): si falla, no se publica y el sitio sigue en la versión anterior;
- en el workflow del APK, antes de compilar.

Se arregla con `npm audit fix`, o subiendo el paquete que trae la dependencia. Un aviso puede aparecer sin que nadie toque el código, y detiene el siguiente despliegue hasta resolverlo.

Las cabeceras de seguridad del sitio también están en `vercel.json`. La `Content-Security-Policy` lleva el hash del script en línea de `index.html`: si se edita, `src/csp.test.ts` falla y muestra el nuevo. Un servicio externo nuevo se agrega a `connect-src`.

## App de Android

La app es el mismo build de la web empaquetado con Capacitor en un APK (decisión 153). Para el resto del sistema es un dispositivo más, con su réplica y su sesión.

### Desde GitHub

Cada merge a `master` que cambia lo que va dentro del APK (`src/`, `public/`, `assets/`, `android/`, `index.html`, las dependencias o la configuración de Vite y Capacitor) lo compila el workflow [`android.yml`](.github/workflows/android.yml), y lo deja como un release `android-<versión>` con el APK `chaucha.apk`. Se descarga desde [chaucha.vercel.app/descargar](https://chaucha.vercel.app/descargar), sin cuenta de GitHub: la página enlaza siempre al del último release. Un pull request que toca lo nativo (`android/`, las dependencias, Capacitor o el workflow) también lo compila, sin publicarlo. También se puede lanzar a mano desde *Actions → APK de Android → Run workflow*.

El workflow usa:

| En GitHub | Qué es |
|---|---|
| Variable `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | El proyecto de Supabase, como en `.env` (son públicas: van en la web) |
| Secreto `GOOGLE_SERVICES_JSON` | `android/app/google-services.json` en base64 |
| Secreto `ANDROID_KEYSTORE` | La clave de firma de la app (`chaucha.keystore`) en base64 |
| Secreto `ANDROID_KEYSTORE_PASSWORD` | Su contraseña |

Si la clave o la config de Firebase cambian, se cargan de nuevo con `base64 -w0 <archivo> | gh secret set <NOMBRE>`.

### Compilar e instalar

Hace falta un JDK 21 (por ejemplo `winget install EclipseAdoptium.Temurin.21.JDK`) y el SDK de Android (basta con el de Android Studio). Si `java` no está en el `PATH`, se apunta `JAVA_HOME` al JDK.

```bash
npm run android:sync                  # build de la web y copia a android/
cd android && ./gradlew assembleDebug # deja el APK en android/app/build/outputs/apk/debug/app-debug.apk
```

`android/local.properties` dice dónde está el SDK (`sdk.dir=C:/Users/<usuario>/AppData/Local/Android/Sdk`, con barras normales). No se versiona.

El APK se instala copiándolo al teléfono y abriéndolo (hay que permitir instalar apps de fuentes desconocidas), o con `adb install -r` con el teléfono conectado por USB y la depuración activada. Este APK es para probar: va firmado con la clave de debug de este equipo, así que Android no lo instala encima del publicado, ni al revés. Conviene usarlo en un emulador.

- **Firma:** el APK publicado va firmado con la clave propia de la app (decisión 171), que existe solo en los secretos del workflow y en el respaldo de quien la administra, nunca en el repo. Android acepta un APK encima de otro solo si los firma la misma clave: si se pierde, hay que desinstalar la app para instalar otra, y con ella se pierde lo que no haya subido a la nube. Los secretos de GitHub no se pueden volver a leer, así que el respaldo es la única copia recuperable. Para firmar uno en un equipo, `ANDROID_KEYSTORE_FILE` y `ANDROID_KEYSTORE_PASSWORD` en el entorno y `./gradlew assembleRelease`.
- **Enlaces de la app (App Links):** un enlace de invitación (`https://chaucha.vercel.app/conectar#…`) se abre en la app si está instalada (decisión 159). Android lo verifica contra `public/.well-known/assetlinks.json`, que lleva la huella SHA-256 de la clave (`keytool -list -v -keystore chaucha.keystore`), y el workflow falla si el APK no va firmado con una de las que están ahí. La segunda huella es la de la clave de debug con que se firmaron los APK hasta el 1.347; se quita cuando nadie los use.
- **Versión:** sale de git (`android/app/build.gradle`). `versionCode` es la cantidad de commits y `versionName` lleva el commit, por ejemplo `1.290 (cd219dc)`. En el teléfono se ve en los Ajustes de la app, y con el commit en *Ajustes → Apps → Chaucha* de Android. Un APK de un commit más nuevo siempre se instala encima. Uno más viejo no, porque Android no deja bajar de versión.

### Obligar a actualizar

`app_versions` guarda en Supabase la versión mínima que todavía funciona (decisión 172). Una app por debajo no deja seguir y ofrece descargar la nueva. Se sube a mano, en el SQL Editor, cuando un cambio no puede convivir con las versiones viejas y **después** de que su APK esté publicado:

```sql
update public.app_versions set minimum_build = 360 where platform = 'android'; -- la 1.360
```

Sin conexión la app no se bloquea, y tampoco si no hay publicado nada más nuevo que instalar. Los APK hasta el 1.349 no traen el bloqueo.

### Cuándo hace falta un APK nuevo

El contenido va dentro del APK, así que **todo cambio en `src/`, `index.html` o `public/` llega al teléfono solo con un APK nuevo**. La web se actualiza sola con cada deploy de Vercel; el teléfono no.

No hace falta un APK nuevo para:

- **una migración**, una política RLS o un cambio en una Edge Function: corren en la nube;
- **un texto de notificación push**: lo redacta la base (`0029_push.sql`).

El workflow compila solo lo que llega a `master`. Uno compilado a mano sale de lo que haya en el equipo: para el teléfono, desde `master` actualizado.

**El teléfono va a quedar atrás de la web.** Una migración tiene que aceptar lo que sube un dispositivo con la versión anterior, como ya se hace con las columnas nuevas, que un trigger conserva cuando llegan sin ellas (por ejemplo `Account.countsInSurplus`). Con la app, ese dispositivo viejo existe casi siempre.

### Cambios que tocan lo nativo

- **Un plugin de Capacitor nuevo** se instala con npm y entra al proyecto Android con `npm run android:sync`.
- **Íconos y splash** salen de `assets/` con `npx @capacitor/assets generate --android`. El ícono de las notificaciones es aparte, `android/app/src/main/res/drawable/ic_stat_chaucha.xml`, en un solo color.
- **`android/`** se versiona; lo generado (`app/src/main/assets/public`, `build/`) y `google-services.json` no.

### Notificaciones push

Avisan en el teléfono lo mismo que muestra `/avisos` (decisión 152). El camino es: un trigger redacta el mensaje en `push_messages` → `pg_net` llama a la Edge Function `push` → la función lo manda por Firebase Cloud Messaging a los teléfonos de `push_tokens`.

El APK solo se registra para recibirlas si se compiló con `android/app/google-services.json` (`VITE_FCM_CONFIGURED` en `vite.config.ts`). Sin él, el plugin cierra la app al iniciar sesión.

Configuración, ya hecha en producción el 2026-11-05; se repite solo con un proyecto nuevo:

1. En la [consola de Firebase](https://console.firebase.google.com), crear un proyecto y agregarle una app de Android con el paquete `app.chaucha`. Descargar `google-services.json` a `android/app/`.
2. En *Configuración del proyecto → Cuentas de servicio*, generar una clave privada (un JSON). Es una credencial: va fuera del repo.
3. Aplicar las migraciones: `npx supabase db push --remote --yes`.
4. En el dashboard de Supabase, *Edge Functions → Secrets*, agregar `PUSH_SECRET` (un valor aleatorio, por ejemplo de `[guid]::NewGuid().ToString("N")`) y `FCM_SERVICE_ACCOUNT` (el JSON completo, pegado tal cual; por la terminal se rompen las comillas).
5. Desplegar la función: `npx supabase functions deploy push --project-ref <proyecto> --no-verify-jwt`. Se vuelve a desplegar solo si cambia `supabase/functions/push/`.
6. En el SQL Editor, decirle a la base dónde está la función:

    ```sql
    select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/push', 'push_url');
    select vault.create_secret('<el mismo PUSH_SECRET>', 'push_secret');
    ```

7. Compilar el APK de nuevo, ya con `google-services.json`.

Sin el Vault configurado, como en el stack local, la base escribe los mensajes en `push_messages` y no envía nada.

Si una notificación no llega, se revisa en este orden: `select * from push_messages order by id desc limit 5` (se redactó), `select status_code, content from net._http_response order by id desc limit 5` (la función respondió: un 401 es un secreto distinto entre el Vault y la función; `"sent":0` es que el teléfono no está en `push_tokens`), y los logs de la función `push` en el dashboard (lo que respondió FCM).

## Variables de entorno

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
# Opcional: el sitio al que apuntan los enlaces hechos desde la app de Android
VITE_PUBLIC_URL=https://chaucha.vercel.app
```

Obtén estos valores desde el dashboard de tu proyecto en [supabase.com](https://supabase.com).
