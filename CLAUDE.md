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

Mobile (Capacitor) y desktop (Tauri) están planificados, no implementados.

## Comandos

```bash
npm run dev           # servidor de desarrollo
npm run build         # tsc -b && vite build
npm run lint          # eslint
npm run lint:fix      # eslint --fix
npm run format        # prettier --write .
npm run check         # tipos + lint + formato; esto es lo que tiene que pasar
npm run preview       # preview del build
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
- `TODO`, `FIXME`, `HACK`, `HOTFIX`, `XXX`, `WIP` **al comienzo** de un comentario se avisan como deuda técnica. La regla mira solo el comienzo y no el comentario completo porque los comentarios están en español, donde "todo" es una palabra corriente.

Lo que el linter no puede verificar y hay que respetar igual:

- **No sobre-modularizar.** No extraer una función auxiliar que se usa una sola vez, salvo que el padre quede demasiado largo o muy anidado. Tres líneas parecidas son mejores que una abstracción prematura.
- **Sin constantes a nivel de módulo salvo que se compartan.** Se declaran dentro de la función que las usa, en `camelCase`. Solo suben a nivel de módulo, en `SCREAMING_SNAKE_CASE`, cuando más de una función las usa y compartirlas significa algo.
- **Las auxiliares van debajo de quien las llama primero**, no arriba. La lógica se lee en el orden en que ocurre, al revés de la convención de declaración adelantada de C.
- **Comentarios de bloque breves dentro de las funciones.** Cada paso lógico distinto lleva un `// Descripción` justo antes, separado del bloque anterior por una línea en blanco. Sin separadores decorativos (`//===`, `// ---`) ni bloques de comentario multilínea.

## Documentación del diseño

Estos dos archivos son la **fuente de verdad**. Léelos antes de implementar cualquier funcionalidad o tocar el esquema:

| Archivo | Contiene |
|---|---|
| `FEATURES.md` | Los 12 requisitos funcionales con sus criterios de aceptación, **ordenados por orden de desarrollo** y con tabla de dependencias |
| `MODEL.md` | El modelo de datos completo: entidades, enumeraciones, reglas de borrado, fórmulas de presupuesto, sincronización y resolución de conflictos, y las 17 decisiones de diseño con su justificación |
| `UML-initial.png` | Punto de partida histórico. **No refleja el estado actual**, se conserva solo como referencia |

### Convenciones de estos documentos

- Están en español.
- Los criterios usan `    - [ ] ` (4 espacios de indentación, un solo espacio dentro de los corchetes — es la sintaxis válida de GFM).
- Finales de línea CRLF. Mantenerlos al editar.
- Al cerrar una decisión de diseño, agregarla a la tabla de decisiones de `MODEL.md` con su consecuencia, no solo aplicar el cambio.
- Al implementar un RF, marcar sus criterios cumplidos con `[x]` y agregarle un bloque `- Verificación:` después de los criterios, con la misma sintaxis de casillas. Va una casilla por camino probado, con la fecha, y una sin marcar por cada camino que quede pendiente indicando qué hace falta para probarlo. Un criterio marcado dice que el código existe; la verificación dice que alguien lo vio funcionar, que no es lo mismo.

## Estado del código

El proyecto está esencialmente en scaffold: `App.tsx` solo tiene una ruta placeholder al dashboard y no hay componentes ni lógica de negocio.

**Advertencia importante:** `src/types/index.ts` contiene un modelo de datos del scaffold inicial (transacciones planas con `amount`/`category_id`, presupuestos con `period`) que **contradice a `MODEL.md`**. Está obsoleto y hay que reemplazarlo al implementar el modelo real; no tomarlo como referencia.

## Invariantes del modelo que no hay que romper

Los detalles y el porqué están en `MODEL.md`; esto es el resumen de lo que más fácil se rompe al implementar:

- Toda `Transaction` tiene **al menos un** `TransactionItem`. El monto, la moneda y el tipo se derivan de los ítems y **no** se almacenan en la transacción.
- Solo los tipos **hoja** con naturaleza `EXPENSE` tienen presupuesto. El de un padre es siempre la suma de sus hijas, y los totales del mes se calculan sobre hojas únicamente para no duplicar.
- La agregación de presupuesto siempre usa `TransactionItem.baseAmount` (moneda base, congelada al registrar), nunca `amount`.
- Editar el presupuesto constante **no** cambia meses pasados: inserta una `BudgetRule` nueva con `validFrom` en el mes actual.
- Los ahorros y los ingresos se calculan **a nivel mes**, nunca dentro del presupuesto de una categoría.
- Eliminar `Account`, `TransactionType` o `Contact` es borrado lógico (`deletedAt`). El purgado físico tiene reglas distintas por entidad; ojo con `TransactionType`, que **nunca** usa `SET NULL`: reasigna sus referencias al tipo comodín (`isSystem`) de su misma naturaleza.
- `Debt.paidAmount` es derivado: se recalcula desde las transacciones con `paidDebtId`, nunca se edita como contador. Es lo que evita perder pagos parciales al sincronizar.
- La resolución de conflictos es última escritura gana con marca de tiempo **del cliente**, salvo tres excepciones (transacción+ítems como unidad, acumuladores derivados, y `PAID` ganándole a `SKIPPED`).
- Todas las entidades llevan `id`, `createdAt`, `updatedAt` y `deletedAt?`. `deletedAt` es lo que permite propagar borrados a dispositivos que estaban sin conexión.
- Cada entidad con `userId` lleva política RLS `userId = auth.uid()`.
