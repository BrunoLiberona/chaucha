# CLAUDE.md

Contexto del proyecto para Claude Code.

## Reglas de Git

- **No agregar `Co-Authored-By: Claude` ni ninguna atribución de coautoría en los commits.** Los commits van solo a nombre del autor humano.
- Mensajes de commit en inglés, formato convencional (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`).
- Rama principal: `master`.

## Qué es esto

Aplicación personal de finanzas: gastos, ingresos, deudas entre personas, transacciones recurrentes, ahorros y presupuestos mensuales por categoría. Funciona local sin cuenta y sincroniza con la nube si el usuario se registra.

## Stack

- **Frontend:** React 19 + TypeScript + Vite
- **Estilos:** Tailwind CSS v4 (vía `@tailwindcss/vite`, sin `tailwind.config`)
- **Estado:** Zustand
- **Formularios:** React Hook Form + Zod
- **Backend / Auth / Realtime:** Supabase (Postgres)
- **Router:** React Router v7
- **Fechas:** date-fns

- **Android:** Capacitor 8, que empaqueta el mismo build en un APK (decisión 153), con notificaciones push por Firebase Cloud Messaging (decisión 152)

Desktop (Tauri) está planificado, no implementado.

## Comandos

```bash
npm run dev           # servidor de desarrollo
npm run build         # tsc -b && vite build
npm run lint          # eslint
npm run lint:fix      # eslint --fix
npm run test          # vitest (unitarios, persistencia, integración)
npm run test:watch    # vitest en watch
npm run test:coverage # cobertura
npm run test:e2e      # playwright, navegador real (necesita el servidor de Vite, lo levanta solo)
npm run test:e2e:cloud # playwright, dos dispositivos contra el stack local (necesita `supabase start`)
npm run format        # prettier --write .
npm run check         # tipos + lint + formato + tests; esto es lo que tiene que pasar
npm run audit         # falla con una vulnerabilidad alta o crítica; detiene el CI, el build de Vercel y el APK (decisión 170)
npm run preview       # preview del build
npm run android:sync  # build y copia al proyecto de Android; el APK sale de `cd android && ./gradlew assembleDebug`
# cada merge a master que toca lo empaquetado publica el APK como release (.github/workflows/android.yml)
```

Requiere `.env` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (ver `.env.example`).

## Convenciones de código

**Todos los comentarios y JSDoc en archivos de código van en inglés.** El español queda reservado para los `.md` (`README.md`, `FEATURES.md`, `MODEL.md`, este archivo) y para los textos que ve el usuario en la interfaz. Aplica a `.ts`, `.tsx`, `.js`, `.sql` y archivos de configuración.

**Al terminar cualquier cambio de código hay que correr `npm run check`.** Cubre tipos, ESLint y Prettier de una sola pasada.

Sobre qué corregir de lo que reporte: **solo lo que sea consecuencia del cambio recién hecho.** Si el check alerta de algo preexistente o ajeno al trabajo en curso, se informa y se deja anotado, pero no se arregla sobre la marcha: mezclar un arreglo no relacionado con la funcionalidad en desarrollo ensucia el diff y hace imposible revisar ninguna de las dos cosas.

Formato (lo aplica Prettier, no hay que pensarlo): **4 espacios, comillas dobles, punto y coma obligatorio**, ancho 100, `trailingComma: all`, finales de línea CRLF. Prettier ignora los `*.md` a propósito: reformatearía los criterios de aceptación y rompería la sintaxis `    - [ ] ` descrita más abajo.

Lo que el linter exige:

- **Tipo de retorno explícito en toda función.** Los callbacks en línea quedan exentos, porque anotarlos estorba más de lo que documenta.
- **JSDoc en cada declaración de función**, con descripción. Sin `@param` ni `@returns`: los tipos ya están en la firma y repetirlos solo se desincroniza.
- **Declaraciones de función a nivel de archivo**, nunca `const foo = () => {}`. Dentro de un componente o un callback la arrow está bien.
- Nada de promesas flotantes, ni `!` para silenciar un posible null, ni `==`.
- `TODO`, `FIXME`, `HACK`, `HOTFIX`, `XXX`, `DEBUG`, `WIP` **en cualquier parte** de un comentario se avisan como deuda técnica. Antes miraba solo el comienzo porque los comentarios estaban en español, donde "todo" es una palabra corriente; ahora están en inglés.

Los colores salen de los tokens de `src/index.css` (`canvas`, `surface`, `ink`, `muted`, `primary`, `pending`, `danger` y sus variantes), nunca de la paleta de Tailwind (`slate-900`, `red-600`): el modo oscuro es redefinir esos tokens bajo `data-theme="dark"`, que pone `src/lib/theme.ts` según el equipo o lo elegido en Ajustes (decisión 123), y una clase de la paleta se vería igual en los dos modos.

Un botón siempre hace algo (decisión 144): ir a otra pantalla es `MoreLink`, nunca un botón; crear, editar y eliminar llevan `PlusIcon`, `PencilIcon` y `TrashIcon` de `src/components/ui.tsx`; y crear va en las `actions` del `PageHeader`, no al final de la lista.

Lo que el linter no puede verificar y hay que respetar igual:

- **No sobre-modularizar.** No extraer una función auxiliar que se usa una sola vez, salvo que el padre quede demasiado largo o muy anidado. Tres líneas parecidas son mejores que una abstracción prematura.
- **Sin constantes a nivel de módulo salvo que se compartan.** Se declaran dentro de la función que las usa, en `camelCase`. Solo suben a nivel de módulo, en `SCREAMING_SNAKE_CASE`, cuando más de una función las usa y compartirlas significa algo.
- **Las auxiliares van debajo de quien las llama primero**, no arriba. La lógica se lee en el orden en que ocurre, al revés de la convención de declaración adelantada de C.
- **Comentarios de bloque breves dentro de las funciones.** Cada paso lógico distinto lleva un `// Descripción` justo antes, separado del bloque anterior por una línea en blanco. Sin separadores decorativos (`//===`, `// ---`) ni bloques de comentario multilínea.

## Testing

`npm run check` incluye Vitest. Un cambio de código no está terminado si la suite no pasa.

Dónde va cada cosa:

- **Unitarios y de integración:** junto al código, como `archivo.test.ts`. Vitest solo mira `src/**`.
- **End-to-end:** `e2e/*.spec.ts`, con Playwright. Corre aparte (`npm run test:e2e`) porque es lento.
- **End-to-end contra la nube:** `e2e/cloud/*.spec.ts`, con `playwright.cloud.config.ts`. Necesita el stack local levantado; `SUPABASE_URL` lo mueve a otros puertos. En CI corre después de pgTAP. Una página nueva de esas pruebas pasa por `waitsForTheCloud` (`e2e/cloud/stack.ts`): con cuenta, la app no deja tocar nada mientras trae lo nuevo (decisión 154), y lo escrito en ese rato no entra.
- **Políticas RLS:** `supabase/tests/*.test.sql`, con pgTAP. Necesita Docker y `supabase start`; en CI corre siempre.

Qué se reemplaza por un doble y qué no:

- **IndexedDB no se mockea.** `fake-indexeddb` da una implementación real en memoria, así que los repositorios y Dexie se prueban de verdad. Un mock de la base de datos solo probaría el mock.
- **Supabase sí.** Se mockea el módulo `src/lib/supabase.ts` completo, nunca `@supabase/supabase-js`: lo que hay que probar es la lógica propia, no el SDK del proveedor. Que la fila de Postgres y el cliente sigan de acuerdo lo cubre el test que fija el shape en `sync.test.ts`.
- **El store se prueba entero**, con repositorios y réplica reales. Los caminos de RF1 son justamente la costura entre store, base de datos y nube.
- **Los componentes se prueban contra el store real**, reemplazando solo sus acciones por espías.

Cómo se escriben:

- El nombre del `it` dice **qué garantiza y por qué importa**, no qué función llama. `"mantiene la escritura local si falla la subida"`, no `"prueba savePreferences"`.
- Nada de umbrales de cobertura. Cubrir por porcentaje empuja a testear getters; lo que se cubre son los invariantes de `MODEL.md`.
- Nada de snapshots de markup: se rompen con cada cambio de Tailwind y no prueban nada.
- Las consultas de Testing Library van por rol o por etiqueta, como las ve un usuario. Ojo con `Field`: el `hint` va dentro del `<label>`, así que la etiqueta accesible incluye la pista y hay que buscarla con expresión regular.
- Un test nuevo tiene que **fallar primero** por el motivo correcto. Un test que pasa desde el minuto cero no está probando lo que crees.

## Documentación del diseño

Estos dos archivos son la **fuente de verdad**. Léelos antes de implementar cualquier funcionalidad o tocar el esquema:

| Archivo | Contiene |
|---|---|
| `FEATURES.md` | Los 12 requisitos funcionales con sus criterios de aceptación, **ordenados por orden de desarrollo** y con tabla de dependencias |
| `MODEL.md` | El modelo de datos completo: entidades, enumeraciones, reglas de borrado, fórmulas de presupuesto, sincronización y resolución de conflictos, y las decisiones de diseño con su justificación |
| `UML-initial.png` | Punto de partida histórico. **No refleja el estado actual**, se conserva solo como referencia |

### Convenciones de estos documentos

- Están en español.
- Los criterios usan `    - [ ] ` (4 espacios de indentación, un solo espacio dentro de los corchetes — es la sintaxis válida de GFM).
- Finales de línea CRLF. Mantenerlos al editar.
- Al cerrar una decisión de diseño, agregarla a la tabla de decisiones de `MODEL.md` con su consecuencia, no solo aplicar el cambio.
- Al implementar un RF, marcar sus criterios cumplidos con `[x]` y agregarle un bloque `- Verificación:` después de los criterios, con la misma sintaxis de casillas. Va una casilla por camino probado, con la fecha, y una sin marcar por cada camino que quede pendiente indicando qué hace falta para probarlo. Un criterio marcado dice que el código existe; la verificación dice que alguien lo vio funcionar, que no es lo mismo.

## Estado del código

Implementados RF1 (cuenta e identidad), y de RF2 (cuentas bancarias), RF3 (tipos de transacción y presupuestos), RF4 (transacciones), RF5 (traspasos entre cuentas), RF6 (movimientos contra presupuesto), RF7 (transacciones recurrentes), RF8 (personas, con el reparto de las recurrencias), RF9 (deudas, con lo adjudicado desde ítems e instancias) y RF10 (ahorros, ejecutados como traspasos). Las facturaciones de tarjeta (`CreditStatement`) están implementadas. RF13 (compras en cuotas) también: `InstallmentPurchase` tiene su sección (`/cuotas`), con sus cuotas en `ScheduledOccurrence.installmentPurchaseId` y su reparto en `RecurringSplit.installmentPurchaseId` (decisiones 96 y 101); lo que toma del cupo lo calcula `heldBy` de `src/lib/installments.ts` según `Account.installmentRelease` (decisión 100). Las recurrencias marcadas antes con `isInstallment` siguen reservando como en la decisión 92 hasta que el usuario las mueva (decisión 104); la columna se quita en un cambio aparte. RF11 (múltiples monedas) está implementado: una transacción puede ir en otra moneda que su cuenta y guarda `accountRate` para el saldo (decisión 55), un pago de deuda va en la moneda de la deuda desde cualquier cuenta (decisión 56), y la tasa se precarga con la última ingresada (decisión 57). Qué falta de cada uno está en su bloque `- Verificación:` de `FEATURES.md`. RF12 (sincronización) va por etapas, un PR cada una: cola y subida (hecha), bajada y borrados (hecha), conflictos y sus excepciones (hecha), y estado en la interfaz (hecha). Lo que se escribe en otra pestaña aparece al recargar o con la siguiente bajada; no hay Realtime. RF12b (conexiones entre usuarios) está implementado: se invita con un enlace de un solo uso (decisión 110), una deuda con una persona conectada tiene su espejo del otro lado con tres grupos de columnas de un solo escritor (decisiones 114 a 116), sus pagos llegan como avisos de pago (decisión 118), y lo que alguien reparte con el usuario se proyecta mes a mes en `SharedSeries` y `SharedOccurrence` (decisión 119). Todo lo que espera al usuario de sus personas (por responder, pagos por anotar, rechazadas y avisos) se junta en `/avisos` con `inboxFor` de `src/lib/inbox.ts` (decisión 145), y una deuda que el usuario debe responder no recibe pagos hasta aceptarla (`paymentBlock`, decisión 146). Ninguna tabla se lee entre usuarios: el servidor escribe lo compartido como filas propias del otro lado, y las columnas que su dueño no escribe se declaran en `OWNED_COLUMNS` de `src/services/rows.ts`. Un trigger que guarda columnas en una tabla sincronizada deja pasar en la inserción una fila que ya existe, porque una subida es un upsert y la inserción ve la fila primero.

Las facturaciones se materializan al cargar su store, desde el movimiento más antiguo de la tarjeta hasta el período abierto, con id derivado de la tarjeta y el mes en que cierran y sellado con el inicio del período (decisión 85). No guardan estado: lo facturado, lo pagado y si está abierta o pagada se calculan con `statementFigures` de `src/lib/statements.ts` (decisión 87). Una transacción pertenece a la que contiene su fecha, y `Transaction.statementId` se llena solo si el usuario la movió a mano (decisión 86); el traspaso que paga una lleva `Transfer.statementId` (decisión 88). El saldo inicial de una cuenta no se escribe: el formulario pide lo que el banco muestra un día y lo despeja con `initialBalanceFor` de `src/lib/accounts.ts`; en una tarjeta, la deuda inicial queda solo en el saldo y ninguna facturación la suma (decisión 132), y una diferencia chica con compras con interés no es deuda sino lo que el banco retiene de más de ellas (`Account.capitalFactor`, `openingFor`, decisión 136), y una facturación con menos de 10 por pagar queda pagada (decisión 133). Todas las tarjetas se ven juntas en `/facturaciones`, y el detalle de una facturación filtra sus movimientos con el mismo `FilterPanel` de la lista de movimientos (decisión 125). Una tarjeta con cuenta de apartado (`Account.setAsideAccountId`) divide cada facturación en semanas de lunes a domingo, cortadas también en cada fin de mes (decisión 129), con `setAsidePlan` de `src/lib/setAsides.ts`; cada abono es un traspaso hacia esa cuenta que guarda la tarjeta y los días que cubre (`Transfer.setAsideCardId`, `setAsideFrom`, `setAsideTo`, decisión 126). Las cuotas no cuentan en las semanas: van en un cuadro aparte, con un abono que cubre el período completo y que se reconoce por pasar de un domingo (`isCuotaSetAside`, decisión 128). Las cuentas que el usuario marca a mano (`Account.countsInSurplus`) muestran en el resumen, como excedentes, lo que cerraron el mes anterior, fuera de toda fórmula (`surplusBefore` de `src/lib/accounts.ts`, decisión 127); la columna no admite null y un trigger le conserva el valor cuando un dispositivo con la versión anterior sube la cuenta sin ella.

`Debt.paidAmount` y su estado son un caché que solo reescribe el repositorio (`refreshPaid` en `src/repositories/debts.ts`) a partir de las transacciones con `paidDebtId`; en Postgres lo deriva un trigger. Nunca se edita desde un formulario (decisión 17).

`Debt.date` es el día en que nació la deuda y se guarda (decisión 141): en una adjudicada la pone y la mueve el repositorio con el día de su transacción, y en un espejo llega de quien la creó, porque ese lado no ve la transacción. Las listas filtran por fecha con `PeriodFilter` (`src/components/periodFilter.tsx`): un mes primero y un rango personalizado aparte (decisión 142).

Las cuotas de una compra en cuotas se materializan todas al registrarla, una por facturación desde `firstMonth`, con `scheduledDate` en el primer día del mes en que cierra y `date` en ese cierre, que siguen al cargar su store (`ensureCuotas`, decisiones 97 y 98). Las cobradas antes de registrar la compra quedan `SKIPPED` (decisión 102). Confirmar una es `confirmCuota` de `src/repositories/installments.ts`, que ancla la transacción a su facturación.

Las instancias de las recurrencias se materializan al cargar su store, hasta 12 meses adelante (decisión 9), y llevan el id derivado de la recurrencia y su lugar en el calendario. `scheduledDate` es ese lugar y no cambia; `date` es el vencimiento, que el usuario puede mover (decisión 39). Las instancias de los ahorros viven en la misma tabla, con `savingScheduleId` en vez de `recurringTransactionId`; el repositorio de recurrencias solo lista las suyas. El monto de un ahorro calculado se resuelve con `monthSavings` de `src/lib/savings.ts` sobre las cifras del mes, y su instancia guarda 0 hasta ejecutarse (decisión 53).

Desde RF12 todo lo que se escribe sube a la nube mientras haya cuenta, y lo que escribe otro dispositivo baja solo: las pruebas manuales con cuenta ya sirven para usar dos dispositivos. Contra el stack local, `localhost:5174` y `127.0.0.1:5174` son dos orígenes y por lo tanto dos dispositivos, cada uno con su réplica y su sesión.

La app de Android es el mismo build dentro de un APK de Capacitor (`android/`, decisión 153), y cómo se compila, cuándo hace falta uno nuevo y cómo va la versión está en `README.md`, sección "App de Android". Lo que importa al escribir código:

- Adentro la página es `https://localhost`: un enlace que la app reparte (invitación, retorno de un correo) se arma con `publicOrigin()` de `src/lib/platform.ts`, nunca con `window.location.origin`.
- El teléfono va atrás de la web, porque se actualiza solo con un APK nuevo: una migración sigue aceptando lo que sube la versión anterior del cliente.
- Un cambio que no puede convivir con las versiones viejas de la app sube el mínimo de `app_versions` después de publicar su APK (decisión 172, `UpdateGate`).
- Lo nativo se pregunta con `Capacitor.isNativePlatform()`, y en la web no corre. Las pruebas lo fuerzan con `vi.spyOn(Capacitor, "isNativePlatform")`, y los plugins se reemplazan por dobles porque jsdom no los tiene.
- Las notificaciones push avisan exactamente los grupos de `/avisos` (decisión 152). Uno nuevo es un trigger en una migración nueva que llama a `public.push(usuario, título, texto)` con las palabras de la pantalla, más su caso en `supabase/tests/push_notifications.test.sql`; no toca el cliente. El registro del teléfono solo corre con `google-services.json` al compilar (`VITE_FCM_CONFIGURED`), porque sin Firebase el plugin cierra la app.
- Al abrir la app, al volver a iniciar sesión, al tocar una notificación y al volver después de un minuto, `catchUp` del store de sincronización deja las pantallas `inert` hasta que `syncAndWait` termina, con la recarga de los stores incluida (decisiones 154 y 164); entrar con una cuenta que baja entera usa `holdFor`, sin salida. Lo que deba esperar lo nuevo de la nube usa eso, no una espera propia. Una lista se queda solo con su lectura más nueva (`newestRead`, `src/lib/reads.ts`); no se envuelven las lecturas de una lista en una transacción sobre todas las tablas, porque en Chrome bloquea las escrituras con `Dexie.waitFor` y las cierra antes de tiempo, y `fake-indexeddb` no lo muestra.

Cada escritura en una tabla sincronizada deja su fila en `db.outbox` por un middleware de Dexie (decisión 61), sin que el repositorio haga nada. Una tabla nueva que sincronice se agrega a `SYNCED_TABLES` en `src/lib/outbox.ts` y a `REMOTE_TABLES` en `src/services/rows.ts`, y su forma se fija en `rows.test.ts`. Un `.upgrade()` de Dexie no se anota en la cola, ni lo que se escribe dentro de `writeFromCloud` (`src/lib/db.ts`), que es como se escribe lo que baja: los repositorios llamados adentro, como los purgados que se repiten, tampoco se anotan.

Cómo está organizado, en el orden en que fluye una escritura:

| Capa | Dónde | Qué hace |
|---|---|---|
| Tipos | `src/types/index.ts` | Entidades y enumeraciones de `MODEL.md`. Las entidades se agregan a medida que se implementa su RF |
| Validación | `src/lib/schemas.ts` | Esquemas Zod de los formularios. El de cuentas recibe el texto tal como se escribió y lo transforma al modelo |
| Réplica local | `src/lib/db.ts`, `src/lib/outbox.ts` | Dexie sobre IndexedDB. Es la fuente de verdad contra la que trabaja la interfaz. Cada cambio de esquema es un `.version()` nuevo, nunca una edición del anterior. La cola de lo que falta subir se escribe sola en cada escritura |
| Repositorios | `src/repositories/` | Lectura y escritura sobre la réplica, con las reglas de borrado y purgado |
| Stores | `src/stores/` | Zustand. `session` para el usuario y la autenticación; uno por entidad para lo demás |
| Nube | `src/services/sync.ts`, `src/services/pull.ts`, `src/services/push.ts`, `supabase/migrations/` | `sync.ts` adopta la sesión y corre el ciclo, que baja y después sube; `pull.ts` baja lo nuevo por `synced_at` y repite los purgados de `purges` (`0014_purges.sql`); `push.ts` agrupa la cola en unidades y la sube por `push_changes` (`0013_sync.sql`), que decide cada conflicto por `updatedAt` en una sola transacción de Postgres |
| Pantallas | `src/routes/`, `src/components/` | Rutas en español (`/cuentas`, `/categorias`, `/ajustes`) protegidas por los guards de `App.tsx`, dentro de `Shell` (`src/components/shell.tsx`), que pone la barra lateral o la inferior. Las piezas comunes están en `src/components/ui.tsx` y se ven juntas en `/diseno`, solo en desarrollo. En la interfaz los tipos de transacción se llaman "categorías" |

Los montos se escriben al estilo chileno (punto de miles, coma decimal) y se leen solo con `parseAmount` de `src/lib/money.ts`, que rechaza lo ambiguo en vez de adivinar. Las fechas se escriben y muestran como DD/MM/AAAA con `DateInput` y `parseDay` (`src/lib/dates.ts`), nunca con `<input type="date">`, que sigue el idioma del navegador y en inglés muestra el mes primero.

Cada pantalla nueva abre arriba; la que se retoma sin haber hecho nada queda donde estaba (`ScrollKeeper`, `src/components/scroll.tsx`). Eso vale para el botón atrás del navegador y para los enlaces "Volver", que son siempre `BackLink`. Volver después de guardar no lo lleva: la lista pudo cambiar y abre arriba.

Una pantalla vuelve a la que la abrió, no a una fija (decisión 168): el `to` de `BackLink` y lo que recibe `useLeave().back` (`src/lib/visits.ts`) son solo el respaldo para cuando no hay origen. Un formulario sale con `useLeave`, nunca con `navigate`: `back` al editar, eliminar o crear desde algo concreto, y `to` al crear hacia su lista. Así no queda en el historial.

Las filas que más de un dispositivo puede crear por su cuenta (los tipos predeterminados, el presupuesto de un tipo en un mes) llevan un id de `derivedId` en `src/lib/id.ts`, no de `newId` (decisión 25). El hash es asíncrono y no es una petición de IndexedDB: dentro de una transacción de Dexie se envuelve en `Dexie.waitFor`, o se calcula antes de abrirla, porque si no la transacción se cierra antes de tiempo.

Cada tabla nueva en Supabase lleva en su migración las políticas RLS contra `current_user_id()` y los `revoke`/`grant` explícitos (decisión 19), y su propio `supabase/tests/rls_<tabla>.test.sql`. Si una Edge Function la lee con la clave de servicio, también lleva su `grant` a `service_role`, y la prueba fija sus privilegios exactos: el stack local se los da solo a cada tabla nueva y el proyecto hospedado no, así que sin el `grant` funciona en local y en producción falla con "permission denied" (`0030_push_grants.sql`).

## Invariantes del modelo que no hay que romper

Los detalles y el porqué están en `MODEL.md`; esto es el resumen de lo que más fácil se rompe al implementar:

- Toda `Transaction` tiene **al menos un** `TransactionItem`. El monto, la moneda y el tipo se derivan de los ítems y **no** se almacenan en la transacción.
- `TransactionItem.amount` lleva **signo desde la cuenta**: negativo sale, positivo entra (decisión 30). La naturaleza del tipo no decide el signo; `gastado` es `−Σ baseAmount`.
- Un ítem solo toma tipos **hoja**. Cuando una hoja recibe su primera subcategoría, sus ítems pasan a ella junto con su presupuesto (decisión 31).
- Solo los tipos **hoja** con naturaleza `EXPENSE` tienen presupuesto. El de un padre es siempre la suma de sus hijas, y los totales del mes se calculan sobre hojas únicamente para no duplicar.
- La agregación de presupuesto siempre usa `TransactionItem.baseAmount` (moneda base, congelada al registrar), nunca `amount`.
- Editar el presupuesto constante **no** cambia meses pasados: inserta una `BudgetRule` nueva con `validFrom` en el mes actual.
- Los ahorros y los ingresos se calculan **a nivel mes**, nunca dentro del presupuesto de una categoría.
- Eliminar `Account`, `TransactionType` o `Contact` es borrado lógico (`deletedAt`). El purgado físico tiene reglas distintas por entidad; ojo con `TransactionType`, que **nunca** usa `SET NULL`: reasigna sus referencias al tipo comodín (`isSystem`) de su misma naturaleza.
- `Debt.paidAmount` es derivado: se recalcula desde las transacciones con `paidDebtId`, nunca se edita como contador. Es lo que evita perder pagos parciales al sincronizar.
- La resolución de conflictos es última escritura gana con marca de tiempo **del cliente**, salvo tres excepciones (transacción+ítems como unidad, acumuladores derivados, y `PAID` ganándole a `SKIPPED`).
- Todas las entidades llevan `id`, `createdAt`, `updatedAt` y `deletedAt?`. `deletedAt` es lo que permite propagar borrados a dispositivos que estaban sin conexión.
- Cada entidad con `userId` lleva política RLS `user_id = (select public.current_user_id())`, **no** `auth.uid()`: el `userId` guarda el `id` local que el usuario tenía antes de registrarse (decisiones 18 y 20), y compararlo con `auth.uid()` rechaza todas las filas.
