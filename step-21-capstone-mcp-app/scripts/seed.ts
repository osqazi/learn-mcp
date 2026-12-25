import { forTenant } from "../src/database";
import { readLocalSetting, requireLocalSetting } from "./database-url";

interface SeedSupplier {
  supplierId: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  terms: string;
}

interface SeedProduct {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  reorderLevel: number;
  quantity: number;
}

interface SeedProductSupplier {
  productId: string;
  supplierId: string;
  cost: number;
  leadDays: number;
  isPrimary: boolean;
}

interface SeedDataset {
  suppliers: SeedSupplier[];
  products: SeedProduct[];
  productSuppliers: SeedProductSupplier[];
  reorderThreshold: number;
  currency: string;
}

// product_id and supplier_id are primary keys shared by every company, so each
// sample company uses its own ID range (P-100.. / S-1.. and P-201.. / S-3..).
const FIRST_COMPANY: SeedDataset = {
  suppliers: [
    { supplierId: "S-1", name: "Acme Supplies", contactName: "Jane Doe", email: "orders@acme.example", phone: "555-0100", terms: "Net 30" },
    { supplierId: "S-2", name: "Northwind Parts", contactName: "Sam Lee", email: "sales@northwind.example", phone: "555-0101", terms: "Net 15" },
  ],
  products: [
    { productId: "P-100", sku: "SKU-100", name: "Hex Bolt M8", unit: "each", reorderLevel: 20, quantity: 8 },
    { productId: "P-101", sku: "SKU-101", name: "Washer M8", unit: "each", reorderLevel: 50, quantity: 12 },
    { productId: "P-102", sku: "SKU-102", name: "Safety Gloves", unit: "pair", reorderLevel: 10, quantity: 45 },
    { productId: "P-103", sku: "SKU-103", name: "Duct Tape", unit: "roll", reorderLevel: 5, quantity: 25 },
  ],
  productSuppliers: [
    { productId: "P-100", supplierId: "S-1", cost: 5.0, leadDays: 3, isPrimary: true },
    { productId: "P-101", supplierId: "S-1", cost: 0.2, leadDays: 3, isPrimary: true },
    { productId: "P-102", supplierId: "S-2", cost: 1.5, leadDays: 5, isPrimary: true },
    { productId: "P-103", supplierId: "S-2", cost: 3.0, leadDays: 5, isPrimary: true },
  ],
  reorderThreshold: 10,
  currency: "USD",
};

// A second sample company, so the cross-tenant check can compare two companies
// that both have data: Cordless Drill and Paint Roller are low on stock.
const SECOND_COMPANY: SeedDataset = {
  suppliers: [
    { supplierId: "S-3", name: "Bright Tools", contactName: "Lena Ortiz", email: "orders@brighttools.example", phone: "555-0200", terms: "Net 30" },
    { supplierId: "S-4", name: "Metro Fasteners", contactName: "Adeel Khan", email: "sales@metrofasteners.example", phone: "555-0201", terms: "Net 15" },
  ],
  products: [
    { productId: "P-201", sku: "SKU-201", name: "Cordless Drill", unit: "each", reorderLevel: 10, quantity: 4 },
    { productId: "P-202", sku: "SKU-202", name: "Safety Goggles", unit: "pair", reorderLevel: 20, quantity: 30 },
    { productId: "P-203", sku: "SKU-203", name: "Paint Roller", unit: "each", reorderLevel: 15, quantity: 9 },
  ],
  productSuppliers: [
    { productId: "P-201", supplierId: "S-3", cost: 42.0, leadDays: 5, isPrimary: true },
    { productId: "P-202", supplierId: "S-4", cost: 3.5, leadDays: 4, isPrimary: true },
    { productId: "P-203", supplierId: "S-3", cost: 6.25, leadDays: 3, isPrimary: true },
  ],
  reorderThreshold: 10,
  currency: "USD",
};

async function seedCompany(connectionString: string, orgId: string, dataset: SeedDataset) {
  return forTenant(connectionString, { orgId }, async (client) => {
    for (const s of dataset.suppliers) {
      await client.query(
        `INSERT INTO suppliers (supplier_id, org_id, name, contact_name, email, phone, terms)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (supplier_id) DO UPDATE SET name = EXCLUDED.name, contact_name = EXCLUDED.contact_name,
           email = EXCLUDED.email, phone = EXCLUDED.phone, terms = EXCLUDED.terms, updated_at = now()`,
        [s.supplierId, orgId, s.name, s.contactName, s.email, s.phone, s.terms],
      );
    }

    for (const p of dataset.products) {
      await client.query(
        `INSERT INTO products (product_id, org_id, sku, name, unit, reorder_level)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (product_id) DO UPDATE SET sku = EXCLUDED.sku, name = EXCLUDED.name,
           unit = EXCLUDED.unit, reorder_level = EXCLUDED.reorder_level, updated_at = now()`,
        [p.productId, orgId, p.sku, p.name, p.unit, p.reorderLevel],
      );
      await client.query(
        `INSERT INTO stock_levels (product_id, org_id, quantity, updated_at)
         VALUES ($1,$2,$3,now())
         ON CONFLICT (product_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
        [p.productId, orgId, p.quantity],
      );
    }

    for (const ps of dataset.productSuppliers) {
      await client.query(
        `INSERT INTO product_suppliers (product_id, supplier_id, org_id, cost, lead_days, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (product_id, supplier_id) DO UPDATE SET cost = EXCLUDED.cost,
           lead_days = EXCLUDED.lead_days, is_primary = EXCLUDED.is_primary`,
        [ps.productId, ps.supplierId, orgId, ps.cost, ps.leadDays, ps.isPrimary],
      );
    }

    await client.query(
      `INSERT INTO company_settings (org_id, reorder_threshold, currency)
       VALUES ($1, $2, $3)
       ON CONFLICT (org_id) DO NOTHING`,
      [orgId, dataset.reorderThreshold, dataset.currency],
    );

    const low = await client.query(
      `SELECT p.product_id, p.name, s.quantity, p.reorder_level
       FROM products p JOIN stock_levels s ON s.product_id = p.product_id AND s.org_id = p.org_id
       WHERE p.org_id = $1 AND s.quantity <= p.reorder_level ORDER BY p.name`,
      [orgId],
    );
    const counts = await client.query(
      `SELECT (SELECT count(*)::int FROM products WHERE org_id = $1) AS products,
              (SELECT count(*)::int FROM suppliers WHERE org_id = $1) AS suppliers`,
      [orgId],
    );
    return { orgId, low: low.rows, counts: counts.rows[0] };
  });
}

async function main(): Promise<void> {
  const connectionString = await requireLocalSetting("DATABASE_URL");
  const firstOrgId = await requireLocalSetting("SEED_ORG_ID");
  // Optional second company, so two companies both have sample data.
  const secondOrgId = (await readLocalSetting("SEED_ORG_ID_2"))?.trim();
  if (secondOrgId && secondOrgId === firstOrgId) {
    throw Object.assign(new Error("SEED_ORG_ID_2 must be a different company from SEED_ORG_ID."), {
      code: "SEED_ORG_IDS_EQUAL",
    });
  }

  const seedRuns = [{ orgId: firstOrgId, dataset: FIRST_COMPANY }];
  if (secondOrgId) seedRuns.push({ orgId: secondOrgId, dataset: SECOND_COMPANY });

  const companies = [];
  for (const run of seedRuns) {
    companies.push(await seedCompany(connectionString, run.orgId, run.dataset));
  }

  const summary = {
    companies,
    secondCompanySeeded: Boolean(secondOrgId),
    ...(secondOrgId
      ? {}
      : { note: "Set SEED_ORG_ID_2 to a second company ID in .dev.vars to seed the second sample company." }),
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error: unknown) => {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: string }).code : "unknown";
  console.error("Seed failed", code);
  process.exitCode = 1;
});
