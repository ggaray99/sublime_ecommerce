# Auto-naming by category (designs and products)

Objective: generate "<Group> NN" names for designs (by theme) and products (by category), safely numbered in PostgreSQL.
Branch: `feat/auto-naming` (from `5722b9f`, feat/inventory-stabilization). Delivery: one reviewable commit per stage, stop for review after each stage. Test runner: `node --test` (PGlite) + `npm run test:concurrency` (real PostgreSQL).
Proposal: Claude Doc "Nombres automáticos por categoría: auditoría y propuesta" (https://claude.ai/artifact/NSvLdcG9dtPvyrUnsXZQM1).

## Specs

- **S1 (D1)** "Diseños: APROBADO por temática." "Cada diseño tendrá una temática principal para determinar su numeración." "Puede seguir teniendo varias temáticas asociadas." "La temática elegida para numerar también debe quedar asociada al diseño." "La categoría comercial del diseño sigue siendo independiente."
- **S2 (D2)** "Productos: APROBADO por categoría actual." "Utilizar las categorías existentes de productos." "Si necesito categorías como Remeras o Tazas, podré crearlas desde el formulario de alta." "Esto aplica tanto a productos independientes como a productos base de los soportes."
- **S3 (D3)** "Continuar desde el mayor número existente." "Incluir registros archivados." "Considerar los nombres existentes con formato de numeración." "Si hay tres diseños de Perros, el siguiente debe ser Perros 04." "Nunca reutilizar números ya consumidos."
- **S4 (D4)** "Aunque Facu escriba un nombre personalizado durante el alta, debe consumir el siguiente número." "La secuencia representa el orden de creación, no el nombre visible." "El número histórico debe conservarse aunque se cambie el nombre."
- **S5 (D5)** "verificá cuál es el comportamiento por defecto al crear categorías desde `/admin/categorias`." "La creación desde `/admin/productos/nuevo` debe respetar exactamente ese mismo comportamiento." "No introduzcas una nueva regla de visibilidad." Verified 2026-11-28: a new category is visible (`active: true`, `src/app/admin/categorias/page.tsx:57`; validation default `src/server/admin/validation.ts:212`) with `sortOrder` = next order.
- **S6 (D6)** "CSV, API v1 y Duplicar ... Por ahora quedan fuera de la numeración automática." "Deben conservar exactamente su comportamiento actual." "No modificar contratos ni formatos de importación/exportación."
- **S7 (D7)** "Al crear, generar el slug a partir del nombre final." "Al editar posteriormente el nombre, mantener el slug actual." "Si existe una colisión de slug durante el alta, aplicar el sufijo automático propuesto."
- **S8 (conditions)** "No modificar Custom Lab." "No modificar la relación entre diseños, soportes y productos base." "No modificar precios, variantes, SKU, stock, carrito, checkout ni pedidos." "No renombrar registros existentes." "Mantener las categorías comerciales y las temáticas como entidades independientes." "Los nombres personalizados deben conservar su número y grupo histórico." "La concurrencia debe resolverse en PostgreSQL, nunca solamente en frontend." "Mantener el diseño moderno actual del panel."
- **S9 (stage 1 checks)** "Ejecutar pruebas con PostgreSQL real." "Probar altas simultáneas, incluyendo el primer registro de un grupo." "Verificar que no existan números duplicados." "Verificar que los números no se reutilicen." "Ejecutar lint y build." "Solicitar una verificación independiente del código."
- **S10 (process)** "commits separados y revisables, respetando el orden de las cuatro etapas de la propuesta." "No avances automáticamente de una etapa a la siguiente sin presentar sus resultados y permitir la revisión." "Todavía no desplegar en producción."

## Tasks

| ID | Specs | Stage | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1, S2, S3, S4, S7, S8, S9 | 1. Migration + numbering service | inline (no writer reason); independent verifier (risk items 1, 4) | done, waiting for review | see Log L3 (commit below) |
| T2 | S1, S4, S7, S8 | 2. Designs (validation, repository, action, form) | — | waiting for review of T1 | — |
| T3 | S2, S4, S5, S6, S7, S8 | 3. Products (+ "Nueva categoría…") | — | waiting | — |
| T4 | S10 | 4. QA on staging (when told) | — | waiting | — |

## Log

- **L1 (2026-11-28, user request, verbatim excerpt):** "Revisé la auditoría y la propuesta. Estoy de acuerdo con la arquitectura general y quiero avanzar con la implementación por etapas." Decisions D1–D7 and conditions as quoted in S1–S10. "Podés comenzar con la etapa 1: migración y servicio de numeración." "Al terminar la etapa 1, presentame el commit, los archivos modificados, los resultados de las pruebas y cualquier decisión técnica que haya surgido."
- **L2:** Real PostgreSQL for stage 1 runs in a local disposable container (`postgres:16-alpine`, already on the machine, bound to 127.0.0.1:55432, database `sublime_concurrency_test`), not the staging server.
- **L3 (T1 evidence, 2026-11-28):**
  - `tests/naming.test.mjs` 16/16.
  - `npm run test:concurrency` (inventory + naming suites, real PostgreSQL) 13/13 at 25 rounds and at 60 rounds.
  - Mutation check: with the counter replaced by "recompute every time", 8 tests fail (5 races), so the suite does detect duplicates.
  - `npm test` 841/841. Lint OK.
  - `npm run build` OK against the local migrated database. With `.env.local` it fails at `/disenos/[slug]` because that file points to an old Neon database without the `designs` table. This is an environment issue, unrelated to this change.
  - Independent verifier: PASS on S1–S4, S6–S9, no blockers.
- **L4 (T1 technical decisions):**
  - The "<label> NN" names counted at baseline come from the whole table, any group, case-insensitive. This avoids repeating a visible name already in use.
  - The automatic slug is the label's slug (capped at 64 characters) plus "-NN". A collision adds "-2"…"-999", within 80 characters.
  - The preview (`nextNumbers`) reserves nothing.
- **L5 (verifier advisories, carried to later stages):**
  - Stage 2 must retry or map a 23505 slug conflict when two identical custom names are saved at once. Nothing is consumed in that case.
  - Stage 2 must reject a custom name without letters or numbers, which would produce an empty slug.
  - Product decision for stage 2: a custom name shaped like an automatic one ("Perros 07") can later be repeated by the automatic sequence. Names are not unique; numbers are.
  - Stage 3 must extend the category delete guard to `name_category_id`, otherwise PostgreSQL raises a raw 23503.
  - The baseline scans run on every create. This is fine at the current size.
  - A name like "<label> 2147483647" would overflow the integer counter. Out of domain.
- **L6 (incident, 2026-11-28):**
  - `git worktree remove --force` on a temporary worktree emptied `node_modules`, because it followed the junction I had created to it.
  - Restored with `npm ci` from `package-lock.json`. The lockfile is unchanged; tests, lint and build pass again.
