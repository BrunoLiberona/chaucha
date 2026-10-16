# Requisitos Funcionales

Los requisitos están ordenados por **orden de desarrollo**, no por importancia: cada uno depende de los anteriores y agrega valor visible por sí solo. El modelo de datos que los soporta está en [MODEL.md](MODEL.md).

| # | Requisito | Depende de |
|---|---|---|
| RF1 | Crear Cuenta/Identificarse | — |
| RF2 | Gestionar Cuentas Bancarias | RF1 |
| RF3 | Gestionar Tipos de Transacción | RF1 |
| RF4 | Gestionar Transacciones | RF2, RF3 |
| RF5 | Registrar Traspasos entre Cuentas | RF4 |
| RF6 | Visualizar Movimientos vs. Presupuesto | RF4, RF5 |
| RF7 | Gestionar Transacciones Recurrentes | RF4, RF6 |
| RF8 | Gestionar Personas | RF1 |
| RF9 | Gestionar Deudas | RF4, RF6, RF8 |
| RF10 | Gestionar Ahorros | RF5, RF6, RF7 |
| RF11 | Gestionar Múltiples Monedas | RF4 |
| RF12 | Sincronizar Datos entre Dispositivos | todos |

Tres notas sobre el orden:

- **RF6 es el primer punto donde la aplicación es útil.** RF1 a RF5 construyen la base necesaria para llegar ahí; RF7 en adelante enriquecen esa vista.
- **RF11 se adelanta en el modelo, no en la interfaz.** Los campos de moneda y tipo de cambio conviene tenerlos desde RF4 (con tipo de cambio 1), aunque la funcionalidad multi-moneda se implemente después. Retroalimentarlos más tarde obliga a migrar transacciones existentes.
- **Los criterios de conexión entre usuarios de RF8 dependen de RF12.** Agregar personas sin cuenta en la App funciona local; enviar y aceptar solicitudes requiere la nube.

## RF1: Crear Cuenta/Identificarse

- Descripción: Un usuario puede registrarse en la aplicación, permitiendo sincronizar sus datos con la base de datos en la nube.

- Criterios de Aceptación:

    - [x] Al ingresar a la aplicación por primera vez, preguntar si es que desea crearse una cuenta o no.
    - [x] Se debe ingresar un nombre para usar la aplicación.
    - [x] Si se crea una cuenta, los cambios locales se sincronizarán con la nube.
    - [x] Si no se crea una cuenta, la aplicación debe funcionar completamente en modo local, sin bloquear ninguna funcionalidad salvo las que requieren conexión con otros usuarios (RF8, adjudicación de deudas a contactos vinculados).
    - [x] Un usuario en modo local puede crear una cuenta posteriormente, migrando todos sus datos locales existentes a la nube sin pérdida.
    - [x] Configurar las preferencias del usuario: moneda base y zona horaria, usadas para todos los cálculos de presupuesto y para determinar a qué mes pertenece cada transacción.
    - [x] Recuperar el acceso con una contraseña olvidada, mediante un enlace enviado por correo que permite elegir una nueva.
    - [x] Cambiar la contraseña desde los ajustes con la sesión iniciada.
    - [x] Al registrarse o pedir la recuperación, la respuesta no revela si el correo ya tiene una cuenta, pero tampoco promete un correo que podría no llegar: indica qué hacer en cada caso.

- Verificación:

    - [x] **Camino local, probado en navegador** (2026-08-23): arranque sin credenciales, onboarding completo, validación del formulario, guards de ruta en ambos sentidos, persistencia en IndexedDB tras recargar, y edición de preferencias que sobrevive a la recarga. Consola sin errores ni advertencias.
    - [x] **Suite automatizada** (2026-08-30): 123 pruebas de Vitest sobre esquemas, repositorios, réplica Dexie, store de sesión, formularios y guards de ruta, con Supabase reemplazado por un doble; más 8 de Playwright que repiten el camino local en Chromium (onboarding, validación, guards, persistencia tras recargar y edición de preferencias sin conexión, con la consola limpia como aserción). Se corren con `npm run check` y `npm run test:e2e`.
    - [x] **Camino con cuenta, contra el stack local de Supabase** (2026-09-27): modo local, registro desde Ajustes, correo de confirmación en Mailpit, regreso desde el enlace con la sesión ya adoptada, e inicio de sesión manual. La fila de `public.users` conserva el `id` local y solo gana `uid` y `email` (decisión 18). Esta prueba encontró que al volver desde el enlace la cuenta quedaba en modo local, porque la primera redirección del router borraba el token de la URL; corregido y cubierto por `src/main.test.tsx`.
    - [x] **Camino con cuenta, contra el proyecto real** (2026-09-27): registro, confirmación por correo y migración conservando el `id`. Esta prueba encontró que el proyecto alojado no daba a `authenticated` permisos sobre la tabla, lo que hacía fallar la subida de la fila; corregido con `0002_users_grants.sql` (decisión 19). El SMTP por defecto de Supabase solo envía a los miembros del equipo del proyecto, así que un correo cualquiera no recibe la confirmación hasta configurar un SMTP propio.
    - [x] **Políticas RLS** (2026-09-27): `supabase/tests/rls_users.test.sql` (pgTAP) pasa 12 de 12 en local. Comprueba que una cuenta no pueda leer, editar ni borrar las filas de otra, que sí pueda editar la suya, que la anon key no tenga ningún permiso sobre la tabla, y fija los permisos exactos de cada rol. Se comprobó a mano que falla si se abre la política de lectura.
    - [x] **Contraseña y correo ya registrado, contra el stack local** (2026-09-27): cambio de contraseña desde Ajustes (GoTrue rechaza la anterior y acepta la nueva); recuperación desde `/recuperar` con el enlace de Mailpit, que inicia sesión en `/restablecer` y deja fijar la contraseña nueva; un enlace ya usado muestra que no es válido y ofrece pedir otro. Registrarse con un correo ya confirmado muestra el mismo mensaje que uno nuevo y no envía correo: GoTrue responde `user_already_exists` aunque la confirmación esté activa, y `signUp` lo trata como pendiente. La API de Supabase igual lo revela a quien la llame directamente; lo que se garantiza es que la aplicación no lo haga.
    - [x] **Sesión perdida** (2026-09-27): con una sesión revocada en el servidor (probado borrando `auth.sessions` en el stack local), la app ya no arranca como conectada ni falla con "Auth session missing!": verifica la sesión con `getUser` al arrancar y, si se revoca a mitad de uso, el cambio de contraseña lo detecta; en ambos casos Ajustes pide volver a iniciar sesión. Cerrar sesión en otra pestaña también deja de mostrar la cuenta como conectada. Contra el proyecto real se comprobó el cambio de contraseña tras volver a iniciar sesión y el aviso de sesión cerrada.
    - [x] **Recuperación contra el proyecto real** (2026-09-27): el enlace del correo vuelve a `/restablecer` con la sesión iniciada y la contraseña nueva queda activa. Requiere `http://localhost:5173/**` en las Redirect URLs del proyecto.
    - [x] **Suite end-to-end tras estos cambios** (2026-09-27): los 8 casos de Playwright del camino local siguen pasando con el mensaje nuevo del registro y las rutas de recuperación. Se repitió tras los arreglos de sesión perdida, con el mismo resultado.
    - [x] **Migración de los datos locales, contra el stack local** (2026-10-14, con RF12): un usuario en modo local con dos cuentas, los 34 tipos predeterminados, una compra y un traspaso crea su cuenta desde Ajustes, la confirma desde Mailpit, y al volver todo queda en Postgres con su `user_id` local (decisión 18) y la cola vacía. Lo cubren además `outbox.test.ts` de `repositories` y `sync.test.ts`.
    - [x] **Cambios locales sincronizados, contra el stack local** (2026-10-15, con RF12): suben solos mientras haya cuenta (2026-10-14), y lo que escribe otro dispositivo baja solo. Un segundo navegador que inicia sesión baja la cuenta entera antes de entrar, sin crear de nuevo los tipos predeterminados.

## RF2: Gestionar Cuentas Bancarias

- Descripción: Un usuario puede añadir, eliminar y editar las cuentas bancarias asociadas a su cuenta.

- Criterios de Aceptación:

    - [x] Registrar una cuenta bancaria, con propiedades Nombre, Banco, Tipo (Cuenta Corriente, Cuenta Vista, Cuenta de Ahorro, Tarjeta de Crédito, Línea de Crédito), Moneda, Saldo/Cupo.
    - [x] Modificar las propiedades de cuentas bancarias ya creadas.
    - [x] Eliminar una cuenta bancaria, conservando todas sus transacciones asociadas. La eliminación es lógica: la cuenta deja de aparecer en selectores, listados de saldo y totales, pero su nombre sigue siendo visible en el historial de las transacciones que la referencian.
    - [x] Las transacciones de una cuenta eliminada siguen contabilizándose en los presupuestos de sus respectivos meses.
    - [ ] Al eliminar una cuenta, las facturaciones de tarjeta asociadas se eliminan, pero sus transacciones se conservan sin facturación.
    - [x] Al eliminar una cuenta, las transacciones recurrentes y los ahorros que la tuvieran como cuenta predeterminada quedan pausados, requiriendo que el usuario asigne una nueva cuenta antes de reanudarlos.
    - [x] Purgar definitivamente una cuenta eliminada, dejando sus transacciones sin cuenta asociada pero sin eliminarlas.
    - [x] Visualizar el saldo actual de cada cuenta activa, calculado a partir del saldo inicial y sus transacciones.
    - [ ] Para cuentas de tipo crédito, poder asociar fechas de facturación y de pago, para así poder revisar montos a pagar por mes, considerando las transacciones asociadas a cada cuenta en dichos períodos.
    - [ ] Para cuentas de tipo crédito, poder marcar como pagadas las facturaciones, marcando de la misma manera los movimientos entre cuentas automáticamente.
    - [ ] Al marcar una facturación como pagada, se genera el traspaso correspondiente desde la cuenta de pago asociada, según lo descrito en RF5.

- Verificación:

    - [x] **Suite automatizada** (2026-09-27): 96 pruebas nuevas de Vitest (258 en total), sobre la lectura y el formato de montos mientras se escriben, el esquema del formulario por tipo de cuenta, la migración de la réplica de la versión 1 a la 2, el repositorio con `fake-indexeddb`, el store, las dos pantallas, y el reemplazo de la réplica al iniciar sesión en una cuenta existente. Se comprobó que las reglas clave (purgar solo lo eliminado, anular la cuenta de pago al purgar, conservar una cuenta de pago eliminada, excluir las eliminadas de los saldos, mantener el cursor al reformatear) hacen fallar su prueba si se rompen.
    - [x] **Camino local en navegador** (2026-09-27): 4 casos de Playwright en `e2e/rf2-local.spec.ts`. Registro de una cuenta vista y una tarjeta pagada desde ella, con saldo y cupo disponible, y persistencia tras recargar; edición partiendo de lo guardado; formato del saldo al escribir, con el cursor en su lugar al insertar en medio y los decimales según la moneda; eliminación lógica, restauración y purgado con confirmación, tras el cual la tarjeta queda sin cuenta de pago. Consola sin errores ni advertencias. Los 8 casos de RF1 siguen pasando.
    - [x] **Políticas RLS** (2026-09-27): `supabase/tests/rls_accounts.test.sql` (pgTAP) pasa 16 de 16 contra el stack local, con `0003_accounts.sql` aplicada. Comprueba que `current_user_id()` resuelve el `id` local y no el `auth.uid()`, que una cuenta no pueda leer, crear, editar, traspasar ni purgar cuentas de otra, que una tarjeta no pueda pagarse desde una cuenta ajena, y que purgar la cuenta de pago deje la tarjeta sin ella pero con su dueño. Se comprobó que escribir la política contra `auth.uid()` hace fallar 4 pruebas.
    - [x] **Políticas RLS contra el proyecto real** (2026-09-27): con `0003_accounts.sql` aplicada, `supabase test db --linked` pasa 16 de 16 en `rls_accounts` y 12 de 12 en `rls_users`. Para correr ahí, las pruebas tuvieron que asumir el rol `postgres` y fijar el `search_path`: la CLI se conecta como `cli_login_postgres`, que no hereda los permisos de `postgres` y no tiene `extensions` (donde vive pgTAP) en su ruta.
    - [x] **Nombre de la cuenta eliminada en el historial** (2026-09-29, con RF4): la lista de movimientos muestra la cuenta como "(eliminada)". Lo cubren `Transactions.test.tsx` y el último caso de `e2e/rf4-local.spec.ts`.
    - [x] **Saldo a partir de las transacciones** (2026-09-29, con RF4): el saldo es el inicial más los montos con signo de las transacciones vivas de la cuenta (decisión 30), y el cupo disponible de una tarjeta se calcula sobre él. En navegador, un gasto y un sueldo mueven el saldo, dividir y editar una compra lo ajusta, y eliminarla lo devuelve. Los traspasos (RF5) entran por el mismo camino, porque sus patas son transacciones.
    - [x] **Purgado de transacciones** (2026-09-29, con RF4): purgar pone en null `accountId` en sus transacciones, que se conservan con sus ítems, y en Postgres lo hace la clave compuesta con `on delete set null (account_id)`. Lo cubren `accounts.test.ts` y `rls_transactions.test.sql`.
    - [x] **Purgado de traspasos** (2026-10-02, con RF5): purgar una cuenta pone en null su lado del `Transfer` y deja las dos patas, la suya sin cuenta. En Postgres lo hacen las claves compuestas con `on delete set null (from_account_id)` y `(to_account_id)`. Lo cubren `transfers.test.ts`, `rls_transfers.test.sql` y el último caso de `e2e/rf5-local.spec.ts`.
    - [x] **Moneda fija desde que se registra algo** (2026-10-09, antes de RF11): una cuenta con transacciones, recurrencias o un ahorro que la tenga de destino ya no cambia de moneda (decisión 54); el formulario la muestra fija y dice por qué, y el repositorio rechaza el cambio. Sin nada registrado se sigue pudiendo cambiar. Lo cubren `accounts.test.ts` y `AccountEditor.test.tsx`.
    - [x] **Moneda fija en Postgres** (2026-10-09, con RF11): `0012_currencies.sql` rechaza cambiar la moneda de una cuenta con transacciones, recurrencias o un ahorro vivos, y lo prueba `rls_transactions.test.sql` contra el stack local y contra el proyecto real (2026-10-10).
    - [ ] **Facturación:** los días de facturación y de pago se guardan, pero revisar montos por período y pagarla requieren `CreditStatement`. El traspaso con que se paga ya existe desde RF5.
    - [x] **Seguir contando en el presupuesto** (2026-10-03, con RF6): las cifras del mes no miran la cuenta, así que las transacciones de una cuenta eliminada o purgada siguen sumando en su mes. Lo cubre `budget.test.ts`.
    - [x] **Pausar recurrencias al eliminar** (2026-10-06, con RF7): eliminar la cuenta pausa sus recurrencias y quita sus instancias pendientes desde hoy, y reanudarlas exige una cuenta activa; purgarla además las deja sin cuenta. En Postgres, la clave compuesta pone la cuenta en null y un trigger pausa la recurrencia. Lo cubren `recurring.test.ts`, `rls_recurring.test.sql` y el segundo caso de `e2e/rf7-local.spec.ts`.
    - [ ] **Otros efectos de eliminar:** pausar los ahorros de la cuenta, de origen o de destino, y dejarlos sin ella al purgarla quedó probado con RF10 (2026-10-08) en `savings.test.ts` y `rls_savings.test.sql`. Falta borrar las facturaciones, que llegan con `CreditStatement`.
    - [x] **Sincronización, contra el stack local** (2026-10-15, con RF12): una cuenta creada, renombrada o purgada en un dispositivo aparece, cambia o desaparece en el otro, también en la pantalla ya abierta. Antes, una prueba manual con sesión iniciada había encontrado que las cuentas desaparecían al recargar, porque cada recarga vaciaba la réplica aunque el usuario fuera el mismo; corregido y cubierto por `sync.test.ts`.

## RF3: Gestionar Tipos de Transacción

- Descripción: Un usuario puede añadir, eliminar y editar los tipos de transacciones asociados a su cuenta.

- Criterios de Aceptación:

    - [x] Cada usuario tendrá de manera predeterminada los siguientes tipos de transacciones: Mercadería (con las subcategorías Supermercado, Negocio, Feria y Otros), Casa (con Arriendo, Gastos Comunes, Servicios y Otros), Movilización (con Metro, Micro, Uber y Otros), Hobbies, Servicios, Salidas, Deudas, Mascotas, Salud, Ropa/Accesorios, Educación, Regalos, Tecnología, Viajes/Paseos, Compra a Cuotas y Otros como gastos; Sueldo, Intereses y reajustes y Otros ingresos como ingresos; Giro, Ahorro y Traspaso como traspasos.
    - [x] Añadir un nuevo tipo de transacción, con propiedades Nombre, Naturaleza (Gasto, Ingreso, Traspaso), Ícono, Color, Presupuesto Mensual (constante o específico por mes).
    - [x] Editar las propiedades de un tipo de transacción.
    - [x] Eliminar un tipo de transacción. La eliminación es lógica: el tipo deja de aparecer en selectores, pero las transacciones históricas conservan su clasificación y los presupuestos de meses ya cerrados no cambian.
    - [x] Al eliminar un tipo padre, sus subcategorías se promueven a raíz conservando sus presupuestos.
    - [x] Purgar definitivamente un tipo eliminado, reasignando automáticamente al tipo comodín de su misma naturaleza todas las transacciones, deudas y recurrencias que lo usen. Sus presupuestos se eliminan.
    - [x] Antes de purgar, advertir cuántas transacciones, deudas y recurrencias se van a reasignar y a qué tipo comodín, exigiendo confirmación explícita. La operación no se puede deshacer.
    - [x] Los tipos comodín son Otros (Gasto), Otros ingresos (Ingreso) y Traspaso (Traspaso). Son tipos de sistema: no se pueden eliminar, ni purgar, ni anidar como subcategoría, ni recibir subcategorías.
    - [x] Anidar tipos de transacción como subcategorías de otro tipo, con al menos un nivel de profundidad.
    - [x] Solo los tipos sin subcategorías (hojas) pueden tener un presupuesto propio. El presupuesto de un tipo padre es siempre la suma de los presupuestos de sus subcategorías.
    - [x] Solo los tipos de naturaleza Gasto participan en los cálculos de presupuesto. Los de naturaleza Ingreso y Traspaso quedan excluidos.
    - [x] Un presupuesto constante aplica a todos los meses sin un valor específico definido; un valor específico de un mes sobrescribe al constante para ese mes.
    - [x] Editar el presupuesto constante afecta únicamente al mes en curso y a los futuros. Los meses ya pasados conservan el presupuesto que tenían vigente en su momento.
    - [x] Modificar el presupuesto de un mes ya pasado solo es posible editándolo directamente para ese mes.
    - [x] Consultar el historial de valores que ha tenido el presupuesto constante de un tipo, con la fecha desde la que rige cada uno.

- Verificación:

    - [x] **Suite automatizada** (2026-09-28): 102 pruebas nuevas de Vitest (360 en total), sobre los ids derivados (contra el vector del RFC 9562), el catálogo predeterminado con sus subcategorías, el presupuesto vigente de un mes, el esquema del formulario, la migración de la réplica de la versión 2 a la 3, los dos repositorios con `fake-indexeddb`, el store y las dos pantallas. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: no volver a crear los predeterminados si ya hay tipos, colgar las subcategorías predeterminadas de su padre, traspasar el presupuesto a la primera hija, promover las hijas al eliminar el padre, cambiar la naturaleza de las hijas junto con la del padre, restaurar como raíz si el padre ganó presupuesto propio, no anidar bajo un comodín, presupuesto solo en hojas, no dejar de ser gasto con presupuesto, el mes actual según la zona horaria del usuario, la naturaleza heredada en el formulario y la suma del padre en la lista.
    - [x] **Camino local en navegador** (2026-09-28): 5 casos de Playwright en `e2e/rf3-local.spec.ts`. El catálogo predeterminado agrupado por naturaleza, con las subcategorías de Mercadería bajo ella, Giro y Ahorro como traspasos, Intereses y reajustes como ingreso y Otros como único tipo de sistema, y su persistencia tras recargar; el presupuesto de Mascotas que pasa a Veterinario al crearla como subcategoría, con Mascotas mostrando la suma; un mes propio en 0 que le gana al constante y vuelve a él al quitarlo; el cambio de naturaleza de Giro con el aviso de reclasificación; y eliminar Movilización, que deja a sus subcategorías como raíz, y purgarla tras el aviso que nombra a Otros. Consola sin errores ni advertencias. Los 12 casos de RF1 y RF2 siguen pasando.
    - [x] **Políticas RLS** (2026-09-28): `supabase/tests/rls_transaction_types.test.sql` (pgTAP) pasa 23 de 23 contra el stack local, con `0004_transaction_types.sql` aplicada. Comprueba que nadie pueda crear tipos a nombre de otro, colgar un tipo de uno ajeno, poner presupuesto a un tipo ajeno ni mover uno propio a él, ver, editar o purgar lo de otro; que haya un solo comodín por naturaleza y no se pueda eliminar; y que purgar un padre deje a su hija como raíz con su presupuesto, y purgar un tipo se lleve el suyo. Se comprobó que una clave de padre no compuesta hace fallar 2 pruebas.
    - [x] **Políticas RLS contra el proyecto real** (2026-09-28): con `0004_transaction_types.sql` aplicada, `supabase test db --linked` pasa 23 de 23 en `rls_transaction_types`, 16 de 16 en `rls_accounts` y 12 de 12 en `rls_users`.
    - [x] **Reasignación de transacciones al purgar** (2026-09-29, con RF4): purgar pasa los ítems del tipo al comodín de su naturaleza, también los borrados, y el aviso cuenta las transacciones vivas. En navegador, purgar Mascotas avisa "1 transacción" y la deja en Otros. En Postgres, la clave del tipo impide purgar un tipo con ítems sin reasignarlos antes.
    - [x] **Reasignación de recurrencias** (2026-10-06, con RF7): purgar un tipo pasa sus recurrencias, también las eliminadas, al comodín de su naturaleza, y el aviso las cuenta. Cuando una hoja recibe su primera subcategoría, sus recurrencias pasan a ella como sus ítems, y un tipo con recurrencias no puede pasar a ser traspaso. En Postgres, la clave del tipo impide purgarlo sin reasignar antes sus recurrencias. Lo cubren `recurring.test.ts` y `rls_recurring.test.sql`.
    - [x] **Reasignación de deudas** (2026-10-07 con RF9, verificada el 2026-10-14): purgar un tipo pasa sus deudas al comodín de su naturaleza y el aviso las cuenta (`countDebtsOfTypes` y `retypeDebts`). En Postgres, la clave del tipo impide purgarlo sin reasignar antes sus deudas. Lo cubren `debts.test.ts`, que falla si se quita la reasignación, y `rls_debts.test.sql`.
    - [x] **Clasificación histórica al eliminar** (2026-09-29, con RF4): la lista de movimientos sigue mostrando el tipo eliminado, marcado "(eliminada)", y el editor lo conserva en la transacción que ya lo tenía.
    - [x] **Meses cerrados al eliminar** (2026-10-03, con RF6): un tipo eliminado conserva su presupuesto hasta el mes en que se eliminó y sus gastos siguen en su mes (decisión 37). Lo cubre `budget.test.ts`.
    - [x] **Aviso de reclasificación con conteo** (2026-09-29, con RF4): el aviso dice cuántas transacciones del tipo y de sus subcategorías cambian de naturaleza.
    - [x] **Solo gastos en los cálculos** (2026-10-03, con RF6): los ingresos y los traspasos quedan fuera del presupuesto del mes y de la lista por categoría. Lo cubren `budget.test.ts` y `Dashboard.test.tsx`.
    - [x] **Sincronización:** tipos y presupuestos suben y bajan desde RF12, y purgar un tipo se repite en los demás dispositivos, que pasan sus referencias al comodín (2026-10-15, `pull.test.ts`). Lo que llega tarde a la nube desde un dispositivo que no lo sabía pasa al comodín que recibió al resto, sus presupuestos no se escriben y sus subcategorías quedan como raíz, y un predeterminado purgado no reaparece desde otro dispositivo (2026-10-16, `sync_conflicts.test.sql`).

## RF4: Gestionar Transacciones

- Descripción: Un usuario puede registrar una transacción realizada en cualquier cuenta registrada en su cuenta, desglosándola en ítems con sus propios tipos, cantidades y montos. Además, puede editar transacciones ya registradas, como también eliminarlas.

- Criterios de Aceptación:

    - [x] Registro de transacción, con propiedades Fecha, Nombre y Cuenta.
    - [x] Toda transacción debe tener al menos un ítem. El monto y el tipo de la transacción se derivan de sus ítems; no se almacenan en la transacción.
    - [x] Desglose por ítems, con propiedades Nombre, Tipo, Moneda, Cantidad y Monto.
    - [x] Al registrar una transacción simple, la aplicación crea automáticamente un único ítem con el monto y tipo ingresados, sin exponer el desglose al usuario.
    - [x] Todos los ítems de una transacción deben compartir la misma moneda.
    - [x] Asociar transacciones/ítems a otros usuarios para adjudicar deudas.
    - [x] Editar transacción, pudiendo modificar todas las propiedades, el desglose y las asociaciones a otros usuarios.
    - [x] Eliminar una transacción, eliminando en cascada el desglose y deudas asociadas.
    - [x] Toda transacción registra su origen: manual, pago de deuda (RF9), instancia de transacción recurrente (RF7), aporte a un ahorro (RF10), o pata de un traspaso (RF5).
    - [x] Una transacción puede tener como máximo un origen.

- Verificación:

    - [x] **Suite automatizada** (2026-09-29): 96 pruebas nuevas de Vitest (456 en total), sobre el origen derivado, el día en la zona del usuario, el campo de fecha en DD/MM/AAAA sea cual sea el idioma del navegador, el orden del desglose, los ítems visibles en la lista (tres y el resto a pedido), el tipo de cambio, el esquema del formulario, las etiquetas "Padre › Hija" del selector, las migraciones de la réplica de la versión 3 a la 5, el repositorio con `fake-indexeddb`, el store, las dos pantallas y los efectos en cuentas y tipos. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: al menos un ítem, una sola moneda, solo hojas en el selector y en el repositorio, el monto base congelado a la tasa ingresada, el signo según el sentido, el mediodía en la zona del usuario, el desglose leído en el orden en que se escribió, el saldo con las transacciones de la propia cuenta, el traspaso de ítems a la primera subcategoría, la restauración como raíz si el padre ganó ítems, la reasignación al comodín al purgar un tipo y dejar sin cuenta las transacciones al purgar una cuenta.
    - [x] **Camino local en navegador** (2026-09-29): 4 casos de Playwright en `e2e/rf4-local.spec.ts`. Un gasto simple y un sueldo que invierte el sentido por sí solo, con su efecto en el saldo y su persistencia tras recargar; una compra con fecha escrita a mano, que se ve en DD/MM/AAAA aunque el navegador esté en inglés y cae en su día, dividida en dos ítems con su total, que se ven bajo ella en la lista, y editada después para quitar uno; la eliminación con confirmación, que devuelve el monto al saldo; y el historial de una cuenta eliminada y una categoría purgada, que pasa a Otros tras un aviso que la cuenta. Consola sin errores ni advertencias. Los 17 casos de RF1 a RF3 siguen pasando; al de reclasificación se le actualizó el texto, que ahora trae el conteo.
    - [x] **Políticas RLS** (2026-09-29): `supabase/tests/rls_transactions.test.sql` (pgTAP) pasa 30 de 30 contra el stack local, con `0005_transactions.sql` y `0006_transaction_item_position.sql` aplicadas. Comprueba que nadie pueda crear transacciones a nombre de otro, ponerlas en una cuenta ajena, darle a un ítem un tipo ajeno ni colgarlo de una transacción ajena, ni ver, editar o borrar lo de otro. También comprueba que se rechacen una transacción sin ítems, ítems en dos monedas, dos orígenes, quitar el último ítem, una posición negativa y escribir el monto base. Además, que una transacción y su ítem escritos en dos sentencias queden bien al commit; que un tipo con ítems no se pueda purgar sin reasignarlos; que purgar una cuenta deje sus transacciones sin ella; y que borrar un usuario se lleve todo. Se comprobó que quitar los triggers hace fallar 6 pruebas, y una clave de tipo no compuesta, 4.
    - [x] **Políticas RLS contra el proyecto real** (2026-09-29): con `0005_transactions.sql` y `0006_transaction_item_position.sql` aplicadas, `supabase test db --linked` pasa 30 de 30 en `rls_transactions`, 23 de 23 en `rls_transaction_types`, 16 de 16 en `rls_accounts` y 12 de 12 en `rls_users`.
    - [x] **Asociar ítems a otras personas, y borrar sus deudas en cascada** (2026-10-07, con RF9): cada ítem de un gasto que sale de la cuenta se adjudica por persona, por monto o porcentaje, y cada parte es una deuda a favor con el tipo, la moneda y la tasa del ítem. Editar la transacción edita esas deudas, y quitar el ítem o eliminar la transacción las elimina, conservando sus cobros. Lo cubren `debts.test.ts`, `schemas.test.ts`, `TransactionEditor.test.tsx` y `e2e/rf9-local.spec.ts`.
    - [x] **Orígenes distintos del manual** (2026-10-08, con RF10): las columnas existen y el origen se deriva de ellas, con la restricción de uno como máximo en el cliente y en Postgres. El de traspaso llegó con RF5 (2026-10-02), el de instancia con RF7 y el de pago de deuda con RF9, cada uno con su clave foránea. El aporte a un ahorro es una pata de traspaso, y es el traspaso el que sabe qué instancia ejecutó (decisión 51), así que no necesita columna propia en la transacción.
    - [x] **Bug: el formulario se reinicia al llegar por un enlace** (encontrado el 2026-10-07 con RF9, corregido el 2026-10-09 antes de RF11): cada editor llama al montarse a `load()` de los stores que usa, y `load()` ponía el estado en `loading` y vaciaba la lista aunque ya estuviera cargada, así que el formulario se desmontaba un instante y volvía con sus valores iniciales. Ahora cada store recuerda para qué usuario cargó: solo vacía y pasa a `loading` si es otro (para que la lista del anterior no se vea tras cambiar de sesión), y para el mismo relee en su lugar. Lo cubren una prueba por store, una de `TransactionEditor.test.tsx` que escribe mientras los stores se recargan bajo el formulario (sin el arreglo, el campo desaparece), y `e2e/rf9-local.spec.ts`, que ahora entra a las páginas de pago por el enlace.
    - [x] **Subida como unidad** (2026-10-14, con RF12): cada transacción sube con todos sus ítems, también los borrados, en una sola transacción de Postgres y sin `base_amount`. Lo cubren `push.test.ts`, `rows.test.ts` y `sync_push.test.sql`.
    - [x] **Bajada como unidad** (2026-10-15, con RF12): una transacción que este dispositivo también cambió se queda con la versión más nueva completa, y si gana la de la nube reemplaza el desglose local, ítems sin subir incluidos. Lo cubre `pull.test.ts`, y en navegador la compra editada sin conexión llegó con su monto nuevo al segundo dispositivo.

## RF5: Registrar Traspasos entre Cuentas

- Descripción: Un usuario puede mover dinero entre dos de sus propias cuentas, quedando registrado como un único movimiento que no afecta los presupuestos.

- Criterios de Aceptación:

    - [x] Registrar un traspaso indicando cuenta de origen, cuenta de destino, monto y fecha.
    - [x] Un traspaso genera dos transacciones vinculadas entre sí: una de salida en la cuenta de origen y una de entrada en la cuenta de destino.
    - [x] Las transacciones de un traspaso se muestran como un solo movimiento en la interfaz, sin que aparezcan como dos gastos independientes.
    - [x] Eliminar un traspaso elimina ambas transacciones; no es posible eliminar una sola de sus patas.
    - [x] Un traspaso sobrevive a la eliminación de cualquiera de sus cuentas, conservando ambas transacciones y mostrándose con la cuenta faltante indicada como eliminada.
    - [x] Los traspasos no afectan ningún presupuesto, al ser de naturaleza Traspaso (RF3).
    - [x] Si las cuentas de origen y destino tienen monedas distintas, registrar el tipo de cambio aplicado, permitiendo que los montos de ambas patas difieran.
    - [ ] Los pagos de facturaciones de tarjeta de crédito (RF2) y las ejecuciones de ahorros (RF10) se registran como traspasos.

- Verificación:

    - [x] **Suite automatizada** (2026-10-02): 45 pruebas nuevas de Vitest (501 en total), sobre la migración de la réplica de la versión 5 a la 6, el repositorio de traspasos con `fake-indexeddb`, el esquema del formulario, el store, el editor de traspasos y la lista. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: no editar ni eliminar una pata sola, dejar el traspaso sin la cuenta purgada, solo categorías de traspaso en el repositorio y en el selector, dos cuentas distintas, el tipo de cambio entre monedas, y abrir el traspaso desde cualquiera de sus patas.
    - [x] **Camino local en navegador** (2026-10-02): 3 casos de Playwright en `e2e/rf5-local.spec.ts`. Un traspaso entre una cuenta corriente y una de ahorro que se ve como una sola fila sin signo, mueve los dos saldos y persiste tras recargar; editarlo y eliminarlo con confirmación, que devuelve el dinero; y eliminar y purgar la cuenta de destino, tras lo cual el traspaso sigue con "Sin cuenta" y la cuenta de origen conserva su saldo. Consola sin errores ni advertencias. Los 21 casos de RF1 a RF4 siguen pasando.
    - [x] **Políticas RLS** (2026-10-02): `supabase/tests/rls_transfers.test.sql` (pgTAP) pasa 18 de 18 contra el stack local, con `0007_transfers.sql` aplicada. Comprueba que nadie pueda crear traspasos a nombre de otro, llevarlos a una cuenta ajena ni colgar una pata de un traspaso ajeno, ni ver, editar o borrar lo de otro. También que se rechacen un traspaso con una sola pata, uno cuyas patas no estén una en cada cuenta, y uno de una cuenta a sí misma; que el traspaso y sus patas escritos en sentencias separadas queden bien al commit; que purgar una cuenta deje solo su lado sin ella; y que borrar el traspaso se lleve sus patas. Se comprobó que quitar el trigger hace fallar 3 pruebas, y una clave de cuenta no compuesta, 1.
    - [x] **Políticas RLS contra el proyecto real** (2026-10-03): con `0007_transfers.sql` aplicada, `supabase test db --linked` pasa 18 de 18 en `rls_transfers`, 30 de 30 en `rls_transactions`, 23 de 23 en `rls_transaction_types`, 16 de 16 en `rls_accounts` y 12 de 12 en `rls_users`.
    - [x] **Fuera del presupuesto** (2026-10-03, con RF6): las patas quedan fuera de las cifras del mes por su `transferId`, aunque su categoría pase después a ser de gasto. Lo cubre `budget.test.ts`.
    - [ ] **Pagos de facturación y ahorros:** ejecutar un ahorro crea su traspaso por este mismo repositorio, con `Transfer.scheduledOccurrenceId` apuntando a la instancia (2026-10-08, con RF10). Falta el pago de una facturación, que necesita `CreditStatement`.
    - [x] **Subida como unidad** (2026-10-14, con RF12): cada traspaso sube con sus dos patas y sus ítems en una sola transacción de Postgres, y una pata nunca sube sola. Lo cubren `push.test.ts` y `sync_push.test.sql`, y en navegador un traspaso registrado en modo local llegó entero al registrarse.
    - [x] **Bajada como unidad** (2026-10-15, con RF12): un traspaso baja y se decide con sus patas y sus ítems, por la misma regla que una transacción. En navegador, el traspaso de un dispositivo llegó entero al otro.

## RF6: Visualizar Movimientos vs. Presupuesto

- Descripción: Un usuario puede visualizar los movimientos de un mes en específico, revisando a su vez los presupuestos vs. gastos y el panorama en general del mes.

- Criterios de Aceptación:

    - [x] Mostrar lista de transacciones de un mes en específico (seleccionable), pudiendo filtrar por período de fechas, nombre, tipo de transacción, cuenta, montos.
    - [x] Mostrar presupuesto vs. gasto de un mes en específico, separando por presupuesto en general como también por tipo de transacción. El presupuesto en general es la suma de todos los presupuestos de dicho mes.
    - [x] Para cada tipo, distinguir tres cifras: presupuestado, gastado (transacciones ya registradas) y comprometido (deudas en contra pendientes e instancias recurrentes pendientes del mes).
    - [x] Tanto lo gastado como lo comprometido reflejan únicamente la parte propia de un gasto compartido: lo adjudicado a otra persona se descuenta, y la cifra no cambia al pagarse la instancia ni al cobrarse la deuda.
    - [x] Poder ver, para un tipo y mes, cuánto de lo gastado fue adjudicado a otras personas, de modo que el descuento sea explicable y no un monto que no calza con las transacciones listadas.
    - [x] Mostrar el disponible real del mes como presupuestado menos gastado menos comprometido.
    - [x] Al sumar el presupuesto general y los gastos por categoría, contabilizar únicamente los tipos hoja para no duplicar los montos de los tipos padre.
    - [x] Advertir cuando un tipo supere su presupuesto, considerando gastado más comprometido.
    - [x] Mostrar el resumen de ahorros, visualizando cuanto componen del presupuesto restante del mes. Los ahorros se contabilizan a nivel de mes y no consumen el presupuesto de ninguna categoría en particular.
    - [x] Mostrar el ingreso esperado del mes, combinando las recurrencias de tipo Ingreso aún pendientes con los ingresos ya registrados.
    - [x] Mostrar cuánto queda del ingreso esperado del mes tras descontar lo gastado y lo comprometido.
    - [ ] Mostrar atajos para analizar gastos en períodos en específico en tarjetas de crédito, pudiendo comparar con una cuenta en específico para ver si lo abonado en la cuenta calza con lo gastado en la tarjeta (para abonar lo gastado en una cuota progresivamente en otra cuenta).
    - [x] El filtro por cuenta debe contemplar las transacciones de cuentas eliminadas y las que quedaron sin cuenta tras un purgado, de modo que no desaparezcan de los listados.
    - [x] Excluir de todos los cálculos de presupuesto las transacciones cuyo tipo sea de naturaleza Ingreso o Traspaso.
    - [x] Determinar la pertenencia de una transacción a un mes usando la zona horaria configurada por el usuario.

- Verificación:

    - [x] **Suite automatizada** (2026-10-03): 35 pruebas nuevas de Vitest (536 en total), sobre las cifras del mes, los filtros y su paso por la URL, el selector de mes, el resumen, la lista filtrada y la vuelta al mes de la transacción al guardar. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: dejar fuera las patas de traspaso, el mes en la zona del usuario, el presupuesto de un tipo eliminado solo hasta su mes, el gasto sin presupuesto como excedido, los totales sobre cada tipo una vez, las subcategorías dentro del filtro de su padre, "Sin cuenta" en el filtro de cuenta, el monto sin signo, el nombre sin tildes y las dos patas de un traspaso cuando pasa una.
    - [x] **Camino local en navegador** (2026-10-03): 2 casos de Playwright en `e2e/rf6-local.spec.ts`. Un presupuesto de Mascotas excedido por un gasto, una categoría sin presupuesto marcada como excedida y un sueldo fuera de las categorías, con los totales del mes, el disponible negativo y lo que queda del ingreso, y el paso del resumen a los movimientos de la categoría; y la lista que vuelve al mes de una compra pasada, cambia de mes, y filtra por nombre sin tildes y por monto, con los filtros intactos tras recargar. Consola sin errores ni advertencias. Los 24 casos de RF1 a RF5 siguen pasando: al de bienvenida de RF1 la moneda y la zona se le comprueban ahora en Ajustes, porque el resumen ya no las muestra, y los de RF4 y RF5 esperan volver a `/movimientos?mes=`.
    - [x] **Comprometido por instancias recurrentes** (2026-10-06, con RF7): las instancias pendientes de una recurrencia de gasto cuentan como comprometido de su categoría en el mes de su fecha, y una categoría que solo tiene comprometido aparece en el resumen. Las pagadas cuentan por su transacción y las omitidas no cuentan. El comprometido de cada categoría lleva a sus instancias pendientes del mes. Lo cubren `budget.test.ts`, `Dashboard.test.tsx` y el primer caso de `e2e/rf7-local.spec.ts`.
    - [x] **Parte propia de lo comprometido** (2026-10-07, con RF8): una instancia pendiente de una recurrencia repartida compromete solo la parte del usuario, y nunca menos de cero cuando los repartos se pasan. Lo cubren `budget.test.ts`, `recurrence.test.ts` y `e2e/rf8-local.spec.ts`.
    - [x] **Comprometido por deudas y lo adjudicado** (2026-10-07, con RF9): las deudas en contra abiertas comprometen su saldo en el mes de su fecha límite, nunca menos de cero; lo adjudicado a otras personas sale de lo gastado en el mes del ítem, y cada categoría lleva a las deudas que componen lo adjudicado y lo comprometido. Los cobros de deudas a favor quedan fuera de `gastado`. Lo cubren `budget.test.ts`, `Dashboard.test.tsx` y `e2e/rf9-local.spec.ts`.
    - [x] **Ahorros del mes** (2026-10-08, con RF10): el resumen muestra aparte lo que el mes ahorra, ejecutado y por ejecutar, y qué parte del disponible representa, sin tocar el disponible ni ninguna categoría. Lo cubren `savings.test.ts` (de `lib`), `Dashboard.test.tsx` y `e2e/rf10-local.spec.ts`.
    - [x] **Ingreso esperado** (2026-10-06, con RF7): suma lo recibido y lo que esperan las instancias pendientes de recurrencias de ingreso del mes, y "Queda del ingreso" se calcula sobre él. Lo cubren `budget.test.ts`, `Dashboard.test.tsx` y el primer caso de `e2e/rf7-local.spec.ts`.
    - [ ] **Atajos de tarjeta de crédito:** requieren `CreditStatement`. Mientras tanto, el filtro por cuenta y rango de fechas permite revisarlo a mano.

## RF7: Gestionar Transacciones Recurrentes

- Descripción: Un usuario puede registrar una transacción recurrente, agregando las propiedades de Nombre, Tipo, Recurrencia (Diaria, Semanal, Mensual, Anual), Fecha de Inicio, Número de repeticiones (opcional), Monto Predeterminado, Cuenta Predeterminada. Además, puede editar recurrencias ya registradas, como también eliminarlas.

- Criterios de Aceptación:

    - [x] Registro de transacción recurrente, con propiedades ya mencionadas.
    - [x] Editar una transacción recurrente ya creada.
    - [x] Eliminar una transacción recurrente, manteniendo las transacciones ya realizadas.
    - [x] Pausar y reanudar una transacción recurrente sin eliminarla, dejando de generar instancias mientras esté pausada.
    - [x] Ver las transacciones recurrentes pendientes y las futuras, con filtros de fecha, estado y otras propiedades.
    - [x] Las instancias futuras se proyectan hasta 12 meses hacia adelante, de modo que las recurrencias anuales sean visibles con anticipación.
    - [x] Cada instancia de una recurrencia tiene su propio estado: pendiente, pagada u omitida.
    - [x] Omitir una instancia puntual sin afectar las siguientes ni el conteo de repeticiones totales.
    - [x] Editar el monto o la fecha de una instancia puntual sin modificar la definición de la recurrencia.
    - [x] Marcar como pagada una instancia, añadiendo una transacción a la cual se le puedan editar sus propiedades, tal como se describe en RF4.
    - [x] Las instancias pendientes de un mes cuentan como monto comprometido contra el presupuesto de su tipo, según lo descrito en RF6.
    - [x] Las recurrencias de tipo Ingreso también proyectan instancias, y sus montos pendientes conforman el ingreso esperado del mes en vez de consumir presupuesto.
    - [x] Definir un reparto por defecto de una recurrencia de tipo Gasto hacia personas del círculo, como monto fijo o como porcentaje del monto de cada instancia.
    - [x] Al marcar una instancia como pagada, generar automáticamente una deuda a favor por cada reparto, heredando el tipo de la recurrencia y con fecha límite en la fecha de la instancia.
    - [x] Las instancias pendientes de una recurrencia con reparto cuentan como comprometido solo por la parte no adjudicada.
    - [x] Ver lo que las instancias futuras van a generar de deuda por persona, sin que esas deudas existan todavía como registros.
    - [x] Editar o eliminar un reparto afecta solo a las instancias que se paguen desde entonces; las deudas ya generadas no se modifican.

- Verificación:

    - [x] **Suite automatizada** (2026-10-06): 92 pruebas nuevas de Vitest (628 en total), sobre el calendario, la migración de la réplica de la versión 6 a la 7, el repositorio con `fake-indexeddb`, el store, los esquemas de los dos formularios, los filtros de instancias y su paso por la URL, las cifras del mes, y las tres pantallas nuevas más el pago desde el editor de transacciones. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: no pisar la fecha ni el monto de una instancia editada a mano al editar la recurrencia, omitir lo que pasó durante la pausa al reanudar, contar como comprometido solo lo pendiente, volver a dejar pendiente la instancia cuya transacción se borra, y conservar al pausar las instancias editadas a mano.
    - [x] **Camino local en navegador** (2026-10-06): 2 casos de Playwright en `e2e/rf7-local.spec.ts`, con el reloj fijo. Un arriendo de 3 cuotas y un sueldo: la lista muestra la cuota atrasada y la próxima, el resumen muestra el comprometido, el ingreso esperado y lo que queda; pagar la cuota atrasada desde lo pendiente del mes, por otro monto, y omitir la siguiente sin mover la tercera, todo intacto tras recargar y con el pago contado como gastado. Y una recurrencia que se pausa al eliminar su cuenta, que no se reanuda sin otra y vuelve a proyectar con la nueva. Consola sin errores ni advertencias. Los 26 casos de RF1 a RF6 siguen pasando; al de RF6 se le cambió "Ingresos del mes" por "Ingreso esperado".
    - [x] **Políticas RLS** (2026-10-06): `supabase/tests/rls_recurring.test.sql` (pgTAP) pasa 27 de 27 contra el stack local, con `0008_recurring.sql` aplicada, y las 6 suites 126 de 126. Comprueba que nadie pueda crear, ver, editar, omitir ni borrar recurrencias o instancias de otro, ni colgar una recurrencia de una cuenta o categoría ajena, ni una instancia de una recurrencia ajena, ni pagar con una transacción una instancia ajena; que una fecha del calendario tenga una sola instancia, que el monto sea positivo y que no termine por fecha y por repeticiones a la vez; que la instancia y su pago se escriban juntos; que purgar la cuenta deje la recurrencia sin cuenta y pausada; que un tipo no se purgue sin reasignar antes sus recurrencias, y que borrar una recurrencia del todo deje su pago como manual. Se comprobó que una clave de cuenta no compuesta y quitar el trigger de pausa hacen fallar 3 pruebas.
    - [x] **Políticas RLS contra el proyecto real** (2026-10-06): con `0008_recurring.sql` aplicada, `supabase test db --linked` pasa 27 de 27 en `rls_recurring`, y las 6 suites 126 de 126.
    - [x] **Prueba manual** (2026-10-06): en modo local, sin observaciones.
    - [x] **Reparto** (2026-10-07, con RF8): una recurrencia de gasto se reparte con personas del círculo por monto fijo o porcentaje, una vez por persona y sin pasar de 100 en porcentajes; el editor muestra la parte propia, el comprometido descuenta lo de los demás, la lista de instancias muestra la parte de cada uno, y cada persona ve lo que le tocará instancia por instancia. Lo cubren `recurring.test.ts`, `recurrence.test.ts`, `budget.test.ts`, `RecurringEditor.test.tsx`, `Occurrences.test.tsx`, `Contacts.test.tsx`, `rls_contacts.test.sql` y `e2e/rf8-local.spec.ts`.
    - [x] **Deudas del reparto** (2026-10-07, con RF9): pagar una instancia con reparto crea una deuda a favor por persona, con fecha límite en la instancia y calculada sobre lo que se pagó de verdad; el editor la muestra precargada y se puede ajustar para ese pago. Editar el reparto después no toca las deudas ya generadas. Lo cubren `debts.test.ts` y `TransactionEditor.test.tsx`.
    - [x] **Sincronización:** recurrencias e instancias suben y bajan desde RF12, y el choque del `UNIQUE (recurringTransactionId, scheduledDate)` se descarta sin error en `push_changes` (2026-10-14). `PAID` se deriva del pago y le gana a `SKIPPED` y a `PENDING`, en la nube y en cada dispositivo; sin pago vuelve a pendiente (2026-10-16, `sync_conflicts.test.sql`, `pull.test.ts`).

## RF8: Gestionar Personas

- Descripción: Un usuario puede añadir y eliminar personas a su círculo cercano, a los que podrá adjudicar deudas/transacciones y otros datos.

- Criterios de Aceptación:

    - [x] Añadir personas al círculo que no tengan cuenta en la App, registrando solo un nombre, pudiendo vincularlas a una cuenta más adelante.
    - [ ] Añadir personas al círculo, pudiendo asociarlo a una cuenta existente en la App (enviando solicitud de conexión).
    - [x] Eliminar personas del círculo. La eliminación es lógica: la persona deja de aparecer en selectores, pero su nombre sigue siendo visible en las deudas históricas que la referencian.
    - [x] Purgar definitivamente una persona eliminada, solo si no tiene deudas abiertas. Sus deudas ya saldadas se conservan sin persona asociada.
    - [ ] Al purgar una persona vinculada a una cuenta de la App, la conexión se rompe y se notifica a la contraparte.
    - [ ] Aceptar/Rechazar solicitudes de conexión, dando permisos para adjudicar deudas/transacciones automáticamente o con revisión manual.
    - [ ] El permiso de adjudicación de deudas debe tener tres estados: sin permiso, con revisión manual, y automático.
    - [ ] Cuando el permiso es con revisión manual, las deudas adjudicadas por la contraparte quedan pendientes de aprobación y no afectan ningún presupuesto hasta ser aceptadas.
    - [ ] Cuando el permiso es con revisión manual, toda edición que aumente lo adeudado (subir el monto o invertir la dirección de la deuda) vuelve a dejarla pendiente de aprobación. El resto de las ediciones se aplican directamente.

- Verificación:

    - [x] **Suite automatizada** (2026-10-07): 40 pruebas nuevas de Vitest (668 en total), sobre la migración de la réplica de la versión 7 a la 8, los repositorios de personas y de repartos con `fake-indexeddb`, el store de personas, la lectura de porcentajes y del reparto en el formulario, el cálculo de la parte de cada persona y de lo que se le proyecta, el comprometido con reparto, y las pantallas de personas, del editor de recurrencias y de las instancias. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: descontar del comprometido la parte de los demás, reducir en proporción los repartos que se pasan, borrar los repartos al purgar a la persona, dejar como lápida el reparto de quien sale, y no aceptar una persona eliminada en un reparto nuevo. De paso, la prueba del esquema de la réplica ahora fija también los índices de las tablas de RF7, que se habían quedado fuera.
    - [x] **Camino local en navegador** (2026-10-07): 1 caso de Playwright en `e2e/rf8-local.spec.ts`, con el reloj fijo. Dos personas, una Isapre repartida mitad con una y monto fijo con la otra, con la parte propia en el editor; el resumen compromete solo esa parte, la instancia muestra la de cada uno y la persona ve lo que le tocará; eliminarla mantiene su parte y purgarla, tras el aviso, la devuelve al usuario, todo intacto tras recargar. Consola sin errores ni advertencias. Los 28 casos de RF1 a RF7 siguen pasando.
    - [x] **Políticas RLS** (2026-10-07): `supabase/tests/rls_contacts.test.sql` (pgTAP) pasa 20 de 20 contra el stack local, con `0009_contacts.sql` aplicada, y las 7 suites 146 de 146. Comprueba que nadie pueda ver, agregar, renombrar ni purgar personas del círculo de otro, ni ver o cambiar sus repartos; que una persona tenga nombre y el permiso uno de sus tres estados; que un porcentaje no pase de 100 y una persona tenga una sola parte por recurrencia; que no se pueda repartir con alguien de otro círculo ni colgar un reparto de una recurrencia ajena; y que purgar a la persona o borrar la recurrencia se lleve sus repartos. Se comprobó que una clave de persona no compuesta hace fallar 2 pruebas.
    - [x] **Políticas RLS contra el proyecto real** (2026-10-07): con `0009_contacts.sql` aplicada, `supabase test db --linked` pasa 20 de 20 en `rls_contacts`, y las 7 suites 146 de 146.
    - [x] **Prueba manual** (2026-10-07): en modo local, sin observaciones.
    - [x] **Nombre en las deudas históricas y purgado con deudas** (2026-10-07, con RF9): las deudas muestran a la persona eliminada con su nombre, no se puede purgar a quien tiene deudas abiertas, y al purgarla sus deudas saldadas quedan "Sin persona (purgada)". Lo cubren `debts.test.ts`, `Contacts.test.tsx`, `rls_debts.test.sql` y `e2e/rf9-local.spec.ts`.
    - [ ] **Conexiones entre usuarios:** vincular a una cuenta de la App, las solicitudes, aceptarlas o rechazarlas, los tres permisos, la revisión manual y el aviso al purgar necesitan que la otra persona vea algo en la nube, y llegan con RF12. Hasta entonces `linkedUserId` es null y `status` y `debtPermission` valen `NONE`.
    - [x] **Sincronización:** personas y repartos suben y bajan desde RF12, y purgar a una persona se repite en los demás dispositivos; una deuda abierta que este tenía sin subir para ella queda sin persona (decisión 47, 2026-10-15, `pull.test.ts`). La que llega a la nube después del purgado también queda sin persona, y un reparto para ella no se escribe (2026-10-16, `sync_conflicts.test.sql`).

## RF9: Gestionar Deudas

- Descripción: Un usuario puede añadir, eliminar y editar deudas a favor o en contra, asociándolas a personas de su círculo y pudiendo marcarlas como pagadas total o parcialmente.

- Criterios de Aceptación:

    - [x] Ingresar deudas a favor, ingresando Nombre, Monto, Moneda, Tipo de transacción, Persona asociada, Fecha límite a pagar.
    - [x] Editar deudas a favor.
    - [x] Eliminar deudas a favor, manteniendo sus transacciones asociadas.
    - [x] Marcar como pagada una deuda a favor, añadiendo la transacción con todos sus atributos necesarios, descritos en RF4.
    - [x] Ingresar deudas en contra, ingresando Nombre, Monto, Moneda, Tipo de transacción, Persona a pagar, Fecha límite a pagar.
    - [x] Editar deudas en contra.
    - [x] Eliminar deudas en contra, manteniendo sus transacciones asociadas.
    - [x] Marcar como pagada una deuda en contra, añadiendo la transacción con todos sus atributos necesarios, descritos en RF4.
    - [x] Registrar pagos parciales de una deuda, acumulando el monto pagado y manteniendo la deuda abierta hasta cubrir el total.
    - [x] Una deuda puede originarse automáticamente al adjudicar ítems de una transacción a una persona del círculo (RF4), heredando el tipo de transacción del ítem de origen.
    - [x] Las deudas en contra pendientes cuentan como monto comprometido contra el presupuesto de su tipo en el mes de su fecha límite, según lo descrito en RF6.
    - [x] Una deuda sin fecha límite no afecta el presupuesto de ningún mes hasta que se le asigne una.
    - [ ] Una deuda compartida con una persona vinculada solo puede ser editada por quien la creó. La contraparte la ve en modo lectura, indicando quién la creó.
    - [ ] La contraparte, aunque no pueda editar la deuda, sí puede aceptarla o rechazarla y registrar pagos contra ella.
    - [ ] Eliminar una deuda compartida es potestad de quien la creó, y elimina el registro para ambas partes. La contraparte solo puede rechazarla.
    - [ ] Si la conexión con la persona se rompe, la deuda deja de estar compartida y su dueño recupera la edición completa.
    - [ ] Las ediciones de una deuda compartida se aplican directamente para ambas partes, salvo lo indicado en RF8 para el permiso con revisión manual.
    - [x] Cuando una edición deja la deuda pagada en exceso, mostrar el excedente y ofrecer generar una deuda inversa por esa diferencia, quedando ambas deudas enlazadas.
    - [x] Generar la deuda inversa es una acción explícita del usuario; una deuda sobrepagada nunca aporta presupuesto disponible.
    - [x] Las transacciones de pago ya registradas no se modifican al editar o eliminar la deuda, y siguen contabilizándose en el presupuesto del mes en que se registraron.
    - [x] Una deuda a favor originada en un ítem descuenta su monto del gasto de esa categoría en el mes del ítem, de modo que el presupuesto refleje solo la parte propia del gasto.
    - [x] Las transacciones que pagan una deuda a favor no se contabilizan en ningún presupuesto, por estar ya descontadas en el mes del gasto original. Sí afectan el saldo de la cuenta.
    - [x] Rechazar o anular una deuda a favor devuelve a la categoría, en su mes de origen, lo que no se cobró (decisión 50), advirtiendo al usuario que se van a mover cifras de un mes pasado.
    - [x] Una deuda a favor puede originarse automáticamente al pagar una instancia de una recurrencia con reparto (RF7).

- Verificación:

    - [x] **Suite automatizada** (2026-10-07): 93 pruebas nuevas de Vitest (761 en total), sobre la migración de la réplica de la versión 8 a la 9, el repositorio de deudas con `fake-indexeddb` (alta, pagos, edición, anulación, borrado, deuda inversa, adjudicación desde ítems y desde instancias repartidas, tipos y personas con deudas), las cifras del mes, los filtros de la lista y su paso por la URL, los esquemas del formulario de deudas y del reparto de un ítem, y las pantallas de deudas, del editor de transacciones, del resumen y de personas. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: dejar fuera de `gastado` los cobros de deudas a favor, dejar adjudicado solo lo cobrado de una deuda anulada, no comprometer un saldo negativo, recalcular `paidAmount` desde los pagos en vez de sumarle, bloquear el purgado de una persona con deudas abiertas, no adjudicar más que el ítem, fechar en la instancia la deuda de un reparto, y eliminar las deudas de una transacción eliminada; y que un pago se pueda corregir después de anulada o eliminada su deuda.
    - [x] **Camino local en navegador** (2026-10-07): 2 casos de Playwright en `e2e/rf9-local.spec.ts`, con el reloj fijo. Una deuda en contra que compromete su saldo y se paga en dos partes; una farmacia con un tercio adjudicado a otra persona, que sale de lo gastado y no vuelve al cobrarse, aunque el cobro entra a la cuenta; y una deuda sobrepagada convertida en su inversa, con la persona que no se purga mientras la deba y sí después de anularla, quedando sus deudas saldadas sin persona, todo intacto tras recargar. Consola sin errores ni advertencias. Las páginas de pago se abrían por su dirección para esquivar el bug del formulario que se reinicia; desde su arreglo (2026-10-09, anotado en RF4) se entra por el enlace. Los 29 casos de RF1 a RF8 siguen pasando.
    - [x] **Políticas RLS** (2026-10-07): `supabase/tests/rls_debts.test.sql` (pgTAP) pasa 28 de 28 contra el stack local, con `0010_debts.sql` aplicada, y las 8 suites 174 de 174. Comprueba que nadie pueda registrar, ver, editar ni borrar deudas de otro, ni decir que otro la creó; que una deuda sea por más de cero y en uno de los dos sentidos; que no se pueda tener una deuda con alguien de otro círculo, en una categoría ajena ni adjudicada desde un ítem ajeno, ni pagar con una transacción una deuda ajena; que `paidAmount` y el estado se deriven de los pagos, sin importar lo que mande el cliente, sumando dos pagos y descontando uno borrado; que un cobro entre a la cuenta y un pago vaya en la moneda de la deuda; que una anulada siga anulada; que no se purgue a una persona con una deuda abierta y las saldadas queden sin ella; que una categoría no se purgue sin reasignar antes sus deudas; que borrar una deuda del todo deje sus pagos como manuales, y que borrar un usuario se lleve sus deudas abiertas. Se comprobó que quitar el trigger de purgado, quitar el que deriva lo pagado y una clave de persona no compuesta hacen fallar 1, 5 y 1 pruebas.
    - [x] **Políticas RLS contra el proyecto real** (2026-10-07): con `0010_debts.sql` aplicada, `supabase test db --linked` pasa 28 de 28 en `rls_debts`, y las 8 suites 174 de 174. Para correr ahí, la prueba vuelve a `postgres` con `set local role` antes de borrar el usuario, en vez de `reset role`, que en el proyecto real deja el rol de la CLI.
    - [ ] **Prueba manual:** pospuesta por el usuario (2026-10-07) hasta poder probar la aplicación completa de punta a punta. El recorrido sugerido cubre la deuda en contra con pagos parciales y la edición de un pago, el reparto de una compra y su cobro, la recurrencia repartida, el exceso con su deuda inversa, anular y eliminar, el purgado de personas y categorías con deudas, y una deuda en otra moneda.
    - [ ] **Deudas compartidas:** que solo quien la creó la edite y la contraparte la vea en modo lectura, aceptar o rechazar, eliminar para ambas partes, recuperar la edición al romperse la conexión, y propagar las ediciones con la revisión manual de RF8 necesitan las filas espejo en la nube, y llegan con RF12. Hasta entonces `createdByUserId` es el dueño, `sharedId` es null y `approvalStatus` vale `AUTO`.
    - [x] **Pagos desde una cuenta en otra moneda** (2026-10-09, con RF11): el pago sigue en la moneda de la deuda, ahora desde cualquier cuenta, diciendo lo cargado si la cuenta está en otra (decisión 56). Una deuda de USD 50 pagada desde la Cuenta RUT queda saldada en dólares, con su monto base a la tasa en que se acordó, y la cuenta pierde lo cargado. Lo cubren `debts.test.ts`, `TransactionEditor.test.tsx` y `e2e/rf11-local.spec.ts`.
    - [x] **Sincronización:** las deudas suben y bajan desde RF12, y tras cada bajada se recalcula `paidAmount` con los pagos de todos los dispositivos, también los que este no subió todavía (2026-10-15, `pull.test.ts`). La deuda que llega a la nube para una persona ya purgada queda sin persona (decisión 47), y la de un tipo purgado pasa al comodín (2026-10-16, `sync_conflicts.test.sql`).

## RF10: Gestionar Ahorros

- Descripción: Un usuario puede añadir, editar y eliminar diversos ahorros a gestionar durante el mes, ingresándolos como transacciones.

- Criterios de Aceptación:

    - [x] Añadir un ahorro recurrente, ingresando el nombre, cuenta de destino, monto (fijo o calculado según presupuesto), fecha límite de ahorro.
    - [x] Definir la recurrencia del ahorro (Mensual, Anual u otra), con la misma semántica de instancias que RF7.
    - [x] Cuando el monto es calculado según presupuesto, el ahorro toma el presupuesto restante del mes al momento de ejecutarse, pudiendo definirse un monto mínimo y un tope máximo.
    - [x] Ofrecer un tercer modo de monto calculado según el ingreso esperado del mes: lo que reste del ingreso proyectado tras descontar lo gastado y lo comprometido.
    - [x] Cuando hay varios ahorros calculados en un mismo mes, resolverlos en orden de fecha, descontando cada uno los montos ya asignados a los anteriores.
    - [x] Los modos de monto calculado solo están disponibles para ahorros en la moneda base, por depender de cifras del mes que solo existen en esa moneda. El monto fijo funciona en cualquier moneda.
    - [x] Editar un ahorro recurrente.
    - [x] Eliminar un ahorro recurrente, manteniendo sus transacciones asociadas.
    - [x] Ejecutar un ahorro genera el traspaso hacia la cuenta de destino, según lo descrito en RF5.
    - [x] Los ahorros programados de un mes se contabilizan contra el total del mes, sin imputarse a ninguna categoría de gasto, según lo descrito en RF6.

- Verificación:

    - [x] **Suite automatizada** (2026-10-08): 47 pruebas nuevas de Vitest (808 en total), sobre la migración de la réplica de la versión 9 a la 10, el cálculo del monto del mes, el repositorio de ahorros con `fake-indexeddb` (calendario, pausa, omisión, edición de una instancia, ejecución como traspaso, deshacerla y el efecto de eliminar o purgar sus cuentas), el esquema del formulario, y las pantallas de ahorros, del editor de traspasos al ahorrar y del resumen. Se comprobó que las reglas clave hacen fallar su prueba si se rompen: descontar a cada ahorro lo que tomaron los anteriores, ordenarlos por su lugar en el calendario y no por la fecha movida, respetar el mínimo aunque no sobre nada, dejar pagada la instancia ejecutada, reabrirla al eliminar su traspaso, pausar los ahorros de una cuenta eliminada, y no mezclar sus instancias con las de las recurrencias.
    - [x] **Camino local en navegador** (2026-10-08): 1 caso de Playwright en `e2e/rf10-local.spec.ts`, con el reloj fijo. Un ahorro fijo y otro con lo que sobre del presupuesto y tope, resueltos en orden; el resumen los muestra aparte sin tocar el disponible; ejecutar el calculado mueve lo que su mes deja a la cuenta de ahorro y lo fija, y eliminar su traspaso devuelve la instancia a pendiente y calculada, todo intacto tras recargar. Consola sin errores ni advertencias. Abre la página de ahorrar por su dirección, por el bug anotado en RF4, y lleva `test.slow()` por ser el recorrido más largo de la suite. Los 31 casos de RF1 a RF9 siguen pasando.
    - [x] **Políticas RLS** (2026-10-08): `supabase/tests/rls_savings.test.sql` (pgTAP) pasa 17 de 17 contra el stack local, con `0011_savings.sql` aplicada, y las 9 suites 191 de 191. Comprueba que nadie pueda registrar, ver ni editar ahorros de otro, ni ahorrar hacia una cuenta ajena; que un ahorro vaya entre dos cuentas distintas, sea fijo o calculado sin monto fijo, y con un mínimo que no pase del tope; que una instancia calculada lleve 0 hasta ejecutarse y una ejecutada haya movido algo; que una fecha del calendario tenga una sola instancia, que una instancia pertenezca a una recurrencia o a un ahorro y no cuelgue de uno ajeno; que purgar una cuenta deje sus ahorros sin ella y pausados, y que borrar un ahorro del todo se lleve sus instancias. Se comprobó que quitar el trigger de pausa y el `check` de un solo padre hacen fallar 1 prueba cada uno.
    - [x] **Políticas RLS contra el proyecto real** (2026-10-08): con `0011_savings.sql` aplicada, `supabase test db --linked` pasa 17 de 17 en `rls_savings`, y las 9 suites 191 de 191.
    - [ ] **Prueba manual:** pospuesta, como la de RF9, hasta poder probar la aplicación completa de punta a punta.
    - [ ] **Lista de instancias:** las de los ahorros se ven y se ejecutan en su propia ficha, no en `/recurrentes/instancias`, cuyos filtros son de categoría y recurrencia, que un ahorro no tiene.
    - [x] **Sincronización:** ahorros e instancias suben y bajan desde RF12, con el choque de fechas descartado como en RF7. La instancia ejecutada por un traspaso vivo queda pagada, con el monto que llegó, aunque otro dispositivo la haya omitido después (2026-10-16, `sync_conflicts.test.sql`, `pull.test.ts`).

## RF11: Gestionar Múltiples Monedas

- Descripción: Un usuario puede operar con cuentas y transacciones en distintas monedas, viendo siempre los presupuestos y totales consolidados en su moneda base.

- Criterios de Aceptación:

    - [x] Definir una moneda base por usuario, en la que se expresan todos los presupuestos y totales consolidados.
    - [x] Registrar transacciones en una moneda distinta a la de su cuenta y a la moneda base.
    - [x] Al registrar una transacción en moneda extranjera, almacenar el monto convertido a la moneda base junto al tipo de cambio aplicado, de modo que los reportes históricos no cambien si el tipo de cambio se mueve.
    - [x] El tipo de cambio se ingresa manualmente al registrar la transacción, precargando como sugerencia el último valor usado para esa moneda.
    - [x] Permitir corregir manualmente el tipo de cambio de una transacción ya registrada, recalculando su monto en moneda base.
    - [x] Registrar deudas en una moneda distinta a la base, almacenando junto a ellas el tipo de cambio aplicado y los montos convertidos, con el mismo criterio que las transacciones.
    - [x] Una deuda originada al adjudicar un ítem usa el mismo tipo de cambio que el ítem, para que lo adjudicado descuente exactamente la parte que corresponde del gasto.
    - [x] Las instancias futuras de recurrencias y ahorros en moneda extranjera se proyectan con el último tipo de cambio conocido para esa moneda, actualizándose mientras sigan pendientes.
    - [x] Al marcar pagada una instancia proyectada, el tipo de cambio que vale es el ingresado en su transacción, no el usado para proyectarla.
    - [x] Los presupuestos se definen exclusivamente en la moneda base.

- Verificación:

    - [x] **Moneda base por usuario** (2026-08-23, con RF1): se elige en el onboarding y se edita en Ajustes, persiste en la réplica local tras recargar y se sube como `users.base_currency`. Lo cubren la prueba en navegador y la suite de RF1.
    - [x] **Presupuestos y totales en moneda base** (2026-10-09, con RF3 y RF6): el presupuesto de una categoría se escribe en la moneda base sin moneda que elegir, y las cifras del mes suman `baseAmount`. Lo cubren `TransactionTypeEditor.test.tsx` (con una moneda base que no es CLP) y `budget.test.ts`.
    - [x] **Transacciones en la moneda de una cuenta extranjera** (2026-09-29, con RF4): en una cuenta cuya moneda no es la base, el formulario pide el tipo de cambio y el ítem guarda el monto base congelado a esa tasa; editar la tasa lo recalcula. Lo cubren `transactions.test.ts`, `TransactionEditor.test.tsx` y `rls_transactions.test.sql` (la columna generada de Postgres).
    - [x] **Moneda distinta a la de la cuenta** (2026-10-09): una transacción elige su moneda, que empieza siendo la de la cuenta, y en otra pide lo cargado a la cuenta, guardado como `accountRate` (decisión 55). El saldo suma lo cargado; la tasa a base se deriva de lo cargado en una cuenta en moneda base, es 1 en una transacción en moneda base, y se pide aparte solo cuando ninguna lo está. Editar corrige lo cargado, y volver a la moneda de la cuenta lo quita. La réplica pasa a la versión 11. Lo cubren `transactions.test.ts`, `schemas.test.ts`, `TransactionEditor.test.tsx` y `db.test.ts`.
    - [x] **Tasa precargada** (2026-10-09): la última tasa ingresada en una transacción para esa moneda se sugiere al registrar una transacción, una deuda o un traspaso entre dos monedas extranjeras, y al cambiar de moneda o de cuenta de origen; al editar se conserva la guardada (decisión 57). Un pago de deuda sin ninguna tasa conocida parte de la de la deuda. Lo cubren `TransactionEditor.test.tsx`, `Debts.test.tsx` y `TransferEditor.test.tsx`.
    - [x] **Deudas en otra moneda y adjudicadas con la tasa del ítem** (2026-10-07, con RF9): una deuda guarda su tasa congelada y sus montos base, y la que nace de adjudicar un ítem hereda la tasa del ítem. Lo cubre `debts.test.ts`.
    - [x] **Instancia pagada con la tasa de su transacción** (2026-10-09): una instancia proyectada a 940 y pagada a 990 cuenta 19.800 en su transacción, y las pendientes se reproyectan con la nueva. Lo cubre `recurring.test.ts`; la ejecución de un ahorro con la tasa de su traspaso quedó probada con RF10.
    - [x] **Políticas en Postgres** (2026-10-09): con `0012_currencies.sql` aplicada en el stack local, `rls_transactions.test.sql` pasa 38 de 38 y las 9 suites 199 de 199. Comprueba que una transacción en otra moneda que su cuenta exija lo cargado, que no lo tenga si va en la moneda de la cuenta, que en una cuenta en moneda base la tasa de los ítems sea la de lo cargado, que tres monedas distintas funcionen, y que una cuenta con transacciones no cambie de moneda mientras una vacía sí. Se comprobó que quitar los tres triggers hace fallar 4 pruebas de RF11 (y los conteos que dependen de ellas).
    - [x] **Camino local en navegador** (2026-10-09): 1 caso de Playwright en `e2e/rf11-local.spec.ts`. Un libro de USD 20 cargado como $19.000 a la Cuenta RUT, sin tipo de cambio que escribir, que baja el saldo en eso; una deuda en dólares que parte con la tasa de 950 recién usada; y su pago desde la Cuenta RUT, entrando por el enlace, saldado en dólares y con lo cargado descontado de la cuenta, todo intacto tras recargar. Consola sin errores ni advertencias.
    - [x] **Políticas contra el proyecto real** (2026-10-10): `0012_currencies.sql` aplicada en el proyecto hospedado; `supabase test db --linked` pasa las 9 suites, 199 de 199.
    - [ ] **Prueba manual:** pospuesta, como las de RF9 y RF10, hasta poder probar la aplicación completa de punta a punta.
    - [ ] **Recurrencias en otra moneda que su cuenta:** una suscripción en dólares a una tarjeta en pesos sigue siendo en la moneda de la cuenta; quedó fuera de RF11 por decisión del usuario. Pagar cada instancia sí puede ir en otra moneda.
    - [x] **Sincronización** (2026-10-15, con RF12): `account_rate` sube y baja con su transacción, así que la última tasa sugerida sale también de lo registrado en otros dispositivos.
    - [x] **Proyección de recurrencias en moneda extranjera** (2026-10-06, con RF7): sus instancias pendientes se proyectan con la última tasa ingresada para esa moneda, y se vuelven a proyectar cuando se ingresa una más nueva; las pagadas no cambian. Sin ninguna tasa conocida, la recurrencia pide una de referencia (decisión 44). Al pagar, la transacción precarga la tasa proyectada y vale la que quede escrita. Lo cubren `recurring.test.ts` y `RecurringEditor.test.tsx`.
    - [x] **Proyección de ahorros en moneda extranjera** (2026-10-08, con RF10): un ahorro fijo en otra moneda proyecta sus instancias con la última tasa ingresada o, mientras no haya ninguna, con su tasa de referencia, y la ejecutada queda con la tasa de su traspaso. Lo cubren `savings.test.ts` de `lib` y de `repositories`.

## RF12: Sincronizar Datos entre Dispositivos

- Descripción: Un usuario con cuenta puede usar la aplicación sin conexión y ver sus cambios reflejados en todos sus dispositivos al recuperarla.

- Criterios de Aceptación:

    - [x] Todas las operaciones de escritura funcionan sin conexión, encolándose localmente hasta poder sincronizarse.
    - [x] Al recuperar la conexión, los cambios locales pendientes se envían a la nube y los cambios remotos se descargan, sin intervención del usuario.
    - [x] Las eliminaciones se propagan a todos los dispositivos, incluidos los que estaban sin conexión al momento de eliminar.
    - [x] Ante ediciones concurrentes del mismo registro en dos dispositivos, gana la edición más reciente según la marca de tiempo del dispositivo que la hizo, no la del momento en que llegó al servidor.
    - [ ] Notificar al usuario cuando la resolución descarte una edición local suya que aún no se había sincronizado.
    - [x] Una transacción y su desglose se resuelven como una unidad: nunca puede quedar un desglose mezclado entre dos versiones ni una transacción sin ítems.
    - [x] Los pagos parciales de una deuda registrados sin conexión en dispositivos distintos se suman, sin que ninguno se pierda.
    - [x] Una instancia recurrente marcada como pagada en un dispositivo y omitida en otro queda como pagada, para no dejar su transacción sin respaldo.
    - [x] Las transacciones creadas sin conexión contra un tipo que fue purgado mientras tanto se reasignan al mismo comodín que recibió al resto (RF3), en vez de rechazarse.
    - [x] El reloj de un dispositivo desajustado no puede hacer que sus cambios ganen indefinidamente: el servidor rechaza marcas de tiempo muy adelantadas respecto de la suya.
    - [ ] Un usuario solo puede leer y escribir sus propios datos, salvo los que le hayan sido compartidos explícitamente por una conexión aceptada (RF8).
    - [ ] Mostrar el estado de sincronización: sin conexión, sincronizando, o al día.

- Verificación:

    - [x] **Cola y subida, suite automatizada** (2026-10-14, etapa 1): 41 pruebas nuevas de Vitest (884 en total), sobre la cola (una entrada por fila, en el orden de su primera escritura, en la misma transacción que la escritura, el purgado como eliminación, y sin anotar el vaciado ni las migraciones de esquema), el encolado de la réplica una vez por usuario y delante de lo pendiente, la forma de las filas de las 14 tablas contra las columnas de Postgres, las unidades de transacción y de traspaso, el orden de las filas que se apuntan dentro de un lote, lo que se edita mientras sube, lo rechazado apartado sin frenar lo demás, la nube que no responde, y el ciclo que sube al arrancar, tras una escritura y al volver la conexión, solo con sesión. La réplica pasa a la versión 12. Se comprobó, rompiendo el código a propósito, que cada regla clave hace fallar su prueba.
    - [x] **Subida en Postgres** (2026-10-14): `supabase/tests/sync_push.test.sql` (pgTAP) pasa 25 de 25 contra el stack local con `0013_sync.sql` aplicada, y las 10 suites 224 de 224. Comprueba que solo una sesión iniciada sube; que una edición más vieja o igual de vieja que la guardada pierda y lo diga; que `synced_at` lo selle el servidor y avance con cada escritura; que nadie suba filas a nombre de otro ni se adueñe de una ajena por su id; que una transacción con sus ítems y un traspaso con sus patas pasen los chequeos diferidos; que una versión vieja de una transacción no escriba ninguno de sus ítems y una más nueva, aunque solo edite un ítem, reemplace el desglose entero; que una segunda instancia para la misma fecha se descarte sin error; y que purgar un tipo reasigne al comodín lo que el dispositivo no conocía. Se comprobó que quitar la comparación de `updatedAt`, la lápida de los ítems que faltan, la decisión por unidad y la reasignación hace fallar sus pruebas.
    - [x] **Sin conexión y de vuelta, contra el stack local** (2026-10-14): con la API detenida, editar una compra la deja en la cola; al volver la conexión sube sola y Postgres queda con el monto nuevo. Esta prueba encontró que, abierta sin conexión, la aplicación arrancaba como local y el ciclo de subida no corría al reconectar; corregido (decisión 62) y cubierto por `sync.test.ts`.
    - [x] **Bajada y borrados, suite automatizada** (2026-10-15, etapa 2): 35 pruebas nuevas de Vitest (919 en total), sobre lo que baja sin volver a subir, el margen del marcador, la edición local más nueva que se queda y la más vieja que se reemplaza y se anota como descartada, la transacción reemplazada entera o conservada entera, `paidAmount` recalculado con pagos de dos dispositivos, los purgados de cuenta, tipo y persona repetidos aquí, la nube que no responde sin tocar la réplica, la traducción de las filas de Postgres, el dispositivo nuevo que baja todo antes de entrar, la recarga que conserva lo pendiente, el ciclo que baja antes de subir y recarga las pantallas, y cerrar sesión que sube primero o se queda. Se comprobó, rompiendo el código a propósito, que cada regla hace fallar su prueba.
    - [x] **Registro de purgados en Postgres** (2026-10-15): `supabase/tests/sync_purges.test.sql` pasa 10 de 10 contra el stack local con `0014_purges.sql` aplicada, y las 11 suites 234 de 234. Comprueba que purgar una cuenta, un tipo o una persona deje su registro, el de un tipo con el comodín que recibió sus referencias; que solo se lea el propio; que nadie lo escriba a mano; y que borrar un usuario entero no registre nada ni falle. Se comprobó que quitar la excepción del usuario borrado y la búsqueda del comodín hace fallar sus pruebas.
    - [x] **Dos dispositivos, contra el stack local** (2026-10-15): dos orígenes del navegador como dos dispositivos. El nuevo inicia sesión y baja todo antes de entrar, sin duplicar los tipos predeterminados ni dejar nada en la cola; un cambio de nombre en uno aparece en el otro, también con la pantalla ya abierta al volver el foco; y una cuenta creada en uno, que llegó al otro, desaparece allí al purgarla.
    - [ ] **Cerrar sesión sin conexión:** hoy no deja cerrar sesión si quedan cambios sin subir y lo explica; lo rechazado por la nube no lo impide y se pierde al cerrar. Ofrecer "cerrar igual" y avisar lo rechazado queda para la cuarta etapa.
    - [x] **Conflictos y sus excepciones, suite automatizada** (2026-10-16, etapa 3): 12 pruebas nuevas de Vitest (931 en total), sobre la instancia pagada aquí que sigue pagada aunque baje una omisión más nueva, la que vuelve a pendiente cuando otro dispositivo borró su pago, el ahorro ejecutado en otro dispositivo que queda pagado con lo que llegó, la edición pendiente de una fila purgada que se descarta y se anota, lo que perdió al subir anotado como descartado, lo que la nube no tomó por un purgado quitado también aquí, lo adelantado vuelto a sellar y subido otra vez en la misma vuelta con su lápida, el desfase que no se corrige mientras el servidor lo acepta y se afina una vez empezado, y pagar una instancia que no se anota como descartado. La réplica pasa a la versión 13. Se comprobó, rompiendo el código a propósito, que cada regla hace fallar su prueba.
    - [x] **Conflictos en Postgres** (2026-10-16): `supabase/tests/sync_conflicts.test.sql` pasa 34 de 34 contra el stack local con `0015_conflicts.sql` aplicada, y las 12 suites 268 de 268. Comprueba que una omisión más nueva no le quite el estado a una instancia pagada, pero sí deje su fecha y su marca de tiempo; que dos pagos de la misma instancia se conserven y borrar uno la deje pagada; que sin pago vuelva a pendiente sin mover su marca; que un ahorro ejecutado quede pagado con lo que llegó; que una cuenta o un tipo purgados, también un predeterminado, no revivan por una edición pendiente; que un presupuesto de un tipo purgado y un reparto de una persona purgada no se escriban y se digan; que un ítem pase al comodín, una subcategoría quede como raíz, una transacción sin cuenta con su propia marca, una recurrencia en pausa y una deuda sin persona; que lo sellado más de 5 minutos adelante vuelva como adelantado sin escribirse, también una transacción entera, y lo sellado 4 minutos adelante se acepte; que una unidad con la misma marca que la guardada no se escriba ni se diga perdida; que purgar una cuenta deje sin ella lo que ya estaba en la nube con una marca más nueva; que cada respuesta traiga la hora del servidor; y que borrar un usuario entero siga funcionando. `sync_push.test.sql` cambió una marca de 2099 por una a un minuto, para que lo que pruebe siga siendo el RLS y no el reloj, y ahora espera que una versión igual de nueva que la guardada no vuelva como perdida. Se comprobó que quitar los triggers que derivan `PAID`, el seguimiento de los purgados y la consulta a `purges` hace fallar sus pruebas.
    - [x] **Conflictos con dos dispositivos, contra el stack local** (2026-10-16): con la API detenida, una instancia pagada en uno y omitida después en el otro queda pagada en los dos y en Postgres, con la fecha de la omisión. Una compra hecha en una cuenta que el otro purga, subida justo después del purgado sin bajar antes (con el candado de la sincronización tomado a mano para forzar el orden), llega a la nube sin cuenta y con su propia marca en vez de rechazarse, y el dispositivo que la hizo la deja sin cuenta al bajar. Con el reloj de uno adelantado 10 minutos, renombrar una cuenta vuelve como adelantada, se sella otra vez con la hora real, sube y aparece en el otro; la corrección vuelve a cero en la respuesta siguiente cuando el reloj se arregla. Esta prueba encontró dos problemas, corregidos en `0015` y cubiertos por pgTAP: registrarse anotaba como descartada la fila del usuario, que subía dos veces con la misma marca; y una compra bajada con la cuenta puesta justo después de purgarla aquí quedaba apuntando a la cuenta para siempre, porque el `SET NULL` de la clave foránea no movía la marca.
    - [ ] **Estado en la interfaz:** sin conexión, sincronizando o al día; el aviso de lo descartado, que la tercera etapa ya anota en `discarded`, y de la instancia pagada dos veces; cerrar sesión con cambios pendientes; y la prueba end-to-end con dos dispositivos. Cuarta etapa.
    - [x] **Proyecto real** (2026-10-14): `0013_sync.sql` aplicada en el proyecto hospedado; `supabase test db --linked` pasa las 10 suites, 224 de 224.
    - [x] **Proyecto real, etapa 2** (2026-10-15): `0014_purges.sql` aplicada en el proyecto hospedado; `supabase test db --linked` pasa las 11 suites, 234 de 234.
    - [x] **Proyecto real, etapa 3** (2026-10-16): `0015_conflicts.sql` aplicada en el proyecto hospedado; `supabase test db --linked` pasa las 12 suites, 268 de 268.
