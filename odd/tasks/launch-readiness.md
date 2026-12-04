# Launch readiness

Objective: make Sublime Ecommerce ready to go live (sell, charge, manage customers and requests, ship, notify). Branch `feat/launch-readiness` from `c30aa27`. Runner: `npm test` (node --test), `npm run lint`, `npx tsc --noEmit`, `npm run build`.
Delivery: separate Conventional Commits per work unit on the feature branch; pushes, PRs and any deploy are the owner's call. Diagnosis: `docs/launch-readiness-audit.md`.

## Specs

Section numbers (§) point to the verbatim brief in L1, which is the authoritative wording.

- S0 (§1): inspect before building; do not rewrite what works; keep visual identity and data model; incremental reversible migrations; no production deploy, no maintenance off, no indexing, no irreversible change on real data without explicit approval; never invent QA results.
- S1 (§2): `/admin/tematicas`: list, create, rename, manual order, design counts, active state, archive, delete only when safe, clear blocked messages; design form and public filter integration; numbering history untouched, numbers never reused; categories admin consistent.
- S2 (§3): customers list, search, profile, addresses, order and Custom Lab history, purchase count and amount, internal notes; no automatic merge by email.
- S3 (§4): order operations (preparing, ready for pickup, dispatch, carrier, tracking, delivered, cancel, refunds/returns, history); validated transitions; manual paid requires record and justification; no double stock deduction, wrong release or duplicate webhook effects.
- S4 (§5): Custom Lab list/search/filter/pagination, owner vs contact, files, history, quotes (amount, deposit, balance, validity, lead time), send, accept/reject, deposit and balance payments, production, finished, delivered, one-time conversion to order keeping all data.
- S5 (§6, 6.1–6.5): central email service, templates, env config, send log, errors, safe retries, dedup, failed visibility, test mode that cannot send real mail; account, order/payment, logistics, Custom Lab and consent-based marketing emails.
- S6 (§7, §8): delivery methods, carrier/tracking, honest checkout; payment methods, transfer instructions, business data, email and notification settings, admin protection.
- S7 (§9): dashboard signals backed by real data only.
- S8 (§10): QA and launch checklist; SPF/DKIM/DMARC; maintenance and indexing untouched.
- S9 (§11): out-of-scope items go to a later backlog.
- S11 (L21): admin design uploads accept up to 50 MB.
- S10 (§12): after each stage report implementation, files, migrations, commits, tests and pending decisions.

## Tasks

| ID | Specs | Scope | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S0, S8 | Stage 1: audit and plan | 3 read-only explorers (mapping trigger) + parent spot check | done | this commit |
| T2 | S1 | Stage 2a: themes admin (migration, repository, UI, form, public filter) | inline | done (browser QA pending in T10) | `0ef69c9` |
| T3 | S2 | Stage 2b: customers (internal notes, request history, order links) | delegated (parallel writer) | done, verified (PASS) | `6f86e84` |
| T4 | S3 | Stage 3a: payment integrity bugs (lost confirmation, hidden double charge, anomalies, repeat pay, long note, manual-paid justification) | delegated (parallel writer) | done, verified (PASS) | `5b97895` |
| T5 | S3 | Stage 3b: order lifecycle (preparing, ready, tracking edit, cancel paid, refund record) | delegated (parallel writer) | done, verified (PASS) | `2b56218` |
| T6 | S4 | Stage 3c: Custom Lab (search, pagination, quote versions, balance/payments, finished, conversion, private link) | delegated (parallel writer) | done; conversion `7354d09`, verified (PASS) | `9e7b8ba` |
| T7 | S5 | Stage 4: email system and auth flows, rate limits | delegated (parallel writer) | done, verified (PASS) | `84f24f7` |
| T8 | S6 | Stage 5: logistics and settings | delegated writer stopped by the user; finished inline | partial: payment settings and withdrawal done; carriers, business data and delivery switch screens pending | `51e4f0b`, dashboard commit |
| T9 | S7 | Stage 6: dashboard and controls | delegated (parallel writer), follow-ups inline | done | dashboard commit |
| T10 | S8, S9, S10 | Stage 7: QA, launch checklist, backlog | inline; independent verifier for high-risk units | checklist and backlog done (`docs/launch-checklist.md`); untested flows listed there | checklist commit |
| T11 | S11 | 50 MB design uploads | inline | done | upload commit |

## Log

- **L1 (2026-12-03, user request, verbatim):**

> # MISIÓN: Sublime Ecommerce — preparación integral para lanzamiento a producción
>
> ## Objetivo
>
> Preparar Sublime Ecommerce para salir en vivo en los próximos días.
>
> No se busca desarrollar una plataforma equivalente a Shopify en todas sus funcionalidades. El objetivo es que el ecommerce y su administrador permitan operar correctamente el negocio de punta a punta, con las funcionalidades imprescindibles para comenzar a vender, cobrar, gestionar clientes, administrar encargos, preparar pedidos y comunicarse con los compradores.
>
> Tenés autorización para auditar, planificar, implementar, corregir y probar el código del proyecto.
>
> **No tenés autorización para desplegar en producción, desactivar el mantenimiento, habilitar indexación pública ni realizar cambios irreversibles sobre datos reales sin aprobación explícita.**
>
> ## 1. Reglas de trabajo
>
> - Primero inspeccioná el estado real del repositorio, ramas, documentación, migraciones y funcionalidades existentes.
> - No asumas que una funcionalidad está pendiente sin comprobarlo.
> - No reescribas módulos que ya funcionan correctamente.
> - Conservá la identidad visual actual del ecommerce y el diseño moderno del Admin, tomando como referencia Shopify y Tiendanube.
> - Mantené compatibilidad con el modelo de datos existente.
> - No rompas catálogo, diseños, soportes, variantes, SKU, stock, reservas, carrito, checkout, pedidos ni Custom Lab.
> - No dupliques entidades ni implementaciones.
> - Usá migraciones incrementales y reversibles siempre que sea posible.
> - Mantené TypeScript estricto, validaciones, seguridad y buenas prácticas.
> - Trabajá por etapas y realizá commits separados y descriptivos.
> - Ejecutá pruebas unitarias, integración, lint, typecheck y build.
> - Probá los flujos reales mediante navegador cuando corresponda.
> - No inventes resultados de QA: documentá exactamente qué probaste.
>
> Antes de modificar código, elaborá un diagnóstico breve y un plan de ejecución. Después continuá con la implementación sin esperar aprobación para cada tarea, salvo que encuentres una decisión de negocio, una credencial, un costo o una operación irreversible que requiera intervención.
>
> ## 2. Administración de temáticas
>
> Actualmente se dispone de administración de categorías, pero necesitamos un panel equivalente para temáticas de diseños.
>
> Investigar el modelo existente de `design_themes` y sus relaciones con diseños y numeración automática.
>
> Implementar una sección en el Admin:
>
> `/admin/tematicas`
>
> Debe permitir:
>
> - Listar temáticas existentes.
> - Crear nuevas temáticas.
> - Editar sus nombres.
> - Ordenarlas manualmente.
> - Consultar cuántos diseños están asociados.
> - Consultar si están activas.
> - Archivar o desactivar temáticas cuando corresponda.
> - Eliminar únicamente cuando sea seguro y no existan dependencias que lo impidan.
> - Mostrar mensajes claros ante operaciones bloqueadas.
>
> La gestión debe integrarse con el formulario de diseños y los filtros del catálogo público.
>
> IMPORTANTE:
> - No romper la numeración automática de diseños.
> - No modificar la temática histórica asociada a la numeración de un diseño.
> - Cambiar la temática actual de un diseño no debe alterar su historial de numeración.
> - No reutilizar números previamente consumidos.
> - No eliminar registros históricos necesarios para la integridad del sistema.
>
> Revisar también la administración de categorías para asegurar que su experiencia sea consistente, sin duplicar funcionalidades.
>
> ## 3. Clientes
>
> Implementar una administración básica de clientes que permita:
>
> - Listar clientes registrados.
> - Buscar por nombre, email o datos disponibles.
> - Consultar ficha individual.
> - Visualizar datos de contacto y direcciones.
> - Consultar historial de pedidos.
> - Consultar historial de encargos de Custom Lab.
> - Visualizar cantidad de compras y monto histórico cuando los datos permitan calcularlo correctamente.
> - Agregar notas internas.
> - Acceder al detalle de sus pedidos y encargos.
>
> Resolver correctamente la relación entre una cuenta autenticada y los datos de contacto ingresados en un encargo.
>
> No fusionar clientes automáticamente por coincidencia de email sin una regla segura de identidad.
>
> ## 4. Pedidos: ciclo operativo completo
>
> Auditar el flujo actual de pedidos y completar lo imprescindible para operar.
>
> El administrador debe permitir:
>
> - Consultar y filtrar pedidos.
> - Ver datos del cliente y productos.
> - Consultar estado del pago.
> - Consultar método de entrega.
> - Preparar el pedido.
> - Marcarlo como listo para retiro.
> - Registrar despacho.
> - Registrar transportista y código de seguimiento.
> - Registrar entrega.
> - Cancelar pedidos según reglas de negocio.
> - Gestionar devoluciones o reembolsos cuando el proveedor de pagos lo permita.
> - Consultar historial de cambios.
>
> Las transiciones deben estar validadas. No permitir que un pedido se marque como pagado manualmente sin dejar registro y justificación.
>
> Evitar descuentos duplicados de stock, liberaciones incorrectas de reservas y operaciones duplicadas ante reintentos de webhooks.
>
> ## 5. Custom Lab: operación mínima completa
>
> Completar el módulo de encargos.
>
> El administrador debe permitir:
>
> - Listar y buscar encargos.
> - Filtrar por estado.
> - Paginar resultados.
> - Consultar claramente quién es el titular de la cuenta y quién figura como contacto del encargo.
> - Consultar archivos enviados.
> - Ver historial y actividad.
> - Preparar presupuestos.
> - Definir importe, seña, saldo, vigencia y plazo.
> - Enviar presupuesto al cliente.
> - Registrar aceptación o rechazo.
> - Registrar pagos de seña y saldo.
> - Gestionar producción.
> - Marcar como terminado y entregado.
>
> Implementar conversión de un encargo aceptado a pedido formal.
>
> La conversión debe conservar:
> - Cliente.
> - Datos de contacto.
> - Archivos.
> - Descripción.
> - Presupuesto aceptado.
> - Pagos registrados.
> - Historial del encargo.
>
> Evitar duplicar cobros o generar dos pedidos por una misma conversión.
>
> Mantener separado el flujo de encargos del catálogo tradicional cuando corresponda.
>
> ## 6. Sistema centralizado de emails
>
> Auditar si ya existe algún proveedor, servicio de correo, plantillas o configuración de SMTP.
>
> Implementar una arquitectura centralizada y reutilizable para enviar emails desde los eventos del sistema.
>
> No dispersar llamadas al proveedor de correo por todas las rutas y componentes.
>
> Crear:
> - Servicio de envío.
> - Plantillas reutilizables.
> - Configuración mediante variables de entorno.
> - Registro de envíos.
> - Manejo de errores.
> - Reintentos seguros.
> - Prevención de duplicados.
> - Identificación de emails fallidos.
> - Entorno de prueba que no envíe correos reales accidentalmente.
>
> Evaluar el proveedor más apropiado para el stack existente. Preferir un servicio transaccional confiable y sencillo de operar. No contratar servicios ni generar costos sin autorización.
>
> ### 6.1 Emails de cuenta
>
> Implementar y probar:
>
> - Bienvenida al registrarse.
> - Verificación de email, si corresponde al sistema de autenticación.
> - Solicitud de recuperación de contraseña.
> - Confirmación de cambio de contraseña.
>
> Los enlaces deben ser seguros, temporales y de un solo uso cuando corresponda.
>
> No exponer información sensible ni tokens en logs.
>
> ### 6.2 Emails de pedidos y pagos
>
> Implementar:
>
> - Confirmación de pedido.
> - Confirmación de pago aprobado.
> - Aviso de pago pendiente.
> - Aviso de pago rechazado, cuando sea útil.
> - Confirmación de cancelación.
> - Confirmación de devolución o reembolso.
>
> Los emails deben reflejar el estado real del pedido y del proveedor de pagos.
>
> No enviar confirmaciones de pago únicamente porque el usuario volvió desde la página de Mercado Pago. Usar la confirmación confiable del backend/webhook.
>
> ### 6.3 Emails de logística
>
> Implementar:
>
> - Pedido preparado, cuando corresponda.
> - Pedido despachado.
> - Transportista.
> - Código de seguimiento.
> - Enlace de seguimiento.
> - Pedido disponible para retirar.
> - Confirmación de entrega.
>
> El administrador debe poder registrar la información necesaria para disparar estas comunicaciones.
>
> No inventar URLs de tracking: utilizar enlaces oficiales configurados para cada transportista o guardar únicamente el código cuando no exista integración.
>
> ### 6.4 Emails de Custom Lab
>
> Implementar:
>
> - Recepción de solicitud.
> - Confirmación de presupuesto disponible.
> - Aceptación o rechazo del presupuesto.
> - Confirmación de seña.
> - Aviso de inicio de producción.
> - Aviso de saldo pendiente.
> - Aviso de finalización.
> - Aviso de entrega o retiro.
>
> Los enlaces privados a encargos deben respetar los mecanismos de token y autorización existentes.
>
> ### 6.5 Emails comerciales
>
> Preparar una funcionalidad mínima para:
>
> - Enviar ofertas y promociones.
> - Comunicar nuevos productos y diseños.
> - Gestionar consentimiento de marketing.
> - Permitir desuscripción.
> - Evitar enviar promociones a clientes que no dieron consentimiento.
>
> Separar por completo emails transaccionales de comunicaciones comerciales.
>
> No desarrollar todavía un sistema avanzado de campañas, segmentación ni automatización de marketing. Dejar una base preparada para evolucionar.
>
> ## 7. Logística mínima
>
> No necesitamos todavía una integración compleja con todos los transportistas de Argentina.
>
> Sí necesitamos que el Admin pueda:
>
> - Configurar métodos de entrega disponibles.
> - Diferenciar envío y retiro.
> - Registrar transportista.
> - Registrar código de seguimiento.
> - Registrar URL de seguimiento.
> - Cambiar estado logístico.
> - Comunicar novedades al cliente.
>
> Revisar cómo se calculan actualmente los envíos y asegurar que el checkout no prometa servicios que no estén configurados.
>
> ## 8. Configuración y operación
>
> Auditar la configuración existente y completar solamente lo necesario para lanzar:
>
> - Medios de pago.
> - Transferencias y sus instrucciones.
> - Métodos de entrega.
> - Configuración de emails.
> - Datos comerciales del negocio.
> - Usuarios administradores y permisos existentes.
> - Configuración de notificaciones.
>
> No desarrollar un sistema complejo de roles si no es necesario para el lanzamiento. Pero verificar que las operaciones administrativas estén protegidas y no sean accesibles públicamente.
>
> ## 9. Dashboard
>
> Asegurar que el inicio del Admin permita detectar rápidamente:
>
> - Pedidos nuevos.
> - Pedidos pendientes de pago.
> - Pedidos pendientes de preparación.
> - Encargos sin presupuestar.
> - Presupuestos pendientes de respuesta.
> - Encargos en producción.
> - Productos con stock bajo.
> - Problemas de envío o pagos.
>
> Mostrar métricas únicamente cuando los datos sean confiables. No mostrar números ficticios ni indicadores sin fuente real.
>
> ## 10. Preparación para lanzamiento
>
> Realizar una auditoría integral de producción y staging.
>
> Verificar:
>
> - Registro e inicio de sesión.
> - Recuperación de contraseña.
> - Catálogo público.
> - Categorías y temáticas.
> - Fichas de diseños y productos.
> - Variantes, precios y stock.
> - Carrito.
> - Checkout.
> - Mercado Pago en entorno y configuración adecuados.
> - Transferencias.
> - Reservas de stock.
> - Webhooks.
> - Pedidos.
> - Custom Lab.
> - Emails.
> - Envíos y retiros.
> - Responsive en móvil y escritorio.
> - Seguridad y permisos.
> - SEO y configuración de indexación.
>
> Comprobar que los emails de producción tengan remitente y dominio configurados correctamente, con SPF, DKIM y DMARC cuando corresponda.
>
> Preparar una checklist de lanzamiento con:
> - Configuración obligatoria.
> - Credenciales pendientes.
> - DNS y dominio.
> - Proveedor de pagos.
> - Proveedor de emails.
> - Envíos.
> - Pruebas de compra.
> - Pruebas de notificaciones.
> - Mantenimiento.
> - Indexación.
>
> No desactivar mantenimiento ni habilitar indexación pública automáticamente.
>
> ## 11. Qué queda fuera del alcance inmediato
>
> No invertir tiempo en:
>
> - CRM avanzado.
> - Programas de fidelización.
> - Cupones complejos y reglas promocionales avanzadas.
> - Segmentación avanzada de clientes.
> - Reportes analíticos sofisticados.
> - Automatizaciones de marketing complejas.
> - Integraciones con múltiples transportistas.
> - Rediseños innecesarios del Admin.
> - Funcionalidades que no sean necesarias para vender y operar.
>
> Registrar estas oportunidades en un backlog posterior.
>
> ## 12. Forma de ejecución y entregables
>
> Trabajar en etapas:
>
> 1. Auditoría y diagnóstico.
> 2. Temáticas y administración de clientes.
> 3. Pedidos y Custom Lab.
> 4. Sistema de emails.
> 5. Logística y configuración.
> 6. Dashboard y controles operativos.
> 7. QA integral y preparación de lanzamiento.
>
> Al finalizar cada etapa:
> - Informar qué se implementó.
> - Enumerar archivos y migraciones modificados.
> - Indicar commits.
> - Reportar pruebas ejecutadas y resultados.
> - Documentar decisiones y pendientes.
>
> No detener el trabajo para solicitar confirmación de tareas técnicas rutinarias. Resolver con criterio conservador y documentar.
>
> Si una tarea requiere credenciales, configuración externa, contratación, definición comercial o decisión irreversible, dejarla identificada como bloqueo y continuar con las demás tareas.
>
> ### Criterio final de aceptación
>
> El trabajo estará listo cuando una persona pueda:
>
> 1. Registrarse y recuperar su contraseña.
> 2. Navegar el catálogo de diseños y productos.
> 3. Comprar y recibir confirmaciones confiables.
> 4. Pagar mediante los medios habilitados.
> 5. Recibir novedades sobre su pedido.
> 6. Consultar o recibir seguimiento de su envío.
> 7. Enviar un encargo personalizado.
> 8. Recibir y aceptar un presupuesto.
> 9. Pagar seña y saldo según el circuito habilitado.
> 10. Recibir novedades de producción y entrega.
> 11. Y cuando Facu pueda administrar todas esas operaciones desde un único panel.
>
> **Prioridad absoluta: funcionalidad, estabilidad, seguridad y lanzamiento. No perfeccionismo ni funcionalidades secundarias.**

- **L2 (2026-12-03):** baseline at `c30aa27`: `npm test` 882/882, lint, tsc OK (after `npm ci`; node_modules was missing). `next build` with `.env.local` fails (old external database without recent tables); with `DATABASE_URL=` it passes. Local QA needs a disposable PostgreSQL (Docker daemon was not running).
- **L3 (T2, `0ef69c9`):** themes admin. Decisions: rename updates the slug (counter is keyed by id); archive hides from store and new designs; delete only without designs and without numbering history. Categories admin left as is (already complete; UI consistency goes to backlog). Checks: 888/888, lint, tsc, build without DB. Risk: item 1 (additive migration 0029), item 3 (shared theme queries); independent verification pending at feature end.
- **L4:** T3 and T4 run as two parallel writers (disjoint surfaces; context backstop). Migrations reserved: 0030 customers, 0031 payments.
- **L5 (T3 `6f86e84`, T4 `5b97895`):** combined tree: `npm test` 928/928, lint, tsc, build without DB OK. T3 risk items 1, 2. T4 risk items 1, 3, 4. Pending: independent verification, browser QA, real-PostgreSQL concurrency. After a deploy the cron re-checks processed payments of the last 30 days without a confirming Mercado Pago event (anomalies expected for manually confirmed orders also charged). Minor: dead "confirm" copy left in `order-actions.tsx`.
- **L6 (independent verification at `7ecb27c`):** PASS for S1, S2 and S3 payment integrity, no blockers; 928/928, lint, tsc. Not verified: real-PostgreSQL concurrency, browser, live Mercado Pago return. Open advisories: A1 rename + delete designs + recreate old theme label can repeat visible names; A2 typing an archived theme a design already has errors instead of reusing it; A3 automatic-name warning ignores archived labels; A4 renaming breaks shared filter URLs; A5 `?pago=confirming` notice can persist on a paid order (assigned to T5); A6 CRLF in resolution note length (assigned to T5); A7 refund of a surplus charge raises a second anomaly; A8 anomalies not yet on the dashboard (T9); A9 an "ignored" payment row does not rotate in the retry queue.
- **L7:** T5 and T6 (without request-to-order conversion, which touches orders and follows after) run as parallel writers; migrations 0032 orders, 0033 requests.
- **L8 (T5 `2b56218`, T6 `9e7b8ba`):** combined tree: `npm test` 981/981, lint, tsc, build without DB OK. Pending owner decisions are listed in docs/admin-orders-rules.md (sections 8-11) and docs/admin-requests-operations.md (production requires the deposit; delivery allowed with balance; no void of a mistyped request payment; refunds manual). Follow-ups: request-to-order conversion (unique link, non-catalog lines, no auto-expiry, partial payments, no double charge, delivery data); audited void of a request payment; finished requests labelled "En producción" in profile cards and Mi cuenta; profile timeline must read `order_events.kind`; "total pagado" ignores refunds; order badge says "Pago confirmado" while preparing; "te escribimos" copy in checkout; email hook points in the writer reports (`order_events.kind/to_status`, `notification_outbox` request.* rows; pending stale rows must not be emailed).
- **L9 (verification of T5/T6):** S4 PASS; S3 failed on two blockers (refund ceiling counting one payment twice; profile timeline showing steps as statuses). Fixed in `0fe8386` (RED observed for three regression tests; 984/984, lint, tsc, build), one recheck: both PASS. Advisories open: finished requests read "En producción" in Mi cuenta and profile cards; pre-0033 requests migrate with paid 0; replaying a request payment with only a changed note drops the note; "Sin enviar"/"Para retirar" filters include preparing/ready orders.
- **L10:** next parallel writers: T6b request-to-order conversion (migration 0034) and T7 email system and account flows (migration 0035).
- **L11 (conversion `7354d09`, T7 `84f24f7`):** combined tree: `npm test` 1049/1049, lint, tsc, build without DB OK. Conversion decisions pending: docs/admin-requests-operations.md (converted order with balance cannot ship; shipping is part of the quote; no undo). Email pending: provider (Resend recommended), sending domain with SPF/DKIM/DMARC, RESEND_API_KEY, EMAIL_FROM, EMAIL_ALLOWLIST (staging), SUBLIME_EMAIL_IN_PRODUCTION; docs/emails.md. Migrations 0034 and 0035 apply together; 0035 starts the email cutoff. Not emailed: anomaly-only refunds/chargebacks, expired reservations. Revoked sessions linger up to 5 minutes. Follow-ups: dashboard shows failed/expired emails; "te escribimos" copy in checkout.
- **L12:** next: one independent verifier for conversion and email; then T8 and T9.
- **L13 (verification of conversion and email):** conversion PASS; email FAIL on one blocker (one address could lock any account out of sign-in), fixed in `e2035cf` (RED/GREEN, 1050/1050, lint, tsc, build), recheck PASS. Advisories open: email queue is strictly FIFO, a large announcement delays transactional mail; provider idempotency keys use per-database ids (do not share one provider account between staging and production without a prefix); older reset links stay valid until expiry; converted shipped order's request can still be marked finished and queue a pickup email; 4+ addresses can still exhaust the per-email sign-in limit (designed).
- **L14:** next parallel writers: T8 logistics and settings (migration 0036) and T9 dashboard and operational controls.
- **L15 (2026-12-03):** the user stopped the T8 writer: "me parece que lo basico para vender ya esta". `e2035cf` and `6d186dd` pushed to QA at the user's request; Resend enabled on staging only, with an allowlist.
- **L16 (2026-12-03, browser QA on staging at `6d186dd`):** SUB-1015 (pickup, transfer) and ENC-5004 full cycles; 13 emails sent, `request.quoted` skipped as outdated. Findings: stale "no automatic notices" copy; transfer data promised but not configurable; 15-minute hold. Not tested: Mercado Pago, carrier shipping, private-link acceptance, conversion, password reset, mobile.
- **L17 (user, "avanza con eso", on the proposal to fix both texts and finish only transfer data and reservation time, inline):** added the payments form in `/admin/ajustes`, removed the footer link to the missing withdrawal page, fixed the quote notice copy, wrote `docs/launch-settings.md`. The tested T8 server work already wired to these is committed with it; carriers, business data and delivery switch have no screen; withdrawal has no public page. T9 stays uncommitted. Combined tree: 1090/1090, lint, tsc, build without DB. No RED for the form, action and copy (no UI test harness); parsing is covered by `tests/settings-logistics.test.mjs`. RDD off (clone). Risk: item 1 (migration 0036), item 2 (order and upload rate limits); no independent verifier (user asked to stop subagents). Default hold times (48 h offline) are assumptions.
- **L18 (2026-12-03, user: "si, subilo a QA y probalo"):** `51e4f0b` pushed to `feat/vps-self-hosting`; staging deploy ok, migration 0036 applied. Browser QA: payments form (empty transfer rejected, save persists), checkout offers only enabled methods with per-method hold text, SUB-1016 (cash, 24 h hold, payment confirmed, paid cancel with restock, cancel email sent), SUB-1017 (cash, 48 h hold, order-received email sent, cancelled while pending), ready-for-pickup dialog copy fixed, footer without the withdrawal link. Order-received and payment emails of SUB-1016 were skipped as outdated (state changed within the minute; by design). Cash restored to disabled, 48 h. Not tested: transfer with account data (the owner has to type it), quote-published notice, Mercado Pago, email content in the inbox.
- **L19 (2026-12-03, user: "los emails se ven bien y ya cargue lo de transferencia"):** owner confirmed the logo and layout in the inbox (SUB-1016 cancel email). SUB-1018 (transfer, pickup): order page shows the loaded account data and a 48 h hold; order-received email sent. Left pending; the hold expires on its own. Finding: the page asks to send the receipt but no contact channel is configured on staging.
- **L20 (2026-12-03, user, verbatim):** "hace todo, y fijate de pasar a produccion tambien lo que falte" (on withdrawal button, new dashboard and launch checklist).
- **L21 (2026-12-03, user, verbatim):** "algo que facu me viene diciendo hace dias y no se si te mencione, subir el rango de peso de los diseños, hoy es hasta 15mb y el a veces tiene diseños mas pesados, si se puede subir a 50 mejor". Assumption: admin design uploads only; the public Custom Lab, mockup photos and the 8000 px / 40 MP limits stay.
- **L22:** built withdrawal page, admin list and dashboard card; T9 follow-ups; 50 MB designs with a 16 MB ceiling for everyone else in the proxy (by declared length). RED observed for the card/menu and the size limit. 1092/1092, lint, build without DB, tsc. Risk: item 2 (public form, body limit), item 5 (production deploy); no independent verifier (user asked to stop subagents).
- **L23 (2026-12-03):** `b4022b7` on staging. Browser QA: withdrawal ARR-1001 submitted, counted on the admin home, handled with a note; a 31.5 MB PNG passed the design file check (not saved). Production inspected read-only before deploying: still `7c33b40`, but the store is OPEN (store_status closed=false since 2026-11-11, overriding SUBLIME_MAINTENANCE=1), not indexed, 1 active product, 1 paid order, no shipping rules and no pickup settings. With the new code no delivery method would be offered. Production NOT deployed; owner decision pending. Earlier statements that production was in maintenance were wrong.
- **L24 (2026-12-03, user: "si, vamos con la A, cerrala vos y desplegá"):** backup `20261204-0106` (production dump readable); store closed from the production admin (store_status closed=true); `b4022b7` fast-forwarded to `main` and deployed by hand; migrations 0029-0036 applied. Verified: public pages show maintenance, `/arrepentimiento` open, robots disallow all, 0 container errors in the first minutes, order 1001 unchanged, no anomalies, email mode held, admin home, payment settings (no transfer) and the 50 MB design form load. Not done: store reopening, indexing, production emails, production data.
- **L25 (2026-12-03, owner loaded a production Resend key from their own terminal, pasted the output):** key checked without reading it (one line, differs from staging). Fixed provider idempotency keys per environment (`08357c2`; RED/GREEN; 1093/1093, lint, build, tsc), verified on staging with a password reset email, fast-forwarded `main`, added the non-secret email settings to `production.env`, deployed. Production password reset to the owner: sent; scheduled run reports `email.mode=resend`; store still closed; 0 container errors. Observed: `tests/email-dispatch.test.mjs` fails intermittently, also on the code before this change (a different test each time). Receiving MX for the reply address still unpublished at 22:19.
