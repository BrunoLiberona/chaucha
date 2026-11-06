# Chaucha

Aplicación personal de finanzas: gastos, ingresos, deudas entre personas, transacciones recurrentes, ahorros y presupuestos mensuales por categoría. Funciona local sin cuenta y sincroniza con la nube si el usuario se registra.

## Estado

El proyecto está en scaffold: `App.tsx` tiene una única ruta placeholder al dashboard y todavía no hay componentes ni lógica de negocio. El diseño, en cambio, está cerrado y documentado.

> `src/types/index.ts` contiene un modelo de datos del scaffold inicial que **contradice a `MODEL.md`**. Está obsoleto y hay que reemplazarlo al implementar el modelo real.

## Documentación

Estos archivos son la fuente de verdad. Léelos antes de implementar cualquier funcionalidad o tocar el esquema.

| Archivo | Contiene |
|---|---|
| [`FEATURES.md`](FEATURES.md) | Los 12 requisitos funcionales con sus criterios de aceptación, ordenados por orden de desarrollo |
| [`MODEL.md`](MODEL.md) | El modelo de datos completo: entidades, reglas de borrado, fórmulas de presupuesto, sincronización y las decisiones de diseño |
| `UML-initial.png` | Punto de partida histórico. No refleja el estado actual, se conserva como referencia |

## Stack

### En el repo

- **Frontend:** React 19 + TypeScript + Vite
- **Estilos:** Tailwind CSS v4, vía `@tailwindcss/vite` (sin `tailwind.config`)
- **Estado:** Zustand
- **Formularios:** React Hook Form + Zod
- **Router:** React Router v7
- **Fechas:** date-fns
- **Backend / Auth / Realtime:** Supabase (Postgres)
- **Android:** Capacitor 8, con notificaciones push por Firebase Cloud Messaging

### Planificado

- **Local-first:** réplica en IndexedDB y sincronización propia contra Supabase (RF12). No se usa un motor de sync de terceros: el volumen de datos de un usuario cabe entero en el cliente, y las reglas de resolución de conflictos son específicas del dominio (ver `MODEL.md`).
- **Instalable:** PWA, para no depender de las tiendas de aplicaciones.
- **Desktop (Tauri):** solo si aparece una necesidad nativa concreta. No es requisito de ningún RF.

## Requisitos funcionales

Ordenados por orden de desarrollo. Los criterios de aceptación de cada uno están en [`FEATURES.md`](FEATURES.md).

- [ ] RF1 — Crear cuenta / identificarse
- [ ] RF2 — Gestionar cuentas bancarias
- [ ] RF3 — Gestionar tipos de transacción
- [ ] RF4 — Gestionar transacciones
- [ ] RF5 — Registrar traspasos entre cuentas
- [ ] RF6 — Visualizar movimientos vs. presupuesto
- [ ] RF7 — Gestionar transacciones recurrentes
- [ ] RF8 — Gestionar personas
- [ ] RF9 — Gestionar deudas
- [ ] RF10 — Gestionar ahorros
- [ ] RF11 — Gestionar múltiples monedas
- [ ] RF12 — Sincronizar datos entre dispositivos

RF6 es el primer punto en que la aplicación es útil: RF1 a RF5 construyen la base para llegar ahí.

## Setup local

1. Clonar el repo e instalar dependencias:

```bash
npm install
```

2. Copiar `.env.example` a `.env` y completar con las credenciales de Supabase.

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
npm run test:e2e      # playwright: RF1 en un navegador real
npm run format        # prettier --write .
npm run check         # tipos + lint + formato + tests
npm run preview       # preview del build
npm run android:sync  # build de la web y copia al proyecto de Android
```

El estilo lo define Prettier (4 espacios, comillas dobles, punto y coma) y las reglas de corrección, seguridad y documentación las define ESLint con tipos. `npm run check` es lo que tiene que pasar antes de dar por terminado un cambio; las convenciones están en [`CLAUDE.md`](CLAUDE.md).

## Testing

Cinco capas, de la más rápida a la más lenta:

| Capa | Herramienta | Qué cubre |
|---|---|---|
| Unitaria | Vitest | Esquemas Zod, generación de ids y marcas de tiempo, detección de moneda y zona horaria |
| Persistencia | Vitest + `fake-indexeddb` | Esquema y versiones de Dexie, repositorios, borrado lógico |
| Integración | Vitest + Testing Library | El store de sesión contra la réplica real, los formularios y los guards de ruta |
| End-to-end | Playwright | RF1 en Chromium: onboarding, persistencia tras recargar, guards y modo sin conexión |
| Base de datos | pgTAP (`supabase test db`) | Políticas RLS: que una cuenta no pueda ver ni tocar las filas de otra |

Los tests viven junto al código que cubren (`src/**/*.test.ts`), el end-to-end en [`e2e/`](e2e) y el de RLS en [`supabase/tests/`](supabase/tests).

Las tres primeras capas están dentro de `npm run check`. Las otras dos se corren aparte porque son lentas y necesitan algo instalado: Playwright levanta el servidor de Vite en modo `test` (lee [`.env.test`](.env.test), sin credenciales, para que el camino local no dependa del `.env` de nadie) y `supabase test db` necesita Docker. Ambas corren en CI en cada push y pull request, junto con `npm run check` ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## App de Android

La app es el mismo build de la web empaquetado con Capacitor (decisión 153). Hace falta un JDK 21 y el SDK de Android (basta con el de Android Studio).

```bash
npm run android:sync                  # build de la web y copia a android/
cd android && ./gradlew assembleDebug # deja el APK en android/app/build/outputs/apk/debug/app-debug.apk
```

El APK se instala en el teléfono copiándolo y abriéndolo (hay que permitir instalar apps de fuentes desconocidas), o con `adb install -r`. Va firmado con la clave de debug de este equipo (`~/.android/debug.keystore`): un APK nuevo se instala encima del anterior solo si lo firma la misma clave, así que esa clave no se borra.

### Notificaciones push

Avisan en el teléfono lo mismo que muestra `/avisos` (decisión 152). Para activarlas:

1. En la [consola de Firebase](https://console.firebase.google.com), crear un proyecto y agregarle una app de Android con el paquete `app.chaucha`. Descargar `google-services.json` a `android/app/` (está en `.gitignore`).
2. En *Configuración del proyecto → Cuentas de servicio*, generar una clave privada (un JSON).
3. Desplegar la función y sus secretos, con un secreto aleatorio cualquiera:

    ```bash
    npx supabase secrets set --remote PUSH_SECRET=<secreto> FCM_SERVICE_ACCOUNT="$(cat clave.json)"
    npx supabase functions deploy push --remote --no-verify-jwt
    ```

4. En el SQL Editor de Supabase, decirle a la base dónde está la función:

    ```sql
    select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/push', 'push_url');
    select vault.create_secret('<secreto>', 'push_secret');
    ```

5. Compilar el APK de nuevo, ya con `google-services.json`.

Sin el Vault configurado, la base escribe los mensajes en `push_messages` y no envía nada.

## Variables de entorno

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
# Opcional: el sitio al que apuntan los enlaces hechos desde la app de Android
VITE_PUBLIC_URL=https://chaucha.vercel.app
```

Obtén estos valores desde el dashboard de tu proyecto en [supabase.com](https://supabase.com).
