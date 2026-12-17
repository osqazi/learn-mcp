import { Client } from "pg";

export function createDatabaseClient(connectionString: string): Client {
  const client = new Client({ connectionString });
  // A Client emits `error` when its socket fails after connect. Always listen so
  // a dropped Neon connection is logged instead of becoming an unhandled event.
  client.on("error", (error: Error & { code?: string }) => {
    console.error("Unexpected PostgreSQL client error", {
      code: error.code,
      message: error.message,
    });
  });
  return client;
}

export async function withDatabase<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = createDatabaseClient(connectionString);
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await work(client);
  } finally {
    if (connected) {
      await client.end().catch((error: Error) => {
        console.error("Could not close PostgreSQL client cleanly", error.message);
      });
    }
  }
}
