# Modelo de Datos

Estado actual del modelo que soporta los requisitos de [FEATURES.md](FEATURES.md). Este documento es la fuente de verdad; se actualiza cuando el modelo cambia.

`UML-initial.png` es el punto de partida histórico y no refleja el estado actual. Se conserva como referencia de dónde arrancó el diseño.

## Convenciones

Aplican a todas las entidades y no se repiten en las definiciones:

- `id: ID [PK]` — identificador único propio, incluso en entidades con clave natural compuesta.
- `createdAt: Date`, `updatedAt: Date`.
- `deletedAt: Date?` — borrado lógico. Necesario para RF12: un borrado físico no se puede propagar a un dispositivo que estaba sin conexión cuando ocurrió.
- Persistencia en Supabase (Postgres). Cada entidad con `userId` lleva una política RLS `userId = auth.uid()`.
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

---

## Entidades

### User

```
User
  uid: String              // auth.users.id de Supabase
  name: String
  email: String
  baseCurrency: Currency
  timezone: String
```

`timezone` determina a qué mes pertenece cada transacción (RF6); sin él los bordes de mes quedan ambiguos y las cifras cambian según el dispositivo.

### Contact

```
Contact
  ownerId: User [FK]
  linkedUserId: User? [FK]        // null = contacto sin cuenta en la App
  name: String                    // nombre local, siempre presente
  status: ConnectionStatus
  debtPermission: DebtPermission
```

`UNIQUE (ownerId, linkedUserId)`

RF8 permite añadir personas *"pudiendo"* asociarlas a una cuenta existente: el vínculo es opcional, y por eso `linkedUserId` es nullable y `name` siempre está presente.

`debtPermission` tiene tres estados y no dos, porque RF8 distingue entre no tener permiso, requerir revisión manual, y adjudicar automáticamente.

### TransactionType

```
TransactionType
  userId: User [FK]
  parentId: TransactionType? [FK]
  name: String
  icon: String
  color: String
  kind: TypeKind
```

`kind` es imprescindible para RF6: la lista por defecto de RF3 mezcla gastos (Súpermercado), ingresos (Sueldo, Giro) y traspasos, y sin distinguirlos el cálculo de presupuesto vs. gasto no cierra. Solo los tipos `EXPENSE` participan en presupuestos.

Restricciones:

- El árbol se limita a un nivel de anidamiento (RF3).
- Solo los tipos hoja con `kind = EXPENSE` pueden tener filas de `Budget` o `BudgetRule`, por la decisión 1.

### BudgetRule

```
BudgetRule
  typeId: TransactionType [FK]
  validFrom: YearMonth
  amount: Number
```

`UNIQUE (typeId, validFrom)`

El presupuesto **constante** de un tipo, con vigencia. Un campo plano en `TransactionType` no servía: al editarlo cambiaba el presupuesto de todos los meses sin fila propia, incluidos los ya cerrados, y los informes históricos se movían solos (decisión 11).

Editar el constante no modifica nada existente, **inserta una regla nueva** con `validFrom` en el mes actual:

```
Súpermercado
  BudgetRule(validFrom = 2026-01, amount = 300.000)
  BudgetRule(validFrom = 2026-08, amount = 350.000)   ← editado en agosto

  enero..julio       → 300.000   (intactos)
  agosto en adelante → 350.000
```

De paso queda el historial de cambios del presupuesto. El `UNIQUE` hace que editar dos veces en el mismo mes actualice la regla en vez de acumular filas.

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

### Account

```
Account
  userId: User [FK]
  name: String
  institution: Institution
  type: AccountType
  currency: Currency
  initialBalance: Number?
  creditLimit: Number?
  statementClosingDay: Number?
  paymentDueDay: Number?
  paymentAccountId: Account? [FK]
```

Los campos nullable aplican según `type`: `initialBalance` en cuentas de débito, y `creditLimit`, `statementClosingDay`, `paymentDueDay` y `paymentAccountId` en cuentas de crédito.

El saldo actual es derivado: `initialBalance` más las transacciones de la cuenta.

Ver [Borrado lógico y purgado](#borrado-lógico-y-purgado).

### CreditStatement

```
CreditStatement
  accountId: Account [FK]
  startDate: Date
  endDate: Date
  dueDate: Date
  status: StatementStatus
```

Una facturación de tarjeta. Las transacciones del período la referencian vía `Transaction.statementId`, lo que permite el análisis de RF6 sobre lo gastado por período de facturación.

### Transaction

```
Transaction
  userId: User [FK]
  accountId: Account? [FK]
  name: String
  timestamp: Date
  statementId: CreditStatement? [FK]
  paidDebtId: Debt? [FK]
  scheduledOccurrenceId: ScheduledOccurrence? [FK]
  transferId: Transfer? [FK]
```

No lleva `amount`, `currency` ni `typeId`: se derivan de sus ítems, y toda transacción tiene al menos uno (decisión 2).

**Origen** (RF4). Los tres últimos FK identifican de dónde salió la transacción:

| Origen | Campo |
|---|---|
| Manual | los tres en null |
| Pago de deuda | `paidDebtId` |
| Instancia recurrente o de ahorro | `scheduledOccurrenceId` |
| Pata de un traspaso | `transferId` |

Restricción: como máximo uno de los tres puede estar definido.

`statementId` **no** es un origen: indica a qué facturación pertenece la transacción y es ortogonal a los otros tres (una compra con tarjeta originada en una recurrencia tiene ambos).

El tipo de origen conviene derivarlo en consulta y no almacenarlo, para que no se desincronice de los FK.

### TransactionItem

```
TransactionItem
  transactionId: Transaction [FK]
  typeId: TransactionType [FK]
  name: String
  currency: Currency
  quantity: Integer
  amount: Number
  exchangeRate: Number     // 1 si currency == User.baseCurrency
  baseAmount: Number       // columna generada
```

`amount` queda en la moneda en que ocurrió el gasto; `baseAmount` es ese monto convertido a `User.baseCurrency`. `baseAmount` resuelve dos cosas:

- **Permite sumar.** Los presupuestos están en moneda base, y ítems en CLP, USD y EUR no se pueden sumar entre sí. Toda la agregación de presupuesto opera sobre `baseAmount`.
- **Congela el histórico.** Al fijar la conversión al registrar, un mes cerrado no cambia de cifras cuando se mueve el tipo de cambio. Convirtiendo al consultar, abrir el informe de marzo en agosto daría números distintos a los que mostraba en marzo.

Es redundante con `amount * exchangeRate`, y la redundancia es intencional: se declara como columna generada para que no pueda desincronizarse y siga siendo indexable y agregable.

```sql
baseAmount NUMERIC GENERATED ALWAYS AS (amount * exchangeRate) STORED
```

Restricción: todos los ítems de una misma transacción comparten `currency` (RF4).

### Debt

```
Debt
  userId: User [FK]                // dueño del registro
  createdByUserId: User [FK]       // quién la creó; idéntico en ambas filas espejo
  contactId: Contact [FK]          // la contraparte
  sharedId: ID?                    // correlaciona las filas espejo; null si no hay contraparte con cuenta
  direction: DebtDirection
  typeId: TransactionType [FK]
  name: String
  currency: Currency
  amount: Number
  paidAmount: Number
  status: DebtStatus
  approvalStatus: ApprovalStatus
  dueDate: Date?
  paidAt: Date?
  originId: TransactionItem? [FK]  // ítem del que nació la deuda
  originDebtId: Debt? [FK]         // deuda inversa generada por un pago en exceso
```

`typeId` es lo que permite que una deuda afecte un presupuesto: sin categoría no se puede imputar a ninguno. Cuando la deuda nace de adjudicar un ítem, se hereda del ítem y queda editable.

`userId + contactId + direction` en vez de un par acreedor/deudor hacia `User`. Motivos:

- Funciona igual para contactos con y sin cuenta en la App.
- "A favor / en contra" queda explícito en vez de derivarse de comparar IDs.
- La política RLS es `userId = auth.uid()`, en vez de una condición sobre dos columnas con reglas adicionales sobre quién escribe qué.

El costo (decisión 5) es que una deuda entre dos usuarios conectados existe como **dos filas espejo**, una por dueño, que hay que mantener sincronizadas. `sharedId` es lo que permite encontrar la fila espejo para propagarle un cambio; lo genera quien crea la deuda y queda idéntico en ambas.

**Quién puede editar (decisión 10).** Solo la parte que creó la deuda, es decir, la fila donde `userId = createdByUserId`. Con eso desaparece el escenario de ediciones simultáneas. La restricción alcanza únicamente a los **campos definitorios** —`amount`, `dueDate`, `name`, `typeId`, `direction`—; cada lado sigue siendo dueño de lo suyo:

| Acción | Creador | Contraparte |
|---|---|---|
| Editar campos definitorios | sí | no |
| Aceptar o rechazar (`approvalStatus`) | — | sí |
| Registrar pagos (`paidAmount` y sus transacciones) | sí | sí |
| Eliminar la deuda | sí, elimina ambas filas | no; su equivalente es rechazarla |
| Generar la deuda inversa por exceso | sí | sí, y pasa a ser su creador |

Que la contraparte pueda registrar pagos sin poder editar es lo que hace usable la regla: paga lo que debe aunque no controle el monto acordado.

Si la conexión se rompe —por ejemplo al purgar el contacto— la fila deja de tener espejo y su dueño recupera la edición completa, para que nadie quede con una deuda inmutable para siempre.

**Propagación (decisión 7).** Las ediciones del creador se aplican directamente en la fila espejo, con una excepción: cuando el `debtPermission` de la contraparte es `MANUAL_REVIEW`, todo cambio que **aumente** lo que ella debe —subir `amount` o invertir `direction`— vuelve a `approvalStatus = PENDING`. Sin esa excepción el permiso no significaría nada: bastaría crear una deuda pequeña, esperar la aprobación y después editarla al monto real. Bajar el monto, o cambiar nombre, tipo o fecha límite, se aplica directo porque nunca perjudica a la contraparte.

**Pago en exceso.** Si una edición deja `paidAmount > amount`, la deuda queda sobrepagada. No se corrige automáticamente: la interfaz muestra el excedente y ofrece generar una **deuda inversa** por la diferencia, con `direction` invertida y `originDebtId` apuntando a la original. Es una acción explícita del usuario — que una edición de la contraparte haga aparecer sola una deuda nueva sería sorprendente.

Las transacciones de pago ya registradas **no se tocan** en ninguno de estos casos: la plata efectivamente se gastó, y siguen contando en el presupuesto del mes en que se registraron.

### Transfer

```
Transfer
  userId: User [FK]
  fromAccountId: Account? [FK]
  toAccountId: Account? [FK]
  timestamp: Date
  exchangeRate: Number?   // solo si las cuentas tienen monedas distintas
```

Un traspaso son dos transacciones que apuntan aquí vía `Transaction.transferId` (decisión 3). Cada pata afecta el saldo de su cuenta de forma natural, y la entidad resuelve lo que dos transacciones sueltas no podían: mostrar el traspaso como un solo movimiento, borrar ambas patas juntas, y guardar el tipo de cambio cuando las cuentas están en monedas distintas, caso en que los montos de cada pata **no** coinciden.

Los pagos de facturaciones de tarjeta (RF2) y las ejecuciones de ahorros (RF10) se registran como `Transfer`.

Las cuentas son nullable por la decisión 6: si se purga una, el traspaso sobrevive con la pata huérfana en vez de arrastrar sus transacciones a la eliminación.

Restricción: exactamente dos transacciones por `Transfer`, una con `accountId = fromAccountId` y otra con `accountId = toAccountId`. Se valida **solo al crear**, no como invariante: después de un purgado deja de cumplirse. Es un trigger y no un `CHECK`, porque cruza filas.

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
  status: ScheduleStatus
```

El próximo vencimiento y el conteo de repeticiones se derivan de `startDate` + `recurrence` + las ocurrencias; no se guardan como punteros móviles, que perdían la fecha de inicio original y hacían imposible reconstruir el calendario.

Las recurrencias de `kind = INCOME` también proyectan ocurrencias, y alimentan el ingreso esperado del mes en vez de consumir presupuesto.

### SavingSchedule

```
SavingSchedule
  userId: User [FK]
  accountId: Account? [FK]        // cuenta de destino
  name: String
  currency: Currency
  recurrence: Recurrence
  startDate: Date
  endDate: Date?
  status: ScheduleStatus
  amountMode: SavingAmountMode
  amount: Number?                 // requerido si amountMode = FIXED
  minAmount: Number?              // topes para los modos calculados
  maxAmount: Number?
```

`amountMode` cubre el *"monto fijo o calculado según presupuesto"* de RF10, más un tercer modo: `REMAINING_INCOME` ahorra lo que sobre del **ingreso esperado** del mes en vez de lo que sobre del presupuesto. Es más fiel a la realidad —el techo presupuestario es una decisión tuya, el sueldo es plata que existe— y depende de que las recurrencias de tipo `INCOME` proyecten ocurrencias.

`SavingSchedule` deliberadamente **no** tiene `typeId`: un ahorro no pertenece a ninguna categoría de gasto, y por eso sus cifras viven a nivel mes y no dentro de `comprometido(T, M)` (decisión 12).

### ScheduledOccurrence

```
ScheduledOccurrence
  recurringTransactionId: RecurringTransaction? [FK]
  savingScheduleId: SavingSchedule? [FK]
  scheduledDate: Date
  amount: Number              // resuelto; para ahorros calculados se fija al ejecutar
  status: OccurrenceStatus
```

`UNIQUE (recurringTransactionId, scheduledDate)`
`UNIQUE (savingScheduleId, scheduledDate)`

Una instancia concreta de una recurrencia o de un ahorro. Existe por dos motivos distintos:

- **RF7** pide filtrar instancias por estado y omitir o editar una instancia puntual. Con las ocurrencias puramente calculadas no hay dónde registrar que una se saltó, se pagó tarde o se editó.
- **Presupuesto comprometido**: para que un gasto recurrente afecte el presupuesto *antes* de pagarse, tiene que existir como fila consultable.

**Horizonte y generación (decisión 9).** Se materializan de forma perezosa sobre un horizonte móvil de **12 meses**: cuando la aplicación abre un mes, genera las que falten hasta ese límite. Al editar la recurrencia se regeneran, conservando las que ya estén en `PAID` o `SKIPPED`.

12 meses es el mínimo que hace visible una recurrencia **anual**. Con un horizonte más corto, un cobro anual no existiría en el sistema hasta estar casi encima. Ir mucho más allá tampoco conviene: son filas de futuro casi todas sin usar que además se sincronizan a todos los dispositivos por RF12.

Como la generación es perezosa y del lado del cliente, dos dispositivos pueden intentar crear la misma ocurrencia por separado. Los índices únicos la hacen idempotente: el segundo intento choca contra el índice en vez de duplicar. El código de sincronización debe tratar esa violación como resultado esperado (`ON CONFLICT DO NOTHING`) y no como error.

Restricción: exactamente uno de `recurringTransactionId` / `savingScheduleId` definido.

---

## Diagrama de relaciones

```mermaid
erDiagram
    User                 ||--o{ Contact : posee
    User                 ||--o{ Account : posee
    User                 ||--o{ TransactionType : define
    Account              ||--o{ CreditStatement : factura
    Account              ||--o{ Transaction : registra
    TransactionType      ||--o{ TransactionType : "subcategoría de"
    TransactionType      ||--o{ Budget : "excepción del mes"
    TransactionType      ||--o{ BudgetRule : "constante vigente"
    RecurringTransaction ||--o{ ScheduledOccurrence : genera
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
| `ScheduleStatus` | ACTIVE, PAUSED, FINISHED |
| `OccurrenceStatus` | PENDING, PAID, SKIPPED |
| `SavingAmountMode` | FIXED, REMAINING_BUDGET, REMAINING_INCOME |
| `AccountType` | CHECKING, SIGHT, SAVINGS, CREDIT_CARD, CREDIT_LINE |
| `StatementStatus` | OPEN, CLOSED, PAID |
| `Recurrence` | DAILY, WEEKLY, MONTHLY, YEARLY |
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
| `SavingSchedule` | `accountId` | `SET NULL` + `status = PAUSED` |
| `CreditStatement` | `accountId` | `CASCADE` — una facturación sin tarjeta no significa nada |
| `Account` | `paymentAccountId` | `SET NULL` |

Al eliminar en cascada las facturaciones, `Transaction.statementId` queda en `SET NULL`.

El purgado es seguro aquí porque ninguna fórmula de presupuesto mira `accountId`, y `Transaction` tiene su propio `userId` para el RLS. Si la propiedad se dedujera vía la cuenta, purgar dejaría al usuario sin acceso a sus propias transacciones.

### TransactionType

**No puede usar `SET NULL`.** Es la diferencia importante con `Account`: `typeId` *es* la dimensión del presupuesto, así que un `TransactionItem` con `typeId` en null desaparece de todos los cálculos en silencio y los reportes de meses ya cerrados cambian de cifras solos.

| Entidad | Campo | Al purgar |
|---|---|---|
| `TransactionItem` | `typeId` | reasignación obligatoria previa |
| `Debt` | `typeId` | reasignación obligatoria previa |
| `RecurringTransaction` | `typeId` | reasignación obligatoria previa |
| `Budget`, `BudgetRule` | `typeId` | `CASCADE` — sin tipo no significan nada |
| `TransactionType` | `parentId` | las subcategorías se promueven a raíz |

El purgado se bloquea mientras existan referencias sin reasignar. El flujo es: el usuario elige el tipo de destino, se reasignan las filas, y recién ahí se borra.

### Contact

| Entidad | Campo | Al purgar |
|---|---|---|
| `Debt` (abierta) | `contactId` | bloquea el purgado — una deuda viva sin contraparte no significa nada |
| `Debt` (saldada) | `contactId` | `SET NULL` |

Si el contacto tenía `linkedUserId`, purgarlo rompe la conexión, lo que hay que propagar al otro lado: la fila espejo de la contraparte queda sin vínculo y debe notificarse.

---

## Reglas de cálculo del presupuesto

Todo en `User.baseCurrency`, para un mes `M` y un tipo hoja `T` de `kind = EXPENSE`:

```
presupuestado(T, M) = Budget(T, M).amount                                  // excepción del mes
                   ?? BudgetRule(T) más reciente con validFrom <= M        // constante vigente en M
                   ?? 0

gastado(T, M)       = Σ TransactionItem.baseAmount
                      donde item.typeId = T
                        y la transacción cae en M según User.timezone
                        y la transacción no es pata de un Transfer

comprometido(T, M)  = Σ MAX(0, Debt.amount - Debt.paidAmount)
                        donde typeId = T, direction = PAYABLE,
                              status abierto, approvalStatus ≠ PENDING,
                              y dueDate cae en M
                    + Σ ScheduledOccurrence.amount
                        donde recurringTransactionId ≠ null, status = PENDING,
                              typeId de su recurrencia = T,
                              y scheduledDate cae en M

disponible(T, M)    = presupuestado - gastado - comprometido
```

Para un tipo padre `P`, las cuatro cifras son la suma de las de sus hojas. El total del mes es la suma sobre **hojas únicamente**: sumar padres e hijas duplicaría los montos.

### Cifras a nivel mes

Los ahorros y los ingresos no se imputan a ninguna categoría, así que viven aquí y no en las fórmulas de arriba (decisión 12):

```
presupuestadoMes(M) = Σ presupuestado(T, M) sobre hojas
gastadoMes(M)       = Σ gastado(T, M)       sobre hojas
comprometidoMes(M)  = Σ comprometido(T, M)  sobre hojas
disponibleMes(M)    = presupuestadoMes - gastadoMes - comprometidoMes

ahorroProgramado(M) = Σ ScheduledOccurrence.amount
                        donde savingScheduleId ≠ null, status = PENDING,
                              y scheduledDate cae en M

ingresoEsperado(M)  = Σ ScheduledOccurrence.amount
                        donde su recurrencia es de kind = INCOME,
                              status = PENDING, y scheduledDate cae en M
                    + Σ TransactionItem.baseAmount
                        de tipos kind = INCOME ya registrados en M
```

`ingresoEsperado` mezcla lo proyectado con lo ya recibido, de modo que la cifra no salte cuando llega el sueldo: la ocurrencia pasa de `PENDING` a `PAID` y el monto se mueve del primer término al segundo.

### Resolución del monto de un ahorro

```
FIXED            → amount
REMAINING_BUDGET → disponibleMes(M)      - ahorros ya resueltos antes en M
REMAINING_INCOME → ingresoEsperado(M)
                   - gastadoMes(M) - comprometidoMes(M)
                   - ahorros ya resueltos antes en M
```

Acotado por `minAmount` y `maxAmount` cuando existan.

Los ahorros de un mismo mes se resuelven en orden de `scheduledDate`, y cada uno descuenta los anteriores. Sin esa regla, dos ahorros `REMAINING_BUDGET` en el mismo mes calcularían ambos sobre el mismo disponible y cada uno se llevaría el total.

### Notas

- Las deudas sin `dueDate` no entran en `comprometido` de ningún mes (RF9).
- El `MAX(0, ...)` de `comprometido` evita que una deuda sobrepagada (decisión 7) empiece a *sumar* presupuesto disponible en su mes.
- `comprometido` incluye solo las ocurrencias de **recurrencias**, no las de ahorros. `SavingSchedule` no tiene `typeId`, así que imputarlo a una categoría era imposible; además generaba una circularidad, porque un ahorro `REMAINING_BUDGET` se alimentaba de un `disponible` que lo incluía a él mismo.
- Los ingresos no entran en las fórmulas por categoría: los presupuestos son solo de tipos `EXPENSE`.
- Las patas de traspaso se excluyen de `gastado` por dos vías redundantes: su tipo es `kind = TRANSFER` y tienen `transferId`.
- Ninguna fórmula filtra por `accountId`, así que las transacciones de cuentas eliminadas o purgadas siguen contando en el presupuesto de su mes (decisión 6).
