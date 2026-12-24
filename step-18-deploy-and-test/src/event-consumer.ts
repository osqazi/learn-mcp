import type { Client } from "pg";
import { forTenantEnv } from "./database";
import { isPublished, markPublished } from "./events";
import type { Tenant } from "./tenant";

export type EventConsumerEnv = {
  DB: D1Database;
  HYPERDRIVE: Hyperdrive;
  HYPERDRIVE_ENTERPRISE?: Hyperdrive;
};

type EventMessage = { eventId: string; orgId: string };

export async function handleEventQueueBatch(
  batch: MessageBatch<EventMessage>,
  env: EventConsumerEnv,
): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body as { eventId?: string; orgId?: string };
    const eventId = body?.eventId;
    const orgId = body?.orgId;
    if (!eventId || !orgId) {
      message.ack();
      continue;
    }
    // Duplicate delivery is harmless: the outbox row is already published.
    // No person is behind this job, so it runs under its own least-privilege
    // service identity (not an admin role) and the audit log says so.
    const tenant: Tenant = { userId: "service:event-consumer", orgId, role: "service", tier: "shared" } as Tenant;
    try {
      const published = await forTenantEnv(env, tenant, async (client: Client) => {
        if (await isPublished(client, eventId)) return true;
        await markPublished(client, eventId);
        return false;
      });
      console.log(JSON.stringify({
        audit: true,
        tool: "events.mark_published",
        actor: "service:event-consumer",
        orgId,
        eventId,
        result: published ? "duplicate" : "ok",
        ts: new Date().toISOString(),
      }));
      message.ack();
    } catch {
      message.retry();
    }
  }
}