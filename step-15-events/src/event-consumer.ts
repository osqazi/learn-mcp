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
    const tenant: Tenant = { userId: "system", orgId, role: "admin", tier: "shared" } as Tenant;
    try {
      const published = await forTenantEnv(env, tenant, async (client: Client) => {
        if (await isPublished(client, eventId)) return true;
        await markPublished(client, eventId);
        return false;
      });
      // `published` true means this was a duplicate; either way ack.
      void published;
      message.ack();
    } catch {
      message.retry();
    }
  }
}