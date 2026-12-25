import { z } from "zod";
import { forTenantEnv } from "./database";
import type { Tenant } from "./tenant";
import { tenantKey } from "./tenant";
import { userState } from "./user-state";
import * as stock from "./stock-data";
import weeklyReorderReviewMd from "./skills/weekly-reorder-review/SKILL.md?raw";

type Env = { HYPERDRIVE: any; HYPERDRIVE_ENTERPRISE?: any; KV: any; USER_STATE: any };

function databaseError(error: unknown): { content: [{ type: "text"; text: string }]; isError: true } {
  const code = typeof error === "object" && error !== null && "code" in error && typeof (error as any).code === "string" ? (error as any).code : "unknown";
  console.error("Database request failed", code);
  return { content: [{ type: "text", text: "The database request failed. Check the connection and try again." }], isError: true };
}

export function registerInventoryTools(server: any, tenant: Tenant, env: Env, widgetUris: Record<string,string> = {}): void {
  const idSchema = z.string().trim().min(1).max(100);

  server.registerTool("list_products", {
    title: "List products",
    description: "List products for the signed-in company with stock on hand (quantity) and reorder level. Optionally filter by name/sku. Never pass a company ID.",
    inputSchema: z.object({ query: z.string().trim().max(100).optional(), limit: z.number().int().min(1).max(200).default(50) }),
    outputSchema: z.object({ products: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["stock-table"] } },
  }, async ({ query, limit }: any) => {
    try {
      const products = await forTenantEnv(env as any, tenant, (c: any) => stock.listProducts(c, tenant.orgId, { query, limit }));
      return { content: [{ type: "text", text: products.length ? JSON.stringify(products) : "No products found." }], structuredContent: { products } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_product", {
    title: "Get a product",
    description: "Get one product by id or sku. Never pass a company ID.",
    inputSchema: z.object({ idOrSku: idSchema }),
    outputSchema: z.object({ product: z.any().nullable() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ idOrSku }: any) => {
    try {
      const product = await forTenantEnv(env as any, tenant, (c: any) => stock.getProduct(c, tenant.orgId, idOrSku));
      return { content: [{ type: "text", text: product ? JSON.stringify(product) : "Product not found." }], structuredContent: { product } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("create_product", {
    title: "Create a product",
    description: "Create a product for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ productId: idSchema, sku: idSchema, name: z.string().trim().min(1).max(200), unit: z.string().trim().max(50).optional(), reorderLevel: z.number().int().min(0).optional(), description: z.string().trim().max(500).optional() }),
    outputSchema: z.object({ product: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (args: any) => {
    try {
      const product = await forTenantEnv(env as any, tenant, (c: any) => stock.createProduct(c, tenant.orgId, args));
      return { content: [{ type: "text", text: `Created product ${product.name}.` }], structuredContent: { product } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("update_product", {
    title: "Update a product",
    description: "Update a product for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ productId: idSchema, name: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(500).optional(), unit: z.string().trim().max(50).optional(), reorderLevel: z.number().int().min(0).optional() }),
    outputSchema: z.object({ product: z.any().nullable() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ productId, ...patch }: any) => {
    try {
      const product = await forTenantEnv(env as any, tenant, (c: any) => stock.updateProduct(c, tenant.orgId, productId, patch));
      return { content: [{ type: "text", text: product ? `Updated product ${product.name}.` : "Product not found." }], structuredContent: { product } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("list_suppliers", {
    title: "List suppliers",
    description: "List suppliers for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ suppliers: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    try {
      const suppliers = await forTenantEnv(env as any, tenant, (c: any) => stock.listSuppliers(c, tenant.orgId));
      return { content: [{ type: "text", text: suppliers.length ? JSON.stringify(suppliers) : "No suppliers found." }], structuredContent: { suppliers } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_supplier", {
    title: "Get a supplier",
    description: "Get one supplier by id. Never pass a company ID.",
    inputSchema: z.object({ supplierId: idSchema }),
    outputSchema: z.object({ supplier: z.any().nullable() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ supplierId }: any) => {
    try {
      const supplier = await forTenantEnv(env as any, tenant, (c: any) => stock.getSupplier(c, tenant.orgId, supplierId));
      return { content: [{ type: "text", text: supplier ? JSON.stringify(supplier) : "Supplier not found." }], structuredContent: { supplier } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("create_supplier", {
    title: "Create a supplier",
    description: "Create a supplier for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ supplierId: idSchema, name: z.string().trim().min(1).max(200), contactName: z.string().trim().max(200).optional(), email: z.string().trim().max(200).optional(), phone: z.string().trim().max(50).optional(), terms: z.string().trim().max(500).optional() }),
    outputSchema: z.object({ supplier: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (args: any) => {
    try {
      const supplier = await forTenantEnv(env as any, tenant, (c: any) => stock.createSupplier(c, tenant.orgId, args));
      return { content: [{ type: "text", text: `Created supplier ${supplier.name}.` }], structuredContent: { supplier } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("record_stock_movement", {
    title: "Record a stock movement",
    description: "Record a stock movement (receive, ship, adjustment, count) for a product. Updates the stock level. Never pass a company ID.",
    inputSchema: z.object({ movementId: idSchema, productId: idSchema, quantity: z.number().int(), movementType: z.enum(["receive", "ship", "adjustment", "count"]), reason: z.string().trim().max(200).optional() }),
    outputSchema: z.object({ ok: z.boolean() }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (args: any) => {
    try {
      await forTenantEnv(env as any, tenant, (c: any) => stock.recordStockMovement(c, tenant.orgId, { ...args, userId: tenant.userId }));
      return { content: [{ type: "text", text: "Stock movement recorded." }], structuredContent: { ok: true } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_low_stock_items", {
    title: "Get low stock items",
    description: "List products at or below reorder level, with stock on hand (quantity) and reorder level. Never pass a company ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ products: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["stock-table"] } },
  }, async () => {
    try {
      const products = await forTenantEnv(env as any, tenant, (c: any) => stock.getLowStockItems(c, tenant.orgId));
      return { content: [{ type: "text", text: products.length ? JSON.stringify(products) : "No low-stock items." }], structuredContent: { products } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_stock_summary", {
    title: "Get stock summary",
    description: "Get stock KPIs (product count, low-stock count, total units). Never pass a company ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ summary: z.any() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["kpi-dashboard"] } },
  }, async () => {
    try {
      const summary = await forTenantEnv(env as any, tenant, (c: any) => stock.getStockSummary(c, tenant.orgId));
      return { content: [{ type: "text", text: JSON.stringify(summary) }], structuredContent: { summary } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("list_purchase_orders", {
    title: "List purchase orders",
    description: "List purchase orders for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ status: z.string().trim().max(30).optional(), limit: z.number().int().min(1).max(50).default(20) }),
    outputSchema: z.object({ orders: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["po-card"] } },
  }, async ({ status, limit }: any) => {
    try {
      const orders = await forTenantEnv(env as any, tenant, (c: any) => stock.listPurchaseOrders(c, tenant.orgId, { status, limit }));
      return { content: [{ type: "text", text: orders.length ? JSON.stringify(orders) : "No purchase orders found." }], structuredContent: { orders } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_purchase_order", {
    title: "Get a purchase order",
    description: "Get one purchase order with lines. Never pass a company ID.",
    inputSchema: z.object({ poId: idSchema }),
    outputSchema: z.object({ order: z.any().nullable() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["po-card"] } },
  }, async ({ poId }: any) => {
    try {
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.getPurchaseOrder(c, tenant.orgId, poId));
      return { content: [{ type: "text", text: order ? JSON.stringify(order) : "Purchase order not found." }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("create_purchase_order", {
    title: "Create a purchase order",
    description: "Create a draft purchase order for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ poId: idSchema, supplierId: idSchema, lines: z.array(z.object({ productId: idSchema, quantity: z.number().int().min(1), unitCost: z.number().min(0) })).min(1) }),
    outputSchema: z.object({ order: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris["reorder-form"] } },
  }, async ({ poId, supplierId, lines }: any) => {
    try {
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.createPurchaseOrder(c, tenant.orgId, { poId, supplierId, lines, createdBy: tenant.userId }));
      return { content: [{ type: "text", text: `Created purchase order ${order.poId}.` }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("approve_purchase_order", {
    title: "Approve a purchase order",
    description: "Approve a draft purchase order. Manager role required. Never pass a company ID.",
    inputSchema: z.object({ poId: idSchema }),
    outputSchema: z.object({ order: z.any().nullable() }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ poId }: any) => {
    if (tenant.role !== "manager" && tenant.role !== "admin" && tenant.role !== "owner") {
      return { content: [{ type: "text", text: "403 Forbidden: only a manager or admin can approve purchase orders." }], isError: true };
    }
    try {
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.approvePurchaseOrder(c, tenant.orgId, poId, tenant.userId));
      return { content: [{ type: "text", text: order ? `Approved purchase order ${order.poId}.` : "Purchase order not found or not a draft." }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("cancel_purchase_order", {
    title: "Cancel a purchase order",
    description: "Cancel a draft or approved purchase order. Never pass a company ID.",
    inputSchema: z.object({ poId: idSchema }),
    outputSchema: z.object({ order: z.any().nullable() }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ poId }: any) => {
    try {
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.cancelPurchaseOrder(c, tenant.orgId, poId));
      return { content: [{ type: "text", text: order ? `Cancelled purchase order ${order.poId}.` : "Purchase order not found or cannot be cancelled." }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("receive_purchase_order", {
    title: "Receive a purchase order",
    description: "Receive an approved purchase order and add received quantities to stock. Never pass a company ID.",
    inputSchema: z.object({ poId: idSchema }),
    outputSchema: z.object({ order: z.any().nullable() }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ poId }: any) => {
    try {
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.receivePurchaseOrder(c, tenant.orgId, poId, tenant.userId));
      return { content: [{ type: "text", text: order ? `Received purchase order ${order.poId}.` : "Purchase order not found or not approved." }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_company_settings", {
    title: "Get company settings",
    description: "Get settings for the signed-in company. Results are cached per company in KV for fast, slightly stale reads. Never pass a company ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ settings: z.any() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const cacheKey = tenantKey(tenant, "settings");
    try {
      const cached = await (env as any).KV.get(cacheKey);
      if (cached) {
        const settings = JSON.parse(cached);
        return { content: [{ type: "text", text: JSON.stringify(settings) }], structuredContent: { settings } };
      }
    } catch { /* fall through */ }
    try {
      const settings = await forTenantEnv(env as any, tenant, (c: any) => stock.getCompanySettings(c, tenant.orgId));
      try { await (env as any).KV.put(cacheKey, JSON.stringify(settings)); } catch { /* non-fatal */ }
      return { content: [{ type: "text", text: JSON.stringify(settings) }], structuredContent: { settings } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("update_company_settings", {
    title: "Update company settings",
    description: "Update settings for the signed-in company. Never pass a company ID.",
    inputSchema: z.object({ reorderThreshold: z.number().int().min(0).optional(), currency: z.string().trim().max(10).optional() }),
    outputSchema: z.object({ settings: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (patch: any) => {
    try {
      const settings = await forTenantEnv(env as any, tenant, (c: any) => stock.updateCompanySettings(c, tenant.orgId, patch));
      try { await (env as any).KV.delete(tenantKey(tenant, "settings")); } catch { /* non-fatal */ }
      return { content: [{ type: "text", text: "Updated settings." }], structuredContent: { settings } };
    } catch (e) { return databaseError(e); }
  });

  // --- Per-user PO draft (Durable Object) ---
  server.registerTool("start_po_draft", {
    title: "Start a purchase-order draft",
    description: "Start a per-user purchase-order draft stored in a Durable Object. Scoped to the signed-in user and company. Never pass a company or user ID.",
    inputSchema: z.object({ supplierId: idSchema }),
    outputSchema: z.object({ draft: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ supplierId }: any) => {
    try {
      const obj = userState(env as any, tenant);
      const draft = { orderId: crypto.randomUUID(), customerId: supplierId, orderDate: null, items: [], updatedAt: Date.now() };
      await (obj as any).saveDraft(draft);
      return { content: [{ type: "text", text: "Started draft." }], structuredContent: { draft } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("add_po_draft_line", {
    title: "Add a line to the PO draft",
    description: "Add a product line to the signed-in user's PO draft. Scoped to the user. Never pass a company or user ID.",
    inputSchema: z.object({ productId: idSchema, quantity: z.number().int().min(1) }),
    outputSchema: z.object({ draft: z.any() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ productId, quantity }: any) => {
    try {
      const obj = userState(env as any, tenant);
      const draft = await (obj as any).getDraft();
      if (!draft) return { content: [{ type: "text", text: "No draft. Start one first." }], isError: true };
      draft.items.push({ productId, quantity });
      draft.updatedAt = Date.now();
      await (obj as any).saveDraft(draft);
      return { content: [{ type: "text", text: "Added line." }], structuredContent: { draft } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("get_po_draft", {
    title: "Get the PO draft",
    description: "Read the signed-in user's current PO draft. Scoped to the user. Never pass a company or user ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ draft: z.any().nullable() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    try {
      const obj = userState(env as any, tenant);
      const draft = await (obj as any).getDraft();
      return { content: [{ type: "text", text: draft ? JSON.stringify(draft) : "No draft." }], structuredContent: { draft: draft ?? null } };
    } catch (e) { return databaseError(e); }
  });

  server.registerTool("submit_po_draft", {
    title: "Submit the PO draft",
    description: "Submit the signed-in user's PO draft as a real purchase order. Scoped to the company. Never pass a company or user ID.",
    inputSchema: z.object({ poId: idSchema, supplierId: idSchema }),
    outputSchema: z.object({ order: z.any().nullable() }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ poId, supplierId }: any) => {
    try {
      const obj = userState(env as any, tenant);
      const draft = await (obj as any).getDraft();
      if (!draft || !draft.items.length) return { content: [{ type: "text", text: "Draft is empty." }], isError: true };
      const lines = draft.items.map((i: any) => ({ productId: i.productId, quantity: i.quantity, unitCost: 0 }));
      const order = await forTenantEnv(env as any, tenant, (c: any) => stock.createPurchaseOrder(c, tenant.orgId, { poId, supplierId, lines, createdBy: tenant.userId }));
      await (obj as any).saveDraft({ ...draft, items: [], updatedAt: Date.now() });
      return { content: [{ type: "text", text: `Submitted as ${order.poId}.` }], structuredContent: { order } };
    } catch (e) { return databaseError(e); }
  });

  // --- Skill fallback (clients without Skills support) ---
  server.registerTool("get_weekly_reorder_review_skill", {
    title: "Get the weekly reorder review skill",
    description: "Return the weekly-reorder-review skill content as text, for clients without Skills over MCP support. Scoped to the signed-in company. Never pass a company or user ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({ content: z.string() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const text = weeklyReorderReviewMd;
    return { content: [{ type: "text", text }], structuredContent: { content: text } };
  });
}
