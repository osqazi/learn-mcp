Live /mcp URL: https://learn-mcp-step-15.osqazi.workers.dev/mcp

Defence video: https://youtu.be/KqKe9_sMs6E

Event delivery trade-off: subscriptions and threshold state live in each user's UserState Durable Object (per-user). This is simple and keeps subscriptions consistent per user, but a company-wide event such as sales.threshold_reached must then find every subscribed user. The alternative is one Durable Object per company named from the company ID (one place to fan out, but it holds every member's subscriptions). I chose per-user for simplicity.

Events: order.created (orderId, orderTotal, customerName) and sales.threshold_reached (month, total, threshold). Each event has a unique ID in event_outbox for deduplication. Events are written in the same transaction as the change (transactional outbox), then published through the EVENTS_QUEUE so a slow subscriber never blocks a tool call. Duplicate delivery is ignored by checking published_at. list_recent_events is the fallback for clients without the Events extension.

Client support: as of December 2026, Claude lists no Events support yet and ChatGPT supports webhook-only delivery; the rest of the server works in both, and list_recent_events covers the gap.

Reflection:
- What I learned: how to emit business events safely from an MCP server using a transactional outbox and a queue, so slow subscribers never block a tool call.
- What was hard and how I got past it: keeping event writes in the same transaction as the order; I solved it by inserting into event_outbox inside createOrder, then publishing through the queue.
- What I will learn next on my own: how clients subscribe to events and render event-driven widgets, and how to harden the consumer against duplicate delivery.