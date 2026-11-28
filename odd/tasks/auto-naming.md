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
- **S11 (stage 2 decisions, 2026-11-28)**
  1. "Mantener la numeración de diseños por temática (`design_themes`), sin confundirla con las categorías comerciales."
  2. "Mantener la posibilidad de asociar múltiples temáticas a un diseño, pero seleccionar una temática principal para generar el nombre."
  3. "El formato automático será `Perros 01`, `Perros 02`, etc."
  4. "Si Facu escribe un nombre propio, permitirlo. También permitir nombres propios que coincidan con un nombre que podría generar la secuencia."
  5. "Si el nombre propio coincide con uno automático, mostrar una advertencia no bloqueante antes de guardar."
  6. "Los nombres sin letras ni números deben rechazarse tanto en frontend como en backend, con un mensaje claro."
  7. "Los nombres propios también consumen el siguiente número de la secuencia."
  8. "Si hay una colisión recuperable al guardar el mismo nombre propio simultáneamente, implementar un reintento automático controlado."
  9. "No renumerar ni modificar diseños existentes."
  10. "No modificar Custom Lab."
- **S12 (stage 2 scope)** "Implementar únicamente el flujo de creación y edición de diseños en `/admin/disenos`." "Incorporar la selección de temática para el nombre." "Mostrar una vista previa del nombre generado." "Permitir editar el nombre manualmente." "Mantener la asociación con múltiples temáticas." "Generar el slug a partir del nombre final al crear." "Si el nombre se edita posteriormente, conservar el slug existente." "Manejar colisiones de slug con el sufijo previsto en la etapa 1." "Mantener el grupo y número históricos aunque se cambie posteriormente el nombre o las temáticas." Restrictions: "No modificar productos: eso corresponde a la etapa 3." "No modificar carrito, checkout, pedidos, precios, variantes, SKU, stock ni soportes." "No desplegar ni ejecutar migraciones en staging o producción." "Mantener el diseño actual del panel administrativo."
- **S13 (stage 2 checks)** Tests for: "Primera carga de una temática." "Numeración con diseños existentes." "Diseño archivado incluido en la secuencia." "Nombre automático." "Nombre propio." "Nombre propio coincidente con uno automático." "Nombre vacío o sin caracteres alfanuméricos." "Cambio posterior de nombre." "Cambio posterior de temática." "Colisión de slug." "Dos altas simultáneas." "Fallo de alta sin consumir un número." Plus "Ejecutar suite completa, lint y build contra una base local migrada." and "Realizar una revisión independiente de los cambios." "Detenerse al finalizar esta etapa y esperar revisión antes de avanzar a la etapa 3."
- **S14 (stage 2 review decisions, 2026-11-28)**
  1. "Permitir que Facu destilde la temática que originalmente se utilizó para generar el nombre."
  2. "La temática de numeración y el número de carga deben conservarse permanentemente como datos históricos."
  3. "Las temáticas actuales deben poder modificarse libremente."
  4. "Quitar una temática no debe modificar el nombre, el número ni el slug."
  5. "No volver a asociar automáticamente una temática que Facu haya quitado."
  6. "Diferenciar visualmente en la edición la temática histórica de numeración y las temáticas actuales, para evitar confusiones."
  7. "Sobre la vista previa de una temática nueva, indicar que el número mostrado es estimativo y que el definitivo se asigna al guardar."
- **S10 (process)** "commits separados y revisables, respetando el orden de las cuatro etapas de la propuesta." "No avances automáticamente de una etapa a la siguiente sin presentar sus resultados y permitir la revisión." "Todavía no desplegar en producción."

## Tasks

| ID | Specs | Stage | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1, S2, S3, S4, S7, S8, S9 | 1. Migration + numbering service | inline (no writer reason); independent verifier (risk items 1, 4) | done, reviewed by owner | `e8dce05` |
| T2 | S1, S4, S7, S8, S11, S12, S13, S14 | 2. Designs (validation, repository, action, form) | inline (no writer reason); independent verifier (risk item 4) | done, approved by owner | `d90e0ee` + follow-up (L12) |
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
- **L7 (2026-11-28, user request, verbatim excerpt):** "La etapa 1 está terminada en el commit `e8dce05`, rama `feat/auto-naming`. No desplegar ni avanzar a la etapa 3." Decisions and scope quoted in S11–S13.
- **L8 (T2 implementation and evidence):**
  - Create: the form sends `nameTheme` (a theme id or "nueva" plus `nameNewTheme`), `nameMode` (auto or custom) and `name`. `createDesign` with `nameMode` runs `createNumbered`, one statement. That statement:
    - takes the number with `nameCtes`;
    - writes the design with `name_theme_id`, `name_number` and `name_source`;
    - links the name theme together with the checked themes;
    - logs the final name and number.
  - Slugs: a blank slug comes from the final name. A slug conflict (23505) on a derived slug is retried, up to 3 attempts. A slug typed by hand is used as is and refused if taken, as before. The file flow stores the files under the final slug.
  - Edit: `updateDesign` never touches the number or its theme. `name_source` becomes `auto` again only when the name equals the generated one, and an unchanged name keeps its source. The edit form shows the badge and "Número de carga".
  - Names: a name without letters or numbers is refused by the form (submit blocked) and by `parseDesignInput`, also when editing. A custom name shaped like "<theme> NN" shows a non-blocking `form-alert` warning.
  - Evidence:
    - `tests/design-naming.test.mjs`: 20/20.
    - `npm run test:concurrency`: 16/16 at 25 and 60 rounds. It now includes repository creates: simultaneous creates, identical custom names at once (all saved, slugs `x`, `x-2`, `x-3`), and failed creates consuming nothing.
    - Mutation: with the retry disabled, the identical-names test fails.
    - `npm test`: 861/861. `tsc`, lint and build (against the local migrated DB) are OK.
    - Not checked in a browser: the stage is not deployed, by instruction.
- **L9 (T2 independent verification):**
  - PASS on S1, S4, S7, S8, S11.1–S11.10, S12 and S13. It included a differential against `e8dce05` (legacy create and update unchanged).
  - One blocker: the after-create message had been reworded. Fixed by keeping the original sentences and appending " Nombre: «X»." (proposal section 5, step 6). Recheck: tsc, lint, `npm test` 861/861 and build are OK.
  - Advisory applied: on edit, an untouched name keeps its saved source in the badge.
- **L10 (open points for the owner, not changed):**
  - On edit the admin can untick the name theme. Its link drops, but the number and its theme are kept. S1 ("debe quedar asociada") and S12 ("aunque se cambie ... las temáticas") need a decision.
  - The preview for a new theme assumes 01. Existing "<label> NN" names can start it higher; the saved name is always the real one.
  - If storing the file fails after the insert, the draft is deleted and its number stays consumed. This leaves a gap, which the rules allow.
- **L11 (2026-11-28, user review, verbatim excerpt):** "La revisión de la etapa 2 es favorable." Decisions quoted in S14. "No modificar el alcance de la etapa 2 ni realizar despliegues. Registrar estas decisiones en `odd/tasks/auto-naming.md`." "Con esto, la etapa 2 queda aprobada. Detenerse y esperar instrucciones antes de comenzar la etapa 3." This resolves L10 point 1 (S1 vs S12): the numbering theme is historical, and the current themes are free. The gap on a failed file store stays as is.
- **L12 (T2 follow-up for S14):**
  - S14.1–5 already held in `d90e0ee`: `updateDesign` links only the posted themes and never touches `name_theme_id`, `name_number`, the name or the slug. The test "unticking the numbering theme…" now also asserts the slug and a second save that does not link the theme back.
  - S14.6: in the edit form, the themes fieldset is titled "Temáticas actuales". It shows "Temática de numeración (histórica): <label>", and the numbering theme's chip carries a "Numeración" badge.
  - S14.7: with "Nueva temática…" and a label that matches no existing theme, the hint reads "Número estimativo: el definitivo se asigna al guardar."
