"use client";

import { useActionState, useId, useState } from "react";
import { orderAction } from "@/app/admin/pedidos/actions";
import { orderActionsFor, type OrderActionOption, type OrderIntent } from "@/components/admin/orders/detail-helpers";
import styles from "@/components/admin/orders/detail.module.css";
import { SavedMessage, useSaveToast } from "@/components/admin/products/product-form-parts";
import { Button, Dialog, Input, Textarea, type ButtonVariant } from "@/components/admin/ui";
import type { AdminFormState } from "@/server/admin/guard";
import { CANCEL_REASON_MAX, CARRIER_MAX, TRACKING_CODE_MAX, TRACKING_URL_MAX } from "@/server/orders/lifecycle-fields";
import type { Order, OrderStatus, Tracking } from "@/server/orders/repository";
import { trackingUrlFor, type Carrier } from "@/server/shipping/carriers";

/** The action's result, tagged with the intent that produced it so only its dialog shows the errors. */
type ActionState = AdminFormState & { intent?: string };

const NO_RESULT: ActionState = {};

type Props = {
  orderId: string;
  /** "SUB-n", for the dialog questions. */
  code: string;
  status: OrderStatus;
  /** `shipping` orders go out with tracking before being delivered; pickups are delivered directly. */
  shipping: boolean;
  /** Steps and cancellation marks that decide which actions remain. */
  progress: Pick<Order, "preparingAt" | "readyAt" | "cancelledFrom" | "restockedAt" | "customRequestId">;
  /** Current tracking, to correct it. */
  tracking: Tracking | null;
  /** Configured carriers, suggested at dispatch; any other name can be typed. */
  carriers?: Carrier[];
};

/**
 * Actions of one order. Each available action opens its own Dialog that explains
 * what happens and holds its fields; every dialog submits `orderAction` (orderId,
 * intent, note, carrier, trackingCode, trackingUrl, restock, goodsReturned).
 * Results: a toast plus the text beside the actions; errors stay inside the dialog.
 */
export function OrderActions({ orderId, code, status, shipping, progress, tracking, carriers = [] }: Props) {
  const [state, dispatch, pending] = useActionState<ActionState, FormData>(
    async (previous, form) => ({ ...(await orderAction(previous, form)), intent: String(form.get("intent") ?? "") }),
    NO_RESULT,
  );
  const [openIntent, setOpenIntent] = useState<OrderIntent | null>(null);
  // The result present when the dialog opened: older results never show in it.
  const [baseline, setBaseline] = useState<ActionState>(NO_RESULT);
  useSaveToast(state);

  const fresh = state !== baseline;
  const actions = orderActionsFor(status, shipping ? "shipping" : "pickup", progress);

  function show(intent: OrderIntent) {
    setBaseline(state);
    setOpenIntent(intent);
  }

  return (
    <div className={styles.actionsBody}>
      {actions.length ? (
        <div className={styles.actionButtons}>
          {actions.map((action, index) => (
            <ActionDialog
              key={action.intent}
              action={action}
              orderId={orderId}
              code={code}
              status={status}
              shipping={shipping}
              fromRequest={Boolean(progress.customRequestId)}
              left={status === "shipped" || progress.cancelledFrom === "shipped"}
              tracking={tracking}
              carriers={carriers}
              primary={index === 0 && !isCancel(action.intent)}
              // A successful action closes its dialog; the page reloads with the new status.
              open={openIntent === action.intent && !(fresh && state.ok)}
              onShow={() => show(action.intent)}
              onClose={() => setOpenIntent(null)}
              result={fresh && state.intent === action.intent ? state : NO_RESULT}
              pending={pending}
              dispatch={dispatch}
            />
          ))}
        </div>
      ) : (
        <p className={styles.muted}>No hay acciones para este estado.</p>
      )}
      <SavedMessage state={state} />
    </div>
  );
}

type DialogCopy = { title: string; description: string; confirm: string; variant: ButtonVariant };

const isCancel = (intent: OrderIntent) => intent === "cancel" || intent === "cancel_paid";
const NO_MONEY = "No se devuelve dinero automáticamente: la devolución se hace por fuera y se registra en el pedido.";

function copyFor(intent: OrderIntent, code: string, status: OrderStatus, shipping: boolean, fromRequest: boolean): DialogCopy {
  // An order from a request holds no stock; cancelling it also closes the request.
  if (fromRequest && isCancel(intent)) {
    return {
      title: `¿Cancelar ${code}?`,
      description: `Se cancelan el pedido y su encargo. No hay stock reservado ni para reponer. No se puede deshacer. ${NO_MONEY}`,
      confirm: "Cancelar pedido",
      variant: "critical",
    };
  }
  switch (intent) {
    case "prepare":
      return {
        title: `¿Marcar ${code} en preparación?`,
        description: "Queda registrado en el historial y el cliente lo ve en su pedido.",
        confirm: "Marcar en preparación",
        variant: "primary",
      };
    case "ready":
      return {
        title: `¿Marcar ${code} listo para retirar?`,
        description: "El cliente ve en su pedido que puede pasar a buscarlo. El aviso por email sale solo si el envío de emails está configurado (ver Emails).",
        confirm: "Marcar listo para retirar",
        variant: "primary",
      };
    case "tracking":
      return {
        title: `Corregir el seguimiento de ${code}`,
        description: "El cliente ve los datos nuevos; los anteriores quedan en el historial.",
        confirm: "Guardar seguimiento",
        variant: "primary",
      };
    case "cancel_paid":
      return {
        title: `¿Cancelar ${code}?`,
        description: `El pedido ya está pagado${status === "shipped" ? " y despachado" : ""}. No se puede deshacer. ${NO_MONEY}`,
        confirm: "Cancelar pedido",
        variant: "critical",
      };
    case "restock":
      return {
        title: `¿Reponer el stock de ${code}?`,
        description: "Las unidades vendidas vuelven al stock disponible. Se hace una sola vez, por todo el pedido.",
        confirm: "Reponer stock",
        variant: "primary",
      };
    case "cancel":
      return {
        title: `¿Cancelar ${code}?`,
        description: `Se libera el stock reservado y el pedido queda cancelado. No se puede deshacer.${
          status === "needs_review" ? ` El cliente ya pagó. ${NO_MONEY}` : ""
        }`,
        confirm: "Cancelar pedido",
        variant: "critical",
      };
    case "ship":
      return {
        title: `Marcar ${code} como enviado`,
        description: "El pedido pasa a Enviado con estos datos de seguimiento, que el cliente ve en su pedido.",
        confirm: "Marcar enviado",
        variant: "primary",
      };
    case "fulfill":
      return {
        title: `¿Marcar ${code} como entregado?`,
        description: shipping ? "Confirmá que el envío llegó al cliente." : "Confirmá que el cliente retiró el pedido en el taller.",
        confirm: "Marcar entregado",
        variant: "primary",
      };
  }
}

type ActionDialogProps = {
  action: OrderActionOption;
  orderId: string;
  code: string;
  status: OrderStatus;
  shipping: boolean;
  /** Converted from a custom request: no stock choices. */
  fromRequest: boolean;
  /** The goods already left the workshop. */
  left: boolean;
  tracking: Tracking | null;
  carriers: Carrier[];
  primary: boolean;
  open: boolean;
  onShow: () => void;
  onClose: () => void;
  result: ActionState;
  pending: boolean;
  dispatch: (form: FormData) => void;
};

function ActionDialog({ action, orderId, code, status, shipping, fromRequest, left, tracking, carriers, primary, open, onShow, onClose, result, pending, dispatch }: ActionDialogProps) {
  const formId = useId();
  const copy = copyFor(action.intent, code, status, shipping, fromRequest);
  // Controlled, so a failed submit keeps what was typed (React resets uncontrolled form fields).
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingCode, setTrackingCode] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [restock, setRestock] = useState("");
  const [goodsReturned, setGoodsReturned] = useState(false);
  const fields = result.fields ?? {};
  const cancel = isCancel(action.intent);
  const withTracking = action.intent === "ship" || action.intent === "tracking";
  const askReturned = left && (action.intent === "restock" || (action.intent === "cancel_paid" && restock === "restock"));

  function openDialog() {
    // A correction starts from what is saved now.
    if (action.intent === "tracking") {
      setCarrier(tracking?.carrier ?? "");
      setTrackingCode(tracking?.code ?? "");
      // A link made from the carrier's template is rebuilt on save, so a corrected code never keeps the old link.
      const automatic = tracking && tracking.url === trackingUrlFor(carriers, tracking.carrier, tracking.code);
      setTrackingUrl(automatic ? "" : (tracking?.url ?? ""));
      setNote("");
    }
    // The stock choice is made again each time.
    setRestock("");
    setGoodsReturned(false);
    onShow();
  }

  return (
    <>
      <Button variant={cancel ? "critical" : primary ? "primary" : "secondary"} onClick={openDialog} fullWidth>
        {action.label}
      </Button>
      <Dialog
        open={open}
        onClose={onClose}
        size={withTracking ? "md" : "sm"}
        title={copy.title}
        description={copy.description}
        dismissible={!pending}
        actions={
          <>
            <Button variant="secondary" onClick={onClose} disabled={pending}>
              Volver
            </Button>
            <Button type="submit" form={formId} variant={copy.variant} loading={pending}>
              {copy.confirm}
            </Button>
          </>
        }
      >
        <form id={formId} action={dispatch} className={styles.dialogForm}>
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="intent" value={action.intent} />
          {result.error && (
            <p className={styles.dialogError} role="alert">
              {result.error}
            </p>
          )}
          {withTracking && (
            <>
              <Input
                name="carrier"
                label="Empresa de envío"
                hint={carriers.length ? "Elegí una de la lista o escribí otra." : "Escribí la empresa o quién lo lleva. La lista se configura en Envíos."}
                list={carriers.length ? `${formId}-carriers` : undefined}
                required
                maxLength={CARRIER_MAX}
                value={carrier}
                onChange={(event) => setCarrier(event.target.value)}
                error={fields.carrier}
              />
              {carriers.length > 0 && (
                <datalist id={`${formId}-carriers`}>
                  {carriers.map((option) => (
                    <option key={option.name} value={option.name} />
                  ))}
                </datalist>
              )}
              <div className={styles.dialogGrid}>
                <Input
                  name="trackingCode"
                  label="Código de seguimiento"
                  hint="Opcional."
                  maxLength={TRACKING_CODE_MAX}
                  value={trackingCode}
                  onChange={(event) => setTrackingCode(event.target.value)}
                  error={fields.trackingCode}
                />
                <Input
                  name="trackingUrl"
                  label="Enlace de seguimiento"
                  hint={
                    trackingUrlFor(carriers, carrier, trackingCode) && !trackingUrl
                      ? "Vacío: se usa el enlace oficial configurado para esa empresa."
                      : "Opcional (https://…). Pegá el que da la empresa."
                  }
                  maxLength={TRACKING_URL_MAX}
                  type="url"
                  inputMode="url"
                  value={trackingUrl}
                  onChange={(event) => setTrackingUrl(event.target.value)}
                  error={fields.trackingUrl}
                />
              </div>
            </>
          )}
          {action.intent === "cancel_paid" && !fromRequest && (
            <fieldset className={styles.choices} aria-describedby={fields.restock ? `${formId}-restock` : undefined}>
              <legend>Stock</legend>
              <label>
                <input type="radio" name="restock" value="restock" required checked={restock === "restock"} onChange={() => setRestock("restock")} />
                Reponer las unidades al stock
              </label>
              <label>
                <input type="radio" name="restock" value="none" required checked={restock === "none"} onChange={() => setRestock("none")} />
                No reponer {left ? "(no volvieron o no se pueden vender)" : "(no se pueden vender)"}
              </label>
              {fields.restock && (
                <p id={`${formId}-restock`} className={styles.dialogError} role="alert">
                  {fields.restock}
                </p>
              )}
            </fieldset>
          )}
          {askReturned && (
            <div className={styles.choices}>
              <label>
                <input type="checkbox" name="goodsReturned" required checked={goodsReturned} onChange={(event) => setGoodsReturned(event.target.checked)} />
                Confirmo que la mercadería volvió al taller y está en condiciones de venderse.
              </label>
              {fields.goodsReturned && (
                <p className={styles.dialogError} role="alert">
                  {fields.goodsReturned}
                </p>
              )}
            </div>
          )}
          <Textarea
            name="note"
            label={cancel ? "Motivo de la cancelación" : "Nota"}
            hint={cancel ? "Obligatorio. Queda en el historial del pedido." : "Opcional. Queda en el historial del pedido."}
            required={cancel}
            maxLength={action.intent === "cancel_paid" ? CANCEL_REASON_MAX : 500}
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            error={fields.note}
          />
        </form>
      </Dialog>
    </>
  );
}
