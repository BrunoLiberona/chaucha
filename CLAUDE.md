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
npm run dev      # servidor de desarrollo
npm run build    # tsc -b && vite build
npm run lint     # eslint
npm run preview  # preview del build
```

Requiere `.env` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (ver `.env.example`).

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
