export type Audience = "admin" | "customer";

/** Customer actions are stored as "cliente" or "cliente:email"; anything else is staff. */
const CUSTOMER_ACTOR = /^cliente(:|$)/;

/** Who did it, as shown in a request's history. The customer never sees staff identities. */
export function eventActorLabel(actor: string, audience: Audience): string {
  if (audience === "admin") return actor;
  return CUSTOMER_ACTOR.test(actor) ? "Cliente" : "Sublime";
}

/** The customer's private page of a request, with its secret token. Show it to that customer and to admins only. */
export function privateRequestUrl(siteUrl: string, request: { id: string; accessToken: string }): string {
  const url = new URL(`/encargo/${encodeURIComponent(request.id)}`, siteUrl);
  url.searchParams.set("t", request.accessToken);
  return url.toString();
}
