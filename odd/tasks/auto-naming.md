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
- **S15 (stage 3 scope, 2026-11-29)** "Implementar la numeración automática de productos según su categoría comercial." "La secuencia debe funcionar independientemente para cada categoría." "Utilizar el servicio de numeración compartido implementado en la etapa 1. No duplicar lógica." Form (`/admin/productos`): "La categoría debe seleccionarse antes de generar el nombre." "Incorporar la opción "Nueva categoría…" dentro del formulario." "La creación de categorías debe respetar exactamente el comportamiento actual de `/admin/categorias`, incluida la visibilidad por defecto y el orden." "Al seleccionar una categoría, mostrar una vista previa del nombre automático." "Permitir que Facu escriba un nombre personalizado." "Los nombres personalizados también deben consumir el siguiente número de la secuencia." "Mostrar claramente si el nombre es automático o personalizado." "Si el nombre personalizado tiene forma de nombre automático, mostrar una advertencia no bloqueante." "Rechazar nombres sin letras ni números, tanto en frontend como en backend." "Resolver colisiones de slug mediante sufijos automáticos." "Si se edita el nombre posteriormente, conservar el slug actual."
- **S16 (stage 3 numbering and history)** "Utilizar `name_category_id`, `name_number` y `name_source` incorporados en la etapa 1." "Continuar desde el mayor número existente, incluyendo productos archivados y nombres existentes con formato de numeración." "Nunca reutilizar números." "El número y la categoría histórica de numeración deben conservarse aunque el producto cambie de categoría o de nombre." "La categoría actual del producto puede modificarse libremente." "No renumerar ni modificar masivamente productos existentes."
- **S17 (stage 3 special cases)** "Productos independientes del catálogo." "Productos base vinculados a `mockup_bases` y utilizados por los soportes del sistema." "Productos con variantes." "Categorías eliminadas o que tengan productos asociados históricamente mediante `name_category_id`." "Ampliar la protección de borrado de categorías para contemplar `name_category_id`. Si una categoría no puede eliminarse por su utilización histórica en la numeración, mostrar un mensaje funcional y claro, nunca un error técnico de PostgreSQL." "No modificar la relación entre diseños, soportes y productos base."
- **S18 (stage 3 out of scope)** "Custom Lab." "Diseños ni su numeración." "CSV e importación/exportación." "API v1." "Duplicación de productos: debe conservar exactamente su comportamiento actual." "Precios, variantes, SKU, stock, inventario." "Carrito, checkout ni pedidos." "Contratos existentes de API." "No desplegar ni ejecutar migraciones en staging o producción."
- **S19 (stage 3 checks)** Tests: "1. Primera alta de una categoría nueva." "2. Numeración consecutiva por categoría." "3. Continuidad desde productos existentes." "4. Inclusión de productos archivados." "5. Nombres personalizados." "6. Nombre personalizado con formato automático." "7. Cambio posterior de nombre." "8. Cambio posterior de categoría." "9. Conservación del número y categoría histórica." "10. Colisiones de slug." "11. Nombres vacíos o sin caracteres alfanuméricos." "12. Creación de categoría desde el formulario." "13. Productos base asociados a soportes." "14. Productos con variantes." "15. Protección al eliminar categorías." "16. Altas simultáneas y concurrencia real en PostgreSQL." "17. Altas fallidas sin consumir números." "18. Confirmar que CSV, API v1 y duplicación siguen funcionando exactamente como antes." Process: "Implementar en un commit independiente sobre `feat/auto-naming`." "Ejecutar las pruebas específicas." "Ejecutar concurrencia con PostgreSQL real." "Ejecutar suite completa, typecheck, lint y build contra una base local migrada." "Realizar una revisión independiente comparando contra el estado anterior." "Documentar las decisiones, pruebas y resultados en `odd/tasks/auto-naming.md`." "Detenerse al finalizar la etapa 3. No comenzar la etapa 4 ni desplegar en ningún entorno hasta recibir mi revisión y autorización."
- **S10 (process)** "commits separados y revisables, respetando el orden de las cuatro etapas de la propuesta." "No avances automáticamente de una etapa a la siguiente sin presentar sus resultados y permitir la revisión." "Todavía no desplegar en producción."

## Tasks

| ID | Specs | Stage | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1, S2, S3, S4, S7, S8, S9 | 1. Migration + numbering service | inline (no writer reason); independent verifier (risk items 1, 4) | done, reviewed by owner | `e8dce05` |
| T2 | S1, S4, S7, S8, S11, S12, S13, S14 | 2. Designs (validation, repository, action, form) | inline (no writer reason); independent verifier (risk item 4) | done, approved by owner | `d90e0ee` + follow-up (L12) |
| T3 | S2, S4, S5, S6, S7, S8, S15–S19 | 3. Products (+ "Nueva categoría…") | inline (no writer reason); independent verifier (risk items 1, 4) | done, waiting for owner review | `fe36a7c` |
| T4 | S10 | 4. QA on staging | inline; independent final review of the fixes | done, waiting for owner review | fixes `51f8336`, `b5e5784`, `df3038b`, `7dab650`; record `7c33b40` (L16–L17) |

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
- **L13 (2026-11-29, user request, verbatim excerpt):** "La etapa 2 está aprobada y cerrada en el commit `a186d7f`, sobre la rama `feat/auto-naming`." "Autorizo comenzar la etapa 3 de la propuesta de nombres automáticos." Scope, cases and checks quoted in S15–S19.
- **L14 (T3 implementation, 2026-11-29):**
  - Form gate: `parseProductCreate` and `parseProductUpdate` take `{ adminForm: true }` only from the admin actions. API v1, CSV and bulk changes call them without options, so their parsing is unchanged. The option:
    - creating: reads `nameMode` (auto/custom); "auto" leaves name and slug blank for the database; a blank slug comes from the final name;
    - creating and editing: refuses names without letters or numbers (`NAME_NEEDS_ALPHANUMERIC`).
  - Create: `createProduct` with `nameMode` runs `createNumbered`. It is one statement: `nameCtes("product")`, then the product with `name_category_id` = its category, `name_number` and `name_source`, then the same variant/stock/movement/audit tail as before (shared `createTail` and `createParams`). The audit logs the final name, slug and number. A derived-slug conflict (23505) is retried up to 3 attempts, as for designs. A create without `nameMode` (API v1) runs the previous statement.
  - Edit: `updateProduct` sets `name_source` like designs: "auto" whenever the saved name equals the generated one, kept when the name is unchanged, otherwise "custom". As with designs, a custom name identical to the generated one becomes "auto" on its next save; this is not visible anywhere. It never touches `name_category_id` or `name_number`. The category stays freely editable.
  - "Nueva categoría…": the select value is `NEW_CATEGORY_OPTION` ("+nueva", which can never be a category id). `src/server/admin/new-category.ts` parses the label with `parseCategoryCreate` using the /admin/categorias defaults (visible, blank tagline and description) and creates it with `nextCategoryOrder`, the helper the categories page now uses too. An existing id is refused with "elegila de la lista", never reused, because similar names are not assumed to be the same category. The category is created only after the product data and photo are valid. If the product insert still fails afterwards (for example a taken SKU), the new category stays.
  - Delete guard: `deleteCategory` refuses a category that numbered products. The message is functional: "N productos se numeraron con esta categoría (nombres «X NN») y la conservan como historial de su nombre, aunque ya estén en otra categoría: no se puede eliminar. Podés ocultarla." The DELETE's own guard also checks `name_category_id`.
  - Form: `product-name-field.tsx`. Creating:
    - "Categoría" (with "Nueva categoría…") moves to the top of "Datos del producto" and leaves "Organización";
    - the name shows the preview with an Automático/Personalizado badge, "Usar el nombre automático", the non-blocking warning, and "Número estimativo" for a new category.
    - Editing a numbered product:
      - the badge, "Número de carga: X NN", and "Volver al nombre automático";
      - "Categoría actual" with "Categoría de numeración (histórica): X".
    - Products without a number keep their fields, with a "Sin número de carga" hint.
    - Both forms block a bad name before sending.
    - The after-create notice appends " Nombre: «X»." for numbered products.
  - Not changed: duplication (the copy has no number), CSV import/export, API v1 responses (`toApiProduct` maps field by field), variants, SKU, stock, `mockup_bases`, designs, Custom Lab.
  - Evidence:
    - `tests/product-naming.test.mjs` 21/21 covers S19 cases 1–15, 17 and 18.
    - `npm run test:concurrency` 20/20 at 25 and 60 rounds. That includes 4 product-repository races: new category, continuing after archived products, identical custom names (slugs `x`, `x-2`, `x-3`), and failed creates consuming nothing.
    - Mutations:
      - guard off: test 15 fails;
      - numbering dispatch off: 13 tests fail;
      - product retry off: the identical-names race fails.
    - `npm test` 882/882. tsc, lint and build (local migrated DB) are OK.
    - RED was not observed first: tests were written after the code, so the mutations stand in for it.
  - Numbering note: when a category's counter starts, its baseline counts the products currently in it. That includes a product moved in from another category, as D3 counts every record of the group.
- **L15 (T3 independent verification and fixes):**
  - PASS on S15–S18 and every S19 case, with no blockers.
  - A differential against `a186d7f` on fresh PGlite was identical apart from random ids. It covered:
    - API v1 POST/PATCH/GET/bulk-upsert, including bodies with `nameMode` (still 422 "Campo no admitido.") and symbol-only names (still accepted);
    - `duplicateProduct`, `changeProducts`, CSV export and import;
    - table and audit dumps.
  - Real PostgreSQL: 20/20, plus the verifier's own races:
    - creates racing a category delete;
    - deleting a category whose numbered product moved away;
    - creates racing a product moved into the category.
    No raw PostgreSQL error appeared, and no number repeated.
  - Fixed after review:
    - The delete of a category reported success when a product landed between the checks and the DELETE. The NOT EXISTS deleted nothing, yet the page said "eliminada". This was already present at the baseline (53 of 150 rounds there), and the stage-3 count query widened the window (143 of 150). Now no deleted row means "La categoría tiene productos o diseños." A test injects the race and fails without the fix.
    - If the product insert fails after "Nueva categoría…" created the category, the form now keeps that category chosen and refreshes the lists. Before, resending tried to create it again and was refused.
    - The delete message reads «X NN» instead of quoting «X 01», «X 02» names that may not exist.
  - Left as is (advisories):
    - The category label is read just before the create statement, so a rename landing in between numbers with the old label. The window is milliseconds and the number is unaffected.
    - A custom name equal to the generated one becomes "auto" on its next save, the same as designs.
- **L16 (2026-11-29, user request, verbatim excerpt):** "Autorizo comenzar la etapa 4: validación funcional en staging." "No modificar ni migrar producción. No sobrescribir datos de staging ni ejecutar limpiezas masivas." "Si aparece un bloqueo, detenerse, corregirlo y repetir las pruebas afectadas." "No desplegar en producción. No avanzar más allá de QA sin mi aprobación." Authorized steps (chat): Hostinger web console in the user's Chrome, fast-forward push to the QA branch, browser QA with the user's session, QA-prefixed test data. Blocker decision: "Corregirlo ahora". 390 px check: "instala playwright".
- **L17 (T4 staging QA, 2026-11-29):**
  - Preparation (read-only, web console):
    - staging deploys `feat/vps-self-hosting`; `DATABASE_URL` → `sublime_staging` (own DB);
    - deployed before: `5722b9f`; last migration `0027`;
    - manual backup `20261129-2046` (192 MB, VPS + encrypted Drive copy) before the push.
  - Deploys (fast-forward only): `09f787f`, then `b5e5784` (fixes). `0028_name_sequences` applied OK; production untouched.
  - Data check: counts (21 designs, 71 products, 6 categories, 1 theme) and md5 of product/design name+slug identical before and after the migration; no counters or numbers before the first QA create.
  - Browser QA at 1366×768, all PASS:
    - designs: automatic create with a new theme ("QA Perros 01"); custom name shaped like an automatic one ("QA Perros 09", warning shown, takes number 02); rename, theme untick/tick (number, historical theme and URL kept, theme not re-linked);
    - products: automatic create with "Nueva categoría…" ("QA Tazas 01", category created visible and last); custom with warning ("QA Tazas 07" → number 02); rename + category change (history kept); "Volver al nombre automático"; variants S/M (SKUs unchanged on rename); stock count 0 → 3; base product of a mockup kind (link kept on rename, then restored to "Sin producto base"); delete guard on a category whose products moved away (functional message);
    - regressions: Duplicar (copy without number), CSV export (92 rows) and import preview (round trip "2 sin cambios", not applied), API v1 without key (401 unchanged), soportes, cart, checkout page (not confirmed), orders list and detail.
  - Blocker found and fixed (pre-existing, reproduced on `5722b9f`): after any admin save, every `/producto/[slug]`, `/disenos/[slug]` and `/categorias/[id]` page answered 500 ("uncached or runtime data during prerendering", `NEXT_STATIC_GEN_BAILOUT`; cause: partialPrefetching App Shell validation with `params` awaited outside Suspense). Fix `51f8336` (`export const instant = false` on the three pages), comment `df3038b`. Repeated on staging after a product save and a soportes save: all pages 200 three times, 0 errors in the new container.
  - Other fixes: `b5e5784` (hint for products without a number), `7dab650` (automatic-name buttons wrap on narrow screens; found at 390 px).
  - Responsive: the Chrome window could not be resized (1366 px notebook screen), so it was checked on the local build with Playwright (scratchpad, local throwaway admin account): product/design create (long new category/theme + warning) and edit at 1366, 1024 and 390 px, no horizontal overflow after `7dab650`.
  - Observations, not changed: the design warning uses the panel's existing `form-alert` style (pink, bold), while products use the amber warning; unknown storefront slugs answer 200 + noindex on the first visit and 404 afterwards (pre-existing).
  - Independent final review of the fixes: PASS, no blockers (prerendered pages, SEO and unknown-slug behaviour unchanged).
  - QA data left on staging (identifiable, drafts):
    - theme "QA Perros" `0e41b552-5951-4040-8b62-1d3b92f612f6`;
    - designs `1d7811ea-65ae-4e23-8f08-8d2abe30a2db` "QA Perro feliz" (QA Perros 01) and `2790fd23-e394-475c-bee3-ca0548a5bf45` "QA Perros 09" (QA Perros 02);
    - category `qa-tazas` "QA Tazas" (cannot be deleted: numbering history);
    - products `x3c20omlq` "QA Tazas 01" (Packs, variants S/M, stock S=3), `xfinf7ce0` "QA Tazas 02" (Packs), `xrr1mq7b5` "QA Tazas 01 (copia)";
    - counters: design/QA Perros = 2, product/qa-tazas = 2;
    - one cart line in the user's browser (localStorage).
- **L18 (2026-11-29, user request, verbatim excerpt):** "La etapa 4 queda aprobada. La funcionalidad de nombres automáticos está validada en staging." "No desplegar en producción todavía." Cleanup: "Antes de eliminar o modificar cualquier registro: 1. Revisar sus referencias y dependencias. 2. Confirmar que no se afecta el historial de numeración. 3. No reutilizar números consumidos. 4. No forzar el borrado de categorías protegidas. 5. Informar qué registros se pueden limpiar y cuáles deben permanecer." Production: "No ejecutar migraciones en producción. No desplegar. No modificar la configuración productiva." "Detenerse y esperar autorización explícita."
- **L19 (T4 closed; QA data cleanup plan, not executed):**
  - Designs `1d7811ea…` and `2790fd23…`: no orders. They can be deleted from the admin ("Eliminar diseño" also deletes their files and cascades bases, colors and theme links; the audit log keeps `design.delete`). The QA Perros counter stays at 2, so the numbers are never reused. Archiving is the reversible alternative.
  - Theme "QA Perros": the admin cannot delete themes, so it stays (documented).
  - Products `x3c20omlq`, `xfinf7ce0`, `xrr1mq7b5`: the admin cannot delete products. They can be archived (reversible). `x3c20omlq` has stock 3 on Talle S; the plan is to count it back to 0 (adjustment "Limpieza QA") before archiving, so it does not add to inventory totals.
  - Category `qa-tazas`: protected by numbering history (the delete guard refuses it), so it stays. It can be hidden (`active` off, reversible) so it does not show in the store.
  - Counters `design/QA Perros = 2`, `product/qa-tazas = 2`: they stay. Deleting them would allow reusing numbers.
  - Cart: one line in the user's browser (localStorage); "Vaciar carrito" clears it.
- **L20 (release preparation, nothing executed):**
  - Final commits:
    - stage 1 `e8dce05`;
    - stage 2 `d90e0ee` + `a186d7f`;
    - stage 3 `fe36a7c` + `09f787f`;
    - stage 4: fixes `51f8336`, `b5e5784`, `df3038b`, `7dab650`, and docs `7c33b40`, `f97836d` and the commit recording L18–L20.
    - Staging runs `7c33b40`; the later commits are documentation only.
    - `feat/auto-naming` is not on origin (only the QA branch is).
  - Production deploys `main` with `deploy/deploy-production.sh` (manual, as `deploy`):
    - migrations with `--target=production`, then the image, then the container;
    - `main` = `9b1d754` (2026-11-10), an ancestor of the QA branch (fast-forward possible);
    - the QA branch is 101 commits ahead. The release therefore carries everything validated on staging since then (designs and Custom Lab catalog, admin redesign, inventory stabilization, orders and cart fixes, naming), not only automatic names.
  - Pending migrations by repository diff: `0020_designs` … `0028_name_sequences` (9 files). Production's applied list must be read first (read-only `schema_migrations` on `sublime_prod`).
  - `0028` impact:
    - additive: a new table, three columns on designs and on products (`name_source` default `'custom'`), checks and partial unique indexes;
    - no existing row changes;
    - each file runs in its own transaction with its `schema_migrations` row;
    - the code before the release ignores the new columns.
  - Environment: no new variables (`.env.example` unchanged since `main`). Designs need `MEDIA_ROOT`, which `setup-production.sh` already sets.
- **L21 (2026-11-29, user request, verbatim):** "dale, aplicá la limpieza como la propusiste"
- **L22 (QA data cleanup on staging, applied through the admin):**
  - Deleted: designs `1d7811ea…` "QA Perro feliz" and `2790fd23…` "QA Perros 09". Each showed "Diseño eliminado."; the audit log keeps `design.delete`.
  - Stock: `x3c20omlq` Talle S counted to 0. The movement reads "Ajuste −3 · Limpieza QA".
  - Archived (bulk action): `x3c20omlq`, `xfinf7ce0`, `xrr1mq7b5`. They are not shown in the store (their slugs get the not-found page).
  - Hidden: category `qa-tazas`. The admin shows "QA Tazas · Oculta · 0 publicados de 0"; it no longer appears in `/tienda`.
  - Cart emptied in the user's browser.
  - Remain (documented): the theme "QA Perros" (no admin delete; it does not appear in the store); the 3 archived products; the hidden category `qa-tazas` (protected by numbering history); counters `design/QA Perros = 2` and `product/qa-tazas = 2`, so the numbers are never reused.
  - No real data touched; no SQL; production untouched.
- **L23 (2026-11-29, user request, verbatim):** "hace todo lo necesario para que prod quede igual a qa"
- **L24 (production release, 2026-11-29 ~22:10 UTC):**
  - Before (read-only):
    - production ran `main @ 9b1d754` in maintenance (`SUBLIME_MAINTENANCE=1`), no `PRODUCTION_BRANCH` (so `main`);
    - `sublime_prod` migrations up to `0019`;
    - 1 product, 1 category, 1 order.
  - Backup `20261129-2207`: `sublime_prod.dump`, `sublime_staging.dump`, globals and media, 192 MB, on the VPS. The encrypted Drive copy was still uploading when this was written.
  - `main` fast-forwarded `9b1d754..7c33b40`, the commit staging runs.
  - `sudo -u deploy bash /srv/sublime/src/deploy/deploy-production.sh`: exit 0. It applied `0020`–`0028`, built and started the container. Message: "tienda desplegada (main @ 7c33b40) … (en mantenimiento)".
  - After:
    - `.production-sha` = `7c33b40` (same as staging);
    - 0 errors in the new container;
    - migrations up to `0028`;
    - data unchanged (1/1/1, 0 counters);
    - `/` and `/tienda` 200 (maintenance page, noindex), `/admin` 307 → login, `robots.txt` 200.
  - Not done (out of request): opening the store (maintenance stays on); SEO launch (`SITE_INDEXABLE`, deploy/README.md); QA data is not copied (production keeps its own data).
  - Recovery if needed: restore `sublime_prod.dump` from `20261129-2207` and redeploy `9b1d754` (`src-production.previous` holds the previous code).
- **L25 (2026-11-29, user request, verbatim excerpt):** "Antes de cerrar la operación, completar estas verificaciones" (backup upload and integrity, backup locations and restore procedure, the pending documentation commits, a docs-only proposal for `main`, maintenance and `SITE_INDEXABLE`, no pending migrations or errors). "No modificar código productivo, datos, configuración de mantenimiento ni indexación. No desplegar nada."
- **L26 (post-release verification, 22:16–22:23 UTC, read-only):**
  - Backup `20261129-2207`:
    - local copy complete (`/srv/sublime/backups/20261129-2207`, 200,779,343 bytes: `globals.sql`, `sublime_prod.dump`, `sublime_staging.dump`, `media.tgz`);
    - Drive copy `gcrypt:20261129-2207` (Drive folder `sublime-backups`, encrypted) has the 3 database files, and `rclone cryptcheck` reports "3 matching files";
    - `media.tgz` was still uploading at 22:22 UTC. rclone had read about 1 GB for a 200 MB file and barely moved in 20 s, so it looks like it is retrying. It was not interrupted. The Drive quota is fine (4.99 TiB free), and earlier backups uploaded `media.tgz` normally.
  - Backup `20261129-2046` (before the staging and production deploys; production data unchanged until 22:07): Drive copy verified complete, `rclone cryptcheck` "4 matching files, 0 differences". This is the verified off-site copy of the pre-release state. Its `sublime_prod.dump` has the same size as the 22:07 one; the bytes differ (pg_dump metadata), so they are not claimed identical.
  - Production:
    - `.production-sha` = `7c33b40`;
    - `SUBLIME_MAINTENANCE=1`; `SITE_INDEXABLE` absent (off); the page has `robots` "noindex, nofollow"; `robots.txt` "Disallow: /";
    - migrations 28 files / 28 applied (none pending);
    - container started 22:13:31 UTC, 0 restarts, 0 errors in its log.
  - Restore procedure (not executed):
    1. Pick the copy: local `/srv/sublime/backups/<stamp>/`, or from Drive `rclone --config /srv/sublime/rclone.conf copy gcrypt:<stamp> /srv/sublime/restore-<stamp>`. The decryption keys are in `backup-crypt-password.txt` and `backup-crypt-salt.txt`, root only.
    2. Rehearse first: `sudo bash /srv/sublime/src/deploy/restore-test.sh` loads the latest dumps into a throwaway database and compares counts.
    3. Production rollback, only with explicit approval:
       - stop the store (`docker compose -f /srv/sublime/compose.yaml stop production`);
       - `pg_restore --clean --if-exists --no-owner -d sublime_prod` from `sublime_prod.dump`;
       - set `main` back to `9b1d754`;
       - run `deploy-production.sh`. The previous code is also kept in `src-production.previous`.
  - Documentation commits pending: four, not five. `f97836d`, `5993a83`, `a2944b8` and `26cf6e7` (plus this note) touch only `odd/tasks/auto-naming.md`. `7c33b40` is already on `main` and on the QA branch.
  - Proposal for documentation only, not executed:
    - fast-forward `main` to the last docs commit. Production deploys only by hand and staging watches `feat/vps-self-hosting`, so nothing deploys;
    - the QA branch catches up by fast-forward with the next code change, in a single staging deploy;
    - push `feat/auto-naming` to origin as a backup of the feature branch.
    - Production would then run `7c33b40` while `main` is ahead by documentation only. `deploy-production.sh` is not needed for it.
