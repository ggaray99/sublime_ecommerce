import { REQUEST_STATUSES, type CustomRequest, type CustomRequestRepository, type RequestStatus } from "../custom-requests/repository.ts";
import type { Order, OrderRepository } from "../orders/repository.ts";
import type { CustomerAdminRepository, CustomerSummary } from "./admin.ts";

/*
 * Every order or encargo of one account, for the "view all" links of the
 * customer profile. Ownership is customer_id: guest records typed with the same
 * email are never included. An unknown account, or one that never opened Mi
 * cuenta, has none.
 */

type Customers = Pick<CustomerAdminRepository, "get">;

/** `id` is the account id or customers.id, as the profile accepts. */
export async function accountOrders(
  deps: { customers: Customers; orders: Pick<OrderRepository, "listOrders"> },
  id: string,
): Promise<{ account: CustomerSummary | null; orders: Order[] }> {
  const account = await deps.customers.get(id);
  const orders = account?.customerId && account.orderCount ? await deps.orders.listOrders({ customerId: account.customerId, limit: account.orderCount }) : [];
  return { account, orders };
}

/** `counts` are per status over all the account's encargos; `requests` are narrowed by `status`. */
export async function accountRequests(
  deps: { customers: Customers; requests: Pick<CustomRequestRepository, "list"> },
  id: string,
  status?: RequestStatus,
): Promise<{ account: CustomerSummary | null; requests: CustomRequest[]; counts: Record<RequestStatus, number> }> {
  const account = await deps.customers.get(id);
  const all = account?.customerId && account.requestCount ? await deps.requests.list({ customerId: account.customerId, limit: account.requestCount }) : [];
  const counts = Object.fromEntries(REQUEST_STATUSES.map((value) => [value, all.filter((request) => request.status === value).length])) as Record<RequestStatus, number>;
  return { account, requests: status ? all.filter((request) => request.status === status) : all, counts };
}
