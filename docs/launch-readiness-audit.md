# Preparación para el lanzamiento: diagnóstico y plan

Fecha: 2026-12-03. Base: `c30aa27` (código igual a `7c33b40`, publicado en QA y producción).

Método: lectura de código. No se ejecutó la aplicación ni se consultó ningún servidor en esta auditoría. Salvo donde se indica, los hallazgos no fueron reproducidos.

## Diagnóstico

La base de venta está construida: catálogo, stock y reservas, checkout idempotente, pedidos, Mercado Pago con firma verificada, encargos con presupuestos, y un Admin protegido (no se encontraron operaciones administrativas sin autenticación). Faltan principalmente la comunicación con el cliente, partes del ciclo operativo y algunos controles.

### Bloqueantes para vender

| # | Hallazgo |
|---|---|
| 1 | No existe envío de emails. La interfaz promete enviar el presupuesto y avisos que nadie envía. |
| 2 | No hay recuperación de contraseña ni verificación de email. |
| 3 | Pago confirmado que puede perderse: el pago se guarda como `processed` antes de confirmar el pedido; si la confirmación falla, el proceso de reintento ya no lo toma (verificado en `src/server/payments/webhook.ts`). |
| 4 | Doble cobro o importe incorrecto quedan solo en el log del servidor; el Admin no los muestra. Los reembolsos y contracargos se ignoran. |
| 5 | No se puede cancelar ni reembolsar un pedido pagado o enviado. |
| 6 | Transferencias: no hay datos bancarios configurables y la reserva dura 15 minutos. |
| 7 | Textos legales, botón de arrepentimiento, datos fiscales y reglas reales de envío y retiro. |

### Importantes

- Pagar dos veces es posible desde la página de retorno de Mercado Pago.
- Un pedido se puede marcar como pagado sin justificación.
- El login, el registro, el checkout y la carga de archivos no tienen límite de intentos.
- El historial de un encargo muestra al cliente el email del administrador.
- Un cliente puede aceptar un presupuesto que cambió mientras lo miraba; los importes anteriores no se guardan.
- Encargos: sin búsqueda ni paginación (tope de 200), sin registro de seña y saldo, sin conversión a pedido, sin copiar el enlace privado.
- Una nota larga al confirmar un pago tardío puede fallar.

### Por área

| Área | Existe | Falta |
|---|---|---|
| Temáticas | Se crean desde el formulario de diseños | Panel completo, orden, archivo |
| Clientes | Lista, búsqueda, ficha, pedidos y encargos | Notas internas, detalle de encargos, enlaces correctos |
| Pedidos | Filtros, detalle, despacho con seguimiento, entrega | Preparación, listo para retirar, editar seguimiento, cancelación y reembolso |
| Envíos | Reglas por zona y un punto de retiro | Retiro sin dirección habilitado por defecto; transportistas configurables |
| Dashboard | Pendientes de pago, sin enviar, sin presupuestar, stock | Presupuestos pendientes, producción, problemas de pago, envíos y notificaciones |
| Marketing | Nada | Consentimiento y desuscripción |

## Plan

1. Temáticas.
2. Clientes.
3. Integridad de pagos, ciclo de pedidos y Custom Lab.
4. Emails y flujos de cuenta.
5. Logística y configuración.
6. Dashboard.
7. QA integral y checklist de lanzamiento.

Cada etapa termina con pruebas, commits y un informe. El seguimiento está en `odd/tasks/launch-readiness.md`.

## Decisiones y datos que dependen del negocio

No frenan el desarrollo; sí el lanzamiento.

| Tema | Criterio provisorio |
|---|---|
| Proveedor de email y dominio remitente | Se desarrolla con un envío simulado y un adaptador intercambiable. No se contrata nada. |
| Datos para transferencias y duración de la reserva | Configurables desde el Admin. |
| Reembolsos | Se registran en el Admin; devolver el dinero por Mercado Pago se hace en su panel hasta decidir otra cosa. |
| Textos legales, razón social, CUIT | Campos configurables; el contenido lo aporta el negocio. |
| Transportistas, zonas, costos y punto de retiro | Configuración; no se inventan valores. |
