import type { Client } from "pg";
import { z } from "zod";
import { withSpan } from "./observability";

/** The two events this server emits. */
export const EVENT_TYPES = ["order.created", "sales.threshold_reached"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Payloads are small and carry IDs, never full records or personal data. */
export const OrderCreatedPayload = z.object({
  orderId: z.string(),
  orderTotal: z.string(),
  customerName: z.string(),
});
export type OrderCreatedPayload = z.infer<typeof OrderCreatedPayload>;

export const ThresholdReachedPayload = z.object({
  month: z.string(),
  total: z.string(),
  threshold: z.number(),
});
export type ThresholdReachedPayload = z.infer<typeof ThresholdReachedPayload>;

export type EventRow = {
  eventId: string;
  orgId: string;
  eventType: string;
  payload: unknown;
  createdAt: string;
};

/** Write an event to the outbox in the current transaction. */
export async function emitEvent(
  client: Client,
  orgId: string,
  eventType: EventType,
  payload: unknown,
): Promise<string> {
  const eventId = crypto.randomUUID();
  await client.query(
    "INSERT INTO event_outbox (event_id, org_id, event_type, payload) VALUES ($1, $2, $3, $4::jsonb)",
    [eventId, orgId, eventType, JSON.stringify(payload)],
  );
  return eventId;
}

/** List recent events for one company, newest first. */
export async function listRecentEvents(
  client: Client,
  orgId: string,
  limit = 20,
): Promise<EventRow[]> {
  const result = await client.query(
    "SELECT event_id, org_id, event_type, payload, created_at FROM event_outbox WHERE org_id = $1 ORDER BY created_at DESC, event_id DESC LIMIT $2",
    [orgId, limit],
  );
  return result.rows.map((row: any) => ({
    eventId: String(row.event_id),
    orgId: String(row.org_id),
    eventType: String(row.event_type),
    payload: row.payload,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

/** Mark an outbox row as published (idempotent). */
export async function markPublished(client: Client, eventId: string): Promise<void> {
  await client.query("UPDATE event_outbox SET published_at = now() WHERE event_id = $1 AND published_at IS NULL", [eventId]);
}

/** Check whether an event was already published. */
export async function isPublished(client: Client, eventId: string): Promise<boolean> {
  const result = await client.query("SELECT 1 FROM event_outbox WHERE event_id = $1 AND published_at IS NOT NULL", [eventId]);
  return (result.rowCount ?? 0) > 0;
}

/** Publish an event id to the queue (best effort; the outbox is the source of truth). */
export async function enqueueEvent(env: { EVENTS_QUEUE: Queue }, eventId: string, orgId: string): Promise<void> {
  await withSpan("queue.send", { queue: "learn-mcp-step-17-events" }, () =>
    env.EVENTS_QUEUE.send({ eventId, orgId }),
  );
}

/** A small in-memory dedup set for queue consumers (per isolate). */
const processed = new Set<string>();
export function alreadyProcessed(eventId: string): boolean {
  return processed.has(eventId);
}
export function recordProcessed(eventId: string): void {
  processed.add(eventId);
}