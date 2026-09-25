import { redis } from "../redis";
import { childLogger } from "../observability/logger";

const log = childLogger({ module: "realtime" });

export interface OrderUpdateEvent {
  orderId: string;
  publicId: number;
  status: string;
  remains: number | null;
  startCount: number | null;
  updatedAt: string;
}

export const orderChannel = (userId: string) => `order-updates:${userId}`;

/** Fan out an order change to the user's open dashboards (consumed by the SSE route). */
export async function publishOrderUpdate(userId: string, event: OrderUpdateEvent): Promise<void> {
  try {
    await redis().publish(orderChannel(userId), JSON.stringify(event));
  } catch (err) {
    // Realtime is best-effort; clients also poll on reconnect.
    log.warn({ err }, "failed to publish order update");
  }
}
