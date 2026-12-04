# Catalog redesign: individual products and designs, shared categories and subcategories

Branch: feat/launch-readiness. Delivery: QA first (feat/vps-self-hosting); production only on explicit say-so. Tests: `npm test`, `npm.cmd run lint`, `npm.cmd run build`.
Status: specified, not started. Open question: where a design's price comes from (L2).

## Specs

- S1. "Productos (pueden ser productos individuales, como también diseños. producto individual va a tener su foto subida por el admin, diseño va a tener la posibilidad de ser remera, taza, sticker, o el soporte que seleccione el admin, no hace falta cargar un producto base para un diseño, solo seleccionar el soporte que va a tener como posibilidad el cliente)"
- S2. "categoría -> va a mostrar todos los productos puede ser productos individuales o diseños, la misma categoría puede usarse en un diseño o producto individual, y temáticas reutilicemos o renombremos como subcategoria". Example: "categoría boca muestra todo; subcategoria puede ser \"paredes\" \"escudos boca\"".
- S3. "en la tienda pueden filtrar por categoría, subcategoria y producto"; "producto puede ser sticker, remeras, diseños, packs".

- S4. Design price: "el mismo precio por soporte para todos los diseños".
- S5. Custom Lab: "que pueda elegir un diseño atras y uno adelante si quieren, que sea como dos etapas elije diseño del frente, y si quiere diseño atras que tambien pueda".
- S6. "aumentemos los megapixeles, tanto en personalizados como en diseño, facu maneja diseños de 200 a 500 megapixeles".

## Tasks

- T1 (S6) larger input images. Route: inline. Status: implemented (RED then GREEN, tests/large-images.test.mjs); full checks running. Risk: item 2 (raised pixel limit on a public upload); independent verifier pending before production.
- T2 (S5) front and back on Custom Lab T-shirts. Route: inline. Status: implemented (tests/lab-tshirt.test.mjs 12/12 with T1); full checks running; not yet seen in a browser.
- T3 (S1, S4) designs sell on supports configured once (price, sizes, colors), no base product. Route: inline. Status: done (tests/supports.test.mjs; npm test 1106/1106, lint, build); not yet seen in a browser. Risk: item 6 (admin form not covered by tests).
- T4 (S2) shared categories and subcategories for products and designs. Route: inline. Status: done (migration 0037, tests/catalog-redesign.test.mjs; npm test 1115/1115, lint, build); not seen in a browser. Risk: item 1 (migration) and item 3 (store filter URLs: ?tema= replaced by ?subcategoria=).
- T5 (S3) store filters by category, subcategory and product type. Route: inline. Status: done with T4; designs also match the product types of their supports (musculosa counts as remera); not seen in a browser.

## Log

L1 (2026-12-04, verbatim): "lo hable con el dueño, queremos esto"

```
Productos (pueden ser productos individuales, como también diseños. producto individual va a tener su foto subida por el admin,
	diseño va a tener la posibilidad de ser remera, taza, sticker, o el soporte que seleccione el admin, no hace falta cargar un producto base para un diseño, solo seleccionar el soporte que va a tener como posibilidad el cliente)

ejemplo de productos que se pueden cargar
	-sticker escudo boca
	-remera paredes
	-taza sol
	-diseño oasis
	-diseño paredes
		-remera
		-taza
		-sticker

categoría -> va a mostrar todos los productos puede ser productos individuales o diseños, la misma categoría puede usarse en un diseño o producto individual, y temáticas reutilicemos o renombremos como subcategoria, dejo ejemplo

categoría boca muestra todo
subcategoria puede ser "paredes" "escudos boca"  
	-sticker escudo boca
	-paredes
	-diseño paredes
	
en la tienda pueden filtrar por categoría, subcategoria y producto
producto puede ser
sticker
remeras
diseños
packs
```

L3 (2026-12-04, verbatim): "el mismo precio por soporte para todos los diseños / en personalizados, una modificacion / que pueda elegir un diseño atras y uno adelante si quieren, que sea como dos etapas / elije diseño del frente, y si quiere diseño atras que tambien pueda / y tema tamaño de archivo funciono los megas, pero aumentemos los megapixeles, tanto en personalizados como en diseño, facu maneja diseños de 200 a 500 megapixeles"

L4 (2026-12-04): T1 measured locally. Streaming re-encode and preview peak about 330 MB at 202 MP and 500 MB at 502 MP; stats and trim on the full image peak 1 GB and 2.2 GB, so they now run on a preview or a 40 MP working copy, and heavy jobs run one at a time. Limits: 600 MP, 40000 px per side; PSD keeps its 512 MB decode cap; Custom Lab files stay at 15 MB. Server memory not yet measured: check on staging.

L2 (2026-12-04): exploration. Today a support sells through a base product (`mockup_bases`) that holds price, sizes, colors (variant options) and stock; order lines, quote and payments depend on those variants. Removing the owner's base-product step needs a decision on where price, sizes and colors are configured. Proposal: configure them once per support in the supports screen, kept internally as a hidden product so orders and payments do not change. Assumption to confirm: subcategories are global labels (the current design themes), many per item, not owned by one category.

L5 (2026-12-04): T1+T2 committed (db8a311), T3 committed (5ae2179); both local, not pushed. Next: T4 and T5. Open question for T5: whether the "Remeras" product filter lists only individual T-shirts or also designs offered on a T-shirt. Assumption for T5: "tazas" is also a product type (the owner's example "taza sol"). Existing fixed product themes are not copied into subcategories (every product defaults to "grafico"). Pending before production: independent verifier (T1 limits, T4 migration), browser check on QA, server memory with a large file.

L6 (2026-12-04, verbatim): "si, aparecen las dos cosas, y subilo a QA"; later "segui con las categorías, subcategorías y los filtros de la tienda". T4+T5 implemented: product type and subcategory links in migration 0037; products.theme kept and no longer shown; "Temática" renamed to "Subcategoría" in the interface (routes /admin/tematicas and the designs URL parameter unchanged); API and CSV contracts unchanged.

L7 (2026-12-04, verbatim): "subilo a qa y a produccion, lo pruebo ahora con el dueño". Staging and production deployed at 052b7b3; migration 0037 applied; local backup 20261204-0438 taken first (Drive copy still uploading at deploy time). QA smoke: product filter, supports screen, product form, front/back editor, a 200 MP upload (no restart, no OOM). Production smoke: public pages 200, no log errors, store left open. Independent verifier not run.
