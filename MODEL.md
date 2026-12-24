# Modelo de Datos

Estado actual del modelo que soporta los requisitos de [FEATURES.md](FEATURES.md). Este documento es la fuente de verdad; se actualiza cuando el modelo cambia.

## Convenciones

Aplican a todas las entidades y no se repiten en las definiciones:

- `id: ID [PK]` — identificador único propio, incluso en entidades con clave natural compuesta.
- `createdAt: Date`, `updatedAt: Date`.
- `deletedAt: Date?` — borrado lógico. Necesario para RF12: un borrado físico no se puede propagar a un dispositivo que estaba sin conexión cuando ocurrió.
- Persistencia en Supabase (Postgres). Cada entidad con `userId` lleva una política RLS `userId = current_user_id()`, no `userId = auth.uid()` (decisión 20).
- Todos los montos consolidados se expresan en `User.baseCurrency`.

## Decisiones

Las decisiones de diseño que explican por qué el modelo es como es. Se listan en el orden en que se tomaron.

| # | Decisión | Consecuencia |
|---|---|---|
| 1 | El presupuesto de un tipo padre es la suma de sus hijas | Solo los tipos hoja pueden tener presupuesto propio |
| 2 | Toda transacción tiene al menos un `TransactionItem` | `Transaction` no lleva `amount`, `currency` ni `typeId` |
| 3 | Un traspaso son dos transacciones | Existe `Transfer` para agruparlas y guardar el tipo de cambio |
| 4 | Supabase como backend | `deletedAt` para tombstones, RLS por `userId`, `User.uid` → `auth.users.id` |
| 5 | Una deuda entre usuarios conectados son dos filas espejo | `Debt` usa `userId + contactId + direction` |
| 6 | Eliminar conserva el historial | Borrado lógico en `Account`, `TransactionType` y `Contact`, con purgado aparte |
| 7 | Las ediciones se propagan directo a la fila espejo | Salvo aumentos bajo `MANUAL_REVIEW`; el exceso pagado genera una deuda inversa opcional |
| 8 | El tipo de cambio se ingresa manualmente | Sin entidad `ExchangeRate` ni dependencia de una API externa |
| 9 | Ocurrencias perezosas con horizonte de 12 meses | `UNIQUE (padre, scheduledDate)` para que la generación sea idempotente |
| 10 | Solo el creador edita una deuda compartida | `Debt` lleva `createdByUserId` y `sharedId` |
| 11 | Los meses pasados no cambian de presupuesto solos | El presupuesto constante vive en `BudgetRule` con `validFrom` |
| 12 | Ahorros e ingresos se calculan a nivel mes, no por categoría | Fuera de `comprometido(T, M)`; habilita el modo de ahorro `REMAINING_INCOME` |
| 13 | El purgado reasigna a un tipo comodín en vez de exigirlo a mano | `TransactionType.isSystem` marca un comodín no eliminable por cada `TypeKind` |
| 14 | El reparto de un gasto compartido se declara en la recurrencia, no en cada deuda | `RecurringSplit` genera las deudas a favor al pagar cada instancia |
| 15 | El presupuesto refleja solo la parte propia de un gasto compartido | `adjudicado(T, M)` descuenta de `gastado`; los pagos de deudas a favor quedan fuera |
| 16 | Una ocurrencia futura proyecta con la última tasa conocida, no con una congelada | `ScheduledOccurrence` lleva `exchangeRate` re-resoluble mientras esté `PENDING` |
| 17 | Última escritura gana, salvo agregados, acumuladores y transiciones con efecto | `updatedAt` lo sella el cliente; `Debt.paidAmount` pasa a ser derivado |
| 18 | La identidad existe sin cuenta | `User.uid` y `User.email` son opcionales; el `id` local sobrevive al registro |
| 19 | Los permisos de tabla se declaran en cada migración, no se heredan del entorno | `revoke all` + `grant` explícito a `authenticated`; `anon` no recibe nada y nadie recibe `TRUNCATE`, que salta el RLS |
| 20 | El RLS compara `userId` con el `id` local del usuario de la sesión, no con `auth.uid()` | `public.current_user_id()` resuelve `users.id` desde `auth.uid()`, y toda política sobre una tabla con `userId` la usa |
| 21 | Toda cuenta tiene saldo inicial, también las de crédito | `Account.initialBalance` no es nullable; en crédito es la deuda inicial con signo negativo, y el cupo disponible es `creditLimit + saldo` |
| 22 | Solo la tarjeta de crédito tiene facturación | `statementClosingDay`, `paymentDueDay` y `paymentAccountId` existen solo en `CREDIT_CARD`; la línea de crédito tiene cupo pero no facturación |
| 23 | El purgado de una cuenta también alcanza a lo que llega tarde | Al sincronizar, una referencia a una cuenta purgada se pone en null en vez de rechazarse, como el comodín de la decisión 13 |
| 24 | Cambiar la naturaleza de un tipo reclasifica su historial | La naturaleza no se congela en cada ítem: se lee del tipo. La interfaz avisa antes de guardar que cambian las cifras de meses pasados, y las subcategorías cambian junto con su padre |
| 25 | Las filas que varios dispositivos pueden crear por su cuenta llevan un id derivado | UUID v5 a partir del usuario y la clave del tipo predeterminado, o del tipo y el mes del presupuesto. Dos dispositivos sin conexión escriben la misma fila, y sincronizar la funde en vez de duplicarla o chocar con el `UNIQUE` |
| 26 | Los tipos predeterminados se crean cuando el usuario no tiene ninguno | Como los comodines no se purgan, "cero tipos" solo puede significar "nunca creados". Cubre a los usuarios anteriores a RF3 y a la réplica vaciada al iniciar sesión, sin resucitar un predeterminado purgado |
| 27 | Una hoja con presupuesto que recibe su primera subcategoría se lo traspasa | Ningún mes cambia su total. Si las dos tienen presupuesto propio, anidar se rechaza y el usuario elige cuál quitar |
| 28 | Una subcategoría eliminada conserva su padre; un padre eliminado promueve a todas sus hijas | Eliminar una hija no cambia el presupuesto histórico del padre, que es la suma de sus hijas. Al restaurarla vuelve bajo su padre, salvo que este haya recibido mientras tanto presupuesto propio |
| 29 | Solo un tipo sin presupuesto puede dejar de ser gasto | Existe "quitar presupuesto", que marca como borradas todas las reglas y excepciones del tipo, también las de meses pasados, y se pide antes del cambio de naturaleza |
| 30 | El monto de un ítem lleva signo, visto desde la cuenta | `TransactionItem.amount` es negativo si sale y positivo si entra. La naturaleza del tipo solo dice dónde se cuenta: cambiarla no mueve saldos, una devolución en un gasto lo rebaja sola, y las dos patas de un traspaso (RF5) comparten tipo con signos opuestos. `gastado` es `−Σ baseAmount`. La interfaz pide el monto en positivo y un sentido, precargado según la naturaleza |
| 31 | Una hoja que recibe su primera subcategoría le traspasa también sus ítems | Igual que el presupuesto (decisión 27): los ítems pasan a la hija y ningún mes cambia su total, porque un ítem en un padre no lo sumaría ninguna hoja. Una hija restaurada vuelve como raíz si su padre ganó ítems propios mientras tanto |
| 32 | `TransactionItem` repite el `userId` de su transacción | Permite claves foráneas compuestas `(typeId, userId)` y `(transactionId, userId)`, que impiden colgar un ítem de un tipo o una transacción ajenos, y una política RLS directa en vez de una que pase por la transacción |
| 33 | Los ítems de una transacción guardan su orden | `TransactionItem.position` es la posición en el desglose, desde 0, tal como se escribió. Los ids son aleatorios, así que sin ella el desglose volvía en otro orden y editar por posición tocaba el ítem equivocado |
| 34 | Las patas de un traspaso comparten una categoría de naturaleza Traspaso que elige el usuario | Cada pata tiene un solo ítem, en la misma categoría. Por defecto es el comodín Traspaso, pero un traspaso a la cuenta de ahorro puede ir como Ahorro. No se acepta una de gasto o ingreso, que lo haría contar como movimiento del mes |
| 35 | El nombre de un traspaso vive en sus patas | `Transfer` no lleva `name`: las dos patas y sus ítems repiten el que se escribió, "Traspaso" por defecto, y la interfaz lo lee de la pata de salida |
| 36 | Las dos patas de un traspaso pesan lo mismo en moneda base, con signo opuesto | La pata en moneda base convierte a 1 y la otra deriva su tasa de lo enviado y lo recibido. Si ninguna está en moneda base, se pide la tasa de la de origen. `Transfer.exchangeRate` es lo recibido sobre lo enviado, y es null en la misma moneda, donde lo enviado y lo recibido deben coincidir |
| 37 | Un tipo eliminado conserva su presupuesto hasta el mes en que se eliminó | Desde el mes siguiente no suma presupuesto, pero sus gastos siguen contando en su mes. Así los meses cerrados no cambian (RF3) y el presupuesto no se arrastra para siempre. El mes de la eliminación se lee en `User.timezone` |
| 38 | Gastar en una categoría sin presupuesto es excederla | `disponible` toma el presupuesto ausente como 0, y la categoría aparece en el resumen marcada como excedida |
| 39 | Una ocurrencia separa su lugar en el calendario de su fecha de vencimiento | `scheduledDate` es la identidad, la del `UNIQUE` y la del id derivado, y no cambia. `date` es cuándo vence y se puede mover. `edited` marca las que el usuario tocó a mano, que regenerar no pisa. Con una sola fecha, mover una instancia hacía que la siguiente regeneración creara otra en el lugar original |
| 40 | `ScheduledOccurrence` repite el `userId` de su recurrencia | Como `TransactionItem` (decisión 32): clave compuesta hacia la recurrencia, una política RLS directa, y la transacción que paga una ocurrencia solo puede apuntar a una del mismo usuario |
| 41 | Pausar quita las instancias pendientes desde hoy, y reanudar omite lo que pasó en la pausa | Las atrasadas y las editadas a mano se quedan. Las fechas que pasaron en pausa se registran como `SKIPPED`: gastan su repetición, y la serie termina donde habría terminado. Una recurrencia nueva con inicio en el pasado genera esas fechas como atrasadas, no las descarta |
| 42 | Borrar la transacción que pagó una instancia la deja pendiente de nuevo | Si no, la instancia quedaría pagada sin nada que lo respalde. Si la recurrencia ya se eliminó, la instancia se va con ella |
| 43 | Solo se repiten gastos e ingresos, y el monto de la recurrencia va en positivo | La naturaleza de la categoría pone el signo al pagar (decisión 30). Un tipo con recurrencias no puede pasar a ser traspaso: el traspaso recurrente es el ahorro de RF10 |
| 44 | Una recurrencia en moneda extranjera guarda una tasa de referencia | `RecurringTransaction.referenceRate` proyecta mientras el usuario no haya ingresado ninguna tasa para esa moneda, y desde entonces manda la última ingresada (decisión 16). La interfaz la pide solo si no hay ninguna, pero se guarda siempre, para que la proyección nunca se quede sin tasa |
| 45 | El dueño de un `Contact` es `userId`, no `ownerId` | Igual que en las demás entidades: la política RLS `userId = current_user_id()`, los índices y los repositorios usan el mismo nombre. `linkedUserId` sigue siendo la cuenta de la App con que se vincula |
| 46 | Eliminar una persona deja vigentes sus repartos; purgarla se los lleva | Eliminarla la saca de los selectores, pero lo acordado no cambió: sus repartos siguen descontándose del comprometido, y el aviso dice cuántas recurrencias comparte. Purgarla borra sus repartos en cascada, y la confirmación los cuenta: esa parte vuelve a ser del usuario |
| 47 | Una deuda abierta que llega después de purgar a su persona queda sin persona | Como las cuentas purgadas (decisión 23): al sincronizar, `contactId` queda en null en vez de rechazarse. La interfaz la muestra como "Sin persona (purgada)" y pide asignarle otra antes de pagarla. Se aplica con RF12 |
| 48 | `RecurringSplit` repite el `userId` de su recurrencia, y su id se deriva de la recurrencia y la persona | Claves compuestas hacia la recurrencia y la persona, que impiden repartir con alguien de otro círculo, y una política RLS directa. Dos dispositivos que reparten con la misma persona escriben la misma fila (decisión 25) |
| 49 | Cuando los repartos piden más que la instancia, cada uno se reduce en proporción | La parte propia nunca queda negativa, y lo que se proyecta por persona suma exactamente la instancia. Con montos fijos que se pasan, o fijos y porcentajes que juntos se pasan, nadie se queda con todo por estar primero |
| 50 | Una deuda a favor anulada o eliminada deja adjudicado lo que ya se cobró | Sus cobros siguen fuera del presupuesto, como todo pago de una deuda a favor. Si el gasto volviera entero a la categoría, lo cobrado no se descontaría en ninguna parte y el usuario cargaría con plata que sí recibió. Solo vuelve al gasto lo que nadie va a pagar |
| 51 | El traspaso que ejecuta un ahorro sabe qué instancia ejecutó | `Transfer.scheduledOccurrenceId`. Las patas siguen teniendo un solo origen, el traspaso, en vez de un `scheduledOccurrenceId` que chocaría con `transferId`. Eliminar el traspaso deja la instancia pendiente otra vez (decisión 42), y editarlo actualiza lo que movió |
| 52 | Un ahorro tiene cuenta de origen y termina como una recurrencia | `SavingSchedule.sourceAccountId` es de dónde sale la plata, cambiable al ejecutar; eliminar o purgar cualquiera de las dos cuentas lo pausa. Lleva `totalRepetitions` junto a `endDate`, con la semántica de RF7, y `referenceRate` para proyectar un monto fijo en otra moneda (decisión 44) |
| 53 | La instancia de un ahorro calculado guarda 0 hasta ejecutarse | Su monto lo resuelven las cifras de su mes cada vez que se mira, y queda fijo al ejecutarla con lo que llegó a destino. Un monto puesto a mano la vuelve fija; editarla con 0 solo mueve su fecha. El mínimo se respeta aunque no sobre nada, y sin mínimo el resultado nunca baja de cero |
| 54 | La moneda de una cuenta queda fija desde que algo se registra en ella | Sus transacciones, sus recurrencias y los ahorros que recibe guardan montos en esa moneda, y cambiarla los convertiría en montos de otra sin tocar una cifra. Mientras no tenga nada, se puede cambiar. Las transacciones eliminadas y las recurrencias o ahorros eliminados no la fijan |
| 55 | Una transacción en otra moneda que su cuenta dice cuánto llegó a la cuenta | `Transaction.accountRate` es cuántas unidades de la moneda de la cuenta vale 1 de la de sus ítems, y es null cuando son la misma. El saldo suma `amount × accountRate`. La interfaz pide lo cargado a la cuenta y deriva la tasa. Como en un traspaso (decisión 36), en una cuenta en moneda base esa misma tasa es la de los ítems y no se pide aparte; solo se pide cuando ni la transacción ni la cuenta están en moneda base. Va en la transacción y no en cada ítem porque todos comparten moneda, y no como monto porque la transacción no guarda montos (decisión 2) |
| 56 | El pago de una deuda va en la moneda de la deuda, desde cualquier cuenta | Sus ítems están en la moneda de la deuda y `paidAmount` los suma sin convertir; si la cuenta está en otra moneda, el pago dice lo cargado como cualquier transacción (decisión 55). Convertir un pago en pesos a la tasa congelada de una deuda en dólares saldaría más o menos de lo que realmente se pagó cuando el dólar se movió |
| 57 | La tasa que se sugiere es la última ingresada en una transacción | Es la misma que proyecta las instancias pendientes (decisión 16), así que lo que se sugiere y lo que se proyecta no se separan. Las tasas de las deudas no cuentan: crear una deuda no reproyecta las instancias. Se precarga al registrar una transacción, una deuda o un traspaso entre dos monedas extranjeras, y al editar se conserva la guardada |
| 58 | La bajada recorre una marca del servidor, no `updatedAt` | Cada tabla lleva `synced_at`, que un trigger sella con la hora del servidor en cada escritura, mande lo que mande el cliente. `updatedAt` sigue ordenando los conflictos, pero no sirve para saber qué es nuevo: un cambio hecho sin conexión hace tres días llega con un `updatedAt` de hace tres días, y una bajada "posterior a la última" nunca lo vería |
| 59 | La subida es una sola función que escribe el lote en una transacción | `push_changes(jsonb)` corre con los permisos de quien llama, así que el RLS se aplica fila a fila igual que antes, y escribe todo el lote en una sola transacción de Postgres: es lo que deja a los triggers diferidos ver juntas una transacción con sus ítems o un traspaso con sus patas. Subiendo tabla por tabla con PostgREST, cada petición sería una transacción aparte y la primera fallaría al commit. Lo que pierde contra una versión más nueva no se escribe y vuelve como `stale`, sin error |
| 60 | Una unidad gana o pierde por la fila más nueva de cada lado | Para una transacción con sus ítems, o un traspaso con sus patas y sus ítems, se compara el `updatedAt` más reciente de lo que llega contra el más reciente de lo guardado. Así, editar solo un ítem, o reasignarlo al purgar un tipo, cuenta como una versión más nueva de su transacción. La que pierde no escribe ninguna de sus filas; la que gana deja lápida en los ítems guardados que ella no trae, y el desglose queda exactamente como el suyo |
| 61 | Lo que falta subir se anota por fila, en la misma transacción que la escritura | La tabla `outbox` de la réplica guarda una entrada por fila pendiente, no una por escritura: al subir se lee la fila tal como está, y tres ediciones sin conexión suben como una. La escribe un middleware de Dexie, así que ningún repositorio puede olvidarse de encolar, y una escritura que se deshace se lleva su entrada. `seq` ordena por la primera escritura pendiente, lo que sube una fila después de las que la referencian; `version` cambia en cada escritura, y una fila editada mientras subía queda pendiente. Vaciar la réplica y las migraciones de esquema no se anotan. Lo escrito antes de que existiera la cola, o antes de tener cuenta, se encola entero una vez por usuario |
| 62 | Se sube mientras el usuario tenga cuenta, no solo mientras la sesión esté verificada | Abierta sin conexión, la aplicación no puede verificar la sesión y arrancaba como local (la decisión 76 lo cambió), pero lo que se escriba tiene que subir al volver la conexión. Cada intento exige igual una sesión guardada: sin ella, la nube contestaría cada fila como prohibida y quedarían todas apartadas como rechazadas |
| 63 | Cada purgado deja un registro que todos los dispositivos repiten | Una fila borrada para siempre no se baja nunca, así que la tabla `purges` guarda la cuenta, el tipo o la persona purgados, y para un tipo el comodín que recibió sus referencias. La escribe un trigger, se guarda para siempre porque nadie sabe cuánto puede estar sin conexión un dispositivo, y cada dispositivo repite el purgado con las mismas reglas. Borrar un usuario entero no es un purgado y no deja registro |
| 64 | Cada vuelta baja antes de subir | Un purgado hecho en otro dispositivo se repite aquí primero, y la edición pendiente de esa fila se descarta en vez de revivirla en la nube. La bajada pide desde su marcador menos 30 segundos, porque una escritura sellada justo antes puede confirmarse justo después; bajar una fila dos veces no cambia nada |
| 65 | Un dispositivo nuevo baja la cuenta entera antes de entrar | Si entrara antes, las pantallas crearían los tipos predeterminados con la hora actual y les ganarían a los que el usuario ya editó en la nube. Una recarga con la sesión del mismo usuario no reemplaza nada: lo pendiente se queda, y la bajada decide fila por fila |
| 66 | Cerrar sesión sube primero lo pendiente, o no cierra | Cerrar sesión vacía la réplica, y con ella la única copia de lo que no ha subido. Si la nube no responde, la sesión sigue abierta y Ajustes dice por qué. Lo que la nube rechazó no puede subir y no lo impide. La decisión 75 lo cambió: ahora pregunta |
| 67 | `PAID` se deriva de su pago, no de comparar estados | Una instancia está pagada mientras una transacción viva la pague o un traspaso vivo la haya ejecutado. Lo calcula un trigger diferido en Postgres (`0015_conflicts.sql`) y lo mismo el cliente tras cada bajada. Sin pago, una pagada vuelve a pendiente, o se va con su recurrencia o su ahorro si ya se eliminó (decisión 42); la de un ahorro toma el monto que llegó. `updatedAt` no se mueve: todos llegan al mismo estado desde los mismos pagos, y moverlo dejaría que la hora del servidor le ganara a una edición legítima de la fecha |
| 68 | Una instancia pagada dos veces sin conexión conserva los dos pagos | Los dos movieron plata de verdad; desvincular uno dejaría un pago sin su origen sin que el usuario lo sepa. Con el estado derivado sigue siendo coherente: borrar uno la deja pagada por el otro. Avisar del duplicado queda para la cuarta etapa |
| 69 | Lo que llega tarde sigue a los purgados también en el servidor | `push_changes` consulta `purges` antes de escribir cada fila: la fila purgada no revive, tampoco un predeterminado con su id derivado; un presupuesto de un tipo purgado o un reparto de una persona purgada no se escriben; las referencias a un tipo pasan a su comodín, las de una cuenta o una persona quedan en null, y una recurrencia o un ahorro sin cuenta queda en pausa. Lo reescrito conserva el `updatedAt` del cliente, porque es la misma edición siguiendo el purgado. Lo que no se escribe vuelve en `purged`, y el dispositivo que lo mandó lo quita también. Al purgar una cuenta o una persona, sus referencias quedan en null con una marca nueva del servidor, como las de un tipo, y no por el `SET NULL` de la clave foránea, que conservaría la marca: un dispositivo que ya tenía esa versión con la cuenta puesta nunca tomaría el cambio |
| 70 | El servidor rechaza marcas de tiempo con más de 5 minutos de adelanto | Vuelven en `ahead`, sin error, para que no queden apartadas como rechazadas. El cliente estima su desfase con la hora de la respuesta, tomada como la del medio de la petición, vuelve a sellar `updatedAt` de lo rechazado (y `deletedAt` cuando era la misma marca) y lo sube otra vez en la misma vuelta. Un reloj atrasado no se corrige: sus cambios pierden, pero no ganan para siempre |
| 71 | El desfase corrige el reloj solo desde el primer rechazo | Si corrigiera siempre, un reloj tres minutos adelantado, que el servidor acepta, empezaría de pronto a sellar tres minutos antes, y su propia edición anterior de una fila le ganaría a la siguiente. Desde el primer rechazo, cada respuesta lo afina. Se guarda en `syncState`, así que se va al cerrar sesión. Si el reloj se arregla, lo escrito antes de la siguiente respuesta queda sellado atrás, lo que solo puede hacerlo perder |
| 72 | Las ediciones descartadas se anotan en la réplica | La tabla local `discarded` (versión 13, no sincroniza) guarda la versión perdida y el motivo: la nube tenía una más nueva al subir (`stale`) o al bajar (`replaced`), o la fila se purgó en otro dispositivo (`purged`). Pagar una instancia no se anota: el pago sigue mandando aunque otra versión gane. Tampoco lo que llega con la misma marca que lo guardado, que no se escribe pero es la misma versión enviada dos veces, como la fila del usuario al registrarse. La cuarta etapa lo muestra |
| 73 | El estado de la sincronización se ve en el subtítulo del Dashboard y en `/sincronizacion` | No hay un encabezado común a todas las pantallas, y crearlo sería un cambio transversal. El subtítulo dice en pocas palabras lo más urgente: lo reemplazado, lo rechazado, sin conexión, sincronizando, lo que falta subir o al día, y lleva a la pantalla con el detalle y "Sincronizar ahora", que también reintenta lo rechazado. Lo alimenta el ciclo de sincronización a través del store `useSync` |
| 74 | Lo descartado se avisa sin interrumpir, y "Entendido" lo borra | Es algo que el usuario ya no puede deshacer: un modal al llegar solo estorbaría. El subtítulo lo dice en otro color, y la pantalla cuenta qué era en palabras ("la cuenta «Vieja»"), por qué se perdió y cuándo. Leído, se borra de `discarded`; no se guarda historial, y el campo `seen` se quitó sin cambiar el esquema, porque no estaba indexado |
| 75 | Cerrar sesión con cambios sin subir pregunta, en vez de no cerrar | Revisa la decisión 66. La tarjeta de Ajustes dice cuántos cambios faltan subir y cuántos rechazó la nube, que también se pierden, y ofrece esperar, que reintenta y cierra solo si todo subió, o cerrar igual, con una sola confirmación como los purgados |
| 76 | Abierta sin conexión, la sesión del propio usuario se adopta sin preguntar a la nube | Revisa la decisión 62. Si la sesión guardada es del usuario del dispositivo, no hay nada que preguntarle a la nube; antes la aplicación arrancaba como local y ni siquiera ofrecía cerrar sesión. Una sesión revocada mientras tanto se nota al volver la conexión, como antes |
| 77 | Cerrar sesión sin conexión olvida la sesión en el dispositivo | supabase-js consulta al servidor incluso para cerrar solo aquí, y sin conexión no cierra. Al fallar, el dispositivo deja de renovar el token y borra la sesión del almacenamiento, donde el siguiente arranque la volvería a adoptar. El token sigue valiendo en el servidor hasta que vence |
| 78 | Las pestañas de un dispositivo se avisan por `BroadcastChannel` | Comparten la réplica, pero cada una la tiene en memoria. Solo baja la pestaña con el candado, y avisa a las demás para que recarguen sus pantallas; cerrar sesión avisa para que las demás empiecen de nuevo, en vez de seguir escribiendo en una réplica borrada. Un canal también entrega a los demás canales de la misma pestaña, así que cada mensaje dice qué pestaña lo mandó |
| 79 | Dos dispositivos se prueban de punta a punta contra el stack local, también en CI | `playwright.cloud.config.ts` levanta la aplicación contra el stack local y abre dos contextos del navegador, en `localhost` y `127.0.0.1`, con una cuenta nueva creada por la API de administración. Corre en el job de CI que ya levanta el stack para pgTAP; la suite local la ignora |
| 80 | El pago de una deuda en contra se puede adjudicar a otras personas | Alguien pagó algo por el usuario y por otros, y el usuario le devuelve todo: lo que le toca a cada uno de los demás es una deuda a favor nacida del ítem del pago, igual que en cualquier gasto (RF4). El pago sigue pagando la deuda por su monto completo, y en el presupuesto queda solo la parte propia. El cobro de una deuda a favor no se adjudica: entra a la cuenta y queda fuera del presupuesto |
| 81 | Una cuenta creada desde el inicio bloquea la aplicación hasta confirmar el correo | Antes, quien se registraba desde el Onboarding entraba en modo local mientras tanto, y si el enlace vencía sin usarse, la cuenta quedaba sin confirmar sin que nadie lo notara. Ahora `/confirmar` retiene la aplicación y ofrece reenviar el correo, usar otro, entrar con la contraseña si se confirmó en otro lado, o seguir sin cuenta, que pasa a modo local. Quien se registra desde Ajustes, viniendo del modo local, sigue usando la aplicación, y Ajustes le ofrece reenviar mientras espera. El usuario local se crea igual antes del registro, para que su `id` sobreviva (decisión 18), pero no entra a la sesión hasta que el registro resulta: si falla, el Onboarding sigue a la vista con el motivo. El registro pendiente (el correo, y si bloquea) se guarda en `localStorage`, junto a la sesión de Supabase, y no en `User`, que se sincroniza. Un enlace abierto en un navegador que no tiene ese usuario, como el de la aplicación de correo, confirma la cuenta pero no puede entrar, porque la nube todavía no tiene la fila: cierra esa sesión y dice que se vuelva a entrar en el dispositivo del registro, y después se puede iniciar sesión en cualquier otro |
| 82 | Una contraseña nueva exige 8 caracteres con mayúscula, minúscula y número, en el formulario y en el servidor | La regla es la misma en los dos lados, y en ASCII como la de GoTrue (`lower_upper_letters_digits`), para que el formulario nunca envíe una contraseña que el servidor rechace con un mensaje en inglés. Se escribe dos veces al registrarse, al cambiarla y al recuperarla, porque un error de tipeo deja al usuario fuera de su cuenta. Iniciar sesión no la valida: GoTrue solo revisa la regla al fijar una contraseña, así que las cuentas creadas antes siguen entrando con la suya hasta que la cambien. El botón para mostrarla se alterna con un clic en vez de mantenerse apretado |
| 83 | El día de facturación de una tarjeta es inclusivo | Con 22, el período va del 23 del mes anterior al 22, como se leen los estados de cuenta chilenos ("período facturado 23/09 al 22/10"). Un mes sin ese día cierra en su último día. El vencimiento es el primer día de pago después del cierre: el mismo mes si el día de pago viene después, el siguiente si no |
| 84 | Cada facturación guarda sus fechas, y el usuario puede moverlas | El banco corre el cierre por fines de semana y feriados, así que el día de la tarjeta solo las propone. Los períodos quedan contiguos: mover el cierre de uno mueve el inicio del siguiente, y mover el inicio, el cierre del anterior. `edited` marca las que se tocaron a mano; cambiar el día de facturación de la tarjeta recalcula el período abierto si nadie lo editó, y nunca uno cerrado |
| 85 | Las facturaciones se materializan solas, con un id derivado de la tarjeta y el mes en que cierran | Como las instancias (decisión 9), al cargar: desde el período del movimiento más antiguo de la tarjeta, o de su registro, hasta el abierto hoy, también hacia atrás cuando se registra una compra anterior al primer período. Dos dispositivos crean la misma fila (decisión 25). Se sellan con el comienzo de su período y no con la hora actual, para que una edición hecha en cualquier dispositivo le gane a una materialización que llegue después, y perder una así contra otra versión no se avisa (decisión 90) |
| 86 | Una transacción pertenece a la facturación que contiene su fecha, salvo que se haya movido a mano | `Transaction.statementId` se guarda solo cuando el usuario la movió, típicamente una compra del día de cierre que el banco cargó al día siguiente; en null, manda la fecha. Así, corregir las fechas de un período reubica sola lo que no se movió, sin reescribir ni volver a subir cada transacción, y lo registrado antes de esta funcionalidad cae en su período sin migrarlo. Cambiar la transacción de cuenta la deja sin facturación |
| 87 | El estado de una facturación se deriva, no se guarda | Se quitó `status` y la enumeración `StatementStatus`. Lo facturado es lo que suman los movimientos de la tarjeta en el período, sin las patas de los traspasos que pagan una facturación: las compras suman y las devoluciones restan. Lo pagado es lo que llegó a la tarjeta por los traspasos que la pagan. Está abierta hasta su cierre, y después por pagar, pagada en parte o pagada. Guardarlo dependería de "hoy" y de los pagos, y crearía conflictos como los que resolvió la decisión 67 |
| 88 | Pagar una facturación es un traspaso que sabe qué facturación paga | `Transfer.statementId`, como `scheduledOccurrenceId` en los ahorros (decisión 51), y la facturación tiene que ser de la cuenta de destino. Caben varios, porque se paga en partes; el pago parte de la cuenta de pago de la tarjeta por lo que falta. Eliminar el traspaso la deja por pagar otra vez sin hacer nada, porque el estado se deriva, y cambiarle el destino la deja de pagar |
| 89 | Eliminar una tarjeta oculta sus facturaciones; purgarla las borra | El criterio de RF2 hablaba de eliminar, pero eliminar es lógico y se puede deshacer: restaurar la tarjeta devuelve sus facturaciones con las fechas que tenían. Purgarla las borra, y sus transacciones y los traspasos que las pagaban quedan sin facturación. Como con las cuentas, `push_changes` lo hace con `clock_timestamp()` y no con el `SET NULL` de la clave foránea, que no movería `updated_at` (decisión 69); lo que llega tarde para una tarjeta purgada se descarta o llega sin facturación |
| 90 | Perder una facturación que nadie editó no se avisa | Si la versión local solo se materializó de los días de la tarjeta, que otra versión le gane no descarta nada que el usuario haya hecho. Una con `edited` sí se avisa, como cualquier edición (decisión 74) |
| 91 | Los atajos de RF6 para tarjetas parten de la facturación | Revisada por las decisiones 125 (el rango de días acota la facturación) y 126 (la comparación con otra cuenta pasó a ser el abono por semana). La facturación lista sus movimientos y lleva a la lista de movimientos filtrada por ella (`?facturacion=`), que reemplaza el mes y el rango de días, porque una facturación no es exactamente sus días. Comparar con una cuenta muestra lo que entró a esa cuenta en los mismos días frente a lo facturado, para ver si lo que se fue apartando alcanza |
| 92 | Una compra en cuotas reserva el cupo completo desde el primer día, sin contar dos veces en el presupuesto | Revisada por las decisiones 96 y 104: la compra en cuotas pasó a tener su sección, y esto queda para las recurrencias ya marcadas. Sigue siendo una recurrencia con una instancia por cuota, cada una contando en su mes, y `RecurringTransaction.isInstallment` la marca: solo un gasto que termina, en una tarjeta de crédito. El cupo disponible descuenta además todas las cuotas por cobrar, leídas del calendario completo y no solo de los 12 meses materializados: una pendiente por su monto, una pagada u omitida por nada, una todavía no materializada por el monto de la compra. Una pausada sigue reservando, porque el banco la sigue cobrando; una eliminada no. La tarjeta muestra la deuda total, saldo más cuotas por cobrar. Se descartó registrar la compra completa como una transacción repartida en el presupuesto, que cambiaba la fórmula de `gastado`, y dos registros paralelos, fáciles de desincronizar. Las cuotas que vencen en un período y nadie confirmó se listan en su facturación para confirmarlas, porque el banco las factura igual; pagar la facturación no las marca. Los períodos de la tarjeta llegan hasta el inicio de sus compras en cuotas. Un dispositivo con la versión anterior sube la recurrencia sin el campo, y Postgres conserva lo que tenía |
| 93 | El resumen compara el ahorro del mes con lo que queda del ingreso, no con el disponible | El ahorro no sale del presupuesto de gastos sino de lo que sobra del ingreso (decisión 12): compararlo con el disponible daba más de 100 % sin que nada anduviera mal. Lo que queda del ingreso supone que se cobra lo adjudicado; lo que falta cobrar se muestra aparte, sin entrar en ninguna fórmula. Los modos `REMAINING_BUDGET` y `REMAINING_INCOME` no cambian |
| 94 | Lo que las cuentas corrientes y vista cerraron debiendo el mes anterior se descuenta de lo que queda del ingreso | En la interfaz es el sobregiro del mes anterior, lo que la planilla del usuario llamaba saldo negativo del mes anterior: se paga con el ingreso del mes, así que baja lo que queda de él y lo que un ahorro `REMAINING_INCOME` puede tomar, pero no el disponible ni ninguna categoría, que siguen siendo el plan de gasto del mes. Se calcula de los saldos al cierre y no se guarda: lo que llega después, como una deuda cobrada, lo corrige desde el mes siguiente sin tocar los anteriores, y nada se cuenta dos veces porque no sigue a ninguna deuda. Solo cuentan las cuentas en la moneda base, que no necesitan tasa; las de crédito viven bajo cero y las de ahorro no se gastan. Lo que sobra en positivo no se arrastra |
| 95 | Una cuenta se registra por lo que muestra el banco, y el saldo inicial se despeja | La deuda inicial de una tarjeta es difícil de saber; lo que el banco muestra hoy, no. El formulario pide el saldo, o el disponible en una cuenta de crédito, y el día en que el banco lo muestra, hoy por defecto y nunca uno posterior. `initialBalance` sigue siendo el dato guardado, sin migración: es lo escrito menos lo que la cuenta mostraría ese día partiendo de cero, con los movimientos de fecha hasta ese día y, en una tarjeta, las cuotas por cobrar de las compras que empezaron hasta entonces (decisión 92). Lo posterior, sea una compra que el banco todavía no procesa o una de fecha futura, no se descuenta y sigue sumando al saldo, porque el banco tampoco lo muestra; para lo primero basta con poner el último día que el banco sí muestra. La lista cuenta las de fecha futura, así que puede mostrar algo distinto de lo escrito, y el formulario dice cuánto y por qué. Al editar, el campo parte de lo que la cuenta muestra hoy, y el saldo inicial solo se recalcula si cambió el monto o el día: cambiar el cupo lo deja y sube el disponible, como en el banco, y no se arrastra el redondeo del campo. La deuda inicial de una tarjeta se factura en el período que contiene el día en que se registró, como el monto anterior de un estado de cuenta, y se paga como cualquier facturación (decisión 88); se eligió ese día y no el del movimiento más antiguo porque no cambia al registrar una compra antigua. El cálculo usa lo que este dispositivo conoce: un movimiento de otro que todavía no baja queda fuera, y se corrige editando otra vez |
| 96 | Una compra en cuotas es una entidad propia, con sus cuotas en `ScheduledOccurrence` | `InstallmentPurchase` lleva lo que la recurrencia no tenía: el monto de la compra aparte del valor de la cuota, un valor que puede faltar, las cuotas ya cobradas y un calendario que sigue a las facturaciones. De la recurrencia sobraba casi todo (frecuencia, fecha de inicio y de término, pausa, tasa de referencia), y mantenerla ahí obligaba a cada pantalla y cálculo de RF7 a preguntar si era una compra en cuotas. Las cuotas son instancias con un tercer padre, `installmentPurchaseId`, exactamente uno de los tres, como los ahorros (RF10): se confirman, se reparten y comprometen el presupuesto con lo que ya existía, y `PAID` se deriva de la transacción que la confirmó (decisión 67). Revisa la decisión 92 |
| 97 | Una compra en cuotas materializa todas sus cuotas de una vez | Siempre termina, y lo que libera cada cuota depende de todas (decisión 103), así que no espera el horizonte de 12 meses de la decisión 9. El id de cada una se deriva de la compra y del mes de su facturación, y dos dispositivos escriben la misma fila (decisión 25) |
| 98 | Cada cuota cae en la facturación que cierra en su mes | Revisada por la decisión 109: `date` pasó a ser el pago de la facturación, no su cierre. `firstMonth` es el mes en que cierra la de la primera, y cada cuota siguiente cae en la siguiente. `scheduledDate` es el primer día de ese mes y no cambia; `date` es el cierre de la facturación, el que el usuario le haya dado o el que propone el día de facturación para una que todavía no existe, y la sigue cuando se mueve. Por eso pesa en el presupuesto del mes de su facturación, y la tarjeta necesita día de facturación. Confirmarla crea la transacción con `statementId` de esa facturación, así queda en ella aunque se muevan las fechas, y solo se confirma desde que la facturación empezó |
| 99 | Una cuota sin valor cuenta como el monto de la compra dividido por el número de cuotas | Es un estimado y la interfaz lo dice: el valor se conoce si la compra tiene `cuotaAmount` o si la cuota está `edited`. Las partes se redondean a la moneda y la última absorbe la diferencia, para que sumen la compra. Confirmar una cuota por otro monto le deja ese valor, porque es el que el banco cobró |
| 100 | Cada tarjeta dice cómo libera el cupo de sus compras en cuotas | `Account.installmentRelease`, solo en tarjetas y `GRADUAL` por defecto, que es lo que hacen los bancos del usuario. `GRADUAL` toma el monto de la compra menos lo que amortizaron las cuotas cobradas: al confirmar una, la cuota entera entra al saldo y su amortización sale de la reserva, así que el disponible baja en su interés, y al pagar la facturación sube la cuota entera; queda liberada su amortización, como en el banco. `AT_END` toma la compra entera menos las cuotas cobradas que siguen en el saldo, y nada desde que la última está cobrada y su facturación pagada: el disponible no se mueve hasta el final. Una cuota cuenta como pagada cuando su facturación quedó pagada entera, porque el pago es de la facturación y no de cada cuota. `NONE` no reserva nada más que las cuotas ya cobradas, que están en el saldo. Un dispositivo con la versión anterior sube la tarjeta sin el campo, y Postgres conserva lo que tenía |
| 101 | El reparto de una compra en cuotas vive en `RecurringSplit`, con padre exclusivo | `RecurringSplit.installmentPurchaseId` junto a `recurringTransactionId`, exactamente uno de los dos, como las instancias. Una tabla aparte repetiría las reglas de los repartos, sus purgados y su sincronización. Confirmar una cuota parte de su reparto y crea las deudas como al pagar una instancia (RF7, RF9) |
| 102 | Las cuotas cobradas antes de registrar la compra quedan como omitidas | Una compra puede registrarse con algunas cuotas ya cobradas: `priorInstallments` dice cuántas, y el formulario pide la facturación de la próxima en vez de la primera. Esas cuotas quedan `SKIPPED`, fuera del presupuesto y de toda facturación, que no retroceden por ellas, pero cuentan como cobradas en lo que la compra todavía toma del cupo. El usuario no omite cuotas de una compra: el banco las cobra igual. Si la compra es anterior al día en que se registró la tarjeta, el disponible que se escribió entonces pudo ya descontarla, y el formulario ofrece mantenerlo, sin marcar, porque lo común es que la compra tome el cupo: marcado, el saldo inicial devuelve lo que la compra toma, lo que además corrige la deuda inicial que se factura (decisión 95). Una compra del mismo día o posterior lo toma del disponible como cualquier compra |
| 103 | Lo que libera cada cuota es su amortización, con la tasa implícita en sus valores | La tasa es la que hace que lo que valen hoy las cuotas, una por facturación, sume el monto de la compra; no se pide, y es cero cuando las cuotas suman la compra. Cada cuota paga el interés de lo que queda y amortiza el resto, y la última cierra la cuenta. Los meses de gracia no se modelan: cuentan un período por cuota. Como depende de todas las cuotas, antes de pagar la primera facturación con una cuota de la compra se muestran todas y se piden las que falten, solo en las tarjetas que liberan de a poco; después cualquier valor se corrige y lo que queda se recalcula |
| 104 | Las recurrencias marcadas como compra en cuotas siguen tomando cupo hasta moverlas | La casilla sale del editor de recurrencias, y la recurrencia que ya la tenía la conserva con el comportamiento de la decisión 92 y un aviso para registrarla en su sección. El usuario las mueve a mano; `isInstallment` se quita en un cambio aparte cuando ya no quede ninguna |
| 105 | "Compra a Cuotas" sale de las categorías predeterminadas | Se confundía con la sección, y una compra en cuotas va en la categoría de lo que se compró. Como los predeterminados se crean solo cuando el usuario no tiene ninguno (decisión 26), a quien ya la tiene se le conserva y la elimina como cualquier otra |
| 106 | Purgar una tarjeta borra sus compras en cuotas | Como sus facturaciones (decisión 89): sin la tarjeta no hay dónde cobrarlas. Se van con sus cuotas y repartos, y las transacciones que confirmaron cuotas se quedan sin tarjeta, como todas las suyas. Lo que llegue tarde para una tarjeta purgada, la compra o sus cuotas, se descarta |
| 107 | Una compra en cuotas va en una tarjeta en la moneda base | Las cuotas en Chile se pactan en pesos, y una tarjeta en otra moneda pediría una tasa para proyectarlas como la de la decisión 44, sin un caso que lo justifique. Lo valida el cliente, porque cruza la tarjeta y el usuario |
| 108 | Un movimiento anclado a una facturación ya cerrada cuenta para lo que muestra el banco aunque su fecha sea posterior | La fecha de un movimiento decide su presupuesto, y el usuario mueve una cuota al mes siguiente para que pese ahí (decisión 98); el banco, en cambio, la cobró al cierre de su facturación. Al despejar el saldo inicial (decisión 95), una cuota confirmada ya libera su amortización de la reserva, y si su cargo quedaba fuera del saldo de ese día por la fecha, la deuda inicial lo absorbía y la lista lo contaba dos veces. Un movimiento con `statementId` de una facturación que cerró hasta el día escrito se cuenta en ese día; uno movido a una facturación posterior sigue en su propia fecha, que es cuando el banco lo muestra |
| 109 | Una cuota vence el día en que se paga su facturación, no el de su cierre | Una cuota se paga con la plata del mes en que se paga la facturación, y el usuario movía a mano la fecha de cada una al mes siguiente para que pesara ahí, lo que solo podía hacer con las que ya se podían confirmar: las otras seguían pesando en el mes del cierre. Ahora `date` es el `dueDate` de su facturación, el que el usuario le haya dado o el que propone el día de pago para una que todavía no existe, y lo sigue cuando se mueve. El mes no queda fijo: una tarjeta que cierra el 25 y se paga el 5 la lleva al mes siguiente, una que cierra el 5 y se paga el 20 la deja en el mismo, y una sin día de pago la deja en el cierre. `scheduledDate` sigue diciendo qué facturación la cobra, y es por él, no por `date`, que se la busca en una facturación; confirmarla precarga el día de pago, la transacción queda anclada a su facturación por `statementId` (decisión 98) y cuenta en el saldo desde el cierre (decisión 108). Las deudas de su reparto vencen también ese día. Una compra normal con tarjeta sigue pesando el día en que se hizo: la cuota es un cobro mensual, no el consumo |
| 110 | Una conexión se pide con un enlace de un solo uso, no por correo | Quien invita genera desde la persona un enlace `/conectar#<token>` que vale 7 días y se comparte por fuera de la App; solo se guarda el hash del token, y el token viaja en el `#`, que no llega a ningún servidor. Quien lo abre ve el nombre de quien invita y nada más, elige qué persona de su círculo es o la crea, y qué le permite, y acepta o rechaza. Nadie busca cuentas por correo, no hace falta SMTP, y ninguna tabla queda legible entre usuarios: lo que un lado sabe del otro pasa por funciones `security definer` (`0019_connections.sql`) que revisan cada id contra quien llama, y lo compartido llega como filas propias del otro lado |
| 111 | El vínculo de una persona lo escribe el servidor | `Contact.linkedUserId` y `status` no siguen `updatedAt`: un trigger conserva lo guardado cuando sube una persona, y la bajada siempre toma los de la nube, también cuando una edición local de la persona se queda. Si no, cualquiera se conectaría con otra cuenta escribiendo su id en su propia persona. El servidor los escribe sin mover `updatedAt`, para no ganarle a un cambio de nombre. `debtPermission` sí es del dueño: lo que le permite hacer a esa persona |
| 112 | Desvincular, purgar a la persona o borrar la cuenta rompe la conexión de los dos lados, y se avisa | Las dos personas quedan sin cuenta detrás, y lo que compartían deja de estarlo (decisiones 116 y 119). Borrar un usuario rompe sus conexiones antes de que nada se borre en cascada. Eliminar la persona, que es lógico, no rompe nada |
| 113 | Lo que pasa del otro lado de una conexión se avisa con filas que escribe el servidor | Tabla `notifications`, sincronizada como las demás y sin Realtime: llega con la siguiente bajada, al arrancar, al volver el foco y cada minuto. "Entendido" la deja como lápida, que llega a todos los dispositivos. `name` es como el usuario llama a la otra persona, guardado para cuando se purgue. Lo que es un estado y no un hecho, como una deuda por responder, se cuenta de las filas y no se avisa aparte |
| 114 | Una deuda compartida tiene tres grupos de columnas, cada uno con un solo escritor | Las condiciones (nombre, monto, moneda, fecha límite, dirección, anulada y eliminada) son de quien la creó y las sella `termsAt`; la respuesta (`approvalStatus`) es de la contraparte y la sella `decisionAt`; lo demás es de cada lado sobre su propia fila. El servidor escribe un grupo en la fila del otro sin mover su `updatedAt`, y tanto la subida como la bajada deciden cada grupo por su marca, así que una aceptación hecha sin conexión no se pierde contra un cambio de monto. `createdByUserId` y `sharedId` son solo del servidor: una fila nueva es siempre del dueño y no está compartida. Revisa la decisión 17 para estas filas |
| 115 | Cada lado clasifica una deuda compartida en su propio presupuesto | La fila espejo llega en el comodín de gasto de la contraparte, con su persona y, si comparten moneda base, la tasa de quien la creó; si no, llega pendiente aunque el permiso sea automático, porque falta la tasa de ese lado. La categoría deja de ser un campo definitorio. Revisa las decisiones 7 y 10 |
| 116 | El servidor propaga los cambios de una deuda compartida | `0020_shared_debts.sql`. Una deuda nueva con una persona conectada crea su espejo si la contraparte se lo permite; sin permiso no se comparte. Con revisión manual, subir el monto, invertir la dirección o pasarla a una moneda sin tasa la deja pendiente de nuevo, y una respuesta dada antes del cambio no acepta las condiciones nuevas. Eliminarla la elimina para los dos y se avisa; rechazarla se le avisa a quien la creó. Rota la conexión, cada lado se queda con la suya como deuda propia, que edita entera; una del creador que esperaba respuesta queda como si nunca se hubiera pedido |
| 117 | Solo las deudas nuevas se comparten solas | Las abiertas de antes de conectarse se comparten a pedido, con "Compartir con", y llevan los pagos que ya tenían; las saldadas no. Compartir todo al conectarse le mandaría a la otra persona historia que nunca acordó, con nombres que el usuario escribió para sí |
| 118 | Un pago de una deuda compartida llega al otro lado como aviso de pago | `DebtPaymentNotice` (`0021_payment_notices.sql`): lo escribe el servidor en la fila del otro lado y cuenta en lo pagado de los dos. Anotarlo en una cuenta propia crea una transacción enlazada que nunca cuenta por sí sola ni se avisa de vuelta; si el pago de origen se elimina, el aviso se va y esa transacción queda sin pago detrás, a la vista para eliminarla. Sumar los pagos de los dos lados sin enlazarlos contaría dos veces el mismo pago, y contar solo los propios dejaría a cada lado con un saldo distinto de la misma deuda |
| 119 | Lo que otro usuario reparte con uno se proyecta mes a mes, no solo al pagarse | `SharedSeries` y `SharedOccurrence` (`0022_shared_series.sql`): por cada recurrencia o compra en cuotas que alguien conectado reparte con el usuario, el servidor escribe la serie y la parte de cada instancia, con los repartos que se pasan reducidos en proporción (decisión 49). Aceptada, cada parte pendiente compromete su mes en la categoría que el usuario eligió, hasta que se paga y llega la deuda en su lugar, aceptada y en esa categoría mientras no pida más que lo proyectado. Al conectarse se proyecta lo que ya se repartía. Revisa la decisión 14: siguen sin crearse deudas futuras, pero quien recibe ve lo que le va a tocar antes de que el otro pague, y quien reparte sigue viendo solo su parte |
| 120 | Una recurrencia propia que se parece a lo compartido se avisa, no se descuenta sola | Una recurrencia propia no dice con quién se comparte, así que la señal es una instancia pendiente en el mismo mes por un monto a ±10 % de una parte. El aviso ofrece quitar la recurrencia propia, que se lleva sus pendientes y deja las pagadas, o dejarla ("No es lo mismo"), recordado en la serie. Omitir sola la instancia propia se equivocaría con cualquier parecido de monto |
| 121 | Un enlace de invitación abierto sin sesión pide la cuenta y se guarda hasta tenerla | `/conectar` no exige usuario: sin sesión pregunta si se tiene cuenta y lleva a iniciar sesión o a crearla, en la bienvenida o, para quien ya usa la App sin cuenta, en Ajustes, donde lo del dispositivo pasa a la cuenta; si la sesión del dispositivo se cerró, ofrece solo iniciarla de nuevo. El token queda en `localStorage`, junto a la sesión de Supabase y no en la réplica, por los 7 días que vale el enlace, y la invitación se vuelve a abrir sola apenas hay sesión y nada espera la confirmación del correo, solo desde donde se llega al entrar o registrarse, para no traer de vuelta desde cualquier pantalla a quien la dejó sin responder. Se olvida al responderla, al salir de ella o cuando ya no se puede responder. Antes la llamada salía sin sesión y fallaba con "No se pudo conectar con la nube" |
| 122 | Una sesión cerrada se dice en el subtítulo del Dashboard, antes que el estado de la sincronización | Revisa la decisión 73. Con la sesión vencida o revocada el ciclo no sube ni baja nada, pero el subtítulo seguía diciendo "Al día" y solo Ajustes lo contaba. Ahora dice que la sesión se cerró y que no se sincroniza, con el enlace para iniciarla |
| 123 | Claro u oscuro se elige por dispositivo, y por defecto sigue al equipo | La elección vive en `localStorage` (`src/lib/theme.ts`), no en `User`: es razonable un celular en oscuro y un computador en claro, y no pide migración ni sincronización. "Según el equipo" es no guardar nada. Los colores cambian por `data-theme` en `<html>`, que `index.html` fija antes del primer pintado para que la página no parpadee con el otro modo; mientras está abierta, la App sigue al equipo si este cambia, salvo que el usuario haya fijado uno |
| 124 | Una deuda compartida pesa para quien la creó mientras la otra persona no responde, y el resumen puede mostrar lo que salió del bolsillo | Revisa la decisión 15 y la regla de RF8. Quien adjudica parte de un gasto ya sabe que esa parte no es suya: esperar la aceptación dejaba el mes como si hubiera pagado todo, y si nunca llegaba, para siempre. La espera solo protege a quien recibe la deuda, así que una pendiente cuenta en `adjudicado` y `comprometido` del lado de quien la creó y no del que debe responderla (`weighs` en `src/lib/debts.ts`); una rechazada vuelve entera a quien la creó, como una anulada sin cobros (decisión 50), y el Dashboard lo avisa hasta que la anule o elimine. Cobrar sigue sin tocar el presupuesto, pero el resumen muestra lo cobrado en el mes, y la vista "Lo que puse yo" suma a lo gastado lo que se pagó por otros y falta cobrar, para ver lo que de verdad salió del bolsillo; se elige por dispositivo como el tema (decisión 123), y los ahorros se resuelven siempre sobre la parte propia |
| 125 | Las facturaciones tienen su propia sección, y dentro de una facturación se filtra por días | Revisa la decisión 91. `/facturaciones` reúne todas las tarjetas, cada una con su período abierto y su próximo vencimiento: la facturación cerrada más antigua que falta pagar o, si no queda ninguna, la abierta. Antes solo se llegaba desde cada cuenta. En la lista de una tarjeta las pagadas van plegadas. El detalle filtra sus movimientos como la lista de movimientos (`FilterPanel`, `src/components/movementFilters.tsx`), menos la cuenta, que es siempre la tarjeta, con los filtros en la URL. Para eso el rango de días ya no se ignora junto a una facturación: ella reemplaza al mes, y el rango acota lo que contiene, lo que también vale en la lista de movimientos. Una compra movida a mano a otra facturación sigue apareciendo en ella sin rango, porque la facturación sigue sin ser exactamente sus días. En el detalle, "Desde" de las fechas del período pasa a llamarse "Inicio" para no confundirse con el filtro |
| 126 | La facturación se aparta por semana en una cuenta de la tarjeta, y cada abono sabe qué días cubre | Reemplaza la comparación con otra cuenta de la decisión 91. La tarjeta tiene una cuenta de apartado (`Account.setAsideAccountId`, débito y en su moneda), y la facturación se divide en semanas de lunes a domingo, recortadas a su período, cada una con lo gastado, lo abonado y la diferencia (`setAsideWeeks` en `src/lib/setAsides.ts`). El abono se hace desde la semana y es un traspaso hacia la cuenta de apartado que guarda la tarjeta y los días que cubre (`Transfer.setAsideCardId`, `setAsideFrom`, `setAsideTo`): así una semana sabe cuánto se apartó para ella aunque el traspaso se haga otro día, y si después aparece un gasto en esa semana se ve la diferencia y se abona o se edita el abono. Un abono cuenta en la semana que contiene su primer día, aunque el banco mueva el cierre después; uno que empieza fuera del período es de otra facturación. Una compra movida a mano a la facturación desde fuera de sus días cuenta en la semana más cercana. Solo se muestran las semanas ya empezadas. Al pagar la facturación el origen parte de la cuenta de apartado. Las semanas no se guardan. Como `Transfer.statementId` (0016), una columna nueva que puede ser null no se protege de un dispositivo con la versión anterior que suba la fila sin ella: editar ahí una tarjeta o un abono los deja sin apartado, y se arregla desde la versión nueva |
| 127 | Las cuentas de excedentes se marcan a mano, y el resumen dice lo que queda para ahorrar | Lo que sobra en positivo no se arrastra al ingreso (decisión 94), pero el usuario junta lo que le sobra en ciertas cuentas, como MercadoPago, y quiere verlo para moverlo a sus ahorros. Cuáles son lo decide una casilla en el formulario de la cuenta (`Account.countsInSurplus`), no su tipo: una cuenta vista puede ser la del sueldo o la de lo que sobra. Solo una cuenta de débito puede marcarse, porque una de crédito cierra debiendo. Los excedentes son el saldo con que cerraron el mes anterior, leído en la zona del usuario, en la moneda base y sin bajar de cero, porque lo que cerró debiendo ya lo cuenta el sobregiro (`surplusBefore` en `src/lib/accounts.ts`); se muestran aparte y no entran en ninguna fórmula ni en lo que toma un ahorro `REMAINING_INCOME`, porque no son ingreso del mes. "Te queda para ahorrar" es lo que queda del ingreso menos el ahorro del mes, ejecutado y por ejecutar, en la vista elegida (decisión 124). La casilla no admite null: un dispositivo con la versión anterior sube la cuenta sin ella, y un trigger le deja la que tenía (`0024_surplus_accounts.sql`, como `installmentRelease` en 0018); sin él, cualquier cuenta subida desde ese dispositivo se rechazaría |
| 128 | Las cuotas de una facturación se apartan por separado de sus semanas | Ajusta la decisión 126, cuyo `setAsideWeeks` pasa a ser `setAsidePlan` y devuelve las semanas y las cuotas. Una cuota confirmada lleva la fecha del cierre (decisión 98), así que caía en la última semana y la hacía parecer un gasto de esos días. Las transacciones que confirman una cuota (su `scheduledOccurrenceId` es una instancia con `installmentPurchaseId`, o de una recurrencia marcada `isInstallment`, `cuotaIds` en `src/lib/statements.ts`) salen de las semanas y van a un cuadro aparte al final, que suma también las cuotas por confirmar, porque el banco las factura igual. Se abonan con un traspaso que cubre el período completo de la facturación; no hace falta columna nueva: ninguna semana pasa de un domingo, así que un abono cuyos días lo hacen es el de las cuotas (`isCuotaSetAside` en `src/lib/setAsides.ts`). Como los de las semanas, cuenta en la facturación que contiene su primer día, así que si el banco mueve el inicio después de abonar, el abono queda en la facturación anterior y se corrige editándolo. `/facturaciones` muestra por tarjeta las dos últimas facturaciones sin pagar, de la más antigua a la más nueva, con lo pagado y lo abonado (`setAsideTotal`) en una barra que pinta lo pagado y, en tono suave, lo abonado que lo excede: lo abonado que ya se usó para pagar no se cuenta dos veces |
| 129 | Una semana de abono no cruza de un mes a otro | Ajusta la decisión 126. Una semana de lunes a domingo que empieza en un mes y termina en el siguiente se parte en dos: hasta el último día del mes y desde el primero del siguiente (`setAsidePlan` en `src/lib/setAsides.ts`). Así lo que se aparta en un mes cubre solo lo que la tarjeta gastó ese mes, y al cerrarlo las cuentas restan lo gastado en él. Las cuotas siguen en su cuadro con un abono por el período completo, que puede cruzar meses porque el banco las factura juntas. Un abono hecho antes que cubre días de dos meses sigue contando en la semana de su primer día, como cualquier abono; no hay columna nueva ni migración |
| 130 | Un valor de cuota que es la compra dividida en partes iguales deja el redondeo a la última | Ajusta la decisión 99. El banco divide una compra sin interés en partes iguales redondeadas hacia abajo y la última absorbe lo que sobra: 1.007.987 en 12 son once de 83.998 y una de 84.009. El usuario escribe el valor común y las doce quedaban en 83.998, que suman 11 menos que la compra; la tasa implícita (decisión 103) salía negativa, cada cuota liberaba algo más que su valor y el cupo no calzaba con el banco. Un valor común a menos de una unidad de la moneda del monto dividido por el número de cuotas se toma como ese reparto (`defaultCuotaValues`), sea el de las primeras o el de la última. Las cuotas pendientes sin editar se corrigen solas al cargar las cuotas, sin migración; las confirmadas guardan lo que el banco cobró |
| 131 | Una cuota confirmada antes de que cierre su facturación sigue tomando del cupo solo lo que amortiza | Ajusta la decisión 100. El banco cobra la cuota al cierre de su facturación; hasta entonces el cupo utilizado lleva el capital que queda de la compra y no el interés de esa cuota. Confirmarla antes, desde que su facturación empezó (decisión 98), la metía entera en el saldo de la lista y sacaba su amortización de la reserva, así que el disponible bajaba en su interés antes de tiempo: en la CMR de octubre, 13.695 de las cuotas de noviembre. Ahora una cuota confirmada cuenta como cobrada recién desde el cierre de la facturación de la transacción que la confirmó (`cuotaClosings`): hasta entonces la lista deja su transacción fuera del saldo (`listedBalance`) y la reserva sigue con su amortización, y lo que muestra el banco un día (decisión 95) hace lo mismo, así que el disponible de la lista y el de hoy coinciden. La facturación abierta la sigue sumando a lo facturado, porque es lo que va a cobrar. El cupo que libera una compra en su sección sigue contando la cuota desde que se confirma |
| 132 | La deuda inicial de una tarjeta no se factura | Revisa la decisión 95. Lo que sobra al despejar el saldo inicial de una tarjeta no es necesariamente una deuda que el banco vaya a cobrar: en las dos tarjetas del usuario eran restos de la estimación de las cuotas (12 en la Visa, 1.122 en la CMR), y los estados de cuenta de octubre facturaron exactamente los movimientos. Facturarlo en el período del registro inflaba lo facturado y dejaba la facturación pagada en parte. Ahora queda solo en el saldo, donde corrige el disponible, y ninguna facturación lo suma. La consecuencia aceptada: si una tarjeta se registra debiendo todavía una facturación anterior, esa deuda no aparece por pagar en ninguna facturación de Chaucha |
| 133 | Una facturación queda pagada cuando falta menos de 10 | La CMR redondea hacia abajo a la decena lo que cobra y da por pagado el resto: sus estados de cuenta muestran como pagada la suma real (1.098.484 por un pago de 1.098.480) con saldo final 0, y el resto no aparece en la facturación siguiente (validado con los de feb-2025 y sep-2026, donde sumarlo habría cambiado el redondeo). Con menos de 10 unidades de la moneda por pagar, `statementFigures` la da por pagada y la facturación ya no pide pagar el resto. Lo facturado sigue siendo la suma real, y vale para cualquier tarjeta: un banco que cobra exacto no deja restos tan chicos |
| 134 | Lo que el banco perdona de una facturación pagada sale también de la deuda de la tarjeta | Completa la decisión 133. Pagada la facturación por lo redondeado, el banco da por pagada la suma real y su disponible sube entero; en Chaucha la diferencia seguía en el saldo, porque el saldo es la suma de los movimientos, y cada mes el disponible quedaba unos pesos más atrás. Ahora `forgivenRests` lista lo que dejó cada facturación pagada con algo por pagar, y el saldo de la lista (`listedBalance`) y lo que muestra el banco un día (`shownOn`) lo suman de vuelta desde su cierre. No se guarda nada: se deriva de las facturaciones como su estado (decisión 87), así que un pago que se borra lo devuelve a la deuda |
| 135 | Lo que el banco perdona de una facturación pagada sale de la deuda al cerrar la siguiente, no al pagarla | Corrige la decisión 134. Pagada la de octubre de 2026 por 1.247.940 de 1.247.947, el disponible de la CMR subió solo lo pagado; el estado de octubre muestra que la de septiembre, pagada por 1.098.480, quedó con 1.098.484 pagado recién en el cierre siguiente. `forgivenRests` fecha cada resto con el cierre de la facturación siguiente de la tarjeta, y una facturación sin siguiente todavía no lista el suyo |
| 136 | Lo que el banco toma de más de las compras con interés se va con su capital, no queda como deuda inicial | La amortización de las compras con interés es una estimación (decisión 103): la del banco usa su propia fórmula, que no se puede deducir de los valores de las cuotas (en la CMR, unos 1.126 más de capital, el 0,3 %, que ningún modelo probado explicó al peso). Esa diferencia quedaba como deuda inicial fija, y al terminar las compras el disponible quedaba corrido en lo mismo. Ahora `openingFor` toma la diferencia que deja `initialBalanceFor` como deuda solo si pasa del 2 % de lo que retienen las compras con interés, o si no hay ninguna; si no, la guarda como `Account.capitalFactor`, la fracción de más que el banco retiene de ellas, que `reservedInstallments` aplica a cada una y se apaga con su capital. Una compra anterior al registro que "ya estaba descontada" mueve el saldo inicial con ese factor incluido. Un dispositivo con la versión anterior que vuelve a guardar el disponible deja la diferencia como deuda y el factor como estaba (lo conserva el trigger de `0025_capital_factor.sql`), contándola dos veces hasta que se guarde desde la versión nueva; las versiones viejas duran poco porque la app se actualiza sola |
| 137 | La ficha de una persona proyecta también las cuotas de las compras repartidas con ella | Como las instancias de las recurrencias (RF7): cada cuota por confirmar de una compra en vigor con reparto hacia la persona suma lo que le tocará, con la misma regla de `occurrenceShares` que usa la confirmación, en el día en que vence (decisión 109) y con el nombre que llevará su transacción. Una cuota sin valor conocido proyecta su estimado (decisión 99), marcado como tal, porque es la mejor cifra que hay y la persona igual le deberá algo ese mes. La deuda sigue naciendo al confirmar (decisión 101): nada de esto se guarda. `projectedCuotaShares` de `src/lib/installments.ts`; la lista de personas suma lo mismo, y eliminar a la persona avisa también de las compras que comparte |
| 138 | Lo que sobró del presupuesto o del ingreso se ahorra el mes siguiente, y cada ahorro descuenta solo a los que sacan de la misma plata | Revisa las decisiones 53, 93 y 127. Ahorrar en el mes lo que sobra de ese mismo mes no tiene sentido: hasta que cierra no se sabe cuánto se va a gastar, y el 1 del mes sobra casi todo el presupuesto, que es justo la plata que se piensa gastar. Ahora `REMAINING_BUDGET` toma lo disponible del mes anterior al de la instancia y `REMAINING_INCOME` lo que quedó de su ingreso, menos lo que en ese mes ya se ahorró de él, ejecutado (los fijos y los de `UNBUDGETED_INCOME`); lo que se dejó sin ejecutar sigue en las cuentas y por eso cuenta. Una instancia sale del mes anterior al de su fecha, y la interfaz lo dice ("Sale de octubre de 2026"). Como cada modo saca de una plata distinta, un ahorro descuenta solo los anteriores de la suya: los fijos y `UNBUDGETED_INCOME` comparten el ingreso del mes, y cada cuenta de excedentes es una plata aparte. "Te queda para ahorrar" y el porcentaje del ingreso restan solo lo que sale del ingreso del mes. Lo que sobró del presupuesto, del ingreso y en las cuentas de excedentes es en parte la misma plata, así que crear un ahorro de uno de esos modos teniendo otro de otro de ellos lo advierte, sin impedirlo: sirve tener las opciones. Un dispositivo con la versión anterior resuelve los modos nuevos como `REMAINING_INCOME` del mes en curso hasta actualizarse, que es solo una cifra mostrada |
| 139 | Se puede ahorrar al tiro lo que el presupuesto no va a usar del ingreso | `UNBUDGETED_INCOME`, en la interfaz "Lo que no voy a gastar este mes": el ingreso esperado del mes menos lo reservado y el sobregiro (decisión 94). Lo reservado es, por categoría, su presupuesto o lo gastado y comprometido si es más (`MonthFigures.reserved`), así que gastar dentro del presupuesto no lo mueve y solo baja si una categoría se pasa o se gasta en una sin presupuesto. Se ejecuta cuando llega el sueldo; depende de que el ingreso esté registrado o proyectado por una recurrencia |
| 140 | Lo que quedó en una cuenta de excedentes se ahorra desde ella, un ahorro por cuenta | `SURPLUS`, en la interfaz "Lo que quedó en la cuenta de origen el mes pasado": el saldo con que la cuenta de origen cerró el mes anterior, con las reglas de `surplusBefore` (decisión 127), que ahora también da el de cada cuenta (`surplusByAccount`). Un ahorro sale de una sola cuenta, así que con varias de excedentes se crea uno por cada una, en vez de un ahorro que se ejecute como varios traspasos. El formulario exige que la cuenta de origen esté marcada; si se desmarca después, el ahorro toma 0 |

| 141 | Cada deuda guarda el día en que nació, y el espejo lo recibe de quien la creó | Revisa la decisión de RF9 de fechar la deuda adjudicada por la transacción de su ítem. Ese día se derivaba en el cliente desde la transacción, que el otro lado de una deuda compartida no puede leer: el espejo caía en el día en que se registró, y el filtro por fecha de Deudas no lo encontraba en el mes del gasto. Ahora es la columna `Debt.date`, una condición más del creador: la sella `termsAt`, el espejo nace con ella (`mirror_debt`) y la sigue (`share_debt_changes`), y la contraparte no la cambia. En una adjudicada la pone el repositorio con el día de la transacción y la mueve cuando la transacción cambia de día, aunque la edición no toque las partes; el formulario la muestra sin dejarla editar. En cualquier otra la escribe el usuario, y parte en hoy. `0027_debt_dates.sql` la llena para las que ya había y le da un trigger para el dispositivo con la versión anterior, que la sube sin el campo: conserva la que tenía o la deriva como antes. La réplica (versión 23) hace lo mismo con las suyas, salvo los espejos, a los que les olvida la marca de las condiciones y vuelve a bajar las deudas para que la nube les dé la fecha de quien las creó. La migración tiene que aplicarse antes de publicar el cliente: una fila que baja sin la columna pierde la fecha local, y mientras tanto la lista usa el día del registro |
| 142 | Las listas filtran por un mes, y aparte por un rango personalizado | El filtro de fechas de Movimientos, Recurrentes y Deudas es un solo control arriba de la lista (`PeriodFilter`, `src/components/periodFilter.tsx`): "Un mes", con el selector de meses, primero; "Rango personalizado", que se abre con los días del mes que se deja; y "Todas" en las listas que no tienen un mes por omisión. Movimientos sigue partiendo en el mes actual; Recurrentes y Deudas parten en todas las fechas, porque lo pendiente de otros meses tiene que seguir a la vista. En Recurrentes el control se llama "Vencimiento", que es la fecha que filtra. En Deudas dice "Según": la fecha de la deuda (decisión 141) o la fecha límite, con una ayuda que explica cuál es cuál; con la fecha límite quedan fuera las que no tienen. El enlace del resumen a lo comprometido abre "Según: fecha límite" en su mes (`?fecha=limite&mes=`), y `?vence=` se sigue leyendo para los enlaces guardados. El detalle de una facturación conserva su rango en el panel de filtros, porque su período es la facturación (decisión 125) |
| 143 | La fecha límite se puede poner en todo lugar donde nace una deuda | Al adjudicar desde un movimiento la deuda nacía sin fecha límite y sin forma de ponérsela ahí, y para la persona conectada eso es grave: una deuda en contra sin fecha límite no compromete ningún mes. Cada parte adjudicada del editor de transacciones tiene ahora su "Fecha límite", opcional, que se guarda en su deuda al crearla y al editarla; una parte que no la dice deja la que la deuda tenía. Al pagar una instancia con reparto viene precargada con la fecha de la instancia, que era la que se ponía sin mostrarla. La deuda inversa sigue naciendo sin fecha límite, y se le pone desde su ficha |
| 144 | Un botón siempre hace algo: crear, editar y eliminar llevan su ícono, ir a otra pantalla es un enlace, y crear va en el encabezado | Un botón primario junto a uno secundario se leía como un selector de secciones con una marcada, sobre todo cuando uno creaba y el otro solo navegaba ("Nueva recurrencia" y "Ver recurrencias"). Ahora lo que lleva a otra pantalla ("Ver…") es `MoreLink`, texto con flecha, nunca un botón; crear lleva `PlusIcon`, editar `PencilIcon` y eliminar `TrashIcon` (`src/components/ui.tsx`), y las pestañas y opciones no llevan ícono, así que la forma distingue una acción aunque el color no alcance. Crear va siempre en el encabezado, arriba a la derecha (`PageHeader`, `actions`): en Categorías estaba después de todo el árbol y se perdía, y en Cuentas y Recurrentes en lugares distintos. En Personas el botón abre el campo de nombre arriba de la lista, que queda abierto para la siguiente hasta cerrarlo |
| 145 | Lo que espera al usuario de sus personas se junta en una bandeja, y el servidor avisa cada paso de una deuda compartida | Revisa la decisión 113. Un pago del otro lado dejaba la deuda saldada sin decir nada, y para anotarlo había que buscarla entre las saldadas; las deudas por responder, las rechazadas, los gastos compartidos y los avisos estaban en cuatro bandas sueltas, y los avisos de deuda rechazada o eliminada se veían en blanco porque el cliente no los conocía. Ahora `/avisos` es una sección con cuatro grupos (`inboxFor`, `src/lib/inbox.ts`): lo que espera respuesta, que se acepta o rechaza ahí mismo salvo que pida la tasa propia; los pagos del otro lado por anotar, con "Anotar en" la cuenta o "No anotar", y los anotados que el otro lado eliminó; las deudas propias rechazadas que siguen abiertas (decisión 124); y las novedades, con "Entendido" y "Marcar todo como leído". El Dashboard y Deudas lo resumen en una sola banda, y el menú lleva la cuenta. `0028_debt_notices.sql` agrega los avisos `DEBT_RECEIVED` (una deuda que llega aceptada sola; la que espera respuesta se cuenta, no se avisa), `DEBT_ACCEPTED`, `DEBT_CHANGED` (monto, moneda, dirección o fecha límite de una ya aceptada, cuando no se vuelve a preguntar), `DEBT_CANCELLED` y `DEBT_SETTLED` (el pago del otro lado que la deja saldada). `DebtPaymentNotice.dismissedAt` es del usuario y no se quita: un dispositivo con la versión anterior lo sube vacío y el trigger lo conserva. Eliminar el movimiento que anotaba un aviso lo devuelve a por anotar. El usuario pidió avisar todo y ver con el uso qué sobra |
| 146 | Una deuda que el usuario debe responder no recibe pagos hasta que la acepte, ni una rechazada | Revisa el criterio de RF9 de que la contraparte registra pagos sin haberla aceptado: se podía saldar una deuda que nunca se aceptó, que además no cuenta en el presupuesto. `paymentBlock` (`src/lib/debts.ts`) lo dice para la ficha, el editor de transacciones y el repositorio. Quien la creó sí registra pagos mientras la otra persona no responde, porque esta los ve al aceptarla, pero no en una rechazada |
| 147 | El pago de una deuda se edita como parte de ella | Al corregir un pago recién registrado, el editor se llamaba "Editar transacción", dejaba cambiar la dirección y, al guardar o eliminar, llevaba a Movimientos en vez de volver a la deuda. Ahora se titula "Editar pago" o "Editar cobro", la dirección queda fija y dicha en palabras, y volver, guardar y eliminar regresan a la deuda, cuya lista de pagos lleva el lápiz de editar |
| 148 | Las vistas del resumen se llaman por lo que cuentan, y dicen qué cuenta cada una | Revisa el nombre de la decisión 124. "Lo que puse yo" no decía de entrada a qué se refería, y es lo primero que ve el usuario. Ahora son "Solo lo mío" y "Con lo que me deben", y bajo el selector una línea explica la elegida: solo la parte propia, o además lo pagado por otros que falta que devuelvan |
| 149 | El presupuesto de una categoría se edita mes a mes, y cada cambio dice si rige desde ese mes en adelante o solo en él | Revisa cómo se edita lo de las decisiones 11 y 31, sin cambiar el modelo. El constante y los meses puntuales eran dos formularios separados, y para elegir había que entender antes reglas y excepciones; el efecto tampoco se veía (cambiar el constante no movía un mes con valor propio y nada lo decía). Ahora el editor muestra diez meses con lo que rige en cada uno y de dónde sale, y al elegir uno se escribe el monto y si va "de ese mes en adelante" (una `BudgetRule` con `validFrom` en ese mes, que puede ser uno futuro) o "solo ese mes" (un `Budget`). Un mes pasado solo cambia para él, y el store rechaza un constante que empiece antes del mes en curso. "En adelante" se toma al pie de la letra: reemplaza los cambios del constante programados después y quita el presupuesto propio del mes desde el que rige, que lo taparía justo ahí; los meses posteriores con presupuesto propio lo conservan y la interfaz lo advierte. El resumen lleva a cada categoría con el mes que muestra ya elegido (`/categorias/:id?mes=`) |
| 151 | La sección de recurrencias se llama "Pagos recurrentes" y tiene dos pestañas: "Próximos pagos" y "Configuración" | Revisa cómo se presenta lo de la decisión 9, sin cambiar el modelo. "Recurrentes" a secas no decía qué había adentro, y la diferencia entre una recurrencia y sus instancias era difícil de explicar: al usuario le importa ver lo que viene y poder cambiar lo general. Ahora la interfaz no dice "instancia" ni "recurrencia": cada instancia es un pago, con su fecha, y la recurrencia es el pago recurrente que los arma. `/recurrentes` y `/recurrentes/todas` son dos pestañas (`Tabs`) de la misma sección, que conserva su barra en el teléfono (`tabs` en `SECTIONS` de `src/components/shell.tsx`). Cada pago dice qué toca cada acción: "Editar solo este" cambia su fecha o monto, y su enlace "Configuración" abre el pago recurrente con `?desde=proximos`, para volver y guardar de regreso a los próximos pagos. La configuración explica que un cambio rige para los que vienen, y que lo pagado, lo omitido y lo editado uno por uno queda como está. Los próximos pagos abren en el mes actual, con los pendientes atrasados de meses anteriores delante para que no queden escondidos; otro mes muestra solo lo suyo, y "Todas" (la vista plegada de antes) se escribe `mes=todos`, porque sin mes la URL ya significa el mes actual, que no se escribe para que una lista recordada siga al calendario. Revisa el arranque en "Todas" de la decisión 142 para esta lista. Los estados de un pago van en masculino ("Pagado", "Atrasado"); los ahorros siguen hablando de instancias. |
| 150 | Un traspaso se registra desde el formulario de un movimiento nuevo, y dice qué es | Revisa la entrada de RF5, sin cambiar el modelo. "Nuevo traspaso" era un botón aparte junto a "Nueva transacción", y la palabra sola no decía que se trata de mover dinero entre dos cuentas propias. Ahora Movimientos tiene un solo "Nuevo movimiento", y arriba del formulario se elige "Gasto o ingreso" o "Traspaso entre cuentas", con una línea que explica el traspaso: no es gasto ni ingreso y lo que el usuario tiene en total no cambia. Los dos formularios siguen siendo distintos, porque piden cosas distintas (una cuenta y categorías de gasto o ingreso, o dos cuentas y lo que llega); elegir el otro lo abre en su lugar. El selector solo aparece en un movimiento nuevo y sin contexto: al editar, pagar una instancia, una deuda o una facturación, ahorrar o abonar, el tipo ya está dado, y convertir uno guardado en el otro borraría lo que lo ata a deudas, repartos o facturaciones |
| 152 | En la app de Android, lo que espera al usuario en `/avisos` le llega también como notificación push, y nada más | RF12b ya juntaba en `/avisos` todo lo que una persona conectada deja esperando (decisión 145), pero había que abrir la app para verlo. Se avisa exactamente lo mismo, cada cosa una vez, cuando empieza a esperar: una novedad (las filas de `notifications`), una deuda o un reparto mensual por responder, un pago por anotar y un pago anotado que el otro lado eliminó. Lo que se cuenta desde las filas y no tiene aviso (decisión 113) se avisa igual, porque al teléfono no le basta con contarlo. Los triggers de `0029_push.sql` escriben cada mensaje ya redactado, con las palabras de `/avisos`, en `push_messages`, y un trigger ahí lo pasa por `pg_net` a la Edge Function `push`, que lo manda por Firebase Cloud Messaging a los dispositivos de `push_tokens`. La dirección de la función y su secreto viven en el Vault (`push_url`, `push_secret`): sin ellos, como en el stack local, los mensajes se escriben y no se envía nada, y pgTAP prueba la redacción sin red. Un teléfono que entra con otra cuenta se lleva su token a ella, y al cerrar sesión lo suelta. Tocar una notificación abre `/avisos`; una que llega con la app abierta solo dispara una vuelta de sincronización. En la web no corre nada de esto |
| 153 | La app de Android empaqueta el mismo build de la web con Capacitor, y los enlaces que reparte apuntan al sitio | La app es la web dentro de una WebView, con el build en el APK y no cargando `chaucha.vercel.app`: abre sin conexión, como la web desde su réplica, a cambio de instalar un APK nuevo para cada versión. Para el resto del sistema es un dispositivo más, con su propia réplica (RF12). Adentro la página es `https://localhost`, que fuera del teléfono no lleva a nada, así que el enlace de invitación y el retorno del correo de restablecer la contraseña usan `publicOrigin` de `src/lib/platform.ts`, que en la app es el sitio desplegado (`VITE_PUBLIC_URL`). La página se dibuja detrás de las barras del sistema (`viewport-fit=cover`) con el margen de `env(safe-area-inset-*)`, y los íconos de esas barras siguen el tema elegido (decisión 123) |
| 154 | Al abrir la app, al tocar una notificación y al volver después de más de un minuto, las pantallas esperan lo nuevo de la nube y no se pueden tocar mientras tanto | Hasta ahora se mostraba al tiro lo que había en la réplica, y lo nuevo aparecía solo segundos después: abrir una notificación mostraba `/avisos` sin lo avisado, y una edición hecha en ese rato podía caer sobre una fila que estaba por cambiar. `catchUp` del store de sincronización pide una vuelta con `syncAndWait` (`src/services/sync.ts`), que termina cuando lo que bajó ya está en pantalla, porque la vuelta espera la recarga de los stores antes de soltar a quien espera. Mientras tanto `CatchUpGate` deja las pantallas `inert` bajo una capa que es transparente los primeros 400 ms, para que una vuelta rápida no parpadee, y después dice "Sincronizando…". La espera nunca encierra al usuario: no empieza si el dispositivo sabe que está sin conexión, ofrece "Seguir sin esperar" a los 3 segundos y se suelta sola a los 10. Una notificación que llega con la app abierta sigue sincronizando sin bloquear |
| 155 | Una persona se puede agregar desde cualquier selector de personas | Al adjudicar parte de un movimiento a alguien que no estaba en Personas había que dejar el formulario a medio llenar, ir a Personas, agregarla y volver a empezar, y sin ninguna persona el formulario ni siquiera ofrecía adjudicar. `ContactSelect` (`src/components/contactSelect.tsx`) es el selector de persona de todos los formularios: su última opción, "+ Nueva persona…", cambia el selector por un campo para el nombre, crea la persona con solo eso, como en Personas, y la deja elegida. No cambia el modelo. |
| 156 | Un movimiento programado para un día es una recurrencia de una sola repetición | Hacía falta anotar desde ya algo que va a ocurrir un día puntual (una matrícula, un bono) para que cuente en el presupuesto de su mes y se registre fácil ese día, sin inventar una recurrencia mensual que se borra después. Una recurrencia con `totalRepetitions = 1` ya hace todo eso: proyecta su única instancia, que compromete el presupuesto o suma al ingreso esperado de su mes (RF6), espera en Próximos pagos y se registra como cualquier instancia, con su reparto y sus deudas. No cambia el modelo ni el esquema. En la interfaz no es un "pago recurrente": se crea desde el formulario de un movimiento nuevo con la tercera opción, "Para más adelante" (`/movimientos/programar`), que pide solo el día; se abre con ese formulario aunque se llegue por `/recurrentes/:id`, sin pausar; y en Configuración va en su propio grupo, "Programados". Lo que decide que una recurrencia sea un programado es `isScheduledOnce` de `src/lib/recurrence.ts`, así que una recurrencia de 1 repetición creada antes se ve igual. |
| 157 | El + del teléfono registra cualquier cosa, no solo un movimiento | Fuera de un movimiento, crear algo desde el teléfono pedía ir a su sección por "Más" y buscar el botón en el encabezado. El + del centro de la barra inferior ya no lleva directo al formulario de movimiento: abre un menú, sobre la barra y con el mismo comportamiento que "Más" (se cierra al elegir, con Escape o tocando afuera), con el movimiento primero y destacado, porque sigue siendo lo más frecuente, y debajo deuda, persona, pago recurrente, compra en cuotas y ahorro. Un toque más para un movimiento, a cambio de no tener que navegar para lo demás. Una persona no tiene formulario propio, así que el menú lleva a `/personas?nueva`, que abre la lista con el campo del nombre. En la barra lateral, "Registrar" sigue llevando al movimiento. |
| 158 | Un movimiento nuevo que se parece a algo pendiente lo dice, y lleva a registrarlo desde ahí | Revisada por la decisión 162: el parecido pasó a pedir nombre y monto a la vez, y el enlace lleva lo que ya se escribió. Un movimiento suelto que en realidad era el pago de una instancia, una cuota o una deuda deja lo pendiente sin pagar: la instancia sigue comprometiendo el presupuesto y se cuenta dos veces, y la deuda sigue abierta. Bloquear no sirve, porque la coincidencia es una conjetura. Mientras se escribe un movimiento nuevo y manual, `pendingMatches` (`src/lib/pendingMatches.ts`) busca lo que espera en el mismo sentido y moneda: una instancia de una recurrencia o un programado, o una cuota, con vencimiento a 10 días o menos y la misma categoría o un monto a un décimo o menos; una deuda que admite pagos (`paymentBlock`) por un monto a un décimo de lo que le falta; y un pago avisado sin anotar, por monto y día. Muestra los tres más cercanos sobre el botón de guardar, cada uno con un enlace al flujo que lo registra enlazado (`?instancia=`, `?deuda=` o `/avisos`, donde se anotan los avisos). No cambia el modelo. |
| 159 | La invitación se manda con un mensaje propio por el menú de compartir, y su enlace abre la app si está instalada | Copiar un enlace suelto obligaba a abrir WhatsApp, pegarlo y explicar qué era, y en el teléfono de quien lo recibía abría el navegador aunque tuviera la app, que es otro dispositivo con otra sesión (decisión 153). Al generar el enlace, la persona ve un mensaje que puede cambiar, con su nombre, y "Compartir" lo manda con el enlace al final por el menú del sistema: en la app de Android con `@capacitor/share`, porque la WebView no tiene Web Share; en un navegador con `navigator.share`; y donde no hay ninguno, se copia (`shareMessage`, `src/lib/share.ts`). El enlace sigue a la vista para copiarlo solo. Para abrir la app, el APK declara un filtro `autoVerify` para `https://chaucha.vercel.app/conectar` y el sitio publica `/.well-known/assetlinks.json` con la huella de la clave que firma los APK; la app sigue el enlace que la abrió o que le llegó abierta con `startAppLinks` (`src/services/appLinks.ts`), solo si es del sitio y una vez. En un computador no hay app de escritorio todavía, así que el enlace abre la web. Necesita un APK nuevo por el plugin. |
| 160 | Una deuda que el usuario debe la anota mejor quien prestó, y el formulario lo dice | Quien presta es quien se acuerda del monto y quien lo cobra; si la anota desde su app, con la persona conectada le llega al usuario para aceptarla (RF12b), y los pagos de cada uno los ve el otro. Si la anota el deudor, el acreedor no se entera, y si los dos la anotan queda dos veces. Al elegir "Debo yo" en una deuda nueva, el formulario lo explica (`PayableHint` de `src/routes/DebtEditor.tsx`): con una persona sin conectar, ofrece invitarla a la App con un enlace a su ficha, donde está la invitación; con una conectada, advierte que si ya la anotó llega a Avisos y no hay que anotarla de nuevo. No impide registrarla, porque hay quien presta y no usa la App. |
| 161 | Una deuda compartida se categoriza al aceptarla, y la que llega o queda en Otros espera en la bandeja hasta tener categoría propia | Revisa cómo se presenta lo de la decisión 115, sin cambiar el modelo ni el esquema. El espejo llega en el comodín de gasto, y para sacarlo había que abrir la deuda y buscar "Tu categoría": aceptada desde `/avisos` o llegada aceptada sola, quedaba en Otros para siempre, y sus pagos con ella, porque el pago toma la categoría de la deuda, así que después no había cómo encontrarla. Ahora quien acepta en `/avisos` elige ahí mismo la categoría, que `answerDebt` guarda en la misma escritura que la respuesta; y `inboxFor` (`src/lib/inbox.ts`) junta en el grupo "Sin categoría" los espejos abiertos que cuentan (aceptados o automáticos) y siguen en un comodín (`isSystem`), cada uno con su selector y "Guardar categoría". El grupo suma al contador del menú y a la banda del Dashboard y Deudas ("1 sin categoría"). El selector de la bandeja no ofrece el comodín, porque elegirlo dejaría la deuda donde estaba; si de verdad va en Otros, el usuario puede crear una categoría propia para eso. No hay forma de descartar el aviso sin categorizar, a propósito: es justamente lo que se quería evitar. Una deuda saldada o anulada sale del grupo, porque cambiarle la categoría ya no mueve sus pagos registrados. No lleva notificación push propia (decisión 152): una deuda en este grupo siempre llegó con un aviso que ya se notifica, el de deuda recibida o el de deuda por responder. |
| 162 | Lo pendiente se ofrece solo si se parece en nombre y en monto, y registrarlo desde ahí conserva lo escrito | Con la decisión 158 bastaba la misma categoría o un monto a un décimo, y cualquier gasto del súper cerca del día de un pago recurrente lo sugería. Ahora `pendingMatches` pide las dos cosas a la vez: un nombre parecido, que comparte una palabra con el del movimiento o el de alguna de sus líneas sin contar mayúsculas, tildes, números ni palabras como "de" o "pago", una puede ser el comienzo de la otra y una larga puede tener una letra distinta (de una deuda o un aviso vale también el nombre de su persona); y un monto a 1.000 o menos, medido en la moneda base con el tipo de cambio de lo pendiente, para que en dólares no sean 1.000 dólares. Sin nombre escrito no se sugiere nada. La ventana de 10 días de instancias, cuotas y avisos se mantiene. "Registrarlo así" lleva en el enlace el monto, el día y la cuenta del movimiento (`monto`, `dia`, `cuenta`), y el formulario del pago parte de ellos en vez de lo proyectado; la cuenta solo si sigue activa y está en la moneda del pago. No cambia el modelo. |
| 163 | Un gasto pagado con plata ya ahorrada no cuenta en el presupuesto del mes | Una reserva de vacaciones o un gasto grande que se cubre con lo ahorrado dejaba el mes excedido y sin ingreso, aunque no salía de la plata del mes. `Transaction.fromSavings`, en el formulario "Lo pagué con ahorros", lo saca de `gastado`, y con eso del disponible, de lo que queda del ingreso, de lo reservado y de los ahorros que se calculan sobre ellos; lo adjudicado desde sus ítems sale con él, porque descontarlo de un gasto que no se contó lo restaría dos veces. El saldo de la cuenta y la facturación de la tarjeta no cambian: el gasto ocurrió, y para cubrirlo el usuario hace un traspaso desde su cuenta de ahorro, que tampoco toca el presupuesto. El resumen muestra aparte la parte propia de lo pagado con ahorros en el mes, y la lista de movimientos lo dice. Se marca a mano en cualquier movimiento donde la plata sale de la cuenta, incluido el pago de una instancia, una cuota o una deuda; se descartó decidirlo por la cuenta (todo lo cargado a una cuenta de ahorro), porque lo común es pagar con la tarjeta o la cuenta corriente y reponer después desde los ahorros. Lo pendiente sigue comprometiendo su mes hasta que se paga. `0031_paid_from_savings.sql` agrega la columna, que no admite null, con un trigger que le conserva el valor cuando un dispositivo con la versión anterior sube el movimiento sin ella; la réplica (versión 24) deja todo sin marcar |
| 164 | La espera de la decisión 154 también corre al volver a iniciar sesión, cubre la bajada completa de una cuenta al entrar, y no se suelta antes de que algo baje | Revisa la decisión 154 después de dos casos en que la pantalla quedó desactualizada. Al volver a entrar con la sesión cerrada, la cuenta es la misma y el ciclo no se reiniciaba, así que no había espera ni vuelta inmediata: la espera ahora sigue a la sesión (`isSignedIn`), no solo a la cuenta, y sin sesión no se espera nada, porque la vuelta no hace nada. Entrar con una cuenta en un dispositivo nuevo baja la réplica entera antes de terminar, y solo lo decía el botón: `holdFor` del store de sincronización pone la misma capa con "Trayendo tus datos…" y sin "Seguir sin esperar", porque sin esos datos no hay nada que mostrar. Entrar también dispara el evento de autenticación, y las dos adopciones corrían a la vez, cada una vaciando la réplica: `adoptSession` comparte la que está en curso. Una vuelta esperada que falla antes de bajar, como la del teléfono que despierta antes que su conexión, se reintenta dos veces más con dos segundos entre cada una, y con otra pestaña sincronizando se espera a que termine en vez de saltarse la vuelta; la espera sigue soltándose sola a los 10 segundos. La bajada pide todas las tablas a la vez y no una tras otra, y el ciclo no corre la vuelta de cada minuto con la app oculta. Cada lista se queda solo con su lectura más nueva (`newestRead` de `src/lib/reads.ts`): una lectura vieja que termina después ya no reemplaza una lista más nueva, y una que se cruzó con una bajada queda atrás de la recarga que la bajada hace al terminar de escribir. Se probó primero leer cada lista en una sola transacción de lectura sobre todas las tablas, y en Chrome eso bloqueaba las escrituras que esperan un hash con `Dexie.waitFor`, que se cerraban antes de terminar; `fake-indexeddb` no lo muestra, y lo encontró la suite e2e. Se descartó recargar solo los stores cuyas tablas cambiaron: varias cargas dependen de tablas ajenas (las facturaciones, de las cuentas y los movimientos), una dependencia olvidada deja una pantalla desactualizada, y la recarga solo corre cuando algo bajó de verdad |
| 165 | Una categoría con subcategorías se puede elegir igual, a través de un "Otros" oculto, y su presupuesto general puede ser mayor que la suma de sus subcategorías | Revisa las decisiones 27 y 31. Cada padre tiene una hoja oculta (`TransactionType.isImplicit`) que los selectores muestran con el nombre y el ícono del padre: un movimiento, una deuda, una recurrencia o una compra en cuotas "en Casa" queda en ella. Como es una hoja más, la agregación sigue sumando solo hojas y ningún invariante cambia. Cuando una hoja recibe su primera subcategoría, lo que tenía (presupuesto, ítems, recurrencias, cuotas, deudas y lo compartido) pasa a su "Otros" oculto y no a la subcategoría, que empieza vacía; por eso dos tipos con presupuesto propio ya se pueden anidar. El presupuesto del oculto es el **general** del padre: lo que guarda cuenta como `max(0, general − Σ subcategorías visibles)` del mes (`leafBudget` de `src/lib/transactionTypes.ts`), así que subir una subcategoría le quita al resto, y pasado el general el padre crece y el resto queda en 0. Sin general, el padre es la suma de sus subcategorías, como antes. Se edita en el detalle del padre como "Presupuesto general", con el reparto del mes. El oculto no se edita, elimina ni anida por su cuenta: toma el ícono y el color del padre, se elimina, restaura y purga con él, y no se promueve a raíz. Un padre que se queda solo con el oculto y se anida bajo otro lo recupera dentro de sí. Los predeterminados dejaron de traer un "Otros" visible: el de Mercadería, Casa y Movilización es el oculto, con la misma clave (`casa/otros`). Los que ya existían se convierten al cargar los tipos (`ensureImplicitTypes`): una subcategoría activa llamada "Otros" pasa a ser la oculta, y a su presupuesto se le suma lo que tenían sus hermanas en el mes en que empieza cada fila, aproximación que el usuario aceptó; un mes en que las hermanas cambiaron después puede quedar levemente distinto. El padre sin ninguna recibe una vacía con id derivado del padre (decisión 25). La conversión se hace en el cliente y sube como cualquier escritura: la marca sincronizada evita que otro dispositivo la repita, y el servidor solo guarda la columna (`0032_implicit_types.sql`), conservándola cuando un dispositivo con la versión anterior sube el tipo sin ella. Ese dispositivo muestra el oculto como la subcategoría "Otros" de antes, que es lo mismo |
| 166 | Una deuda puede llevar un detalle de líneas, cada una con nombre y monto, y su monto es la suma | Responde a anotar una deuda en contra por una compra que hizo otra persona sin cuenta en Chaucha (leche, leche condensada). Es lo simple que se eligió: `Debt.lines` guarda líneas `{ name, amount }` en la moneda de la deuda, y la deuda sigue con una sola categoría, así que los pagos, lo comprometido y lo adjudicado no cambian. Un detalle por categoría, como los ítems de un movimiento, obligaría a repartir cada pago entre categorías. Con líneas, el formulario muestra el monto como su suma y el repositorio rechaza uno que no sume. La primera línea parte con el monto ya escrito, y quitar la última deja su suma como monto. Una deuda adjudicada no lleva detalle: su transacción ya lo tiene, y su monto lo mueve el reparto de esa transacción. Es del lado de cada uno: vive en una columna `jsonb` de la fila (`0033_debt_lines.sql`), sube y baja con la deuda, y el servidor no la copia al espejo de una deuda compartida, que nace sin detalle. Un trigger la conserva cuando un dispositivo con la versión anterior sube la deuda sin ella |
| 167 | Una facturación con cuotas por confirmar no queda pagada hasta cubrirlas | Completa las decisiones 87 y 133. El estado solo comparaba lo pagado con los movimientos registrados, y una cuota sin confirmar todavía no es un movimiento: pagado el resto, la facturación aparecía pagada aunque el banco cobra la cuota igual. Ahora `statementFigures` recibe las cuotas por confirmar (`pendingCuotas`) y las suma a lo que hay que cubrir (`pending`); lo que falta (`left`) las incluye, y es lo que muestran las pantallas y lo que propone el pago. Lo facturado sigue siendo solo lo registrado, y las cuotas por confirmar se muestran aparte. Pagar no las confirma: un pago que ya las cubre deja la facturación pagada, y confirmarlas después no la cambia, porque pasan de por confirmar a facturadas por el mismo monto. Lo mismo vale para liberar el cupo al final (decisión 100) y para lo que el banco perdona (decisión 135), que leen el mismo estado |
| 168 | "Volver", guardar una edición y eliminar regresan a la pantalla desde donde se abrió, y un formulario ya usado no queda en el historial | Revisa la decisión 147. Cada pantalla volvía siempre a su propia lista: corregir un presupuesto desde el resumen terminaba en Categorías, confirmar una cuota desde una facturación en Cuotas, y una deuda abierta desde una persona en Deudas. Además cada vuelta sumaba una entrada al historial, así que el botón atrás del teléfono reabría el formulario recién guardado. Ahora las visitas que ya llevaba `ScrollKeeper` están en `src/lib/visits.ts`: `BackLink` y `useLeave().back` retroceden en el historial hasta el origen, y el destino que declara cada pantalla queda solo para cuando no hay origen, como tras recargar o abrir un enlace. El pago de una deuda vuelve a la deuda si se abrió desde ella o directo, y a la lista si se abrió desde ahí. Crear sigue llevando a la lista donde aparece lo creado (`useLeave().to`), en el lugar del formulario, salvo que se haya creado desde algo concreto: una persona, una deuda, una facturación, una compra, un ahorro, una categoría, o el formulario que pedía una cuenta. Eliminar un movimiento abierto desde una deuda adjudicada en él va a Movimientos, porque esa deuda se elimina con él |
| 169 | Lo compartido se busca por su dueño además de su id, y la revisión manual vuelve a preguntar cuando una serie aceptada pide más o algo aceptado cambia de moneda | Revisa las decisiones 116 y 119 (`0034_shared_ownership.sql`). Sale de una revisión de seguridad: `sync_shared_series` buscaba solo por el id de lo repartido, que conoce cualquiera a quien se le comparte, y una compra propia registrada con ese id mezclaba sus repartos e instancias con los del creador, así que dejaba ver el monto completo, metía pagos en las series de otros y se quedaba con una ya aceptada. Ahora todo se lee por id y dueño, y una serie que llega de otra persona parte sin respuesta. Además la revisión manual preguntaba una sola vez: subir una serie aceptada, o adjudicar su deuda en otra moneda o más de una vez por la misma instancia, pasaba sin responder. Ahora una serie aceptada con revisión manual queda pendiente si una parte sube, si aparece una mayor que todas las anteriores o si cambia de moneda; su deuda llega aceptada solo si la debe quien la recibe, en la moneda de la serie y, sumada a las otras de esa instancia, dentro de lo proyectado; y una deuda aceptada que cambia de moneda se pregunta siempre. La respuesta anterior no acepta la nueva: el servidor sella la pregunta justo después de ella (`decisionAt`), y así un dispositivo con una edición vieja por subir no la acepta por el usuario. Una invitación respondida por dos cuentas a la vez la toma una sola |
| 170 | Una vulnerabilidad conocida alta o crítica en las dependencias detiene el despliegue, y el sitio declara de dónde puede cargar y a dónde puede conectarse | `npm run audit` corre en el CI, en el build de Vercel y en el workflow del APK: Vercel publica con cada push sin esperar al CI, así que revisarlo solo ahí no detenía nada. Va en el servidor y no en un hook de git, que se salta con `--no-verify` y no existe en un clon nuevo. Mira también las dependencias de desarrollo, porque Vite y Capacitor producen lo que se publica. El costo es que un aviso nuevo, o el registro de npm caído, detiene el siguiente despliegue aunque el cambio no tenga relación; el sitio sigue en la versión anterior. La `Content-Security-Policy` de `vercel.json` solo admite scripts propios y conexiones a Supabase |
| 171 | La app de Android va firmada con una clave propia y se descarga desde `/descargar` | Hasta el 1.347 se publicaba el APK de debug, que cualquiera con el teléfono conectado puede inspeccionar, y había que entrar a GitHub para bajarlo. Ahora el workflow compila el de producción, firmado con una clave que está solo en sus secretos y en un respaldo fuera del repo, y no publica uno que no calce con `assetlinks.json`. La página no pide usuario, porque se comparte con quien todavía no usa la app, y su enlace es fijo: el archivo se llama siempre `chaucha.apk` y GitHub lleva al del último release, sin consultar nada desde la página. El costo es que Android no instala un APK encima de otro firmado con otra clave: quien tenía la app la desinstala una vez, con todo subido antes, y la página lo dice |
| 172 | Una app de Android bajo la versión mínima no deja seguir hasta actualizarla | El teléfono se actualiza solo si su usuario instala un APK, así que un cambio que no puede convivir con las versiones viejas necesita poder detenerlas. El mínimo está en `app_versions` (`0035_app_versions.sql`), que cualquiera lee, también sin cuenta, y ningún cliente escribe; se sube a mano. La app lo consulta al abrir y al volver a ella (`UpdateGate`). Lo que no se puede consultar no bloquea: la app funciona sin conexión, y el costo es que quien está sin conexión sigue con la versión vieja. Tampoco bloquea si el último release no es más nuevo que la instalada, porque un número mal escrito dejaría a todos sin salida. Lo pendiente sigue subiendo detrás del bloqueo, y se conserva al instalar encima. El enlace a `/descargar` del menú dice "Descargar la app" en el navegador y "Actualizar la app" en ella, con una marca si hay una versión nueva, que se pregunta a los releases de GitHub |

---

## Entidades

### User

```
User
  uid: String?             // auth.users.id de Supabase; null en modo local
  name: String
  email: String?           // null en modo local
  baseCurrency: Currency
  timezone: String
```

`timezone` determina a qué mes pertenece cada transacción (RF6); sin él los bordes de mes quedan ambiguos y las cifras cambian según el dispositivo.

`uid` y `email` son opcionales por la decisión 18. RF1 exige que la aplicación funcione completa sin cuenta, así que el usuario existe como fila local desde el primer uso, mucho antes de que haya un `auth.users` al que apuntar. Al registrarse, esa fila **no se reemplaza**: conserva su `id`, y solo se le completan `uid` y `email`. Es lo que permite migrar los datos locales sin reasignar el `userId` de todo lo que ya se creó, que es el requisito de *"sin pérdida"* de RF1.

La consecuencia para el RLS es la decisión 20: el `userId` de las demás entidades guarda ese `id` local, no el `auth.uid()`, así que una política `userId = auth.uid()` rechazaría todas las filas. Las políticas comparan contra `public.current_user_id()`, que busca el `id` de la fila de `users` cuyo `uid` es el de la sesión. La función corre con los permisos de quien llama (`security invoker`): el RLS de `users` ya le muestra solo su propia fila, y no necesita más.

Mientras `uid` sea null el usuario es puramente local: no hay `auth.uid()` con el cual evaluar RLS, y por lo tanto tampoco nada que sincronizar. Es también lo que distingue las funcionalidades que RF1 permite bloquear —las que dependen de conexión con otros usuarios (RF8)— del resto, que debe funcionar igual.

### Contact

```
Contact
  userId: User [FK]               // el dueño (decisión 45)
  linkedUserId: User? [FK]        // null = contacto sin cuenta en la App
  name: String                    // nombre local, siempre presente
  status: ConnectionStatus
  debtPermission: DebtPermission
```

`UNIQUE (userId, linkedUserId)`

RF8 permite añadir personas *"pudiendo"* asociarlas a una cuenta existente: el vínculo es opcional, y por eso `linkedUserId` es nullable y `name` siempre está presente.

`debtPermission` tiene tres estados y no dos, porque RF8 distingue entre no tener permiso, requerir revisión manual, y adjudicar automáticamente.

**Conexiones** (RF12b). Una persona se vincula a una cuenta de la App con un enlace de invitación (decisión 110); al aceptarlo, la persona de cada lado queda con `linkedUserId` apuntando a la cuenta del otro y `status = ACCEPTED`. `status` es `PENDING` mientras el enlace espera, `REJECTED` si lo rechazaron y `NONE` sin cuenta detrás. Los dos los escribe solo el servidor (decisión 111). `debtPermission` es lo que el dueño le permite a esa persona: con `NONE` sus deudas no le llegan; con `MANUAL_REVIEW` le llegan pendientes; con `AUTOMATIC`, aceptadas. Romper la conexión deja a las dos sin vínculo y avisa al otro lado (decisión 112).

### ConnectionInvite

```
ConnectionInvite
  userId: User [FK]          // quien invita
  contactId: Contact [FK]    // su persona para el invitado
  tokenHash: Bytes           // SHA-256 del token; el token no se guarda
  status: PENDING | ACCEPTED | REJECTED | REVOKED
  expiresAt: Date            // 7 días
  answeredBy: User? [FK]
```

Solo en Postgres: no se sincroniza ni la escribe ningún cliente. La crean y la responden las funciones de `0019_connections.sql` (`create_invite`, `preview_invite`, `accept_invite`, `reject_invite`, `cancel_invite`), y quien invita solo la puede leer. Un enlace nuevo para la misma persona revoca el anterior.

### Notification

```
Notification
  userId: User [FK]
  kind: NotificationKind
  contactId: Contact? [FK]   // la persona del usuario para el otro lado
  name: String               // cómo la llamaba el usuario
  debtId: Debt? [FK]         // la deuda de la que se avisa, si es de una
  subject: String?           // su nombre
```

Lo que pasó del otro lado de una conexión (decisión 113), o de una deuda compartida por ella (decisión 145). La escribe el servidor; el usuario solo la deja como lápida al leerla.

Eliminarla es un borrado lógico (decisión 6) que deja vigentes sus repartos; purgarla se los lleva (decisión 46).

### TransactionType

```
TransactionType
  userId: User [FK]
  parentId: TransactionType? [FK]
  name: String
  icon: String
  color: String
  kind: TypeKind
  isSystem: Boolean
  isImplicit: Boolean
```

`kind` es imprescindible para RF6: la lista por defecto de RF3 mezcla gastos (Mercadería), ingresos (Sueldo, Intereses y reajustes) y traspasos (Traspaso, Giro, Ahorro), y sin distinguirlos el cálculo de presupuesto vs. gasto no cierra. Solo los tipos `EXPENSE` participan en presupuestos.

Giro es un traspaso por defecto, porque mueve plata de una cuenta al efectivo; quien no registra su efectivo lo puede cambiar a gasto. Ahorro también es un traspaso: la plata sigue siendo del usuario, en otra cuenta. Intereses y reajustes es el ingreso que abona una cuenta de ahorro. La naturaleza se puede editar, y hacerlo reclasifica todas las transacciones del tipo, también las de meses pasados (decisión 24): la interfaz lo advierte antes de guardar.

`icon` es un emoji guardado tal cual, y `color` un hexadecimal `#rrggbb` de una paleta cerrada.

Los tipos predeterminados se crean la primera vez que se cargan los tipos de un usuario que no tiene ninguno (decisión 26), con ids derivados del usuario (decisión 25). Incluyen subcategorías: Mercadería, Casa y Movilización traen las suyas, y cada una su "Otros" oculto, que no es el comodín (decisión 165). La clave de una subcategoría lleva la de su padre como prefijo (`casa/otros`), así que su id tampoco choca con el del comodín.

`isImplicit` marca el **"Otros" oculto** de un padre (decisión 165): la hoja que recibe lo que se anota en el padre mismo, que los selectores muestran como el padre, y cuyo presupuesto es el general del padre. Lo que le queda es lo que sus hermanas visibles dejan de él, nunca menos de cero. Toma el ícono y el color del padre, y se elimina, restaura y purga con él. Un oculto sin padre, como puede dejarlo un purgado tardío en el servidor, es una raíz común.

`isSystem` marca los tres **tipos comodín**, uno por cada valor de `TypeKind`: Otros (`EXPENSE`), Otros ingresos (`INCOME`) y Traspaso (`TRANSFER`). Se crean junto con el usuario y son el destino al que se reasignan las referencias de un tipo purgado (decisión 13). No se pueden eliminar ni purgar: si desaparecieran, el purgado se quedaría sin destino.

Restricciones:

- El árbol se limita a un nivel de anidamiento (RF3).
- Una subcategoría tiene siempre la `kind` de su padre, porque las cifras del padre son la suma de las de sus hijas. Cambiar la del padre cambia la de todas sus hijas, eliminadas incluidas.
- Una subcategoría eliminada conserva su `parentId`, y un padre eliminado promueve a raíz a todas sus hijas (decisión 28). Una hoja es un tipo sin hijas **activas**.
- Solo los tipos hoja con `kind = EXPENSE` pueden tener filas de `Budget` o `BudgetRule`, por la decisión 1. Por eso una hoja con presupuesto que recibe su primera hija se lo traspasa a su "Otros" oculto (decisiones 27 y 165), y un tipo con presupuesto no puede dejar de ser gasto (decisión 29).
- Un tipo con `isSystem` no puede tener `parentId` ni `deletedAt`, y ningún tipo puede tener uno como padre. Debe seguir siendo una hoja raíz siempre disponible: si dejara de ser hoja, los ítems reasignados a él quedarían colgando de un padre y la agregación por hojas los perdería.

### BudgetRule

```
BudgetRule
  typeId: TransactionType [FK]
  validFrom: YearMonth
  amount: Number
```

`UNIQUE (typeId, validFrom)`

`validFrom` se guarda como texto `YYYY-MM`, que también se ordena cronológicamente como texto. El `id` se deriva de `typeId` y `validFrom` (decisión 25).

El presupuesto **constante** de un tipo, con vigencia. Un campo plano en `TransactionType` no servía: al editarlo cambiaba el presupuesto de todos los meses sin fila propia, incluidos los ya cerrados, y los informes históricos se movían solos (decisión 11).

Editar el constante no modifica nada existente, **inserta una regla nueva** con `validFrom` en el mes desde el que rige, que es el actual o uno posterior, nunca uno pasado:

```
Supermercado
  BudgetRule(validFrom = 2026-01, amount = 300.000)
  BudgetRule(validFrom = 2026-08, amount = 350.000)   ← editado en agosto

  enero..julio       → 300.000   (intactos)
  agosto en adelante → 350.000
```

De paso queda el historial de cambios del presupuesto. El `UNIQUE` hace que editar dos veces en el mismo mes actualice la regla en vez de acumular filas. Una regla nueva reemplaza a las que empezaban después de ella y quita el `Budget` de su propio mes, porque rige "de ese mes en adelante"; los `Budget` de meses posteriores se conservan (decisión 149).

### Budget

```
Budget
  typeId: TransactionType [FK]
  year: Year
  month: Month
  amount: Number
```

`UNIQUE (typeId, year, month)`

La **excepción de un mes puntual**, que gana por sobre la `BudgetRule` vigente. La ausencia de fila es informativa: significa "usa el constante", así que no se pre-crean filas mes a mes.

Distinguir "sin fila" de "fila con 0" importa: lo primero es *usa el default*, lo segundo es *este mes no quiero gastar nada aquí*. La interfaz debe ofrecer ambas cosas por separado.

La moneda es siempre `User.baseCurrency`, por lo que no lleva campo propio.

El `id` se deriva de `typeId`, `year` y `month` (decisión 25). Volver un mes al constante marca la fila como borrada (`deletedAt`) para que el cambio llegue a los demás dispositivos; si el mes vuelve a tener presupuesto propio, revive la misma fila.

### Account

```
Account
  userId: User [FK]
  name: String
  institution: Institution
  type: AccountType
  currency: Currency
  initialBalance: Number
  creditLimit: Number?
  statementClosingDay: Number?
  paymentDueDay: Number?
  paymentAccountId: Account? [FK]
  installmentRelease: InstallmentRelease?
  setAsideAccountId: Account? [FK]
  countsInSurplus: Boolean
  capitalFactor: Number            // fracción de más que el banco retiene de las compras con interés; 0 si no aplica (decisión 136)
```

Los campos nullable aplican según `type`:

| Campo | Débito | `CREDIT_LINE` | `CREDIT_CARD` |
|---|---|---|---|
| `initialBalance` | saldo inicial | − deuda inicial | − deuda inicial |
| `creditLimit` | null | requerido, > 0 | requerido, > 0 |
| `statementClosingDay`, `paymentDueDay` | null | null | opcionales, 1 a 31 |
| `paymentAccountId` | null | null | opcional |
| `installmentRelease` | null | null | requerido, `GRADUAL` por defecto |
| `setAsideAccountId` | null | null | opcional |
| `countsInSurplus` | a elección, `false` por defecto | `false` | `false` |

**Cómo libera el cupo una compra en cuotas** (decisión 100). `installmentRelease` dice qué toma del cupo cada compra en cuotas de la tarjeta (RF13): de a poco lo que falta amortizar, todo hasta pagar la última cuota, o nada más que las cuotas ya cobradas. Ver [InstallmentPurchase](#installmentpurchase).

**`initialBalance` en todos los tipos** (decisión 21). Si la cuenta de crédito solo tuviera cupo, una tarjeta registrada a mitad de uso partiría con todo el cupo disponible aunque ya tenga $300.000 usados, y las compras anteriores no se van a registrar nunca, así que el error sería permanente. En crédito el valor va con signo negativo: el saldo de una cuenta de crédito es lo que se debe, y así la misma fórmula sirve para los cinco tipos. La interfaz no lo pide: lo despeja de lo que el banco muestra un día, el saldo o el disponible (decisión 95). En una tarjeta, la deuda inicial queda solo en el saldo y ninguna facturación la suma (decisión 132).

**La facturación es solo de la tarjeta** (decisión 22). Una línea de crédito cobra intereses y se repone a medida que se paga, pero no emite un estado de cuenta con fecha de pago como una tarjeta. Por eso tiene cupo y no tiene días de facturación ni cuenta de pago.

El saldo actual es derivado: `initialBalance` más las transacciones de la cuenta, cada una por lo que llegó a la cuenta (decisión 55). En crédito, el cupo disponible es `creditLimit + saldo` menos lo que toman sus compras en cuotas (decisiones 92 y 100).

`currency` se puede cambiar solo mientras nada esté registrado en ella (decisión 54): ni transacciones, ni recurrencias, ni ahorros que la tengan de destino, ni compras en cuotas.

`paymentAccountId` apunta a una cuenta de débito del mismo usuario, distinta de la propia. Que sea del mismo usuario lo asegura la base de datos con una clave foránea compuesta `(paymentAccountId, userId)`: una FK no pasa por el RLS, y una simple permitiría apuntar al `id` de una cuenta ajena. Que sea de débito lo valida el cliente, porque cruza filas. Una cuenta de pago eliminada lógicamente se conserva en la tarjeta que ya la tenía, pero no se puede elegir de nuevo.

`setAsideAccountId` es la cuenta de apartado (decisión 126): una cuenta de débito del mismo usuario y en la moneda de la tarjeta, donde se va apartando cada semana lo que la tarjeta gasta, para pagar la facturación desde ahí. Sigue las mismas reglas que la cuenta de pago: clave foránea compuesta, débito validado por el cliente, y una eliminada se conserva si la tarjeta ya la tenía.

`countsInSurplus` marca una cuenta de excedentes (decisión 127): lo que tenga al cerrar cada mes se muestra en el resumen del mes siguiente, aparte de toda fórmula. Lo elige el usuario, no el tipo de cuenta, y nunca es null.

`institution` es texto libre. La interfaz sugiere los bancos chilenos más comunes, pero no restringe la elección.

Ver [Borrado lógico y purgado](#borrado-lógico-y-purgado).

### CreditStatement

```
CreditStatement
  userId: User [FK]
  accountId: Account [FK]
  startDate: Date
  endDate: Date
  dueDate: Date?
  edited: Boolean
```

Una facturación de tarjeta (RF2): un período de `startDate` a `endDate`, ambos incluidos (decisión 83), que vence en `dueDate`, null mientras la tarjeta no tenga día de pago. `userId` repite el de la tarjeta, que es de crédito de tipo `CREDIT_CARD` (decisión 22), del mismo usuario por clave foránea compuesta.

Las fechas las propone el día de facturación de la tarjeta, y el usuario las puede mover (decisión 84); `edited` marca las que movió. Los períodos de una tarjeta quedan contiguos. Se materializan solas con un id derivado de la tarjeta y el mes en que cierran (decisión 85).

**Qué movimientos tiene.** Los de la tarjeta cuya fecha cae en el período, salvo los que se movieron a mano a otra con `Transaction.statementId` (decisión 86), y sin las patas de los traspasos que pagan una facturación.

**No guarda estado** (decisión 87). Lo facturado, lo pagado y si está abierta, por pagar, pagada en parte o pagada se derivan de sus movimientos, de los traspasos que la pagan (`Transfer.statementId`, decisión 88) y de la fecha de hoy. La deuda inicial de la tarjeta no entra en ninguna (decisión 132), con menos de 10 por pagar queda pagada (decisión 133), y las cuotas por confirmar cuentan como parte de lo que falta pagar (decisión 167).

### Transaction

```
Transaction
  userId: User [FK]
  accountId: Account? [FK]
  accountRate: Number?     // a la moneda de la cuenta, si los ítems van en otra (decisión 55)
  name: String
  timestamp: Date
  statementId: CreditStatement? [FK]
  paidDebtId: Debt? [FK]
  scheduledOccurrenceId: ScheduledOccurrence? [FK]
  transferId: Transfer? [FK]
  fromSavings: Boolean     // pagada con plata ya ahorrada: fuera del presupuesto (decisión 163)
```

No lleva `amount`, `currency` ni `typeId`: se derivan de sus ítems, y toda transacción tiene al menos uno (decisión 2).

`timestamp` es un instante. La interfaz pide solo el día y guarda el mediodía de ese día en `User.timezone`: así cae en el mismo día y mes en cualquier zona, lejos de los cambios de hora, que ocurren de noche. Editar sin cambiar el día conserva el instante guardado.

Eliminar una transacción no es un borrado lógico como el de la decisión 6: no se restaura. `deletedAt` en la transacción y sus ítems es solo la lápida que lleva el borrado a los demás dispositivos (RF12).

**Origen** (RF4). Los tres últimos FK identifican de dónde salió la transacción:

| Origen | Campo |
|---|---|
| Manual | los tres en null |
| Pago de deuda | `paidDebtId` |
| Instancia recurrente o de ahorro | `scheduledOccurrenceId` |
| Pata de un traspaso | `transferId` |

Restricción: como máximo uno de los tres puede estar definido.

**Moneda de la cuenta** (RF11). La moneda de la transacción es la de sus ítems, que empieza siendo la de la cuenta y puede ser otra: una compra en dólares cargada a una cuenta en pesos. Entonces `accountRate` dice cuántos pesos valió cada dólar en la cuenta, y el saldo suma el monto convertido (decisión 55). Es null exactamente cuando los ítems van en la moneda de la cuenta, y en una cuenta en moneda base coincide con el `exchangeRate` de los ítems. En Postgres lo verifica un trigger diferido al commit, como el desglose; una transacción que quedó sin cuenta por un purgado conserva lo que tenía.

`statementId` **no** es un origen: indica a qué facturación pertenece la transacción y es ortogonal a los otros tres (una compra con tarjeta originada en una recurrencia tiene ambos). Se guarda solo cuando el usuario movió la transacción a mano; en null, la facturación es la que contiene su fecha (decisión 86). Siempre es de la misma cuenta que la transacción.

El tipo de origen conviene derivarlo en consulta y no almacenarlo, para que no se desincronice de los FK.

### TransactionItem

```
TransactionItem
  userId: User [FK]        // el de su transacción (decisión 32)
  transactionId: Transaction [FK]
  typeId: TransactionType [FK]
  name: String
  currency: Currency
  quantity: Integer
  amount: Number           // con signo: negativo sale de la cuenta (decisión 30)
  exchangeRate: Number     // 1 si currency == User.baseCurrency
  baseAmount: Number       // columna generada
  position: Integer        // lugar en el desglose, desde 0 (decisión 33)
```

`amount` es el total de la línea; `quantity` es informativa. Lleva signo desde el punto de vista de la cuenta (decisión 30): el saldo de una cuenta es `initialBalance + Σ amount` de sus transacciones, sin mirar la naturaleza del tipo.

Un ítem solo puede tomar un tipo **hoja**: los totales del mes suman hojas, y un ítem en un padre no entraría en ninguna. Por eso, cuando una hoja recibe su primera subcategoría, sus ítems pasan a su "Otros" oculto (decisiones 31 y 165), que es lo que se elige al elegir el padre.

`amount` queda en la moneda en que ocurrió el gasto; `baseAmount` es ese monto convertido a `User.baseCurrency`. `baseAmount` resuelve dos cosas:

- **Permite sumar.** Los presupuestos están en moneda base, y ítems en CLP, USD y EUR no se pueden sumar entre sí. Toda la agregación de presupuesto opera sobre `baseAmount`.
- **Congela el histórico.** Al fijar la conversión al registrar, un mes cerrado no cambia de cifras cuando se mueve el tipo de cambio. Convirtiendo al consultar, abrir el informe de marzo en agosto daría números distintos a los que mostraba en marzo.

Es redundante con `amount * exchangeRate`, y la redundancia es intencional: se declara como columna generada para que no pueda desincronizarse y siga siendo indexable y agregable.

```sql
baseAmount NUMERIC GENERATED ALWAYS AS (amount * exchangeRate) STORED
```

Restricción: todos los ítems de una misma transacción comparten `currency` (RF4), y una transacción viva tiene al menos un ítem vivo (decisión 2). Las dos cruzan filas, así que en Postgres son un trigger de restricción diferido al commit: la transacción y sus ítems se escriben juntos, en cualquier orden, como una unidad. Por lo mismo, la clave del tipo de un ítem se verifica al commit, lo que permite purgar un tipo reasignando sus ítems y borrarlo en la misma transacción.

### Debt

```
Debt
  userId: User [FK]                // dueño del registro
  createdByUserId: User [FK]       // quién la creó; idéntico en ambas filas espejo
  contactId: Contact? [FK]         // la contraparte; null solo tras purgarla (decisión 47)
  sharedId: ID?                    // correlaciona las filas espejo; null si no hay contraparte con cuenta
  direction: DebtDirection
  typeId: TransactionType [FK]
  name: String
  currency: Currency
  amount: Number
  paidAmount: Number
  exchangeRate: Number             // 1 si currency == User.baseCurrency
  baseAmount: Number               // columna generada
  paidBaseAmount: Number           // columna generada
  status: DebtStatus
  approvalStatus: ApprovalStatus
  date: Date                       // el día en que nació: el de su transacción si se adjudicó (decisión 141)
  dueDate: Date?
  paidAt: Date?
  originId: TransactionItem? [FK]  // ítem del que nació la deuda
  originDebtId: Debt? [FK]         // deuda inversa generada por un pago en exceso
  lines: DebtLine[]                // detalle opcional; con líneas, amount es su suma (decisión 166)
  termsAt: Date?                   // sella las condiciones, que son de quien la creó (decisión 114)
  decisionAt: Date?                // sella la respuesta, que es del otro lado (decisión 114)
```

`lines` es el detalle de la deuda (decisión 166): cada línea lleva `name` y `amount` positivo en la moneda de la deuda, y cuando hay alguna `amount` es su suma. Es del dueño de la fila: no viaja al espejo de una deuda compartida, y una deuda adjudicada no tiene, porque su detalle está en su transacción.

`typeId` es lo que permite que una deuda afecte un presupuesto: sin categoría no se puede imputar a ninguno. Cuando la deuda nace de adjudicar un ítem, se hereda del ítem y queda editable.

**`paidAmount` es derivado, no editable** (decisión 17). Se recalcula como la suma de las transacciones con `paidDebtId` apuntando a esta deuda, que van en la moneda de la deuda aunque salgan de una cuenta en otra (decisión 56). Es el mismo principio de la decisión 2 —el monto vive en los hechos que lo componen, no en un campo aparte— y aquí además es lo que hace la sincronización segura: dos pagos registrados sin conexión en dispositivos distintos son dos filas que se suman, mientras que dos ediciones de un contador se pisan y una se pierde.

**Moneda.** `Debt` recibe el mismo tratamiento que `TransactionItem` (RF11): `amount` y `paidAmount` quedan en la moneda en que se acordó la deuda, y las columnas generadas los expresan en `User.baseCurrency` con un tipo de cambio congelado al crearla.

```sql
baseAmount     NUMERIC GENERATED ALWAYS AS (amount * exchangeRate) STORED,
paidBaseAmount NUMERIC GENERATED ALWAYS AS (paidAmount * exchangeRate) STORED
```

Las dos razones son las mismas que allá: los presupuestos están en moneda base y montos en CLP, USD y EUR no se pueden sumar entre sí, y congelar la conversión evita que un mes cerrado cambie de cifras cuando se mueve el tipo de cambio. `paidBaseAmount` existe además porque `comprometido` necesita el **saldo** pendiente en moneda base, y `baseAmount - (paidAmount × otra tasa)` no cerraría.

Cuando la deuda nace de adjudicar un ítem, hereda el `exchangeRate` del ítem de origen, no el vigente al crearla. Es lo que hace que `adjudicado(T, M)` cancele exactamente la porción correspondiente de `TransactionItem.baseAmount`: con tasas distintas, repartir un gasto al 50 % dejaría un residuo en el presupuesto de ese mes.

Cómo pesa en el presupuesto depende de la dirección (decisión 15). Una deuda **en contra** pendiente es plata que el usuario va a tener que gastar, y suma a `comprometido` en el mes de su `dueDate`. Una deuda **a favor** con `originId` es lo contrario: parte de un gasto ya registrado que en realidad no era suyo, así que se **descuenta** del gasto de su categoría en el mes del ítem de origen. Por eso las transacciones que pagan una deuda a favor no vuelven a entrar al presupuesto: el descuento ya ocurrió en el mes correcto.

`userId + contactId + direction` en vez de un par acreedor/deudor hacia `User`. Motivos:

- Funciona igual para contactos con y sin cuenta en la App.
- "A favor / en contra" queda explícito en vez de derivarse de comparar IDs.
- La política RLS es `userId = auth.uid()`, en vez de una condición sobre dos columnas con reglas adicionales sobre quién escribe qué.

El costo (decisión 5) es que una deuda entre dos usuarios conectados existe como **dos filas espejo**, una por dueño, que hay que mantener sincronizadas. `sharedId` es lo que permite encontrar la fila espejo para propagarle un cambio; lo genera quien crea la deuda y queda idéntico en ambas.

**Quién puede editar (decisión 10).** Solo la parte que creó la deuda, es decir, la fila donde `userId = createdByUserId`. Con eso desaparece el escenario de ediciones simultáneas. La restricción alcanza únicamente a los **campos definitorios** —`amount`, `currency`, `dueDate`, `name`, `direction`, anularla y eliminarla—; cada lado sigue siendo dueño de lo suyo, también de su categoría y su tasa (decisión 115):

| Acción | Creador | Contraparte |
|---|---|---|
| Editar campos definitorios | sí | no |
| Aceptar o rechazar (`approvalStatus`) | — | sí |
| Registrar pagos (`paidAmount` y sus transacciones) | sí | sí |
| Eliminar la deuda | sí, elimina ambas filas | no; su equivalente es rechazarla |
| Generar la deuda inversa por exceso | sí | sí, y pasa a ser su creador |

Que la contraparte pueda registrar pagos sin poder editar es lo que hace usable la regla: paga lo que debe aunque no controle el monto acordado.

Si la conexión se rompe —por ejemplo al purgar el contacto— la fila deja de tener espejo y su dueño recupera la edición completa, para que nadie quede con una deuda inmutable para siempre.

**Propagación (decisión 7).** Las ediciones del creador se aplican directamente en la fila espejo, con una excepción: cuando el `debtPermission` de la contraparte es `MANUAL_REVIEW`, todo cambio que **aumente** lo que ella debe —subir `amount` o invertir `direction`— vuelve a `approvalStatus = PENDING`. Sin esa excepción el permiso no significaría nada: bastaría crear una deuda pequeña, esperar la aprobación y después editarla al monto real. Bajar el monto, o cambiar el nombre o la fecha límite, se aplica directo porque nunca perjudica a la contraparte. Pasarla a una moneda en la que la contraparte no tiene tasa también la deja pendiente (decisión 116).

**Pago en exceso.** Si una edición deja `paidAmount > amount`, la deuda queda sobrepagada. No se corrige automáticamente: la interfaz muestra el excedente y ofrece generar una **deuda inversa** por la diferencia, con `direction` invertida y `originDebtId` apuntando a la original. Es una acción explícita del usuario — que una edición de la contraparte haga aparecer sola una deuda nueva sería sorprendente.

Las transacciones de pago ya registradas **no se tocan** en ninguno de estos casos: la plata efectivamente se gastó, y siguen contando en el presupuesto del mes en que se registraron.

**Anular y eliminar.** Anular deja la deuda en el historial con `status = CANCELLED`; eliminarla es la lápida de `deletedAt`. Ninguna toca sus pagos, y para el presupuesto pesan igual: una deuda en contra deja de comprometer, y una a favor deja adjudicado solo lo que ya se cobró (decisión 50). Una deuda ya pagada no se anula, porque no queda nada que dejar de deber.

**Lo que nace de un ítem.** Al adjudicar parte de un ítem (RF4) o al pagar una instancia con reparto (RF7) se crea una deuda a favor por persona, con el tipo, la moneda y la tasa del ítem, y el nombre del ítem. Sigue siendo del usuario y en esa moneda aunque se edite, y las deudas de un ítem no suman más que el ítem. Si el ítem cambia de tipo, sus deudas lo siguen, salvo la que el usuario ya movió a otro. Quitar el ítem o eliminar su transacción elimina sus deudas; sus cobros se conservan.

**Pagos.** Un pago es una transacción con `paidDebtId`: sale de la cuenta en una deuda en contra y entra en una a favor, va en la moneda de la deuda desde cualquier cuenta, diciendo lo cargado si la cuenta está en otra (decisión 56). El pago de una deuda en contra se adjudica a otras personas como cualquier gasto que sale de la cuenta (decisión 80); el cobro de una a favor no, porque entra. Una deuda sin persona no se paga hasta que se le asigne una. En Postgres, un trigger deriva `paidAmount` y el estado en cada escritura de la deuda, y otro diferido al commit los recalcula cuando cambia un pago o uno de sus ítems, así que lo que mande el cliente en `paidAmount` no cuenta.

**Compartida** (RF12b). Una deuda con una persona conectada, que se lo permite, se comparte: el servidor escribe su espejo en la cuenta de la otra persona, con la dirección invertida, la persona de ese lado y su comodín de gasto (decisiones 115 y 116). `sharedId` es el id de la fila de quien la creó, en las dos filas, y es null en una deuda que no se comparte. Cada grupo de columnas tiene un solo escritor: las condiciones son del creador, `date` incluida (decisión 141), y las sella `termsAt`, la respuesta es de la contraparte y la sella `decisionAt`, y lo demás es de cada lado (decisión 114). Una deuda que no se comparte vale `AUTO`. Las de antes de conectarse se comparten a pedido (decisión 117).

Lo pagado de una deuda compartida suma también los avisos de lo que pagó el otro lado, y deja fuera las transacciones que los anotan (decisión 118).

### DebtPaymentNotice

```
DebtPaymentNotice
  userId: User [FK]
  debtId: Debt [FK]               // la fila propia de la deuda compartida
  sourceId: ID                    // el pago del otro lado; solo el id
  amount: Number                  // lo que pagó, en la moneda de la deuda
  paidAt: Date
  transactionId: Transaction? [FK] // la transacción propia que lo anota
  dismissedAt: Date?              // el usuario lo dejó sin anotar
```

`UNIQUE (userId, sourceId)`

Un pago que registró el otro lado de una deuda compartida (decisión 118). Lo escribe el servidor y sigue al pago: editarlo cambia el aviso y eliminarlo lo deja como lápida. Lo único del usuario es `transactionId` y `dismissedAt`: anotarlo en una cuenta propia, en la moneda de la deuda, mueve el saldo de esa cuenta sin contar dos veces; dejarlo sin anotar lo saca de lo que espera en la bandeja, sin dejar de contar en lo pagado (decisión 145).

### Transfer

```
Transfer
  userId: User [FK]
  fromAccountId: Account? [FK]
  toAccountId: Account? [FK]
  timestamp: Date
  exchangeRate: Number?   // solo si las cuentas tienen monedas distintas
  scheduledOccurrenceId: ScheduledOccurrence? [FK]  // la instancia de ahorro que ejecutó (decisión 51)
  statementId: CreditStatement? [FK]                // la facturación que paga (decisión 88)
  setAsideCardId: Account? [FK]                     // la tarjeta para la que aparta (decisión 126)
  setAsideFrom: Date?                               // el primer día que cubre
  setAsideTo: Date?                                 // el último día que cubre
```

Un traspaso son dos transacciones que apuntan aquí vía `Transaction.transferId` (decisión 3). Cada pata afecta el saldo de su cuenta de forma natural, y la entidad resuelve lo que dos transacciones sueltas no podían: mostrar el traspaso como un solo movimiento, borrar ambas patas juntas, y guardar el tipo de cambio cuando las cuentas están en monedas distintas, caso en que los montos de cada pata **no** coinciden.

Los pagos de facturaciones de tarjeta (RF2) y las ejecuciones de ahorros (RF10) se registran como `Transfer`. El de una facturación apunta a ella con `statementId`, y la facturación es de la cuenta de destino (decisión 88).

Un abono semanal (decisión 126) es un traspaso hacia la cuenta de apartado de una tarjeta que dice para qué tarjeta aparta y qué días de su gasto cubre: `setAsideCardId`, `setAsideFrom` y `setAsideTo` van juntos o no van. El abono de las cuotas de una facturación cubre su período completo, y se reconoce porque sus días pasan de un domingo (decisión 128). Purgar la tarjeta los deja en null y el traspaso sigue como uno cualquiera.

Las cuentas son nullable por la decisión 6: si se purga una, el traspaso sobrevive con la pata huérfana en vez de arrastrar sus transacciones a la eliminación.

Restricción: exactamente dos transacciones por `Transfer`, una con `accountId = fromAccountId` y otra con `accountId = toAccountId`. Se valida **solo al crear**, no como invariante: después de un purgado deja de cumplirse. Es un trigger y no un `CHECK`, porque cruza filas, y se verifica al commit para que el traspaso y sus patas se escriban juntos en cualquier orden.

**Las patas** (RF5). Cada una es una transacción con un solo ítem, negativo en la de salida y positivo en la de entrada (decisión 30). Es ese signo, y no la cuenta, lo que las distingue: una cuenta purgada deja su pata sin `accountId`. Las dos comparten la categoría (decisión 34) y el nombre (decisión 35), y pesan lo mismo en moneda base (decisión 36).

Un traspaso se edita y se elimina entero: ninguna pata se edita ni se elimina sola como una transacción más, porque quedarían en desacuerdo o una sin la otra. Editarlo reescribe las dos patas conservando sus ids, y eliminarlo deja lápidas en el traspaso, sus patas y sus ítems.

### RecurringTransaction

```
RecurringTransaction
  userId: User [FK]
  accountId: Account? [FK]
  typeId: TransactionType [FK]
  name: String
  currency: Currency
  amount: Number
  recurrence: Recurrence
  startDate: Date
  endDate: Date?
  totalRepetitions: Integer?
  referenceRate: Number?   // tasa para proyectar una moneda sin tasa conocida (decisión 44)
  status: ScheduleStatus
  isInstallment: Boolean   // compra en cuotas con tarjeta de crédito (decisión 92)
```

El próximo vencimiento y el conteo de repeticiones se derivan de `startDate` + `recurrence` + las ocurrencias; no se guardan como punteros móviles, que perdían la fecha de inicio original y hacían imposible reconstruir el calendario.

Cada fecha se cuenta desde `startDate`, nunca desde la anterior: una mensual del 31 cae el último día de los meses cortos y vuelve al 31 en los largos, y una anual del 29 de febrero cae el 28 en los años comunes. Termina en `endDate` o tras `totalRepetitions`, nunca con las dos (restricción); sin ninguna, no termina.

`amount` va en positivo y en `currency`, que es la de la cuenta. Una recurrencia en otra moneda que su cuenta quedó fuera de RF11, aunque la transacción que paga una instancia sí puede ir en otra (decisión 55). La naturaleza del tipo pone el signo al pagar, y solo se repiten gastos e ingresos (decisión 43). Como en un ítem, el tipo es siempre una hoja, y cuando una hoja recibe su primera subcategoría la recurrencia pasa a ella (decisión 31).

`status` lo cambia el usuario entre `ACTIVE` y `PAUSED`; `FINISHED` lo pone la generación cuando el calendario se acabó y no queda nada pendiente, y lo quita si algo vuelve a quedar pendiente. Eliminar la cuenta, aunque sea lógicamente, la pausa: para reanudarla hace falta una cuenta activa (RF2). Pausar y reanudar siguen la decisión 41.

Eliminar una recurrencia no es un borrado lógico como el de la decisión 6: no se restaura. Se lleva sus ocurrencias pendientes; las pagadas y las omitidas se quedan, y las transacciones que las pagaron siguen contando.

Las recurrencias de `kind = INCOME` también proyectan ocurrencias, y alimentan el ingreso esperado del mes en vez de consumir presupuesto.

**Compras en cuotas de antes de RF13** (decisiones 92 y 104). Las compras en cuotas nuevas son [InstallmentPurchase](#installmentpurchase), y la casilla ya no se ofrece; una recurrencia ya marcada conserva este comportamiento hasta que el usuario la mueva. `isInstallment` marca un gasto en una tarjeta de crédito que termina tras sus cuotas. Cada instancia es una cuota y pesa en su mes como cualquier otra, pero el cupo disponible de la tarjeta descuenta desde el primer día todas las que faltan, como lo hace el banco, y la tarjeta muestra su deuda total. Que termine lo exige también Postgres; que sea un gasto en una tarjeta, el cliente.

### RecurringSplit

```
RecurringSplit
  userId: User [FK]       // el de su recurrencia (decisión 48)
  recurringTransactionId: RecurringTransaction? [FK]
  installmentPurchaseId: InstallmentPurchase? [FK]
  contactId: Contact [FK]
  mode: SplitMode         // FIXED | PERCENT
  value: Number           // monto fijo, o porcentaje del monto de la instancia
```

`UNIQUE (recurringTransactionId, contactId)`
`UNIQUE (installmentPurchaseId, contactId)`

Exactamente uno de `recurringTransactionId` / `installmentPurchaseId` definido: el reparto de una compra en cuotas vive aquí también, con la misma semántica por cuota (decisión 101).

El **reparto por defecto** de una recurrencia: qué parte de cada instancia no es del usuario sino de alguien de su círculo. Cubre el caso de la cuota de tarjeta que se paga entera desde la cuenta propia pero que corresponde en parte a otra persona (RF7, RF9).

Al marcar una ocurrencia como `PAID` se crea la transacción con su ítem y, además, una `Debt` por cada reparto: `direction = RECEIVABLE`, `typeId` heredado de la recurrencia, `originId` apuntando al ítem recién creado y `dueDate` en la fecha de la instancia. De ahí en adelante la deuda es una deuda común y corriente, editable y pagable como cualquier otra.

**Por qué en la recurrencia y no como una recurrencia de deudas** (decisión 14). La alternativa era un calendario de deudas paralelo, con su propia serie de ocurrencias. Se descartó porque deja dos recurrencias describiendo el mismo hecho: omitir una cuota, editar su monto o pagarla tarde desincroniza las series, que es justamente el trabajo manual que el reparto viene a eliminar. Aquí la única fuente de verdad es la cuota, y la deuda se deriva de ella.

**Las deudas se materializan al pagar, no al proyectar.** Las ocurrencias futuras no generan deudas: si el contacto tiene cuenta en la App, la decisión 5 le empujaría filas espejo por plata que todavía no existe, y las instancias omitidas o editadas dejarían deudas huérfanas que limpiar. Lo que se le adeuda a futuro se puede mostrar igual, calculado desde la recurrencia y sus repartos, sin materializarlo.

Editar o eliminar un reparto afecta solo a las instancias que se paguen después: las deudas ya generadas quedan intactas, en línea con RF9.

Restricciones:

- `value > 0`. Con `PERCENT`, además `value <= 100`, y la suma de los repartos de una recurrencia no puede pasar de 100.
- Con `FIXED`, la suma de los repartos se acota al monto de la instancia al resolverla; el usuario nunca queda con una parte propia negativa. Cuando se pasan, cada parte se reduce en proporción (decisión 49).
- Solo para recurrencias de `kind = EXPENSE`. El reparto describe un gasto pagado de la cuenta propia que en parte es de otro; para el caso inverso —lo paga la otra persona y el usuario le debe su parte— no hay recurrencia propia que repartir, y hoy se registra como deudas en contra sueltas.

### InstallmentPurchase

```
InstallmentPurchase
  userId: User [FK]
  accountId: Account [FK]          // la tarjeta
  typeId: TransactionType [FK]     // hoja de gasto
  name: String
  currency: Currency               // la de la tarjeta, que es la moneda base (decisión 107)
  amount: Number                   // lo que toma del cupo, sin intereses
  installments: Integer            // 1 a 99
  priorInstallments: Integer       // cobradas antes de registrarla (decisión 102)
  firstMonth: YearMonth            // mes en que cierra la facturación de la primera cuota
  purchaseDate: Date
  cuotaAmount: Number?             // valor de todas las cuotas, null si se desconoce o difieren
```

Una compra con tarjeta de crédito pagada en cuotas (RF13), en su propia sección y no como recurrencia (decisión 96). El monto de la compra toma el cupo de la tarjeta desde el primer día, sin sumarse a ninguna facturación; las cuotas, con sus intereses, son lo que el banco factura.

**Sus cuotas son instancias** (`ScheduledOccurrence.installmentPurchaseId`), todas materializadas al registrarla (decisión 97), una por facturación desde la que cierra en `firstMonth` (decisión 98). Cada una vence el día en que se paga su facturación, o el de su cierre en una tarjeta sin día de pago, y pesa en el presupuesto de su categoría en ese mes, como cualquier instancia pendiente (decisión 109). Se confirma con la transacción en la tarjeta que la cobra, anclada a su facturación, y el pago de la facturación desde otra cuenta es el traspaso de RF2: la cuota no se registra dos veces. Las cobradas antes de registrar la compra quedan `SKIPPED`, fuera de todo presupuesto y facturación (decisión 102).

**El valor de cada cuota** es `cuotaAmount` cuando todas valen lo mismo, el que el usuario escribió para esa cuota (`edited`), o un estimado: el monto dividido por el número de cuotas (decisión 99). Si el valor común es el monto dividido en partes iguales, la última se lleva el redondeo, como en el banco (decisión 130). Confirmar una cuota por otro monto le deja ese valor.

**Lo que toma del cupo** depende de `Account.installmentRelease` (decisión 100):

```
GRADUAL → amount - Σ amortización(c) de las cuotas cobradas (confirmadas o anteriores)
AT_END  → 0 si todas están cobradas y sus facturaciones pagadas enteras;
          si no, MAX(0, amount - Σ valor(c) de las confirmadas cuya facturación no está pagada)
NONE    → 0
```

`amortización(c)` es la parte de la compra que paga la cuota, sin su interés, con la tasa implícita que hace que lo que valen hoy las cuotas, una por facturación, sume `amount` (decisión 103). Antes de pagar la primera facturación con una cuota de la compra, en una tarjeta que libera de a poco, se piden los valores que falten.

Un reparto por defecto hacia personas del círculo vive en `RecurringSplit` (decisión 101), y confirmar una cuota crea las deudas a favor como al pagar una instancia (RF7, RF9). Editar la compra afecta solo las cuotas no confirmadas: con una confirmada no cambian la tarjeta ni las facturaciones. Eliminarla no se deshace, como una recurrencia: se lleva sus cuotas no confirmadas y sus repartos, y devuelve el cupo; las confirmadas se quedan con sus transacciones.

Restricciones: la tarjeta es una `CREDIT_CARD` con día de facturación, del mismo usuario por clave foránea compuesta; la categoría, una hoja de gasto; `priorInstallments` menor que `installments`. Que sea tarjeta lo exige también Postgres; lo demás, el cliente.

### SavingSchedule

```
SavingSchedule
  userId: User [FK]
  accountId: Account? [FK]        // cuenta de destino
  sourceAccountId: Account? [FK]  // cuenta de origen (decisión 52)
  name: String
  currency: Currency              // la de la cuenta de destino
  recurrence: Recurrence
  startDate: Date
  endDate: Date?
  totalRepetitions: Integer?      // nunca junto con endDate (decisión 52)
  status: ScheduleStatus
  amountMode: SavingAmountMode
  amount: Number?                 // requerido si amountMode = FIXED
  minAmount: Number?              // topes para los modos calculados
  maxAmount: Number?
  referenceRate: Number?          // proyecta un monto fijo en otra moneda (decisión 44)
```

Ejecutar una instancia es un traspaso (RF5) de la cuenta de origen a la de destino, que el usuario confirma y puede cambiar, con la categoría Ahorro por defecto. El traspaso apunta a la instancia (decisión 51), que queda `PAID` con lo que llegó a destino.

`amountMode` cubre el *"monto fijo o calculado según presupuesto"* de RF10, con cinco modos que dicen de qué plata sale cada instancia y cuándo conviene ejecutarla:

| Modo | En la interfaz | Toma | De qué mes | Se ejecuta |
|---|---|---|---|---|
| `FIXED` | Un monto fijo | `amount` | El de la instancia | Cuando hay plata, como el día de pago |
| `UNBUDGETED_INCOME` | Lo que no voy a gastar este mes | El ingreso esperado menos lo reservado por el presupuesto (decisión 139) | El de la instancia | Apenas llega el sueldo |
| `REMAINING_BUDGET` | Lo que no gasté del presupuesto el mes pasado | Lo disponible | El anterior (decisión 138) | A inicios de mes |
| `REMAINING_INCOME` | Lo que me sobró del ingreso el mes pasado | Lo que quedó del ingreso, menos lo que se ahorró de él | El anterior (decisión 138) | A inicios de mes |
| `SURPLUS` | Lo que quedó en la cuenta de origen el mes pasado | El saldo de cierre de la cuenta de origen, que es de excedentes | El anterior (decisión 140) | A inicios de mes |

Los que dependen del ingreso necesitan que esté registrado o que las recurrencias de tipo `INCOME` proyecten ocurrencias.

`SavingSchedule` deliberadamente **no** tiene `typeId`: un ahorro no pertenece a ninguna categoría de gasto, y por eso sus cifras viven a nivel mes y no dentro de `comprometido(T, M)` (decisión 12).

Restricción: los modos calculados (todos menos `FIXED`) exigen `currency = User.baseCurrency`, y con ellos `minAmount` y `maxAmount` van también en moneda base. Se resuelven a partir de cifras del mes que solo existen en moneda base, así que *"ahorra lo que sobre del presupuesto, pero en dólares"* no tiene un monto bien definido: dependería de la tasa del día de ejecución y el ahorro cambiaría de tamaño según cuándo se resuelva. `FIXED` sí funciona en cualquier moneda.

### SharedSeries

```
SharedSeries
  userId: User [FK]
  contactId: Contact? [FK]   // la persona del usuario para quien reparte
  sourceId: ID               // la recurrencia o la compra de quien reparte; solo el id
  name: String
  currency: Currency
  typeId: TransactionType [FK]
  exchangeRate: Number
  approvalStatus: PENDING | ACCEPTED | REJECTED
  decisionAt: Date?
  overlapDismissed: Boolean
```

`UNIQUE (userId, sourceId)`

Una recurrencia o una compra en cuotas que alguien conectado reparte con el usuario (decisión 119). El nombre, la moneda y si sigue existiendo son de quien reparte; la categoría, la tasa y la respuesta, del usuario. Llega en el comodín de gasto, pendiente con revisión manual y aceptada con el permiso automático. `overlapDismissed` dice que el usuario dejó el aviso de una recurrencia propia parecida (decisión 120). Se va si se deja de repartir, si se elimina lo repartido o si se rompe la conexión, y vuelve, con su respuesta, si se reparte otra vez. Con revisión manual, una aceptada que pide más o cambia de moneda vuelve a quedar pendiente (decisión 169).

### SharedOccurrence

```
SharedOccurrence
  userId: User [FK]
  seriesId: SharedSeries [FK]
  sourceId: ID        // la instancia de quien reparte; solo el id
  date: Date
  amount: Number      // la parte del usuario, en la moneda de la serie
  status: OccurrenceStatus
```

`UNIQUE (userId, sourceId)`

La parte del usuario en una instancia de una serie compartida, tal como está la instancia de quien reparte: la fecha, la parte con los repartos reducidos en proporción (decisión 49) y si se pagó o se omitió. La escribe solo el servidor. Pendiente y con la serie aceptada, compromete su mes; pagada, cuenta su deuda en su lugar.

### ScheduledOccurrence

```
ScheduledOccurrence
  userId: User [FK]           // el de su padre (decisión 40)
  recurringTransactionId: RecurringTransaction? [FK]
  savingScheduleId: SavingSchedule? [FK]
  installmentPurchaseId: InstallmentPurchase? [FK]
  scheduledDate: Date         // lugar en el calendario, no cambia (decisión 39)
  date: Date                  // vencimiento, editable
  amount: Number              // resuelto; para ahorros calculados se fija al ejecutar
  exchangeRate: Number        // 1 si la moneda del padre == User.baseCurrency
  baseAmount: Number          // columna generada
  status: OccurrenceStatus
  edited: Boolean             // fecha o monto cambiados a mano
```

`UNIQUE (recurringTransactionId, scheduledDate)`
`UNIQUE (savingScheduleId, scheduledDate)`
`UNIQUE (installmentPurchaseId, scheduledDate)`

Una instancia concreta de una recurrencia, de un ahorro o una cuota de una compra en cuotas (RF13). Existe por dos motivos distintos:

- **RF7** pide filtrar instancias por estado y omitir o editar una instancia puntual. Con las ocurrencias puramente calculadas no hay dónde registrar que una se saltó, se pagó tarde o se editó.
- **Presupuesto comprometido**: para que un gasto recurrente afecte el presupuesto *antes* de pagarse, tiene que existir como fila consultable.

**Horizonte y generación (decisión 9).** Se materializan de forma perezosa sobre un horizonte móvil de **12 meses**: cuando la aplicación abre un mes, genera las que falten hasta ese límite. Al editar la recurrencia se regeneran, conservando las que ya estén en `PAID` o `SKIPPED` y la fecha y el monto de las editadas a mano (decisión 39); las pendientes que el nuevo calendario ya no tiene se van. El id de cada una se deriva de la recurrencia y su `scheduledDate` (decisión 25).

Una ocurrencia pertenece al mes de su `date`, que ya es un día del calendario del usuario y no necesita convertirse por zona horaria.

12 meses es el mínimo que hace visible una recurrencia **anual**. Con un horizonte más corto, un cobro anual no existiría en el sistema hasta estar casi encima. Ir mucho más allá tampoco conviene: son filas de futuro casi todas sin usar que además se sincronizan a todos los dispositivos por RF12.

Como la generación es perezosa y del lado del cliente, dos dispositivos pueden intentar crear la misma ocurrencia por separado. Los índices únicos la hacen idempotente: el segundo intento choca contra el índice en vez de duplicar. El código de sincronización debe tratar esa violación como resultado esperado (`ON CONFLICT DO NOTHING`) y no como error.

**Moneda (decisión 16).** `amount` queda en la moneda de la recurrencia o del ahorro que la generó, y `baseAmount` la expresa en `User.baseCurrency` con el mismo patrón de columna generada que `TransactionItem` y `Debt`. Las tres cifras que consumen ocurrencias —`comprometido`, `ahorroProgramado` e `ingresoEsperado`— operan sobre `baseAmount`.

Lo que **no** aplica aquí es congelar la tasa. En `TransactionItem` y `Debt` se congela porque describen algo que ya pasó; una ocurrencia futura no tiene tasa que congelar, porque todavía no ocurre. Se resuelve con la **última tasa que el usuario haya ingresado** para esa moneda —el mismo valor que RF11 precarga como sugerencia— y se vuelve a resolver cada vez que la ocurrencia se regenera o se edita su monto.

Eso deja de pasar solo cuando la ocurrencia sale de `PENDING`: a partir de ahí ninguna fórmula la mira, porque el gasto real pasa a contarse por los ítems de su transacción, que traen su propia tasa ingresada al pagar. No hace falta una regla extra para congelarla; basta la de la decisión 9, que ya conserva intactas las ocurrencias en `PAID` o `SKIPPED` al regenerar.

La consecuencia a tener presente es que el comprometido y el ingreso esperado de un mes con ocurrencias en moneda extranjera se mueven cuando cambia la tasa. Es correcto —son proyecciones, no hechos— y no contradice la decisión 11: lo que no puede moverse solo de un mes cerrado es `gastado` y `presupuestado`, que no dependen de ocurrencias.

Como la tasa se resuelve al materializar y la generación es perezosa, dos dispositivos pueden crear la misma ocurrencia con tasas distintas si uno tiene un valor más reciente. Gana el primero en llegar, por el `ON CONFLICT DO NOTHING` de arriba, y la diferencia se corrige sola en la siguiente regeneración.

Una cuota no sigue el horizonte de 12 meses: su compra las materializa todas (decisión 97). Su `scheduledDate` es el primer día del mes en que cierra su facturación, y su `date` el día en que se paga esa facturación, que sigue (decisiones 98 y 109).

Restricción: exactamente uno de `recurringTransactionId` / `savingScheduleId` / `installmentPurchaseId` definido.

---

## Diagrama de relaciones

```mermaid
erDiagram
    User                 ||--o{ Contact : posee
    User                 ||--o{ Account : posee
    User                 ||--o{ TransactionType : define
    Account              ||--o{ CreditStatement : factura
    CreditStatement      ||--o{ Transaction : "movida a mano"
    CreditStatement      ||--o{ Transfer : "pagada por"
    Account              ||--o{ Transaction : registra
    TransactionType      ||--o{ TransactionType : "subcategoría de"
    TransactionType      ||--o{ Budget : "excepción del mes"
    TransactionType      ||--o{ BudgetRule : "constante vigente"
    RecurringTransaction ||--o{ ScheduledOccurrence : genera
    RecurringTransaction ||--o{ RecurringSplit : reparte
    RecurringSplit       }o--|| Contact : "parte de"
    Account              ||--o{ InstallmentPurchase : "en cuotas"
    InstallmentPurchase  ||--|{ ScheduledOccurrence : "cuotas"
    InstallmentPurchase  ||--o{ RecurringSplit : reparte
    SavingSchedule       ||--o{ ScheduledOccurrence : genera
    ScheduledOccurrence  ||--o| Transaction : "pagada por"
    Debt                 ||--o{ Transaction : "pagada por"
    Debt                 ||--o| Debt : "inversa de"
    Transfer             ||--|| Transaction : "pata de salida"
    Transfer             ||--|| Transaction : "pata de entrada"
    Transaction          ||--|{ TransactionItem : desglosa
    TransactionItem      }o--|| TransactionType : clasifica
    TransactionItem      ||--o| Debt : origina
    Debt                 }o--|| TransactionType : clasifica
    Debt                 }o--|| Contact : "contraparte"
    Contact              ||--o{ ConnectionInvite : "invitada por"
    User                 ||--o{ Notification : recibe
    Debt                 ||--o{ DebtPaymentNotice : "pagada por el otro lado"
    DebtPaymentNotice    |o--o| Transaction : "anotado en"
    Contact              ||--o{ SharedSeries : "te comparte"
    SharedSeries         ||--o{ SharedOccurrence : "tu parte"
```

---

## Enumeraciones

| Enum | Valores |
|---|---|
| `TypeKind` | EXPENSE, INCOME, TRANSFER |
| `ConnectionStatus` | NONE, PENDING, ACCEPTED, REJECTED |
| `DebtPermission` | NONE, MANUAL_REVIEW, AUTOMATIC |
| `DebtDirection` | RECEIVABLE (a favor), PAYABLE (en contra) |
| `DebtStatus` | OPEN, PARTIALLY_PAID, PAID, CANCELLED |
| `ApprovalStatus` | AUTO, PENDING, ACCEPTED, REJECTED |
| `NotificationKind` | CONNECTION_ACCEPTED, CONNECTION_REJECTED, CONNECTION_BROKEN, DEBT_RECEIVED, DEBT_ACCEPTED, DEBT_REJECTED, DEBT_CHANGED, DEBT_CANCELLED, DEBT_SETTLED, DEBT_DELETED |
| `ScheduleStatus` | ACTIVE, PAUSED, FINISHED |
| `OccurrenceStatus` | PENDING, PAID, SKIPPED |
| `SavingAmountMode` | FIXED, UNBUDGETED_INCOME, REMAINING_BUDGET, REMAINING_INCOME, SURPLUS |
| `SplitMode` | FIXED, PERCENT |
| `AccountType` | CHECKING, SIGHT, SAVINGS, CREDIT_CARD, CREDIT_LINE |
| `Recurrence` | DAILY, WEEKLY, MONTHLY, YEARLY |
| `InstallmentRelease` | GRADUAL (de a poco), AT_END (al final), NONE (sin reserva) |
| `Currency` | ISO 4217 (CLP, USD, EUR, …) |
| `Institution` | catálogo abierto de bancos e instituciones |

---

## Borrado lógico y purgado

Aplica a `Account`, `TransactionType` y `Contact` (decisión 6). Las tres comparten el mismo problema: eliminarlas destruye historial de meses ya cerrados.

El **borrado lógico** es el comportamiento normal y es idéntico en las tres: se marca `deletedAt`, la fila desaparece de selectores, listados y totales, pero las referencias quedan intactas y el historial sigue mostrando su nombre en vez de un hueco. No requiere ningún campo extra, porque `deletedAt` ya está en la convención por RF12.

El **purgado** elimina físicamente la fila, y ahí cada entidad se comporta distinto.

### Account

| Entidad | Campo | Al purgar |
|---|---|---|
| `Transaction` | `accountId` | `SET NULL` |
| `Transfer` | `fromAccountId`, `toAccountId` | `SET NULL` |
| `RecurringTransaction` | `accountId` | `SET NULL` + `status = PAUSED` |
| `SavingSchedule` | `accountId`, `sourceAccountId` | `SET NULL` + `status = PAUSED` |
| `CreditStatement` | `accountId` | `CASCADE` — una facturación sin tarjeta no significa nada |
| `InstallmentPurchase` | `accountId` | `CASCADE`, con sus cuotas y repartos — sin tarjeta no se cobra en ninguna parte (decisión 106) |
| `Account` | `paymentAccountId`, `setAsideAccountId` | `SET NULL` |
| `Transfer` | `setAsideCardId` | `SET NULL`, con `setAsideFrom` y `setAsideTo` — queda como un traspaso cualquiera (decisión 126) |

Al eliminar en cascada las facturaciones, `Transaction.statementId` y `Transfer.statementId` quedan en `SET NULL`. La eliminación lógica de la tarjeta, en cambio, no les hace nada: se ocultan con ella y vuelven al restaurarla (decisión 89).

El purgado es seguro aquí porque ninguna fórmula de presupuesto mira `accountId`, y `Transaction` tiene su propio `userId` para el RLS. Si la propiedad se dedujera vía la cuenta, purgar dejaría al usuario sin acceso a sus propias transacciones.

### TransactionType

**No puede usar `SET NULL`.** Es la diferencia importante con `Account`: `typeId` *es* la dimensión del presupuesto, así que un `TransactionItem` con `typeId` en null desaparece de todos los cálculos en silencio y los reportes de meses ya cerrados cambian de cifras solos.

En vez de bloquear el purgado hasta que el usuario reasigne a mano, las referencias se mueven al **tipo comodín de la misma naturaleza** que el tipo purgado (decisión 13). Respetar la naturaleza es lo que evita el mismo problema por otra vía: mandar un ingreso purgado a Otros, que es de gasto, movería las cifras de meses ya cerrados igual que un null.

| Entidad | Campo | Al purgar |
|---|---|---|
| `TransactionItem` | `typeId` | reasignado al comodín de su misma `kind` |
| `Debt` | `typeId` | reasignado al comodín de su misma `kind` |
| `RecurringTransaction` | `typeId` | reasignado al comodín de su misma `kind` |
| `InstallmentPurchase` | `typeId` | reasignado al comodín de su misma `kind` |
| `Budget`, `BudgetRule` | `typeId` | `CASCADE` — sin tipo no significan nada |
| `TransactionType` | `parentId` | las subcategorías se promueven a raíz |

El purgado ya no se bloquea, pero tampoco es silencioso: antes de ejecutarlo la interfaz informa cuántas filas de cada entidad se van a reasignar y a qué comodín, y pide confirmación (RF3). Es irreversible, y conviene decirlo en el aviso: el presupuesto del tipo se pierde y sus transacciones quedan mezcladas con las del comodín sin forma de separarlas después.

Los totales del mes no cambian, porque el monto sigue contando con la misma naturaleza. Lo que sí cambia es el desglose por categoría de los meses pasados: lo que era Supermercado aparece desde entonces como Otros. Es una pérdida de detalle aceptada a cambio de un purgado en un paso; el borrado lógico sigue siendo la opción para quien quiera conservar el desglose.

Los comodines no se pueden purgar, porque no habría a dónde reasignar sus propias referencias.

### Contact

| Entidad | Campo | Al purgar |
|---|---|---|
| `Debt` (abierta) | `contactId` | bloquea el purgado — una deuda viva sin contraparte no significa nada |
| `Debt` (saldada) | `contactId` | `SET NULL` |
| `RecurringSplit` | `contactId` | `CASCADE` — una parte de nadie no significa nada (decisión 46) |

Si el contacto tenía `linkedUserId`, purgarlo rompe la conexión de los dos lados y se le avisa a la contraparte (decisión 112): las deudas compartidas quedan cada una como deuda propia de su lado, y las series que se compartían se van.

---

## Sincronización y resolución de conflictos

RF12. La aplicación escribe siempre contra una réplica local y sincroniza después, así que dos dispositivos pueden editar la misma fila sin verse. Hace falta una regla determinista: el mismo par de cambios tiene que converger al mismo resultado en todos los dispositivos, sin importar en qué orden lleguen.

**Regla base: última escritura gana** (decisión 17). Ante dos versiones de una fila, sobrevive la de `updatedAt` mayor, campo a campo no: la fila completa. Es lo apropiado para esta aplicación —los dispositivos son de una sola persona, que rara vez edita el mismo registro en dos aparatos a la vez— y evita todo el aparato de los CRDT para un problema que en la práctica casi no ocurre.

**`updatedAt` lo sella el cliente, no el servidor.** Parece al revés, porque el reloj del cliente puede estar mal, pero sellar en el servidor rompe el orden: un dispositivo que estuvo tres días sin conexión llegaría con una escritura *más nueva* que otra hecha ayer online, y ganaría un cambio que el usuario hizo antes. Lo que debe ordenar la resolución es el momento en que se hizo la edición, no el momento en que llegó. Contra el desfase de reloj basta con que el servidor rechace marcas de tiempo muy adelantadas respecto de la suya; si alguna vez hiciera falta más rigor, el reemplazo natural es un reloj lógico híbrido.

Las eliminaciones no son un caso aparte: `deletedAt` es un campo más y compite por `updatedAt` como cualquier otro. Por eso los tombstones de la decisión 4 son la base de todo esto.

### Dónde no basta con la última escritura

Tres situaciones donde aplicar la regla base al pie de la letra corrompe datos.

**1. Los agregados se resuelven completos.** `Transaction` y sus `TransactionItem` son una unidad: el monto, la moneda y el tipo salen de los ítems (decisión 2). Resolviendo fila por fila, un dispositivo que reemplaza el desglose por `[Z]` y otro que lo deja en `[X, Y]` pueden converger a `[X, Y, Z]`, con un monto que nadie registró, o dejar la transacción sin ningún ítem, que el modelo prohíbe. La unidad de resolución es la transacción con sus ítems: gana el desglose completo de la versión más nueva.

**2. Los acumuladores se derivan, no se resuelven.** `Debt.paidAmount` era el único contador del modelo y por eso pasó a ser derivado: dos pagos parciales registrados sin conexión en dos dispositivos son dos transacciones distintas que se suman, mientras que dos ediciones del contador se pisan y una desaparece —justo el error que el usuario no puede detectar, porque la deuda queda con un saldo verosímil pero falso—. Se recalcula tras cada sincronización a partir de las transacciones con `paidDebtId`.

**3. Las transiciones con efecto colateral no se ordenan por reloj.** Una `ScheduledOccurrence` marcada `PAID` en un dispositivo y `SKIPPED` en otro no se resuelve por `updatedAt`: **`PAID` gana siempre**, porque dejó atrás una transacción que existe. Quedarse con `SKIPPED` por ser más reciente dejaría esa transacción huérfana, contando en el presupuesto sin ocurrencia que la explique. Lo mismo entre `PAID` y `PENDING`.

Por eso el estado pagado no compite: se deriva del pago (decisión 67). Una instancia está `PAID` mientras una transacción viva la pague, o un traspaso vivo la haya ejecutado si es de un ahorro, y deja de estarlo cuando ese pago se borra. El resto de la fila sigue la regla base, así que una omisión más nueva conserva su cambio de fecha pero no su estado. Si dos dispositivos la pagaron sin conexión, quedan los dos pagos (decisión 68).

### Purgados y dispositivos desconectados

El purgado borra filas físicamente, y un dispositivo desconectado puede haber creado mientras tanto filas que apuntan a lo purgado. Al sincronizar, esas referencias reciben el mismo tratamiento que se aplicó al purgar, en vez de rechazarse por clave foránea:

- **`TransactionType`**: se reasignan al comodín de su misma naturaleza (decisión 13). El registro de purgados guarda a qué comodín se reasignó cada tipo, para siempre (decisión 63), para aplicarlo a lo que llegue tarde. Ese mismo registro evita que un predeterminado purgado reaparezca: un dispositivo cuya réplica todavía no tiene tipos los crea con los mismos ids derivados (decisiones 25 y 26), y al sincronizar debe descartar los que ya se purgaron.
- **`Account`**: se ponen en null, igual que al purgar (decisión 23). Una transacción creada sin conexión en una cuenta que otro dispositivo purgó queda sin cuenta, como las que ya existían. No hace falta recordar nada: el destino es siempre null. Si era una tarjeta, una facturación suya que llega tarde no se escribe, y una transacción o un traspaso que apuntaban a una quedan también sin facturación (decisión 89).
- **`Contact`**: el purgado se bloquea si hay deudas abiertas, pero una deuda nueva puede llegar después de purgar. Queda sin persona, igual que una transacción de una cuenta purgada, y la interfaz pide asignarle otra antes de pagarla (decisión 47).

La regla de purgado no es solo una operación puntual: también se aplica a lo que llega tarde. El dispositivo la aplica al bajar el registro, antes de subir (decisión 64), y la nube otra vez al recibir, por lo que se haya purgado entre la bajada y la subida (decisión 69). Una fila purgada no revive por una edición que tenía pendiente, ni un presupuesto o un reparto de lo purgado se escriben.

### Cómo sube un cambio

Cada escritura en una tabla sincronizada deja su fila en la `outbox` de la réplica (decisión 61). Mientras el usuario tenga cuenta, la aplicación sube lo pendiente al arrancar, un par de segundos después de cada escritura, al recuperar la conexión, al volver el foco y cada minuto, y una sola pestaña sube a la vez. La subida agrupa las filas en unidades —una transacción con todos sus ítems, también los borrados; un traspaso con sus patas y los ítems de estas; cualquier otra fila sola; un purgado como eliminación— y las manda en lotes de unas 500 filas a `push_changes` (decisión 59).

Si la nube rechaza un lote, se reintenta unidad por unidad en el mismo orden, y solo las rechazadas quedan en la cola con el motivo, sin reintentarse hasta que cambien. Si la nube no responde, todo queda pendiente para el siguiente intento.

La respuesta trae la hora del servidor y tres listas, ninguna de ellas un error: lo que perdió contra una versión más nueva (`stale`), lo que llegó sellado más de 5 minutos por delante del servidor (`ahead`, decisión 70) y lo que un purgado hecho mientras tanto dejó sin sentido (`purged`, decisión 69). Lo adelantado se vuelve a sellar con el desfase estimado y sube otra vez en la misma vuelta; lo purgado se quita también aquí.

Al purgar un tipo, `push_changes` reasigna al comodín de su naturaleza lo que todavía lo use antes de borrarlo, también lo que escribió otro dispositivo y el que purga nunca vio (decisión 13).

### Cómo baja un cambio

En cada vuelta, antes de subir (decisión 64), la aplicación pide a cada tabla las filas con `synced_at` posterior a su marcador, y el registro de purgados. Lo que baja se escribe en una sola transacción de la réplica que no deja nada en la `outbox`: mandarlo de vuelta solo perdería contra sí mismo.

- **Una fila** se escribe si es más nueva que la local, o si no hay local. Si la local tenía una edición pendiente más vieja, se reemplaza y la edición se anota como descartada; si era más nueva, se queda para subir.
- **Una transacción con sus ítems, o un traspaso con sus patas**, se decide como en la nube (decisión 60). Si el dispositivo no tiene nada pendiente en ella, sus filas se escriben una a una; si tiene algo y gana la nube, se trae la unidad completa y reemplaza a la local, ítems nunca subidos incluidos.
- **Un purgado** se repite con las reglas de su entidad: las referencias a una cuenta o a una persona quedan en null, y las de un tipo pasan al comodín. Una deuda abierta de este dispositivo para una persona purgada queda sin persona (decisión 47).
- Después se recalcula `paidAmount` de las deudas que la bajada tocó, con los pagos de este dispositivo que todavía no subieron (decisión 17), y se recargan las pantallas abiertas, que regeneran las instancias.

### Lo compartido entre usuarios

RF12b. Ninguna tabla se lee entre usuarios: lo que una persona conectada comparte con el usuario llega como filas propias, que el servidor escribe en su cuenta con funciones `security definer`, y que suben y bajan como cualquier otra (decisión 110). Esas filas tienen columnas que no escribe su dueño:

- **Del servidor**, que siempre manda: el vínculo de una persona (decisión 111), quién creó una deuda y qué fila refleja, y todo lo de un aviso de pago, una serie o una parte, salvo lo que el usuario decide de ellas.
- **De otro usuario**, con su propia marca: las condiciones de una deuda compartida, selladas por `termsAt`, y la respuesta, por `decisionAt` (decisión 114). Gana la marca más nueva del grupo, no la de la fila.

El servidor escribe sobre la fila del otro lado sin mover su `updatedAt`, así que lo que ese lado edite después sigue ganando por la regla base. Un trigger en cada tabla impide que una subida cambie lo que no es de quien sube, y la bajada mezcla con `OWNED_COLUMNS` de `src/services/rows.ts`. Como una subida es un upsert y el trigger de inserción ve la fila primero, ese trigger deja pasar una fila que ya existe para que la decida el de actualización.

### Qué se le avisa al usuario

RF12 pide notificar cuando la resolución descarta cambios propios. Con la regla base eso es detectable: si al sincronizar la versión remota gana sobre una edición local que todavía no se había enviado, hubo una pérdida real y hay que decirlo. Las tres excepciones de arriba, en cambio, no descartan nada —suman, o eligen la única opción coherente— y no necesitan aviso.

Lo descartado se anota en la tabla local `discarded` (decisión 72), al subir, al bajar o al repetir un purgado, con la versión que se perdió. Pagar una instancia no se anota aunque otra versión de la fila gane, porque el pago sigue mandando, ni una facturación que este dispositivo solo materializó (decisión 90).

El subtítulo del Dashboard lo dice sin interrumpir, y `/sincronizacion` cuenta qué era en palabras, por qué se perdió y cuándo, hasta que el usuario pulsa "Entendido" (decisiones 73 y 74). La misma pantalla muestra lo que la nube rechazó, con su motivo, y las instancias pagadas dos veces, con un enlace a cada pago para borrar el que sobre (decisión 68). Cerrar sesión con cambios sin subir dice qué se perdería y deja esperar o cerrar igual (decisión 75).

---

## Reglas de cálculo del presupuesto

Todo en `User.baseCurrency`, para un mes `M` y un tipo hoja `T` de `kind = EXPENSE`:

```
presupuestado(T, M) = Budget(T, M).amount                                  // excepción del mes
                   ?? BudgetRule(T) más reciente con validFrom <= M        // constante vigente en M
                   ?? 0

adjudicado(T, M)    = Σ Debt.baseAmount                                    // la parte que no es del usuario
                          (Debt.paidBaseAmount si está anulada o eliminada: decisión 50)
                        donde typeId = T, direction = RECEIVABLE,
                              pesa(Debt) (decisión 124),
                              y la transacción del ítem en Debt.originId cae en M
                              y no se pagó con ahorros (decisión 163)

gastado(T, M)       = − Σ TransactionItem.baseAmount                       // con signo: lo que sale resta (decisión 30)
                      donde item.typeId = T
                        y la transacción cae en M según User.timezone
                        y la transacción no es pata de un Transfer
                        y la transacción no es pago de una deuda a favor
                        y la transacción no se pagó con ahorros (decisión 163)
                    - adjudicado(T, M)

comprometido(T, M)  = Σ MAX(0, Debt.baseAmount - Debt.paidBaseAmount)
                        donde typeId = T, direction = PAYABLE,
                              status abierto, pesa(Debt),
                              y dueDate cae en M
                    + Σ SharedOccurrence.amount × SharedSeries.exchangeRate
                        donde su serie tiene typeId = T y approvalStatus = ACCEPTED,
                              status = PENDING, y date cae en M (decisión 119)
                    + Σ MAX(0, ScheduledOccurrence.baseAmount - reparto(o))
                        donde recurringTransactionId ≠ null o installmentPurchaseId ≠ null,
                              status = PENDING,
                              typeId de su recurrencia o su compra en cuotas = T,
                              y date cae en M

reparto(o)          = MIN(o.baseAmount,                              // en moneda base (decisión 49)
                          Σ RecurringSplit de la recurrencia o la compra de o
                            FIXED   → value × o.exchangeRate
                            PERCENT → o.baseAmount × value / 100)

disponible(T, M)    = presupuestado - gastado - comprometido
```

**Solo la parte propia** (decisión 15). Un gasto compartido entra al presupuesto por lo que efectivamente le cuesta al usuario, no por lo que sale de su cuenta. `adjudicado` lo descuenta ya registrado y `reparto` hace lo propio con lo proyectado, de modo que la cifra no cambia al pagarse la instancia: una cuota de 80.000 repartida al 50 % pesa 40.000 mientras está pendiente y 40.000 después.

El correlato es que **los pagos de deudas a favor quedan fuera del presupuesto**, igual que las patas de traspaso. Ya se descontaron en el mes del gasto original; volver a contarlos al recibir la plata restaría dos veces, y en un mes distinto del que la deuda nació. La transacción sigue afectando el saldo de la cuenta con normalidad — lo que no hace es tocar ninguna categoría.

Para un tipo padre `P`, las cuatro cifras son la suma de las de sus hojas. El total del mes es la suma sobre **hojas únicamente**: sumar padres e hijas duplicaría los montos.

### Cifras a nivel mes

Los ahorros y los ingresos no se imputan a ninguna categoría, así que viven aquí y no en las fórmulas de arriba (decisión 12):

```
presupuestadoMes(M) = Σ presupuestado(T, M) sobre hojas
gastadoMes(M)       = Σ gastado(T, M)       sobre hojas
comprometidoMes(M)  = Σ comprometido(T, M)  sobre hojas
disponibleMes(M)    = presupuestadoMes - gastadoMes - comprometidoMes

ahorroProgramado(M) = Σ ScheduledOccurrence.baseAmount
                        donde savingScheduleId ≠ null, status = PENDING,
                              y date cae en M

ingresoEsperado(M)  = Σ ScheduledOccurrence.baseAmount
                        donde su recurrencia es de kind = INCOME,
                              status = PENDING, y date cae en M
                    + Σ TransactionItem.baseAmount
                        de tipos kind = INCOME ya registrados en M

sobregiro(M)        = Σ MAX(0, -saldo(C) al cierre de M - 1)
                        donde C es CHECKING o SIGHT, en la moneda base,
                              y no se eliminó antes de que M empezara

quedaIngreso(M)     = ingresoEsperado(M) - gastadoMes(M) - comprometidoMes(M)
                    - sobregiro(M)

reservadoMes(M)     = Σ MAX(presupuestado(T, M), gastado(T, M) + comprometido(T, M))
                        sobre los tipos de gasto (decisión 139)

quedaParaAhorrar(M) = quedaIngreso(M) - Σ ahorros de M que salen de su ingreso,
                        ejecutados y por ejecutar (FIXED y UNBUDGETED_INCOME, decisión 138)

excedentes(M)       = Σ MAX(0, saldo(C) al cierre de M - 1)
                        donde C.countsInSurplus, en la moneda base,
                              y no se eliminó antes de que M empezara
```

En el Dashboard, lo comprometido de una categoría se separa en sus instancias, sus deudas por pagar y sus cuotas, cada parte con su enlace; el de las cuotas lleva a `/cuotas` filtrado por el mes y la categoría.

`ingresoEsperado` mezcla lo proyectado con lo ya recibido, de modo que la cifra no salte cuando llega el sueldo: la ocurrencia pasa de `PENDING` a `PAID` y el monto se mueve del primer término al segundo.

`excedentes` es lo que cerraron el mes anterior las cuentas que el usuario marcó (decisión 127). Se muestra junto a los ahorros y no entra en `quedaIngreso` ni en `quedaParaAhorrar`: no es ingreso del mes, es lo que el usuario podría mover a sus ahorros.

`sobregiro` es lo que las cuentas corrientes y vista cerraron debiendo el mes anterior, que se paga con el ingreso de este (decisión 94). Se lee de los saldos, así que lo que llega después, una deuda cobrada entre otras cosas, lo baja desde el mes siguiente a su llegada sin reescribir ninguno anterior.

### Resolución del monto de un ahorro

```
FIXED            → amount
UNBUDGETED_INCOME → ingresoEsperado(M) - reservadoMes(M) - sobregiro(M)
                    - fijos y UNBUDGETED_INCOME ya resueltos antes en M
REMAINING_BUDGET  → disponibleMes(M - 1)
                    - REMAINING_BUDGET ya resueltos antes en M
REMAINING_INCOME  → quedaIngreso(M - 1)
                    - fijos y UNBUDGETED_INCOME ejecutados en M - 1
                    - REMAINING_INCOME ya resueltos antes en M
SURPLUS           → MAX(0, saldo(origen) al cierre de M - 1), si origen.countsInSurplus
                    - SURPLUS de la misma cuenta ya resueltos antes en M
```

Nunca baja de cero, se acota por `maxAmount`, y `minAmount` se respeta aunque no sobre nada (decisión 53). `FIXED` resuelve en la moneda del ahorro; los dos modos calculados resuelven directamente en moneda base, por la restricción de `SavingSchedule`.

Los ahorros de un mismo mes se resuelven en orden de `scheduledDate`, y cada uno descuenta los anteriores que sacan de la misma plata (decisión 138). Sin esa regla, dos ahorros `REMAINING_BUDGET` en el mismo mes calcularían ambos sobre el mismo disponible y cada uno se llevaría el total. Lo del mes anterior descuenta solo lo ejecutado, sin resolver los pendientes de ese mes, para no encadenar un mes con el anterior hacia atrás.

### Notas

- Las deudas sin `dueDate` no entran en `comprometido` de ningún mes (RF9).
- El `MAX(0, ...)` de `comprometido` evita que una deuda sobrepagada (decisión 7) empiece a *sumar* presupuesto disponible en su mes.
- `comprometido` incluye solo las ocurrencias de **recurrencias**, no las de ahorros. `SavingSchedule` no tiene `typeId`, así que imputarlo a una categoría era imposible; además generaba una circularidad, porque un ahorro `REMAINING_BUDGET` se alimentaba de un `disponible` que lo incluía a él mismo.
- Los ingresos no entran en las fórmulas por categoría: los presupuestos son solo de tipos `EXPENSE`.
- `adjudicado` usa el monto total de la deuda, no el saldo pendiente: lo que fija cuánto del gasto fue propio es el reparto acordado, no cuánto se ha cobrado. Si usara el saldo, cobrar en agosto una deuda de junio cambiaría las cifras de junio.
- Una deuda a favor anulada o eliminada deja en `adjudicado` solo lo que ya se cobró, y el resto del gasto vuelve a ser del usuario (decisión 50). Es correcto —nadie va a pagar esa parte— pero mueve las cifras de un mes pasado, así que la interfaz lo advierte al anular o eliminar. Una rechazada (RF12) sigue la misma regla.
- `pesa(Debt)` es que no esté rechazada ni espere la respuesta del usuario: una pendiente cuenta en `adjudicado` y `comprometido` para quien la creó, y no para quien debe responderla, por el criterio de RF8 que la mantiene fuera de su presupuesto hasta aceptarla (decisión 124). Las rechazadas no cuentan para nadie.
- La vista "Con lo que me deben" del resumen (antes "Lo que puse yo", decisión 148) usa `gastado(T, M) + porCobrar(T, M)`, donde `porCobrar` es lo que falta cobrar de lo adjudicado en el mes; lo disponible y lo que queda del ingreso se recalculan con esa cifra. Es solo una vista: los ahorros se resuelven sobre `gastado` (decisión 124).
- Lo que otro usuario reparte con el usuario compromete su parte de cada instancia pendiente mientras la serie esté aceptada, en la categoría elegida para ella; pagada la instancia, la deuda que llega toma su lugar en el mismo mes (decisión 119).
- Toda la agregación opera sobre columnas en moneda base congeladas al registrar —`TransactionItem.baseAmount` y `Debt.baseAmount` / `paidBaseAmount`—, nunca sobre los montos en su moneda original.
- Las ocurrencias son la excepción a lo anterior: su `baseAmount` es una proyección con la última tasa conocida y se re-resuelve mientras la ocurrencia siga `PENDING` (decisión 16). Solo alimenta cifras que ya son proyecciones —`comprometido`, `ahorroProgramado`, `ingresoEsperado`—, nunca `gastado`.
- Lo pagado con ahorros (`Transaction.fromSavings`) queda fuera de `gastado` y de `adjudicado`, y por lo tanto de toda cifra que se calcule sobre ellos; el resumen muestra aparte su parte propia, como lo cobrado (decisión 163).
- Las patas de traspaso se excluyen de `gastado` por dos vías redundantes: su tipo es `kind = TRANSFER` y tienen `transferId`.
- Ninguna fórmula filtra por `accountId`, así que las transacciones de cuentas eliminadas o purgadas siguen contando en el presupuesto de su mes (decisión 6).
