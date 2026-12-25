import type { Client } from "pg";

export type Product = {
  productId: string;
  orgId: string;
  sku: string;
  name: string;
  description: string | null;
  unit: string;
  reorderLevel: number;
  quantity: number;
  createdAt: string;
  updatedAt: string;
};

export type Supplier = {
  supplierId: string;
  orgId: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  terms: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StockLevel = {
  productId: string;
  orgId: string;
  quantity: number;
  updatedAt: string;
};

export type PurchaseOrderLine = {
  lineId: string;
  poId: string;
  orgId: string;
  productId: string;
  quantity: number;
  unitCost: number;
};

export type PurchaseOrder = {
  poId: string;
  orgId: string;
  supplierId: string;
  status: string;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lines: PurchaseOrderLine[];
};

export type CompanySettings = {
  orgId: string;
  reorderThreshold: number;
  currency: string;
  updatedAt: string;
};

function rowToProduct(r: any): Product {
  return {
    productId: r.product_id,
    orgId: r.org_id,
    sku: r.sku,
    name: r.name,
    description: r.description ?? null,
    unit: r.unit,
    reorderLevel: Number(r.reorder_level),
    quantity: Number(r.quantity ?? 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToSupplier(r: any): Supplier {
  return {
    supplierId: r.supplier_id,
    orgId: r.org_id,
    name: r.name,
    contactName: r.contact_name ?? null,
    email: r.email ?? null,
    phone: r.phone ?? null,
    terms: r.terms ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToStockLevel(r: any): StockLevel {
  return {
    productId: r.product_id,
    orgId: r.org_id,
    quantity: Number(r.quantity),
    updatedAt: r.updated_at,
  };
}

function rowToPo(r: any): PurchaseOrder {
  return {
    poId: r.po_id,
    orgId: r.org_id,
    supplierId: r.supplier_id,
    status: r.status,
    createdBy: r.created_by ?? null,
    approvedBy: r.approved_by ?? null,
    approvedAt: r.approved_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lines: [],
  };
}

function rowToPoLine(r: any): PurchaseOrderLine {
  return {
    lineId: r.line_id,
    poId: r.po_id,
    orgId: r.org_id,
    productId: r.product_id,
    quantity: Number(r.quantity),
    unitCost: Number(r.unit_cost),
  };
}

function rowToSettings(r: any): CompanySettings {
  return {
    orgId: r.org_id,
    reorderThreshold: Number(r.reorder_threshold),
    currency: r.currency,
    updatedAt: r.updated_at,
  };
}

// Products
export async function listProducts(client: Client, orgId: string, opts: { query?: string; limit?: number } = {}): Promise<Product[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const params: any[] = [orgId];
  let sql = "SELECT p.*, s.quantity FROM products p LEFT JOIN stock_levels s ON s.product_id = p.product_id AND s.org_id = p.org_id WHERE p.org_id = $1";
  if (opts.query) {
    params.push(`%${opts.query}%`);
    sql += " AND (p.name ILIKE $" + (params.length) + " OR p.sku ILIKE $" + (params.length) + ")";
  }
  sql += " ORDER BY p.name LIMIT $" + (params.length + 1);
  params.push(limit);
  const res = await client.query(sql, params);
  return res.rows.map(rowToProduct);
}

export async function getProduct(client: Client, orgId: string, idOrSku: string): Promise<Product | null> {
  const res = await client.query(
    "SELECT p.*, s.quantity FROM products p LEFT JOIN stock_levels s ON s.product_id = p.product_id AND s.org_id = p.org_id WHERE p.org_id = $1 AND (p.product_id = $2 OR p.sku = $2)",
    [orgId, idOrSku],
  );
  if (res.rows.length === 0) return null;
  return rowToProduct(res.rows[0]);
}

export async function createProduct(client: Client, orgId: string, input: { productId: string; sku: string; name: string; unit?: string; reorderLevel?: number; description?: string }): Promise<Product> {
  const res = await client.query(
    "INSERT INTO products (product_id, org_id, sku, name, description, unit, reorder_level) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [input.productId, orgId, input.sku, input.name, input.description ?? null, input.unit ?? "each", input.reorderLevel ?? 0],
  );
  // create stock level row
  await client.query("INSERT INTO stock_levels (product_id, org_id, quantity) VALUES ($1,$2,0) ON CONFLICT (product_id) DO NOTHING", [input.productId, orgId]);
  return { ...rowToProduct(res.rows[0]), quantity: 0 };
}

export async function updateProduct(client: Client, orgId: string, productId: string, patch: { name?: string; description?: string; unit?: string; reorderLevel?: number }): Promise<Product | null> {
  const sets: string[] = [];
  const params: any[] = [];
  let i = 1;
  if (patch.name !== undefined) { sets.push(`name = $${i++}`); params.push(patch.name); }
  if (patch.description !== undefined) { sets.push(`description = $${i++}`); params.push(patch.description); }
  if (patch.unit !== undefined) { sets.push(`unit = $${i++}`); params.push(patch.unit); }
  if (patch.reorderLevel !== undefined) { sets.push(`reorder_level = $${i++}`); params.push(patch.reorderLevel); }
  if (sets.length === 0) return getProduct(client, orgId, productId);
  sets.push("updated_at = now()");
  params.push(orgId, productId);
  const res = await client.query(
    `UPDATE products SET ${sets.join(", ")} WHERE org_id = $${i++} AND product_id = $${i} RETURNING product_id`,
    params,
  );
  if (res.rows.length === 0) return null;
  return getProduct(client, orgId, productId);
}

// Suppliers
export async function listSuppliers(client: Client, orgId: string): Promise<Supplier[]> {
  const res = await client.query("SELECT * FROM suppliers WHERE org_id = $1 ORDER BY name", [orgId]);
  return res.rows.map(rowToSupplier);
}

export async function getSupplier(client: Client, orgId: string, supplierId: string): Promise<Supplier | null> {
  const res = await client.query("SELECT * FROM suppliers WHERE org_id = $1 AND supplier_id = $2", [orgId, supplierId]);
  if (res.rows.length === 0) return null;
  return rowToSupplier(res.rows[0]);
}

export async function createSupplier(client: Client, orgId: string, input: { supplierId: string; name: string; contactName?: string; email?: string; phone?: string; terms?: string }): Promise<Supplier> {
  const res = await client.query(
    "INSERT INTO suppliers (supplier_id, org_id, name, contact_name, email, phone, terms) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [input.supplierId, orgId, input.name, input.contactName ?? null, input.email ?? null, input.phone ?? null, input.terms ?? null],
  );
  return rowToSupplier(res.rows[0]);
}

// Stock
export async function getStockLevel(client: Client, orgId: string, productId: string): Promise<StockLevel | null> {
  const res = await client.query("SELECT * FROM stock_levels WHERE org_id = $1 AND product_id = $2", [orgId, productId]);
  if (res.rows.length === 0) return null;
  return rowToStockLevel(res.rows[0]);
}

export async function recordStockMovement(client: Client, orgId: string, input: { movementId: string; productId: string; quantity: number; movementType: string; reason?: string; userId?: string }): Promise<void> {
  await client.query(
    "INSERT INTO stock_movements (movement_id, org_id, product_id, quantity, movement_type, reason, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [input.movementId, orgId, input.productId, input.quantity, input.movementType, input.reason ?? null, input.userId ?? null],
  );
  // update stock level: receive/adjust add; ship subtracts
  const delta = (input.movementType === "ship" || input.movementType === "out") ? -Math.abs(input.quantity) : Math.abs(input.quantity);
  // For adjustment, quantity is signed already? We'll treat quantity as delta for adjustment.
  const actualDelta = input.movementType === "adjustment" ? input.quantity : delta;
  await client.query(
    "INSERT INTO stock_levels (product_id, org_id, quantity, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (product_id) DO UPDATE SET quantity = stock_levels.quantity + $3, updated_at = now()",
    [input.productId, orgId, actualDelta],
  );
}

export async function getLowStockItems(client: Client, orgId: string): Promise<Product[]> {
  const res = await client.query(
    "SELECT p.*, s.quantity FROM products p JOIN stock_levels s ON s.product_id = p.product_id AND s.org_id = p.org_id WHERE p.org_id = $1 AND s.quantity <= p.reorder_level ORDER BY p.name",
    [orgId],
  );
  return res.rows.map(rowToProduct);
}

export async function getStockSummary(client: Client, orgId: string): Promise<{ productCount: number; lowStockCount: number; totalUnits: number }> {
  const prodRes = await client.query("SELECT count(*)::int AS c FROM products WHERE org_id = $1", [orgId]);
  const lowRes = await client.query("SELECT count(*)::int AS c FROM products p JOIN stock_levels s ON s.product_id=p.product_id AND s.org_id=p.org_id WHERE p.org_id=$1 AND s.quantity <= p.reorder_level", [orgId]);
  const unitsRes = await client.query("SELECT coalesce(sum(quantity),0)::int AS c FROM stock_levels WHERE org_id = $1", [orgId]);
  return {
    productCount: prodRes.rows[0].c,
    lowStockCount: lowRes.rows[0].c,
    totalUnits: unitsRes.rows[0].c,
  };
}

// Purchase orders
export async function listPurchaseOrders(client: Client, orgId: string, opts: { status?: string; limit?: number } = {}): Promise<PurchaseOrder[]> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const params: any[] = [orgId];
  let sql = "SELECT * FROM purchase_orders WHERE org_id = $1";
  if (opts.status) { params.push(opts.status); sql += " AND status = $" + params.length; }
  sql += " ORDER BY created_at DESC LIMIT $" + (params.length + 1);
  params.push(limit);
  const poRes = await client.query(sql, params);
  const pos: PurchaseOrder[] = [];
  for (const r of poRes.rows) {
    const po = rowToPo(r);
    const lineRes = await client.query("SELECT * FROM purchase_order_lines WHERE org_id = $1 AND po_id = $2", [orgId, po.poId]);
    po.lines = lineRes.rows.map(rowToPoLine);
    pos.push(po);
  }
  return pos;
}

export async function getPurchaseOrder(client: Client, orgId: string, poId: string): Promise<PurchaseOrder | null> {
  const poRes = await client.query("SELECT * FROM purchase_orders WHERE org_id = $1 AND po_id = $2", [orgId, poId]);
  if (poRes.rows.length === 0) return null;
  const po = rowToPo(poRes.rows[0]);
  const lineRes = await client.query("SELECT * FROM purchase_order_lines WHERE org_id = $1 AND po_id = $2", [orgId, poId]);
  po.lines = lineRes.rows.map(rowToPoLine);
  return po;
}

export async function createPurchaseOrder(client: Client, orgId: string, input: { poId: string; supplierId: string; lines: { productId: string; quantity: number; unitCost: number }[]; createdBy?: string }): Promise<PurchaseOrder> {
  await client.query(
    "INSERT INTO purchase_orders (po_id, org_id, supplier_id, status, created_by) VALUES ($1,$2,$3,'draft',$4)",
    [input.poId, orgId, input.supplierId, input.createdBy ?? null],
  );
  for (const line of input.lines) {
    await client.query(
      "INSERT INTO purchase_order_lines (line_id, po_id, org_id, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)",
      [`${input.poId}-${line.productId}`, input.poId, orgId, line.productId, line.quantity, line.unitCost],
    );
  }
  const po = await getPurchaseOrder(client, orgId, input.poId);
  return po as PurchaseOrder;
}

export async function approvePurchaseOrder(client: Client, orgId: string, poId: string, approvedBy: string): Promise<PurchaseOrder | null> {
  const res = await client.query(
    "UPDATE purchase_orders SET status='approved', approved_by=$3, approved_at=now(), updated_at=now() WHERE org_id=$1 AND po_id=$2 AND status='draft' RETURNING *",
    [orgId, poId, approvedBy],
  );
  if (res.rows.length === 0) return null;
  return getPurchaseOrder(client, orgId, poId);
}

export async function cancelPurchaseOrder(client: Client, orgId: string, poId: string): Promise<PurchaseOrder | null> {
  const res = await client.query(
    "UPDATE purchase_orders SET status='cancelled', updated_at=now() WHERE org_id=$1 AND po_id=$2 AND status IN ('draft','approved') RETURNING *",
    [orgId, poId],
  );
  if (res.rows.length === 0) return null;
  return getPurchaseOrder(client, orgId, poId);
}

export async function receivePurchaseOrder(client: Client, orgId: string, poId: string, userId?: string): Promise<PurchaseOrder | null> {
  const po = await getPurchaseOrder(client, orgId, poId);
  if (!po || po.status !== "approved") return null;
  for (const line of po.lines) {
    await recordStockMovement(client, orgId, {
      movementId: `recv-${poId}-${line.productId}`,
      productId: line.productId,
      quantity: line.quantity,
      movementType: "receive",
      reason: `Received PO ${poId}`,
      userId,
    });
  }
  await client.query("UPDATE purchase_orders SET status='received', updated_at=now() WHERE org_id=$1 AND po_id=$2", [orgId, poId]);
  return getPurchaseOrder(client, orgId, poId);
}

// Company settings
export async function getCompanySettings(client: Client, orgId: string): Promise<CompanySettings> {
  const res = await client.query("SELECT * FROM company_settings WHERE org_id = $1", [orgId]);
  if (res.rows.length === 0) {
    await client.query("INSERT INTO company_settings (org_id) VALUES ($1) ON CONFLICT (org_id) DO NOTHING", [orgId]);
    const r2 = await client.query("SELECT * FROM company_settings WHERE org_id = $1", [orgId]);
    return rowToSettings(r2.rows[0]);
  }
  return rowToSettings(res.rows[0]);
}

export async function updateCompanySettings(client: Client, orgId: string, patch: { reorderThreshold?: number; currency?: string }): Promise<CompanySettings> {
  await getCompanySettings(client, orgId);
  const sets: string[] = [];
  const params: any[] = [];
  let i = 1;
  if (patch.reorderThreshold !== undefined) { sets.push(`reorder_threshold = $${i++}`); params.push(patch.reorderThreshold); }
  if (patch.currency !== undefined) { sets.push(`currency = $${i++}`); params.push(patch.currency); }
  if (sets.length === 0) return getCompanySettings(client, orgId);
  sets.push("updated_at = now()");
  params.push(orgId);
  await client.query(`UPDATE company_settings SET ${sets.join(", ")} WHERE org_id = $${i}`, params);
  return getCompanySettings(client, orgId);
}