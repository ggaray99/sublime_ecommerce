# Checklist de lanzamiento

Para repasar antes de abrir la tienda. Actualizado el 2026-12-03.

**Estado al 2026-12-03: producción corre el código nuevo (`08357c2`) y la tienda está cerrada.** Se cierra y se abre con el botón de Admin → Ajustes, que tiene prioridad sobre `SUBLIME_MAINTENANCE`. Para reabrir hay que tener cargados, como mínimo, los medios de pago, el contacto y el punto de retiro o las reglas de envío.

Desplegar no cambia el mantenimiento, la indexación ni el envío de emails.

## 1. Configuración obligatoria (Admin de producción)

- [ ] Medios de pago (Ajustes): cuenta bancaria **del negocio**, tiempos de reserva y medios activos.
- [ ] Contacto (Ajustes): WhatsApp o email. Sin esto, quien transfiere no sabe a dónde mandar el comprobante.
- [ ] Punto de retiro (Envíos): dirección y horario reales. Sin dirección, el retiro no se ofrece.
- [ ] Reglas de envío con costos y plazos reales; borrar las reglas "demo".
- [ ] Catálogo, precios, stock, fotos y diseños reales.
- [ ] Páginas informativas sin textos "Pendiente" o "A definir".
- [ ] Administradores: dar acceso a cada persona y revisar quién es `owner`.

## 2. Legal

- [ ] Validar el texto de `/arrepentimiento`, políticas, cambios y devoluciones.
- [ ] Datos del vendedor (razón social, CUIT, domicilio). **Todavía no hay pantalla para cargarlos.**
- [ ] Definir quién revisa los arrepentimientos (el inicio del Admin muestra los pendientes). El formulario no envía email.

## 3. Credenciales pendientes

- [x] `production.env`: API key de Resend propia, `EMAIL_PROVIDER=resend`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SUBLIME_EMAIL_IN_PRODUCTION=enabled` (2026-12-03). **Los emails de producción ya salen de verdad.**
- [ ] Mercado Pago con la cuenta del negocio, conectado desde Integraciones en producción.
- [ ] Cuentas de clientes habilitadas en producción (registro, verificación y recuperación).

## 4. DNS y dominio

- [x] Dominio de envío en Resend: DKIM y CNAME de envío verificados.
- [ ] Recepción de respuestas: registro MX publicado y una casilla que alguien lea.
- [ ] DMARC: agregar `rua=` para recibir informes y, más adelante, endurecer `p=none`.

## 5. Pruebas de compra en producción (con la tienda todavía cerrada, en vista previa)

- [ ] Mercado Pago con un monto chico: aprobado, rechazado y devolución.
- [ ] Transferencia: datos correctos en la página y en el email; confirmar el pago a mano.
- [ ] Retiro y envío a domicilio con transportista y seguimiento.
- [ ] Cancelación con reposición de stock y registro de reembolso.
- [ ] Encargo: envío, presupuesto, aceptación desde el enlace privado, seña, producción, saldo y entrega.
- [ ] Conversión de un encargo aceptado en pedido.

## 6. Pruebas de notificaciones

- [ ] Registro, verificación y recuperación de contraseña.
- [ ] Un email de cada etapa de pedido y de encargo en una bandeja real; revisar que no caigan en spam.
- [ ] Admin → Emails sin fallidos ni vencidos.

## 7. Operación

- [ ] Backup reciente y restauración probada (`deploy/README.md`).
- [ ] Revisar el inicio del Admin a diario: pagos con problemas, arrepentimientos, envíos demorados.

## 8. Apertura (decisión explícita)

- [ ] Abrir la tienda con el botón de Admin → Ajustes.
- [ ] Indexación: `SITE_INDEXABLE=true` y **reconstruir** (`deploy/README.md`, "Lanzamiento en buscadores").
- [ ] Search Console y sitemap.

## Qué falta probar

Mercado Pago sobre el código actual, envío con transportista, aceptación por el enlace privado, conversión de encargo a pedido, recuperación de contraseña, vista móvil y subida de un diseño pesado.

## Backlog (después del lanzamiento)

- Pantallas de transportistas, datos fiscales e interruptor de envío a domicilio.
- Aviso por email de los arrepentimientos.
- Anular un pago de encargo cargado por error.
- Reembolsos desde el Admin contra Mercado Pago.
- CRM, fidelización, cupones complejos, segmentación, reportes de ventas, automatizaciones y más transportistas.
