import { Router } from 'express';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { branches, inventory, paymentMethods, productCategories, products } from '../db/schema';
import { getSettings } from '../services/settings';

export const publicRouter = Router();

/** Active products with live availability (physical − reserved). */
publicRouter.get('/catalogue', async (_req, res) => {
  const rows = await getDb()
    .select({ p: products, category: productCategories.name, categoryId: productCategories.id, physical: inventory.physicalQty, reserved: inventory.reservedQty })
    .from(products)
    .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
    .leftJoin(inventory, eq(inventory.productId, products.id))
    .where(and(eq(products.status, 'ACTIVE'), eq(productCategories.active, true)))
    .orderBy(asc(productCategories.sortOrder), asc(products.sortOrder), asc(products.cylinderSizeKg));
  res.json({
    products: rows.map((r) => {
      const available = Math.max(0, (r.physical ?? 0) - (r.reserved ?? 0));
      return {
        id: r.p.id,
        sku: r.p.sku,
        name: r.p.name,
        description: r.p.description,
        imagePath: r.p.imagePath,
        category: r.category,
        categoryId: r.categoryId,
        cylinderSizeKg: r.p.cylinderSizeKg,
        deliveryWeightKg: r.p.deliveryWeightKg,
        unitPrice: r.p.unitPrice,
        available,
        inStock: available > 0,
      };
    }),
  });
});

publicRouter.get('/payment-methods', async (_req, res) => {
  const rows = await getDb().select().from(paymentMethods).where(eq(paymentMethods.active, true)).orderBy(asc(paymentMethods.sortOrder));
  res.json({
    methods: rows.map((m) => ({ id: m.id, code: m.code, name: m.name, kind: m.kind, instructions: m.instructions, payOnDelivery: m.payOnDelivery, requiresReference: m.requiresReference })),
  });
});

/** Settings safe to expose publicly (branding, contact details, scheduling, fees). */
publicRouter.get('/config', async (_req, res) => {
  const s = await getSettings();
  const [depot] = await getDb().select().from(branches).where(and(eq(branches.isDefault, true), eq(branches.active, true)));
  res.json({
    depot: depot ? { lat: Number(depot.latitude), lng: Number(depot.longitude) } : null,
    company: s.company,
    branding: s.branding,
    scheduling: s.scheduling,
    deliveryFees: s.deliveryFees,
    deliveryWays: s.deliveryWays,
    orders: { maxQuantityPerLine: s.orders.maxQuantityPerLine, requireVerifiedCustomer: s.orders.requireVerifiedCustomer },
  });
});
