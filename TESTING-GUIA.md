# Guía de testing — índice del recorrido

Índice del recorrido paso a paso por el testing del proyecto. Cada paso mira código real del repo, explica el concepto detrás y cierra con cómo se aplica al implementar el siguiente RF.

Las convenciones que salen de acá quedan en la sección **Testing** de [`CLAUDE.md`](CLAUDE.md). El resumen de qué cubre cada capa está en [`README.md`](README.md).

## Progreso

- [x] **Paso 1 — Qué es un test y cómo se monta el andamiaje**
    - Archivos: `vite.config.ts`, `src/test/setup.ts`, `package.json`, `eslint.config.js`
    - Anatomía de un test (`describe` / `it` / `expect`), qué hace un runner, qué es un entorno (jsdom vs node) y por qué este proyecto necesita jsdom, el archivo de setup, los hooks (`beforeEach` / `afterEach`) y el principio del que cuelga todo lo demás: aislamiento entre tests.

- [x] **Paso 2 — Tests unitarios: funciones puras**
    - Archivos: `src/lib/schemas.test.ts`, `src/lib/id.test.ts`, `src/lib/currencies.test.ts`
    - Qué es "una unidad". Elegir aserciones (`toBe` vs `toEqual` vs `toMatchObject`). Determinismo: congelar el reloj con fake timers y por qué un test que depende de la hora real es un test roto. Espiar un getter del navegador. Cómo se decide qué casos borde vale la pena escribir.

- [x] **Paso 3 — Dobles de prueba y persistencia**
    - Archivos: `src/lib/db.test.ts`, `src/repositories/users.test.ts`
    - El vocabulario completo: stub, spy, mock y fake — qué es cada uno y cuándo usarlo. Por qué IndexedDB lleva un fake y no un mock. Tests de esquema y de migración (el que evita corromper datos reales). Fixtures. Testear código asíncrono y esperar errores.

- [x] **Paso 4 — Mockear la frontera con la red**
    - Archivos: `src/services/auth.test.ts`, `src/lib/supabase.test.ts`
    - `vi.mock` y el hoisting (por qué se ejecuta antes que los imports). `vi.mocked` y el tipado. La regla: se mockea el módulo propio, no el SDK del proveedor. `mockResolvedValue` / `mockRejectedValue`. Probar un módulo que lee variables de entorno al importarse.

- [x] **Paso 5 — Tests de contrato**
    - Archivo: `src/services/sync.test.ts`
    - Qué es un test de contrato y por qué es el que más ahorra: fija el shape `snake_case` entre el cliente y Postgres. Dobles encadenados (el builder de PostgREST). Afirmar sobre llamadas (`toHaveBeenCalledWith`). Cómo un test convierte la decisión 18 en algo que no se puede romper sin darse cuenta.

- [ ] **Paso 6 — Integración de verdad**
    - Archivo: `src/stores/session.test.ts`
    - El criterio para decidir qué se reemplaza y qué se deja correr de verdad. Estado global compartido entre tests y cómo resetearlo. Probar flujos en vez de funciones. Tests de resiliencia: qué pasa si la nube no responde. Por qué el nombre del `it` importa tanto.

- [ ] **Paso 7 — Componentes: probar como lo haría una persona**
    - Archivos: `src/routes/Onboarding.test.tsx`, `src/routes/Settings.test.tsx`, `src/routes/SignIn.test.tsx`
    - La filosofía de Testing Library (buscar por rol y etiqueta, nunca por clase CSS). `user-event`. `getBy` vs `queryBy` vs `findBy` y cuándo va cada uno. Qué no testear. Y el hallazgo del `type="email"`: cómo un test que falla enseña algo del producto.

- [ ] **Paso 8 — Rutas y guards**
    - Archivo: `src/App.test.tsx`
    - Probar redirecciones, simular "abrir el navegador en esta URL", y neutralizar efectos de arranque para que el test no compita con ellos.

- [ ] **Paso 9 — End-to-end**
    - Archivos: `playwright.config.ts`, `e2e/rf1-local.spec.ts`, `.env.test`
    - La pirámide de tests y por qué E2E va arriba y es la capa más chica. Locators y auto-waiting (por qué casi no hay `sleep`). Aislamiento por contexto de navegador. Modo offline. La consola como aserción. Cuándo escribir un E2E y cuándo es un desperdicio.

- [ ] **Paso 10 — Seguridad, CI y el día a día**
    - Archivos: `supabase/tests/rls_users.test.sql`, `.github/workflows/ci.yml`, sección Testing de `CLAUDE.md`
    - Por qué RLS no se puede testear desde el cliente. pgTAP y cómo se simula `auth.uid()`. Qué corre en cada job de CI y por qué están separados. Cobertura: para qué sirve y por qué no lleva umbral. Y el cierre: el ciclo rojo-verde-refactor, qué escribir primero al arrancar RF2, y qué hacer cuando un test falla.

- [ ] **Opcional — Ejercicio práctico**
    - Escribir el primer test de RF2 sin ayuda y revisarlo juntos.

## Comandos

```bash
npm run test           # una pasada y termina
npm run test:watch     # se queda vivo, re-corre lo afectado al guardar
npm run test:coverage  # con reporte de cobertura
npm run test:e2e       # playwright, navegador real
npm run check          # tipos + lint + formato + tests
```

## Estado de la suite

| Capa | Archivos | Tests |
|---|---|---|
| Vitest (unitarios, persistencia, integración, componentes) | 13 | 123 |
| Playwright (end-to-end, Chromium) | 1 | 8 |
| pgTAP (políticas RLS) | 1 | 9 aserciones, pendientes de correr en CI |

Cobertura: 93% de sentencias, 96% de líneas. Sin umbral en CI a propósito.
