import {
  canDeleteAdminOrder,
  canEditAdminOrderCore,
  deriveAdminPaymentStatus,
  deriveAdminSimpleOrderStatus,
  deriveAdminWorkflowStatus,
  roundOrderMoney,
  type AdminOrderCounts,
} from "../../../lib/adminOrderTypes";
import { getCheckoutCountryName } from "../../../lib/checkoutCountries";
import {
  computeDraftOrderTotals,
  computeLineTotalCents,
  computeOrderAmounts,
  fromMinorUnits,
  toMinorUnits,
} from "../../../lib/orderAmounts";
import { getOrderPaymentStage, type RawOrderStatus } from "../../../lib/orderStatus";
import { resolveAvailableSizeMatch } from "../../../lib/productSizes";
import {
  getCheckoutCurrency,
  getDeliveryOption,
  getDeliveryOptionPrice,
  getShippingMethod,
  getShippingPrice,
  isShippingMethodId,
  isShippingPlanId,
  type ShippingMethodId,
} from "../../../lib/shipping";

type D1Value = string | number | boolean | null;
type CurrencyCode = "GBP" | "EUR" | "USD";

export type AdminOrdersV2Env = Env & {
  ADMIN_TOKEN: string;
  MEDIA_PRIVATE: R2Bucket;
  MEDIA_PUBLIC_BASE_URL?: string;
  MEDIA_LOCAL_ORIGIN?: string;
};

export type AdminOrdersV2Helpers = {
  imageBaseUrl: string;
  storefrontBaseUrl: string;
  jsonResponse: (request: Request, body: unknown, status?: number, headers?: HeadersInit) => Response;
  d1All: <T>(env: AdminOrdersV2Env, ctx: { endpoint: string; label: string; limit?: number; offset?: number }, sql: string, values?: D1Value[]) => Promise<{ results?: T[] }>;
  d1First: <T>(env: AdminOrdersV2Env, ctx: { endpoint: string; label: string; limit?: number; offset?: number }, sql: string, values?: D1Value[]) => Promise<T | null>;
  d1Run: (env: AdminOrdersV2Env, ctx: { endpoint: string; label: string }, sql: string, values?: D1Value[]) => Promise<D1Result>;
  readBoundedJson: (request: Request) => Promise<unknown>;
  savedOrderLastMileCarrier: (order: { country_code: string; shipping_method_id: string }) => string | null;
  nextTimestamp: (previousUpdatedAt?: string | null) => string;
  getCurrencyPrice: (product: { price_gbp: number; price_eur: number | null; price_usd: number | null }, currency: CurrencyCode) => number;
};

export type OrderRowV2 = {
  id: string;
  order_number: string;
  checkout_session_id: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string;
  email: string;
  phone: string;
  preferred_contact: string | null;
  whatsapp: string | null;
  telegram: string | null;
  country_code: string;
  country_name: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  county: string | null;
  postcode: string;
  shipping_method_id: string;
  shipping_method_label: string;
  shipping_estimate: string;
  shipping_fee: number;
  quoted_shipping_fee?: number | null;
  manual_shipping_fee?: number | null;
  shipping_fee_is_manual?: number | null;
  subtotal: number;
  discount?: number | null;
  total: number;
  currency: CurrencyCode;
  payment_method: string;
  payment_fee: number;
  payment_fee_rate: number;
  final_total: number;
  paid_amount?: number | null;
  status: RawOrderStatus;
  payment_page_viewed_at: string | null;
  transfer_submitted_at: string | null;
  whatsapp_clicked_at: string | null;
  payment_confirmed_at: string | null;
  notes?: string | null;
  tracking_carrier?: string | null;
  tracking_number?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  edit_version?: number | null;
  item_count?: number;
};

type OrderItemRowV2 = {
  id: number;
  order_id: string;
  product_code: string;
  title: string;
  slug: string;
  product_url: string;
  image_url: string | null;
  size: string;
  color: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  currency: CurrencyCode;
};

type ProductRowBrief = {
  id: number;
  product_code: string;
  slug: string;
  title: string;
  price_gbp: number;
  price_eur: number | null;
  price_usd: number | null;
  status: string;
};

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie, Authorization",
};

function cleanText(value: unknown, maxLength = 500): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function simpleStatusSql(): string {
  return `CASE
    WHEN status = 'cancelled' THEN 'cancelled'
    WHEN payment_confirmed_at IS NOT NULL OR status IN ('payment_confirmed', 'confirmed', 'paid', 'processing', 'shipped', 'completed') THEN 'paid'
    ELSE 'pending_payment'
  END`;
}

function workflowStatusSql(): string {
  return `CASE
    WHEN status = 'cancelled' THEN 'cancelled'
    WHEN status = 'completed' THEN 'completed'
    WHEN status = 'shipped' THEN 'shipped'
    WHEN payment_confirmed_at IS NOT NULL OR status IN ('payment_confirmed', 'confirmed', 'paid', 'processing') THEN 'pending_shipment'
    ELSE 'pending_payment'
  END`;
}

function legacyStageSql(): string {
  return `CASE
    WHEN status = 'cancelled' THEN 'cancelled'
    WHEN payment_confirmed_at IS NOT NULL OR status IN ('payment_confirmed', 'confirmed', 'paid', 'processing', 'shipped', 'completed') THEN 'payment_confirmed'
    WHEN transfer_submitted_at IS NOT NULL OR status = 'payment_submitted' THEN 'payment_submitted'
    WHEN payment_page_viewed_at IS NOT NULL OR status = 'awaiting_payment' THEN 'awaiting_payment'
    ELSE 'created'
  END`;
}

function buildListRow(order: OrderRowV2) {
  const simple = deriveAdminSimpleOrderStatus(order);
  return {
    id: order.id,
    order_number: order.order_number,
    created_at: order.created_at,
    updated_at: order.updated_at,
    customer_name: order.customer_name,
    country_code: order.country_code,
    country_name: order.country_name,
    item_count: Number(order.item_count ?? 0),
    shipping_method_id: order.shipping_method_id,
    shipping_method_label: order.shipping_method_label,
    shipping_fee: Number(order.shipping_fee ?? 0),
    subtotal: Number(order.subtotal ?? 0),
    discount: Number(order.discount ?? 0),
    total: Number(order.total ?? 0),
    final_total: Number(order.final_total ?? order.total ?? 0),
    currency: order.currency,
    status: order.status,
    simple_status: simple.status,
    status_mapping_note: simple.mappingNote,
    workflow_status: deriveAdminWorkflowStatus(order),
    payment_status: deriveAdminPaymentStatus(order),
    payment_stage: getOrderPaymentStage(order),
    whatsapp_clicked: Boolean(order.whatsapp_clicked_at),
    whatsapp_clicked_at: order.whatsapp_clicked_at ?? null,
    transfer_submitted_at: order.transfer_submitted_at ?? null,
    payment_confirmed_at: order.payment_confirmed_at ?? null,
    shipped_at: order.shipped_at ?? null,
    completed_at: order.completed_at ?? null,
    edit_version: Number(order.edit_version ?? 1),
  };
}

export async function handleAdminOrdersListV2(
  request: Request,
  env: AdminOrdersV2Env,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const url = new URL(request.url);
  const q = cleanText(url.searchParams.get("q"), 100);
  const status = cleanText(url.searchParams.get("status"), 40);
  const paymentFilter = cleanText(url.searchParams.get("paymentFilter"), 40);

  const pageRaw = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.min(pageRaw, 10_000) : 1;
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 50;
  const offset = (page - 1) * limit;

  const baseFilters: string[] = [];
  const baseValues: D1Value[] = [];
  if (q) {
    baseFilters.push("(order_number LIKE ? OR customer_name LIKE ? OR email LIKE ? OR phone LIKE ?)");
    const term = `%${q}%`;
    baseValues.push(term, term, term, term);
  }

  const listFilters = [...baseFilters];
  const listValues = [...baseValues];
  const simpSql = simpleStatusSql();
  const wfSql = workflowStatusSql();
  const stageSql = legacyStageSql();

  if (status === "paid" || status === "pending_payment" || status === "cancelled") {
    listFilters.push(`${simpSql} = ?`);
    listValues.push(status);
  } else if (["pending_shipment", "shipped", "completed"].includes(status)) {
    listFilters.push(`${wfSql} = ?`);
    listValues.push(status);
  } else if (status === "whatsapp_not_clicked") {
    listFilters.push("whatsapp_clicked_at IS NULL");
  } else if (["created", "awaiting_payment", "payment_submitted", "payment_confirmed"].includes(status)) {
    listFilters.push(`${stageSql} = ?`);
    listValues.push(status);
  }

  if (paymentFilter === "payment_submitted") {
    listFilters.push(`${stageSql} = 'payment_submitted'`);
  } else if (paymentFilter === "whatsapp_not_clicked") {
    listFilters.push("whatsapp_clicked_at IS NULL");
  }

  const listWhere = listFilters.length ? `WHERE ${listFilters.join(" AND ")}` : "";
  const countWhere = baseFilters.length ? `WHERE ${baseFilters.join(" AND ")}` : "";

  // Projected columns ONLY: never fetch full street addresses, order items details,
  // product images, or videos in list mode.
  const selectProjected = `
    SELECT
      orders.id,
      orders.order_number,
      orders.created_at,
      orders.updated_at,
      orders.customer_name,
      orders.country_code,
      orders.country_name,
      orders.shipping_method_id,
      orders.shipping_method_label,
      orders.shipping_fee,
      orders.subtotal,
      orders.total,
      orders.final_total,
      orders.currency,
      orders.status,
      orders.payment_page_viewed_at,
      orders.transfer_submitted_at,
      orders.whatsapp_clicked_at,
      orders.payment_confirmed_at,
      COALESCE((SELECT SUM(oi.quantity) FROM order_items oi WHERE oi.order_id = orders.id), 0) AS item_count
    FROM orders
    ${listWhere}
    ORDER BY orders.created_at DESC, orders.id DESC
    LIMIT ? OFFSET ?
  `;

  const countsQuery = `
    SELECT
      COUNT(*) AS all_count,
      SUM(CASE WHEN ${simpSql} = 'pending_payment' THEN 1 ELSE 0 END) AS pending_payment,
      SUM(CASE WHEN ${simpSql} = 'paid' THEN 1 ELSE 0 END) AS paid,
      SUM(CASE WHEN ${simpSql} = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
      SUM(CASE WHEN ${wfSql} = 'pending_shipment' THEN 1 ELSE 0 END) AS pending_shipment,
      SUM(CASE WHEN ${wfSql} = 'shipped' THEN 1 ELSE 0 END) AS shipped,
      SUM(CASE WHEN ${wfSql} = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN ${stageSql} = 'payment_submitted' THEN 1 ELSE 0 END) AS payment_submitted,
      SUM(CASE WHEN whatsapp_clicked_at IS NULL THEN 1 ELSE 0 END) AS whatsapp_not_clicked
    FROM orders
    ${countWhere}
  `;

  const [rowsResult, totalResult, countsResult] = await Promise.all([
    h.d1All<OrderRowV2>(
      env,
      { endpoint: "/admin/orders", label: "admin_orders_page", limit, offset },
      selectProjected,
      [...listValues, limit, offset],
    ),
    h.d1First<{ total: number }>(
      env,
      { endpoint: "/admin/orders", label: "admin_orders_total", limit: 1, offset: 0 },
      `SELECT COUNT(*) AS total FROM orders ${listWhere}`,
      listValues,
    ),
    h.d1First<{
      all_count: number;
      pending_payment: number;
      paid: number;
      pending_shipment: number;
      shipped: number;
      completed: number;
      cancelled: number;
      payment_submitted: number;
      whatsapp_not_clicked: number;
    }>(
      env,
      { endpoint: "/admin/orders", label: "admin_orders_counts", limit: 1, offset: 0 },
      countsQuery,
      baseValues,
    ),
  ]);

  const total = Number(totalResult?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / limit));
  const counts: AdminOrderCounts = {
    all: Number(countsResult?.all_count ?? 0),
    pending_payment: Number(countsResult?.pending_payment ?? 0),
    paid: Number(countsResult?.paid ?? 0),
    cancelled: Number(countsResult?.cancelled ?? 0),
    pending_shipment: Number(countsResult?.pending_shipment ?? 0),
    shipped: Number(countsResult?.shipped ?? 0),
    completed: Number(countsResult?.completed ?? 0),
    payment_submitted: Number(countsResult?.payment_submitted ?? 0),
    whatsapp_not_clicked: Number(countsResult?.whatsapp_not_clicked ?? 0),
  };

  return h.jsonResponse(
    request,
    {
      orders: (rowsResult.results ?? []).map(buildListRow),
      total,
      page: Math.min(page, pages),
      limit,
      pages,
      counts,
    },
    200,
    PRIVATE_NO_STORE,
  );
}

export async function queryOrderLinkedMediaV2(
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
  endpoint = "/admin/orders/:order_number/media",
) {
  try {
    const { results: mediaRows = [] } = await h.d1All<{
      asset_id: string;
      order_item_id: number;
      product_code: string;
      order_size_snapshot: string;
      category_id: string | null;
      display_name: string;
      media_type: "image" | "video";
      original_mime_type: string | null;
      category_name: string | null;
      thumbnail_key: string | null;
      public_key: string | null;
      visibility: string;
      created_at: string;
    }>(
      env,
      { endpoint, label: "admin_order_linked_media", limit: 50 },
      `SELECT
         mao.asset_id,
         mao.order_item_id,
         mao.product_code,
         mao.order_size_snapshot,
         ma.display_name,
         ma.media_type,
         ma.category_id,
         ma.original_mime_type,
         mc.name AS category_name,
         ma.thumbnail_key,
         ma.public_key,
         ma.visibility,
         ma.created_at
       FROM media_asset_orders mao
       JOIN media_assets ma ON ma.id = mao.asset_id
       LEFT JOIN media_categories mc ON mc.id = ma.category_id
       WHERE mao.order_number = ?
         AND mao.relationship_status = 'active'
         AND ma.upload_status = 'ready'
         AND ma.is_archived = 0
         AND ma.deleted_at IS NULL
       ORDER BY mao.order_item_id ASC, ma.created_at DESC
       LIMIT 100`,
      [orderNumber],
    );
    return mediaRows.map((row) => ({
      asset_id: row.asset_id,
      order_item_id: Number(row.order_item_id || 0),
      product_code: row.product_code || "",
      order_size_snapshot: row.order_size_snapshot || "",
      category_id: row.category_id ?? null,
      display_name: row.display_name,
      media_type: row.media_type,
      original_mime_type: row.original_mime_type ?? null,
      category_name: row.category_name ?? null,
      thumbnail_url: row.media_type === "image"
        ? `/api/admin/media/private/assets/${encodeURIComponent(row.asset_id)}/thumbnail`
        : null,
      preview_url: row.media_type === "image"
        ? `/api/admin/media/private/assets/${encodeURIComponent(row.asset_id)}/preview`
        : null,
      original_url: `/api/admin/media/private/assets/${encodeURIComponent(row.asset_id)}/original`,
      created_at: row.created_at,
    }));
  } catch {
    return [];
  }
}

export async function handleAdminOrderMediaListV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const existing = await h.d1First<{ id: string }>(
    env,
    { endpoint: "/admin/orders/:order_number/media", label: "admin_order_media_exists", limit: 1 },
    "SELECT id FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!existing) return h.jsonResponse(request, { error: "未找到订单" }, 404, PRIVATE_NO_STORE);
  const media = await queryOrderLinkedMediaV2(env, orderNumber, h);
  return h.jsonResponse(request, { orderNumber, media }, 200, PRIVATE_NO_STORE);
}

/**
 * Unlink a media asset from an order ONLY (deletes the media_asset_orders
 * junction row). NEVER deletes media_assets or any shared R2 object so files
 * referenced by other orders or customers remain intact.
 */
export async function handleAdminOrderMediaUnlinkV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  assetId: string,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const cleanAssetId = cleanText(assetId, 64);
  if (!cleanAssetId) return h.jsonResponse(request, { error: "无效的素材 ID" }, 400, PRIVATE_NO_STORE);
  const existing = await h.d1First<{ id: string }>(
    env,
    { endpoint: "/admin/orders/:order_number/media/:assetId", label: "admin_order_media_unlink_order", limit: 1 },
    "SELECT id FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!existing) return h.jsonResponse(request, { error: "未找到订单" }, 404, PRIVATE_NO_STORE);

  const url = new URL(request.url);
  const orderItemIdParam = url.searchParams.get("orderItemId");
  let result;
  let scopedOrderItemId: number | null = null;
  if (orderItemIdParam !== null && orderItemIdParam !== "") {
    const parsedItemId = Number.parseInt(orderItemIdParam, 10);
    if (!Number.isSafeInteger(parsedItemId) || parsedItemId < 0) {
      return h.jsonResponse(request, { error: "无效的订单明细 ID" }, 400, PRIVATE_NO_STORE);
    }
    scopedOrderItemId = parsedItemId;
    result = await h.d1Run(
      env,
      { endpoint: "/admin/orders/:order_number/media/:assetId", label: "admin_order_media_unlink_item" },
      "DELETE FROM media_asset_orders WHERE order_number = ? AND asset_id = ? AND order_item_id = ?",
      [orderNumber, cleanAssetId, parsedItemId],
    );
  } else {
    result = await h.d1Run(
      env,
      { endpoint: "/admin/orders/:order_number/media/:assetId", label: "admin_order_media_unlink" },
      "DELETE FROM media_asset_orders WHERE order_number = ? AND asset_id = ?",
      [orderNumber, cleanAssetId],
    );
  }
  if (!Number(result.meta?.changes ?? 0)) {
    return h.jsonResponse(request, { error: "该素材未关联到当前订单商品" }, 404, PRIVATE_NO_STORE);
  }
  return h.jsonResponse(
    request,
    { ok: true, unlinked: true, orderNumber, assetId: cleanAssetId, orderItemId: scopedOrderItemId },
    200,
    PRIVATE_NO_STORE,
  );
}

export async function readAdminOrderDetailV2(
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
) {
  // Wave 1: verify order existence and load core order snapshot.
  const order = await h.d1First<OrderRowV2>(
    env,
    { endpoint: "/admin/orders/:order_number", label: "admin_order_by_number", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!order) return null;

  type OrderItemWithProductRow = OrderItemRowV2 & {
    _prod_status?: string | null;
    _prod_category?: string | null;
    _prod_subcategory?: string | null;
  };

  // Wave 2: execute all order-scoped detail queries in parallel (eliminates 7+ serial D1 round-trips
  // and drops unused product_images / product_media_assets gallery_count aggregation queries).
  const [itemsResult, linkedMedia, changeEvents, fitCasesResult, fitCaseAssetsResult] = await Promise.all([
    // 2a. Order items joined with lightweight product status + taxonomy (UNIQUE on products.product_code).
    (async (): Promise<{
      items: OrderItemRowV2[];
      productInfoByCode: Map<string, { status: string; category: string | null; subcategory: string | null }>;
    }> => {
      const productInfoByCode = new Map<string, { status: string; category: string | null; subcategory: string | null }>();
      try {
        const { results: joinedRows = [] } = await h.d1All<OrderItemWithProductRow>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "admin_order_items_with_products" },
          `SELECT oi.*, p.status AS _prod_status, p.category AS _prod_category, p.subcategory AS _prod_subcategory
           FROM order_items oi
           LEFT JOIN products p ON p.product_code = oi.product_code
           WHERE oi.order_id = ?
           ORDER BY oi.id`,
          [order.id],
        );
        const items: OrderItemRowV2[] = [];
        for (const row of joinedRows) {
          if (row._prod_status != null) {
            productInfoByCode.set(row.product_code, {
              status: row._prod_status,
              category: row._prod_category ?? null,
              subcategory: row._prod_subcategory ?? null,
            });
          }
          const { _prod_status: _s, _prod_category: _c, _prod_subcategory: _sc, ...cleanItem } = row;
          void _s;
          void _c;
          void _sc;
          items.push(cleanItem);
        }
        return { items, productInfoByCode };
      } catch {
        // Minimal test DB may omit products table or subcategory column.
        const { results: items = [] } = await h.d1All<OrderItemRowV2>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "admin_order_items" },
          "SELECT * FROM order_items WHERE order_id = ? ORDER BY id",
          [order.id],
        );
        const productCodes = Array.from(new Set(items.map((item) => item.product_code).filter(Boolean)));
        if (productCodes.length > 0) {
          const placeholders = productCodes.map(() => "?").join(", ");
          try {
            const { results: fallbackRows = [] } = await h.d1All<{ product_code: string; status: string }>(
              env,
              { endpoint: "/admin/orders/:order_number", label: "admin_order_items_product_status_fallback", limit: productCodes.length },
              `SELECT product_code, status FROM products WHERE product_code IN (${placeholders})`,
              productCodes,
            );
            for (const row of fallbackRows) {
              productInfoByCode.set(row.product_code, { status: row.status, category: null, subcategory: null });
            }
          } catch {
            // Minimal test DB may omit products table.
          }
        }
        return { items, productInfoByCode };
      }
    })(),

    // 2b. Explicitly associated order media (metadata only; images/videos load lazily in UI).
    queryOrderLinkedMediaV2(env, orderNumber, h, "/admin/orders/:order_number"),

    // 2c. Order change audit log.
    (async () => {
      try {
        const { results: eventRows = [] } = await h.d1All<{
          event_id: string;
          order_number: string;
          action: string;
          actor: string;
          changed_fields_json: string;
          before_json: string;
          after_json: string;
          before_total: number | null;
          after_total: number | null;
          currency: CurrencyCode;
          note: string;
          created_at: string;
        }>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "admin_order_change_events", limit: 30 },
          `SELECT event_id, order_number, action, actor, changed_fields_json, before_json, after_json,
                  before_total, after_total, currency, note, created_at
           FROM order_change_events
           WHERE order_number = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT 30`,
          [orderNumber],
        );
        return eventRows.map((row) => {
          let changedFields: string[] = [];
          let beforeObj: Record<string, unknown> = {};
          let afterObj: Record<string, unknown> = {};
          try { changedFields = JSON.parse(row.changed_fields_json) as string[]; } catch { changedFields = []; }
          try { beforeObj = JSON.parse(row.before_json) as Record<string, unknown>; } catch { beforeObj = {}; }
          try { afterObj = JSON.parse(row.after_json) as Record<string, unknown>; } catch { afterObj = {}; }
          return {
            event_id: row.event_id,
            order_number: row.order_number,
            action: row.action,
            actor: row.actor,
            changed_fields: Array.isArray(changedFields) ? changedFields : [],
            before: beforeObj,
            after: afterObj,
            before_total: row.before_total ?? null,
            after_total: row.after_total ?? null,
            currency: row.currency,
            note: row.note || "",
            created_at: row.created_at,
          };
        });
      } catch {
        // Minimal test DB before migration 0031.
        return [];
      }
    })(),

    // 2d. Structured real-photo fit cases + measurement counts.
    (async () => {
      try {
        const { results: caseRows = [] } = await h.d1All<{
          id: string;
          order_item_id: number | null;
          media_template: string | null;
          measurement_count: number;
        }>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "admin_order_fit_cases", limit: 100 },
          `SELECT c.id, c.order_item_id, c.media_template,
             (SELECT COUNT(*) FROM media_fit_measurements m WHERE m.case_id = c.id AND m.value_cm IS NOT NULL) AS measurement_count
           FROM media_fit_cases c
           WHERE c.order_number = ?
             AND c.media_archived_at IS NULL
             AND c.order_item_id IS NOT NULL
           ORDER BY c.updated_at DESC, c.id DESC
           LIMIT 100`,
          [orderNumber],
        );
        return caseRows;
      } catch {
        // Minimal test DB may omit media_fit_cases tables.
        return [];
      }
    })(),

    // 2e. Ready image asset IDs linked to fit cases of this order (joined by order_number in Wave 2).
    (async () => {
      try {
        const { results: caseAssets = [] } = await h.d1All<{ case_id: string; asset_id: string }>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "admin_order_fit_case_assets", limit: 400 },
          `SELECT l.case_id, l.asset_id
           FROM media_fit_cases c
           CROSS JOIN media_fit_case_assets l ON l.case_id = c.id
           CROSS JOIN media_assets a ON a.id = l.asset_id
           WHERE c.order_number = ?
             AND c.media_archived_at IS NULL
             AND c.order_item_id IS NOT NULL
             AND a.media_type = 'image'
             AND a.upload_status = 'ready'
             AND a.deleted_at IS NULL`,
          [orderNumber],
        );
        return caseAssets;
      } catch {
        // Minimal test DB may omit media_fit_cases / media_fit_case_assets tables.
        return [];
      }
    })(),
  ]);

  const { items, productInfoByCode } = itemsResult;

  // Map structured real-photo progress per order_item_id (metadata counts only; zero image bytes loaded)
  const fitCaseByItemId = new Map<number, {
    case_id: string;
    media_template: string | null;
    case_photo_ids: Set<string>;
    measurement_count: number;
  }>();
  const caseIdToItemId = new Map<string, number>();
  for (const row of fitCasesResult) {
    const itemId = Number(row.order_item_id || 0);
    if (itemId <= 0 || fitCaseByItemId.has(itemId)) continue;
    fitCaseByItemId.set(itemId, {
      case_id: row.id,
      media_template: row.media_template || null,
      case_photo_ids: new Set(),
      measurement_count: Number(row.measurement_count || 0),
    });
    caseIdToItemId.set(row.id, itemId);
  }
  for (const row of fitCaseAssetsResult) {
    const itemId = caseIdToItemId.get(row.case_id);
    if (itemId !== undefined) {
      fitCaseByItemId.get(itemId)?.case_photo_ids.add(row.asset_id);
    }
  }

  const linkedPhotoIdsByItemId = new Map<number, Set<string>>();
  for (const media of linkedMedia) {
    if (media.media_type !== "image" || media.order_item_id <= 0) continue;
    let set = linkedPhotoIdsByItemId.get(media.order_item_id);
    if (!set) {
      set = new Set<string>();
      linkedPhotoIdsByItemId.set(media.order_item_id, set);
    }
    set.add(media.asset_id);
  }

  const itemMeta: Record<string, {
    current_product_exists: boolean;
    current_product_status: string | null;
    gallery_count: number;
    category: string | null;
    subcategory: string | null;
    fit_case_id: string | null;
    photo_count: number;
    measurement_count: number;
    media_template: string | null;
  }> = {};
  for (const item of items) {
    const prodInfo = productInfoByCode.get(item.product_code) ?? null;
    const fitCase = fitCaseByItemId.get(item.id) ?? null;
    const combinedPhotoIds = new Set<string>();
    for (const id of linkedPhotoIdsByItemId.get(item.id) ?? []) combinedPhotoIds.add(id);
    if (fitCase) {
      for (const id of fitCase.case_photo_ids) combinedPhotoIds.add(id);
    }
    itemMeta[String(item.id)] = {
      current_product_exists: prodInfo !== null,
      current_product_status: prodInfo?.status ?? null,
      gallery_count: item.image_url ? 1 : 0,
      category: prodInfo?.category ?? null,
      subcategory: prodInfo?.subcategory ?? null,
      fit_case_id: fitCase?.case_id ?? null,
      photo_count: combinedPhotoIds.size,
      measurement_count: fitCase?.measurement_count ?? 0,
      media_template: fitCase?.media_template ?? null,
    };
  }

  const itemCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const simple = deriveAdminSimpleOrderStatus(order);
  const amounts = computeOrderAmounts(order);

  return {
    ...order,
    discount: amounts.discount,
    quoted_shipping_fee: order.quoted_shipping_fee ?? null,
    manual_shipping_fee: order.manual_shipping_fee ?? null,
    shipping_fee_is_manual: Boolean(order.shipping_fee_is_manual),
    paid_amount: amounts.paidAmount,
    remaining_balance: amounts.remainingBalance,
    overpayment_amount: amounts.overpayment,
    paid_amount_unknown: amounts.paidAmountUnknown,
    notes: order.notes ?? "",
    tracking_carrier: order.tracking_carrier ?? "",
    tracking_number: order.tracking_number ?? "",
    shipped_at: order.shipped_at ?? null,
    completed_at: order.completed_at ?? null,
    cancelled_at: order.cancelled_at ?? null,
    edit_version: Number(order.edit_version ?? 1),
    simple_status: simple.status,
    status_mapping_note: simple.mappingNote,
    payment_stage: getOrderPaymentStage(order),
    payment_status: deriveAdminPaymentStatus(order),
    workflow_status: deriveAdminWorkflowStatus(order),
    whatsapp_clicked: Boolean(order.whatsapp_clicked_at),
    last_mile_carrier: h.savedOrderLastMileCarrier(order),
    item_count: itemCount,
    items,
    item_meta: itemMeta,
    linked_media: linkedMedia,
    change_events: changeEvents,
  };
}

export async function handleAdminOrderItemGalleryV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  itemId: number,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const item = await h.d1First<OrderItemRowV2>(
    env,
    { endpoint: "/admin/orders/:order_number/items/:itemId/gallery", label: "admin_order_item_lookup", limit: 1 },
    `SELECT oi.*
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.order_number = ? AND oi.id = ?
     LIMIT 1`,
    [orderNumber, itemId],
  );
  if (!item) return h.jsonResponse(request, { error: "未找到该订单商品" }, 404, PRIVATE_NO_STORE);

  const images: Array<{
    id: string;
    source: "order_item" | "product_image" | "product_media";
    sourceId: number;
    url: string;
    thumbUrl: string;
    label: string;
    group?: string;
  }> = [];
  const seenUrls = new Set<string>();

  if (item.image_url) {
    seenUrls.add(item.image_url);
    images.push({
      id: `snapshot-${item.id}`,
      source: "order_item",
      sourceId: item.id,
      url: item.image_url,
      thumbUrl: item.image_url,
      label: "下单商品快照图",
      group: "snapshot",
    });
  }

  try {
    const { results: prodImages = [] } = await h.d1All<{
      id: number;
      image_key: string;
      image_url: string | null;
      position: number;
      alt: string | null;
    }>(
      env,
      { endpoint: "/admin/orders/:order_number/items/:itemId/gallery", label: "admin_order_item_product_images", limit: 30 },
      "SELECT id, image_key, image_url, position, alt FROM product_images WHERE product_code = ? ORDER BY position ASC, id ASC LIMIT 30",
      [item.product_code],
    );
    for (const img of prodImages) {
      const resolvedUrl = img.image_url || (img.image_key ? `${h.imageBaseUrl}/${img.image_key.replace(/^\/+/, "")}` : "");
      if (!resolvedUrl || seenUrls.has(resolvedUrl)) continue;
      seenUrls.add(resolvedUrl);
      images.push({
        id: `pimg-${img.id}`,
        source: "product_image",
        sourceId: img.id,
        url: resolvedUrl,
        thumbUrl: resolvedUrl,
        label: img.alt || `商品图 ${images.length + 1}`,
        group: "catalog",
      });
    }
  } catch {
    // Optional in minimal mock DBs.
  }

  try {
    const { results: mediaAssets = [] } = await h.d1All<{
      id: number;
      media_group: string;
      url: string;
      thumb_url: string;
    }>(
      env,
      { endpoint: "/admin/orders/:order_number/items/:itemId/gallery", label: "admin_order_item_media_assets", limit: 30 },
      `SELECT id, media_group, url, thumb_url
       FROM product_media_assets
       WHERE product_code = ? AND media_type = 'image'
       ORDER BY media_group ASC, position ASC, id ASC
       LIMIT 30`,
      [item.product_code],
    );
    const groupLabels: Record<string, string> = {
      detail: "商品细节图",
      model: "模特上身图",
      size_chart: "尺码表",
      manufacturing: "工艺实拍",
    };
    for (const asset of mediaAssets) {
      if (!asset.url || seenUrls.has(asset.url)) continue;
      seenUrls.add(asset.url);
      images.push({
        id: `pmedia-${asset.id}`,
        source: "product_media",
        sourceId: asset.id,
        url: asset.url,
        thumbUrl: asset.thumb_url || asset.url,
        label: groupLabels[asset.media_group] || asset.media_group,
        group: asset.media_group,
      });
    }
  } catch {
    // Optional in minimal mock DBs.
  }

  return h.jsonResponse(
    request,
    { orderNumber, itemId: item.id, productCode: item.product_code, images },
    200,
    PRIVATE_NO_STORE,
  );
}

/**
 * Strictly-scoped, ID-only image reader for admin clipboard copy fallback when
 * R2/CDN lacks Access-Control-Allow-Origin headers.
 * NEVER accepts an arbitrary external URL (zero SSRF).
 */
export async function handleAdminOrderImageBlobV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const url = new URL(request.url);
  const source = cleanText(url.searchParams.get("source"), 30);

  let r2Bucket: R2Bucket | null = null;
  let r2Key = "";
  let allowedCdnUrl = "";

  if (source === "order_item") {
    const itemId = Number.parseInt(url.searchParams.get("itemId") ?? "", 10);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      return h.jsonResponse(request, { error: "无效的商品明细 ID" }, 400, PRIVATE_NO_STORE);
    }
    const item = await h.d1First<{ image_url: string | null; product_code: string }>(
      env,
      { endpoint: "/admin/orders/:order_number/image-blob", label: "image_blob_order_item", limit: 1 },
      `SELECT oi.image_url, oi.product_code
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.order_number = ? AND oi.id = ?
       LIMIT 1`,
      [orderNumber, itemId],
    );
    if (!item?.image_url) return h.jsonResponse(request, { error: "未找到商品图片" }, 404, PRIVATE_NO_STORE);
    allowedCdnUrl = item.image_url;
  } else if (source === "product_image") {
    const itemId = Number.parseInt(url.searchParams.get("itemId") ?? "", 10);
    const imageId = Number.parseInt(url.searchParams.get("imageId") ?? "", 10);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || !Number.isSafeInteger(imageId) || imageId <= 0) {
      return h.jsonResponse(request, { error: "无效的图片参数" }, 400, PRIVATE_NO_STORE);
    }
    const row = await h.d1First<{ image_key: string; image_url: string | null }>(
      env,
      { endpoint: "/admin/orders/:order_number/image-blob", label: "image_blob_product_image", limit: 1 },
      `SELECT pi.image_key, pi.image_url
       FROM product_images pi
       JOIN order_items oi ON oi.product_code = pi.product_code
       JOIN orders o ON o.id = oi.order_id
       WHERE o.order_number = ? AND oi.id = ? AND pi.id = ?
       LIMIT 1`,
      [orderNumber, itemId, imageId],
    );
    if (!row) return h.jsonResponse(request, { error: "未找到对应商品图库图片" }, 404, PRIVATE_NO_STORE);
    if (row.image_key) {
      r2Bucket = env.PRODUCT_IMAGES;
      r2Key = row.image_key.replace(/^\/+/, "");
    }
    if (row.image_url) allowedCdnUrl = row.image_url;
  } else if (source === "product_media") {
    const itemId = Number.parseInt(url.searchParams.get("itemId") ?? "", 10);
    const mediaId = Number.parseInt(url.searchParams.get("mediaId") ?? "", 10);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || !Number.isSafeInteger(mediaId) || mediaId <= 0) {
      return h.jsonResponse(request, { error: "无效的媒体参数" }, 400, PRIVATE_NO_STORE);
    }
    const row = await h.d1First<{ r2_key: string; url: string }>(
      env,
      { endpoint: "/admin/orders/:order_number/image-blob", label: "image_blob_product_media", limit: 1 },
      `SELECT pma.r2_key, pma.url
       FROM product_media_assets pma
       JOIN order_items oi ON oi.product_code = pma.product_code
       JOIN orders o ON o.id = oi.order_id
       WHERE o.order_number = ? AND oi.id = ? AND pma.id = ? AND pma.media_type = 'image'
       LIMIT 1`,
      [orderNumber, itemId, mediaId],
    );
    if (!row) return h.jsonResponse(request, { error: "未找到对应商品媒体图片" }, 404, PRIVATE_NO_STORE);
    if (row.r2_key) {
      r2Bucket = env.PRODUCT_IMAGES;
      r2Key = row.r2_key.replace(/^\/+/, "");
    }
    if (row.url) allowedCdnUrl = row.url;
  } else if (source === "order_media") {
    const assetId = cleanText(url.searchParams.get("assetId"), 64);
    if (!assetId) return h.jsonResponse(request, { error: "无效的素材 ID" }, 400, PRIVATE_NO_STORE);
    const row = await h.d1First<{ original_key: string; public_key: string | null; visibility: string; media_type: string }>(
      env,
      { endpoint: "/admin/orders/:order_number/image-blob", label: "image_blob_order_media", limit: 1 },
      `SELECT ma.original_key, ma.public_key, ma.visibility, ma.media_type
       FROM media_asset_orders mao
       JOIN media_assets ma ON ma.id = mao.asset_id
       WHERE mao.order_number = ?
         AND mao.asset_id = ?
         AND mao.relationship_status = 'active'
         AND ma.media_type = 'image'
         AND ma.upload_status = 'ready'
         AND ma.deleted_at IS NULL
       LIMIT 1`,
      [orderNumber, assetId],
    );
    if (!row) return h.jsonResponse(request, { error: "未找到该订单关联素材图片" }, 404, PRIVATE_NO_STORE);
    if (row.public_key && row.visibility === "public") {
      r2Bucket = env.PRODUCT_IMAGES;
      r2Key = row.public_key.replace(/^\/+/, "");
    } else if (row.original_key) {
      r2Bucket = env.MEDIA_PRIVATE;
      r2Key = row.original_key.replace(/^\/+/, "");
    }
  } else {
    return h.jsonResponse(request, { error: "不支持的图片来源类型" }, 400, PRIVATE_NO_STORE);
  }

  // Prefer direct R2 binding lookup (zero external HTTP fetch).
  if (!r2Key && allowedCdnUrl) {
    try {
      const parsed = new URL(allowedCdnUrl);
      const expectedOrigin = new URL(h.imageBaseUrl).origin;
      const localOrigin = env.MEDIA_LOCAL_ORIGIN ? new URL(env.MEDIA_LOCAL_ORIGIN).origin : "";
      if ((parsed.origin === expectedOrigin || (localOrigin && parsed.origin === localOrigin)) && parsed.pathname.length > 1) {
        r2Bucket = env.PRODUCT_IMAGES;
        r2Key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      }
    } catch {
      // Fall through to strict origin check below.
    }
  }

  if (r2Bucket && r2Key) {
    const object = await r2Bucket.get(r2Key);
    if (object) {
      const contentType = object.httpMetadata?.contentType || "image/jpeg";
      if (!contentType.toLowerCase().startsWith("image/")) {
        return h.jsonResponse(request, { error: "目标文件不是图片格式" }, 400, PRIVATE_NO_STORE);
      }
      return new Response(object.body, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          ...PRIVATE_NO_STORE,
        },
      });
    }
  }

  // Strictly-bounded fallback: ONLY allow the verified first-party R2 CDN origin.
  if (allowedCdnUrl) {
    let parsed: URL;
    try {
      parsed = new URL(allowedCdnUrl);
    } catch {
      return h.jsonResponse(request, { error: "图片地址无效" }, 400, PRIVATE_NO_STORE);
    }
    const expectedOrigin = new URL(h.imageBaseUrl).origin;
    if (parsed.origin !== expectedOrigin || parsed.protocol !== "https:") {
      return h.jsonResponse(request, { error: "不允许读取非本站受控图床的图片地址" }, 403, PRIVATE_NO_STORE);
    }
    const upstream = await fetch(parsed.toString(), {
      cache: "no-store",
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(10_000)
        : undefined,
    });
    const contentType = upstream.headers.get("content-type") || "";
    if (!upstream.ok || !contentType.toLowerCase().startsWith("image/")) {
      return h.jsonResponse(request, { error: "读取商品图片失败" }, 502, PRIVATE_NO_STORE);
    }
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        ...PRIVATE_NO_STORE,
      },
    });
  }

  return h.jsonResponse(request, { error: "未找到商品图片对象" }, 404, PRIVATE_NO_STORE);
}

export async function handleAdminOrderDeleteV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const existing = await h.d1First<Pick<OrderRowV2, "id" | "status" | "payment_confirmed_at">>(
    env,
    { endpoint: "/admin/orders/:order_number", label: "admin_order_id_by_number", limit: 1, offset: 0 },
    "SELECT id, status, payment_confirmed_at FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!existing) return h.jsonResponse(request, { error: "未找到订单" }, 404, PRIVATE_NO_STORE);

  if (!canDeleteAdminOrder(existing)) {
    return h.jsonResponse(
      request,
      { error: "已付款、已发货或已完成订单不允许删除，请保留真实交易记录。" },
      409,
      PRIVATE_NO_STORE,
    );
  }

  const results = await env.DB.batch([
    env.DB.prepare("UPDATE crm_order_links SET relationship_status = 'unavailable', updated_at = CURRENT_TIMESTAMP WHERE order_number = ?").bind(orderNumber),
    env.DB.prepare("UPDATE media_asset_orders SET relationship_status = 'unavailable', updated_at = CURRENT_TIMESTAMP WHERE order_number = ?").bind(orderNumber),
    env.DB.prepare("DELETE FROM order_items WHERE order_id = ?").bind(existing.id),
    env.DB.prepare("DELETE FROM orders WHERE id = ?").bind(existing.id),
  ]);
  const deleted = results[3]?.meta?.changes ?? 0;
  if (!deleted) return h.jsonResponse(request, { error: "订单删除失败" }, 500, PRIVATE_NO_STORE);
  return h.jsonResponse(request, { ok: true, deleted: true, orderNumber }, 200, PRIVATE_NO_STORE);
}

type EditItemInput = {
  id?: number;
  product_code: string;
  size: string;
  quantity: number;
  unit_price: number;
  color?: string | null;
};

export async function handleAdminOrderPatchV2(
  request: Request,
  env: AdminOrdersV2Env,
  orderNumber: string,
  h: AdminOrdersV2Helpers,
): Promise<Response> {
  const body = await h.readBoundedJson(request);
  if (!isRecord(body)) {
    return h.jsonResponse(request, { error: "请求数据无效" }, 400, PRIVATE_NO_STORE);
  }

  const action = cleanText(body.action, 40);
  const idempotencyKey = cleanText(body.idempotencyKey, 120) || null;
  const actor = cleanText(body.actor, 80) || "admin";

  // Duplicate submission check by idempotency key
  if (idempotencyKey) {
    try {
      const prior = await h.d1First<{ event_id: string; order_number: string }>(
        env,
        { endpoint: "/admin/orders/:order_number", label: "order_edit_idempotency_check", limit: 1 },
        "SELECT event_id, order_number FROM order_change_events WHERE idempotency_key = ? LIMIT 1",
        [idempotencyKey],
      );
      if (prior && prior.order_number === orderNumber) {
        const order = await readAdminOrderDetailV2(env, orderNumber, h);
        return h.jsonResponse(request, { order, eventId: prior.event_id, deduplicated: true }, 200, PRIVATE_NO_STORE);
      }
      if (prior) {
        return h.jsonResponse(request, { error: "幂等键冲突，请刷新后重试" }, 409, PRIVATE_NO_STORE);
      }
    } catch {
      // Fallback if table absent in minimal test mock.
    }
  }

  const existing = await h.d1First<OrderRowV2>(
    env,
    { endpoint: "/admin/orders/:order_number", label: "admin_order_before_patch", limit: 1 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!existing) return h.jsonResponse(request, { error: "未找到订单" }, 404, PRIVATE_NO_STORE);

  const currentVersion = Number(existing.edit_version ?? 1);
  const expectedVersionRaw = body.expectedEditVersion !== undefined ? parseFiniteNumber(body.expectedEditVersion) : null;
  const expectedUpdatedAt = cleanText(body.expectedUpdatedAt, 60);

  if (expectedVersionRaw !== null && expectedVersionRaw !== currentVersion) {
    return h.jsonResponse(
      request,
      {
        error: "订单已被其他操作更新，为防止覆盖请刷新最新数据后再修改。",
        code: "ORDER_CONFLICT",
        currentEditVersion: currentVersion,
        currentUpdatedAt: existing.updated_at,
      },
      409,
      PRIVATE_NO_STORE,
    );
  }
  if (expectedUpdatedAt && expectedUpdatedAt !== existing.updated_at) {
    return h.jsonResponse(
      request,
      {
        error: "订单已被其他操作更新，为防止覆盖请刷新最新数据后再修改。",
        code: "ORDER_CONFLICT",
        currentEditVersion: currentVersion,
        currentUpdatedAt: existing.updated_at,
      },
      409,
      PRIVATE_NO_STORE,
    );
  }

  const nextVersion = currentVersion + 1;
  const nextUpdatedAt = h.nextTimestamp(existing.updated_at);
  const eventId = crypto.randomUUID();
  const prevFinalTotal = Number(existing.final_total ?? existing.total ?? 0);

  // 1) Confirm Payment (supports explicit incremental paymentIncrement OR cumulative paidAmount; idempotent & minor-unit exact)
  if (action === "confirm_payment") {
    if (existing.status === "cancelled") {
      return h.jsonResponse(request, { error: "已取消订单不能确认到账" }, 409, PRIVATE_NO_STORE);
    }
    const beforeAmounts = computeOrderAmounts(existing);
    if (
      beforeAmounts.simpleStatus === "paid"
      && beforeAmounts.remainingBalanceCents === 0
      && !beforeAmounts.paidAmountUnknown
    ) {
      return h.jsonResponse(request, { error: "该订单已全额确认收款，不可重复确认付款。" }, 409, PRIVATE_NO_STORE);
    }

    const hasIncrement = body.paymentIncrement !== undefined && body.paymentIncrement !== null && body.paymentIncrement !== "";
    const hasCumulative = body.paidAmount !== undefined && body.paidAmount !== null && body.paidAmount !== "";
    let nextPaidAmount: number | null = beforeAmounts.paidAmount;
    let nextPaidCents: number | null = beforeAmounts.paidAmountCents;

    if (hasIncrement) {
      const incrementInput = parseFiniteNumber(body.paymentIncrement);
      if (incrementInput === null || incrementInput <= 0 || incrementInput > 1_000_000) {
        return h.jsonResponse(request, { error: "本次新增收款金额必须为大于 0 的有效金额。" }, 400, PRIVATE_NO_STORE);
      }
      const incrementCents = toMinorUnits(incrementInput);
      const basePaidCents = beforeAmounts.paidAmountCents ?? 0;
      nextPaidCents = basePaidCents + incrementCents;
      nextPaidAmount = fromMinorUnits(nextPaidCents);
    } else if (hasCumulative) {
      const paidAmountInput = parseFiniteNumber(body.paidAmount);
      if (paidAmountInput === null || paidAmountInput < 0 || paidAmountInput > 1_000_000) {
        return h.jsonResponse(request, { error: "实付金额必须为有效的非负金额。" }, 400, PRIVATE_NO_STORE);
      }
      nextPaidCents = toMinorUnits(paidAmountInput);
      nextPaidAmount = fromMinorUnits(nextPaidCents);
    }

    const isSettledInFull =
      nextPaidCents === null
      || nextPaidCents >= beforeAmounts.orderTotalCents;

    const targetStatus: RawOrderStatus = isSettledInFull
      ? (existing.status === "shipped" || existing.status === "completed" ? existing.status : "payment_confirmed")
      : (existing.status === "shipped" || existing.status === "completed" ? existing.status : (existing.status === "payment_confirmed" ? "payment_confirmed" : existing.status));

    const nextPaymentConfirmedAt = isSettledInFull
      ? (existing.payment_confirmed_at || nextUpdatedAt)
      : existing.payment_confirmed_at;

    const changedFields: string[] = [];
    if (nextPaymentConfirmedAt !== existing.payment_confirmed_at) changedFields.push("payment_confirmed_at");
    if (targetStatus !== existing.status) changedFields.push("status");
    if (nextPaidAmount !== (existing.paid_amount ?? null)) changedFields.push("paid_amount");
    if (changedFields.length === 0) changedFields.push("payment_confirmed_at");

    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders
         SET status = ?,
             payment_confirmed_at = ?,
             paid_amount = ?,
             edit_version = ?,
             updated_at = ?
         WHERE id = ? AND edit_version = ? AND updated_at = ?`,
      ).bind(targetStatus, nextPaymentConfirmedAt, nextPaidAmount, nextVersion, nextUpdatedAt, existing.id, currentVersion, existing.updated_at),
      env.DB.prepare(
        `INSERT INTO order_change_events (
           event_id, idempotency_key, order_id, order_number, action, actor,
           changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(
        eventId, idempotencyKey, existing.id, orderNumber, "confirm_payment", actor,
        JSON.stringify(changedFields),
        JSON.stringify({ status: existing.status, payment_confirmed_at: existing.payment_confirmed_at, paid_amount: existing.paid_amount ?? null }),
        JSON.stringify({ status: targetStatus, payment_confirmed_at: nextPaymentConfirmedAt, paid_amount: nextPaidAmount }),
        prevFinalTotal, prevFinalTotal, existing.currency, cleanText(body.note, 300), nextUpdatedAt,
        existing.id, nextVersion, nextUpdatedAt,
      ),
    ]);
    if (!Number(results[0]?.meta?.changes ?? 0)) {
      return h.jsonResponse(request, { error: "并发更新冲突，请刷新后重试。", code: "ORDER_CONFLICT" }, 409, PRIVATE_NO_STORE);
    }
    const updated = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: updated, eventId }, 200, PRIVATE_NO_STORE);
  }

  // 2) Confirm Shipment
  if (action === "confirm_shipment") {
    if (existing.status === "cancelled" || existing.status === "completed") {
      return h.jsonResponse(request, { error: "已取消或已完成订单不能确认发货" }, 409, PRIVATE_NO_STORE);
    }
    const trackingCarrier = cleanText(body.trackingCarrier, 120) || existing.tracking_carrier || "";
    const trackingNumber = cleanText(body.trackingNumber, 120) || existing.tracking_number || "";
    const changedFields = ["status", "tracking_carrier", "tracking_number"];
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders
         SET status = 'shipped',
             tracking_carrier = ?,
             tracking_number = ?,
             shipped_at = COALESCE(shipped_at, ?),
             edit_version = ?,
             updated_at = ?
         WHERE id = ? AND edit_version = ? AND updated_at = ?`,
      ).bind(trackingCarrier, trackingNumber, nextUpdatedAt, nextVersion, nextUpdatedAt, existing.id, currentVersion, existing.updated_at),
      env.DB.prepare(
        `INSERT INTO order_change_events (
           event_id, idempotency_key, order_id, order_number, action, actor,
           changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(
        eventId, idempotencyKey, existing.id, orderNumber, "confirm_shipment", actor,
        JSON.stringify(changedFields),
        JSON.stringify({ status: existing.status, tracking_carrier: existing.tracking_carrier || "", tracking_number: existing.tracking_number || "" }),
        JSON.stringify({ status: "shipped", tracking_carrier: trackingCarrier, tracking_number: trackingNumber }),
        prevFinalTotal, prevFinalTotal, existing.currency, "", nextUpdatedAt,
        existing.id, nextVersion, nextUpdatedAt,
      ),
    ]);
    if (!Number(results[0]?.meta?.changes ?? 0)) {
      return h.jsonResponse(request, { error: "并发更新冲突，请刷新后重试。", code: "ORDER_CONFLICT" }, 409, PRIVATE_NO_STORE);
    }
    const updated = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: updated, eventId }, 200, PRIVATE_NO_STORE);
  }

  // 3) Complete Order
  if (action === "complete_order") {
    if (existing.status === "cancelled") {
      return h.jsonResponse(request, { error: "已取消订单不能标记为已完成" }, 409, PRIVATE_NO_STORE);
    }
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders
         SET status = 'completed',
             completed_at = COALESCE(completed_at, ?),
             edit_version = ?,
             updated_at = ?
         WHERE id = ? AND edit_version = ? AND updated_at = ?`,
      ).bind(nextUpdatedAt, nextVersion, nextUpdatedAt, existing.id, currentVersion, existing.updated_at),
      env.DB.prepare(
        `INSERT INTO order_change_events (
           event_id, idempotency_key, order_id, order_number, action, actor,
           changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(
        eventId, idempotencyKey, existing.id, orderNumber, "complete_order", actor,
        JSON.stringify(["status"]),
        JSON.stringify({ status: existing.status }),
        JSON.stringify({ status: "completed" }),
        prevFinalTotal, prevFinalTotal, existing.currency, "", nextUpdatedAt,
        existing.id, nextVersion, nextUpdatedAt,
      ),
    ]);
    if (!Number(results[0]?.meta?.changes ?? 0)) {
      return h.jsonResponse(request, { error: "并发更新冲突，请刷新后重试。", code: "ORDER_CONFLICT" }, 409, PRIVATE_NO_STORE);
    }
    const updated = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: updated, eventId }, 200, PRIVATE_NO_STORE);
  }

  // 4) Cancel Order (preserves payment_confirmed_at & payment records!)
  if (action === "cancel_order") {
    if (existing.status === "completed") {
      return h.jsonResponse(request, { error: "已完成订单不能直接取消" }, 409, PRIVATE_NO_STORE);
    }
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders
         SET status = 'cancelled',
             cancelled_at = COALESCE(cancelled_at, ?),
             edit_version = ?,
             updated_at = ?
         WHERE id = ? AND edit_version = ? AND updated_at = ?`,
      ).bind(nextUpdatedAt, nextVersion, nextUpdatedAt, existing.id, currentVersion, existing.updated_at),
      env.DB.prepare(
        `INSERT INTO order_change_events (
           event_id, idempotency_key, order_id, order_number, action, actor,
           changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(
        eventId, idempotencyKey, existing.id, orderNumber, "cancel_order", actor,
        JSON.stringify(["status"]),
        JSON.stringify({ status: existing.status }),
        JSON.stringify({ status: "cancelled" }),
        prevFinalTotal, prevFinalTotal, existing.currency, cleanText(body.note, 300), nextUpdatedAt,
        existing.id, nextVersion, nextUpdatedAt,
      ),
    ]);
    if (!Number(results[0]?.meta?.changes ?? 0)) {
      return h.jsonResponse(request, { error: "并发更新冲突，请刷新后重试。", code: "ORDER_CONFLICT" }, 409, PRIVATE_NO_STORE);
    }
    const updated = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: updated, eventId }, 200, PRIVATE_NO_STORE);
  }

  // 5) Update Notes & Tracking (allowed on all existing orders)
  if (action === "update_notes_tracking") {
    const nextNotes = body.notes !== undefined ? cleanText(body.notes, 2000) : (existing.notes || "");
    const nextCarrier = body.trackingCarrier !== undefined ? cleanText(body.trackingCarrier, 120) : (existing.tracking_carrier || "");
    const nextTracking = body.trackingNumber !== undefined ? cleanText(body.trackingNumber, 120) : (existing.tracking_number || "");

    const changedFields: string[] = [];
    if (nextNotes !== (existing.notes || "")) changedFields.push("notes");
    if (nextCarrier !== (existing.tracking_carrier || "")) changedFields.push("tracking_carrier");
    if (nextTracking !== (existing.tracking_number || "")) changedFields.push("tracking_number");

    if (changedFields.length === 0) {
      const unchanged = await readAdminOrderDetailV2(env, orderNumber, h);
      return h.jsonResponse(request, { order: unchanged, unchanged: true }, 200, PRIVATE_NO_STORE);
    }

    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders
         SET notes = ?, tracking_carrier = ?, tracking_number = ?, edit_version = ?, updated_at = ?
         WHERE id = ? AND edit_version = ? AND updated_at = ?`,
      ).bind(nextNotes, nextCarrier, nextTracking, nextVersion, nextUpdatedAt, existing.id, currentVersion, existing.updated_at),
      env.DB.prepare(
        `INSERT INTO order_change_events (
           event_id, idempotency_key, order_id, order_number, action, actor,
           changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(
        eventId, idempotencyKey, existing.id, orderNumber, "update_notes_tracking", actor,
        JSON.stringify(changedFields),
        JSON.stringify({ notes: existing.notes || "", tracking_carrier: existing.tracking_carrier || "", tracking_number: existing.tracking_number || "" }),
        JSON.stringify({ notes: nextNotes, tracking_carrier: nextCarrier, tracking_number: nextTracking }),
        prevFinalTotal, prevFinalTotal, existing.currency, "", nextUpdatedAt,
        existing.id, nextVersion, nextUpdatedAt,
      ),
    ]);
    if (!Number(results[0]?.meta?.changes ?? 0)) {
      return h.jsonResponse(request, { error: "并发更新冲突，请刷新后重试。", code: "ORDER_CONFLICT" }, 409, PRIVATE_NO_STORE);
    }
    const updated = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: updated, eventId }, 200, PRIVATE_NO_STORE);
  }

  // 6) Full Order Edit (Items + Customer/Address + Shipping + Discount + Manual Shipping)
  if (action !== "edit_order") {
    return h.jsonResponse(request, { error: "不支持的操作类型" }, 400, PRIVATE_NO_STORE);
  }

  if (!canEditAdminOrderCore(existing)) {
    return h.jsonResponse(
      request,
      {
        error: "已发货、已完成或已取消订单不允许修改商品明细、收货地址及订单金额（仅可更新备注或物流单号）。",
        code: "ORDER_STATUS_LOCKED",
      },
      409,
      PRIVATE_NO_STORE,
    );
  }

  // Load current order items to verify ownership & preserve snapshots for historical/delisted products.
  const { results: currentItems = [] } = await h.d1All<OrderItemRowV2>(
    env,
    { endpoint: "/admin/orders/:order_number", label: "admin_order_items_before_edit" },
    "SELECT * FROM order_items WHERE order_id = ? ORDER BY id",
    [existing.id],
  );
  const currentItemsById = new Map(currentItems.map((item) => [item.id, item]));

  // Validate customer & shipping address fields
  const customerInput = isRecord(body.customer) ? body.customer : {};
  const nextCustomerName = customerInput.customer_name !== undefined ? cleanText(customerInput.customer_name, 120) : existing.customer_name;
  const nextEmail = customerInput.email !== undefined ? cleanText(customerInput.email, 160) : existing.email;
  const nextPhone = customerInput.phone !== undefined ? cleanText(customerInput.phone, 60) : existing.phone;
  const nextCountryCode = customerInput.country_code !== undefined
    ? cleanText(customerInput.country_code, 8).toUpperCase()
    : existing.country_code;
  const nextCountryName = customerInput.country_name !== undefined && cleanText(customerInput.country_name, 120)
    ? cleanText(customerInput.country_name, 120)
    : (getCheckoutCountryName(nextCountryCode) || existing.country_name);
  const nextAddressLine1 = customerInput.address_line1 !== undefined ? cleanText(customerInput.address_line1, 200) : existing.address_line1;
  const nextAddressLine2 = customerInput.address_line2 !== undefined ? (cleanText(customerInput.address_line2, 200) || null) : existing.address_line2;
  const nextCity = customerInput.city !== undefined ? cleanText(customerInput.city, 120) : existing.city;
  const nextCounty = customerInput.county !== undefined ? (cleanText(customerInput.county, 120) || null) : existing.county;
  const nextPostcode = customerInput.postcode !== undefined ? cleanText(customerInput.postcode, 40) : existing.postcode;
  const nextNotes = body.notes !== undefined ? cleanText(body.notes, 2000) : (existing.notes || "");

  if (!nextCustomerName || !nextEmail || !nextPhone || !nextCountryCode || !nextAddressLine1 || !nextCity || !nextPostcode) {
    return h.jsonResponse(request, { error: "收件人姓名、邮箱、电话、国家、地址 1、城市及邮编均为必填项。" }, 400, PRIVATE_NO_STORE);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    return h.jsonResponse(request, { error: "客户邮箱格式无效。" }, 400, PRIVATE_NO_STORE);
  }
  const countryChanged = nextCountryCode !== existing.country_code;
  if (countryChanged) {
    const targetCountryCurrency = getCheckoutCurrency(nextCountryCode, existing.currency);
    if (targetCountryCurrency !== existing.currency) {
      return h.jsonResponse(
        request,
        {
          error: `目标配送国家 (${nextCountryCode}) 对应币种为 ${targetCountryCurrency}，与原订单币种 (${existing.currency}) 不一致。系统不支持跨币种直接换算，请保持同币种国家或另建对应币种订单。`,
          code: "CROSS_CURRENCY_COUNTRY_MISMATCH",
        },
        400,
        PRIVATE_NO_STORE,
      );
    }
  }

  // Validate items
  const rawItems = Array.isArray(body.items) ? body.items : null;
  if (!rawItems || rawItems.length === 0 || rawItems.length > 50) {
    return h.jsonResponse(request, { error: "订单至少需要保留 1 件商品，最多 50 件。" }, 400, PRIVATE_NO_STORE);
  }

  const parsedItems: EditItemInput[] = [];
  const newProductCodes = new Set<string>();
  const existingItemIdsSeen = new Set<number>();

  for (const entry of rawItems) {
    if (!isRecord(entry)) {
      return h.jsonResponse(request, { error: "商品明细格式无效。" }, 400, PRIVATE_NO_STORE);
    }
    const idRaw = entry.id !== undefined && entry.id !== null ? parseFiniteNumber(entry.id) : null;
    const productCode = cleanText(entry.product_code, 80);
    const size = cleanText(entry.size, 60);
    const qty = parseFiniteNumber(entry.quantity);
    const unitPrice = parseFiniteNumber(entry.unit_price);
    const color = entry.color !== undefined ? (cleanText(entry.color, 60) || null) : undefined;

    if (!size) return h.jsonResponse(request, { error: "每件商品都必须指定尺码。" }, 400, PRIVATE_NO_STORE);
    if (qty === null || !Number.isInteger(qty) || qty < 1 || qty > 99) {
      return h.jsonResponse(request, { error: "商品数量必须为 1–99 之间的整数。" }, 400, PRIVATE_NO_STORE);
    }
    if (unitPrice === null || unitPrice < 0 || unitPrice > 100_000) {
      return h.jsonResponse(request, { error: "商品单价必须为有效的非负金额。" }, 400, PRIVATE_NO_STORE);
    }

    if (idRaw !== null) {
      if (!Number.isInteger(idRaw) || !currentItemsById.has(idRaw)) {
        return h.jsonResponse(request, { error: `商品明细 ID ${idRaw} 不属于当前订单。` }, 400, PRIVATE_NO_STORE);
      }
      if (existingItemIdsSeen.has(idRaw)) {
        return h.jsonResponse(request, { error: "请求中包含重复的原订单商品明细 ID。" }, 400, PRIVATE_NO_STORE);
      }
      existingItemIdsSeen.add(idRaw);
      const original = currentItemsById.get(idRaw)!;
      parsedItems.push({
        id: idRaw,
        product_code: original.product_code,
        size,
        quantity: qty,
        unit_price: roundOrderMoney(unitPrice),
        color: color === undefined ? original.color : color,
      });
    } else {
      if (!productCode) {
        return h.jsonResponse(request, { error: "新增商品必须提供有效的商品编号 (product_code)。" }, 400, PRIVATE_NO_STORE);
      }
      newProductCodes.add(productCode);
      parsedItems.push({
        product_code: productCode,
        size,
        quantity: qty,
        unit_price: roundOrderMoney(unitPrice),
        color: color ?? null,
      });
    }
  }

  // Verify newly added products & sizes against real catalog (never hardcode M/L/XL/XXL)
  const newProductsByCode = new Map<string, ProductRowBrief>();
  const newProductSizesByCode = new Map<string, string[]>();
  const newProductImageByCode = new Map<string, string | null>();

  if (newProductCodes.size > 0) {
    const codeList = Array.from(newProductCodes);
    const placeholders = codeList.map(() => "?").join(", ");
    const { results: prodRows = [] } = await h.d1All<ProductRowBrief>(
      env,
      { endpoint: "/admin/orders/:order_number", label: "admin_order_edit_new_products", limit: codeList.length },
      `SELECT id, product_code, slug, title, price_gbp, price_eur, price_usd, status
       FROM products
       WHERE product_code IN (${placeholders})`,
      codeList,
    );
    for (const prod of prodRows) newProductsByCode.set(prod.product_code, prod);
    for (const code of codeList) {
      if (!newProductsByCode.has(code)) {
        return h.jsonResponse(request, { error: `新增商品 ${code} 不存在于商品目录中。` }, 400, PRIVATE_NO_STORE);
      }
    }

    const { results: optRows = [] } = await h.d1All<{ product_code: string; option_value: string }>(
      env,
      { endpoint: "/admin/orders/:order_number", label: "admin_order_edit_new_sizes", limit: codeList.length * 20 },
      `SELECT product_code, option_value
       FROM product_options
       WHERE product_code IN (${placeholders}) AND LOWER(option_name) = 'size'
       ORDER BY product_code, position, id`,
      codeList,
    );
    for (const row of optRows) {
      const list = newProductSizesByCode.get(row.product_code) || [];
      const val = cleanText(row.option_value, 60);
      if (val) list.push(val);
      newProductSizesByCode.set(row.product_code, list);
    }

    const { results: imgRows = [] } = await h.d1All<{ product_code: string; image_key: string; image_url: string | null }>(
      env,
      { endpoint: "/admin/orders/:order_number", label: "admin_order_edit_new_images", limit: codeList.length * 5 },
      `SELECT product_code, image_key, image_url
       FROM product_images
       WHERE product_code IN (${placeholders})
       ORDER BY product_code, position ASC, id ASC`,
      codeList,
    );
    for (const img of imgRows) {
      if (newProductImageByCode.has(img.product_code)) continue;
      const urlResolved = img.image_url || (img.image_key ? `${h.imageBaseUrl}/${img.image_key.replace(/^\/+/, "")}` : null);
      newProductImageByCode.set(img.product_code, urlResolved);
    }
  }

  // Build final normalized items with snapshot preservation & server-recalculated line totals
  const finalItems: Array<{
    existingId?: number;
    product_code: string;
    title: string;
    slug: string;
    product_url: string;
    image_url: string | null;
    size: string;
    color: string | null;
    quantity: number;
    unit_price: number;
    line_total: number;
    currency: CurrencyCode;
  }> = [];

  for (const item of parsedItems) {
    if (item.id !== undefined) {
      const orig = currentItemsById.get(item.id)!;
      const unitCents = toMinorUnits(item.unit_price);
      const lineTotal = fromMinorUnits(computeLineTotalCents(fromMinorUnits(unitCents), item.quantity));
      finalItems.push({
        existingId: orig.id,
        product_code: orig.product_code,
        title: orig.title,
        slug: orig.slug,
        product_url: orig.product_url,
        image_url: orig.image_url,
        size: item.size,
        color: item.color ?? null,
        quantity: item.quantity,
        unit_price: fromMinorUnits(unitCents),
        line_total: lineTotal,
        currency: existing.currency,
      });
    } else {
      const prod = newProductsByCode.get(item.product_code)!;
      const availableSizes = newProductSizesByCode.get(item.product_code) || [];
      let verifiedSize = item.size;
      if (availableSizes.length > 0) {
        const matched = resolveAvailableSizeMatch(item.size, availableSizes);
        if (!matched) {
          return h.jsonResponse(
            request,
            { error: `新增商品 ${prod.product_code} 的尺码 "${item.size}" 不在可用尺码列表（${availableSizes.join(" / ")}）中。` },
            400,
            PRIVATE_NO_STORE,
          );
        }
        verifiedSize = matched;
      }
      const unitCents = toMinorUnits(item.unit_price);
      const lineTotal = fromMinorUnits(computeLineTotalCents(fromMinorUnits(unitCents), item.quantity));
      finalItems.push({
        product_code: prod.product_code,
        title: prod.title,
        slug: prod.slug,
        product_url: `${h.storefrontBaseUrl}/product/${encodeURIComponent(prod.slug)}`,
        image_url: newProductImageByCode.get(prod.product_code) ?? null,
        size: verifiedSize,
        color: item.color ?? null,
        quantity: item.quantity,
        unit_price: fromMinorUnits(unitCents),
        line_total: lineTotal,
        currency: existing.currency,
      });
    }
  }

  // Server-authoritative integer-minor-unit subtotal, discount, shipping quote & manual shipping fee
  const subtotalCents = finalItems.reduce((sum, item) => sum + computeLineTotalCents(item.unit_price, item.quantity), 0);
  const subtotal = fromMinorUnits(subtotalCents);

  const discountInput = body.discount !== undefined ? parseFiniteNumber(body.discount) : Number(existing.discount ?? 0);
  if (discountInput === null || discountInput < 0) {
    return h.jsonResponse(request, { error: "折扣金额不能为负数。" }, 400, PRIVATE_NO_STORE);
  }
  const discountCents = toMinorUnits(discountInput);
  if (discountCents > subtotalCents) {
    return h.jsonResponse(request, { error: "折扣金额不能超过商品小计。" }, 400, PRIVATE_NO_STORE);
  }
  const discount = fromMinorUnits(discountCents);

  const nextShippingMethodId = body.shippingMethodId !== undefined
    ? cleanText(body.shippingMethodId, 80)
    : existing.shipping_method_id;

  const useManualShipping = body.shippingFeeIsManual !== undefined
    ? Boolean(body.shippingFeeIsManual)
    : Boolean(existing.shipping_fee_is_manual);

  const prevSubtotalCents = toMinorUnits(existing.subtotal ?? 0);
  const prevDiscountCents = toMinorUnits(existing.discount ?? 0);
  const prevManualFlag = Boolean(existing.shipping_fee_is_manual);
  const prevManualFeeCents = existing.manual_shipping_fee !== null && existing.manual_shipping_fee !== undefined
    ? toMinorUnits(existing.manual_shipping_fee)
    : null;
  const incomingManualFeeRaw = useManualShipping
    ? (body.manualShippingFee !== undefined ? parseFiniteNumber(body.manualShippingFee) : (existing.manual_shipping_fee ?? existing.shipping_fee))
    : null;

  if (useManualShipping && (incomingManualFeeRaw === null || incomingManualFeeRaw < 0 || incomingManualFeeRaw > 10_000)) {
    return h.jsonResponse(request, { error: "手动运费必须为有效的非负金额。" }, 400, PRIVATE_NO_STORE);
  }

  const shippingMethodChanged = nextShippingMethodId !== existing.shipping_method_id;
  const pricingInputsChanged =
    subtotalCents !== prevSubtotalCents
    || discountCents !== prevDiscountCents
    || countryChanged
    || shippingMethodChanged
    || useManualShipping !== prevManualFlag
    || (useManualShipping && toMinorUnits(incomingManualFeeRaw) !== prevManualFeeCents);

  let nextShippingMethodLabel = existing.shipping_method_label;
  let nextShippingEstimate = existing.shipping_estimate;
  let quotedShippingFee: number | null = existing.quoted_shipping_fee ?? existing.shipping_fee;
  const manualShippingFee: number | null = useManualShipping ? fromMinorUnits(toMinorUnits(incomingManualFeeRaw)) : null;
  let effectiveShippingFee: number = fromMinorUnits(toMinorUnits(existing.shipping_fee));

  if (pricingInputsChanged) {
    // Only recalculate shipping when pricing/items/country/shipping-method actually changed.
    // Editing customer name/phone/address text within the same country NEVER alters historical shipping fees!
    const eligibilitySubtotal = fromMinorUnits(Math.max(0, subtotalCents - discountCents));
    const deliveryOpt = isShippingPlanId(nextShippingMethodId)
      ? getDeliveryOption(nextShippingMethodId, nextCountryCode, existing.currency)
      : null;

    if (deliveryOpt && deliveryOpt.currency === existing.currency) {
      nextShippingMethodLabel = deliveryOpt.label;
      nextShippingEstimate = deliveryOpt.estimate || "";
      const calculated = getDeliveryOptionPrice(nextShippingMethodId, eligibilitySubtotal, existing.currency, nextCountryCode);
      if (calculated !== null) quotedShippingFee = fromMinorUnits(toMinorUnits(calculated));
    } else if (isShippingMethodId(nextShippingMethodId)) {
      const legacyMethod = getShippingMethod(nextShippingMethodId as ShippingMethodId);
      nextShippingMethodLabel = legacyMethod.label;
      nextShippingEstimate = legacyMethod.estimate;
      quotedShippingFee = fromMinorUnits(
        toMinorUnits(getShippingPrice(nextShippingMethodId as ShippingMethodId, eligibilitySubtotal, existing.currency, nextCountryCode)),
      );
    } else if (shippingMethodChanged) {
      return h.jsonResponse(
        request,
        { error: "所选物流方式不支持当前配送国家或原订单币种，请重新选择或使用手动运费。" },
        400,
        PRIVATE_NO_STORE,
      );
    }

    effectiveShippingFee = useManualShipping
      ? (manualShippingFee ?? 0)
      : fromMinorUnits(toMinorUnits(quotedShippingFee ?? existing.shipping_fee));
  }

  const totals = pricingInputsChanged
    ? computeDraftOrderTotals({
        items: finalItems,
        discount,
        shippingFee: effectiveShippingFee,
        paymentFeeRate: Number(existing.payment_fee_rate ?? 0),
      })
    : {
        subtotal: fromMinorUnits(toMinorUnits(existing.subtotal)),
        discount: fromMinorUnits(toMinorUnits(existing.discount ?? 0)),
        shippingFee: effectiveShippingFee,
        total: fromMinorUnits(toMinorUnits(existing.total)),
        paymentFee: fromMinorUnits(toMinorUnits(existing.payment_fee ?? 0)),
        finalTotal: fromMinorUnits(toMinorUnits(existing.final_total ?? existing.total)),
      };
  const nextTotal = totals.total;
  const nextPaymentFee = totals.paymentFee;
  const nextFinalTotal = totals.finalTotal;

  // Build diff for audit log
  const changedFields: string[] = [];
  const beforeDiff: Record<string, unknown> = {};
  const afterDiff: Record<string, unknown> = {};

  const trackField = (key: string, beforeVal: unknown, afterVal: unknown) => {
    if (JSON.stringify(beforeVal) !== JSON.stringify(afterVal)) {
      changedFields.push(key);
      beforeDiff[key] = beforeVal;
      afterDiff[key] = afterVal;
    }
  };

  trackField("customer_name", existing.customer_name, nextCustomerName);
  trackField("email", existing.email, nextEmail);
  trackField("phone", existing.phone, nextPhone);
  trackField("country_code", existing.country_code, nextCountryCode);
  trackField("address_line1", existing.address_line1, nextAddressLine1);
  trackField("address_line2", existing.address_line2 ?? "", nextAddressLine2 ?? "");
  trackField("city", existing.city, nextCity);
  trackField("county", existing.county ?? "", nextCounty ?? "");
  trackField("postcode", existing.postcode, nextPostcode);
  trackField("shipping_method_id", existing.shipping_method_id, nextShippingMethodId);
  trackField("shipping_fee", Number(existing.shipping_fee ?? 0), effectiveShippingFee);
  trackField("discount", Number(existing.discount ?? 0), discount);
  trackField("subtotal", Number(existing.subtotal ?? 0), subtotal);
  trackField("final_total", prevFinalTotal, nextFinalTotal);
  trackField("notes", existing.notes || "", nextNotes);

  const simplifyItems = (list: Array<{ product_code: string; size: string; quantity: number; unit_price: number }>) =>
    list.map((i) => ({ product_code: i.product_code, size: i.size, quantity: i.quantity, unit_price: roundOrderMoney(i.unit_price) }));
  const beforeItemsSimple = simplifyItems(currentItems);
  const afterItemsSimple = simplifyItems(finalItems);
  if (JSON.stringify(beforeItemsSimple) !== JSON.stringify(afterItemsSimple)) {
    changedFields.push("items");
    beforeDiff.items = beforeItemsSimple;
    afterDiff.items = afterItemsSimple;
  }

  const syncCrmAddress = body.syncCrmAddress === true;
  if (syncCrmAddress) {
    changedFields.push("crm_address_sync");
    afterDiff.crm_address_sync = true;
  }

  if (changedFields.length === 0) {
    const unchanged = await readAdminOrderDetailV2(env, orderNumber, h);
    return h.jsonResponse(request, { order: unchanged, unchanged: true }, 200, PRIVATE_NO_STORE);
  }

  // Preserve existing order_items.id in place so media_asset_orders.order_item_id bindings stay intact across edits.
  const keptExistingIds = new Set(
    finalItems.map((item) => item.existingId).filter((id): id is number => typeof id === "number"),
  );
  const removedExistingIds = currentItems.filter((orig) => !keptExistingIds.has(orig.id)).map((orig) => orig.id);
  const itemMutations: D1PreparedStatement[] = [
    ...removedExistingIds.map((removedId) =>
      env.DB.prepare(
        `DELETE FROM order_items
         WHERE id = ? AND order_id = ?
           AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
      ).bind(removedId, existing.id, existing.id, nextVersion, nextUpdatedAt),
    ),
    ...finalItems.map((item) =>
      item.existingId !== undefined
        ? env.DB.prepare(
            `UPDATE order_items
             SET size = ?, color = ?, quantity = ?, unit_price = ?, line_total = ?
             WHERE id = ? AND order_id = ?
               AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
          ).bind(
            item.size,
            item.color,
            item.quantity,
            item.unit_price,
            item.line_total,
            item.existingId,
            existing.id,
            existing.id,
            nextVersion,
            nextUpdatedAt,
          )
        : env.DB.prepare(
            `INSERT INTO order_items (
               order_id, product_code, title, slug, product_url, image_url,
               size, color, quantity, unit_price, line_total, currency
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
          ).bind(
            existing.id,
            item.product_code,
            item.title,
            item.slug,
            item.product_url,
            item.image_url,
            item.size,
            item.color,
            item.quantity,
            item.unit_price,
            item.line_total,
            item.currency,
            existing.id,
            nextVersion,
            nextUpdatedAt,
          ),
    ),
  ];

  // Atomic batch guarded by edit_version + updated_at optimistic lock!
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE orders
       SET customer_name = ?,
           email = ?,
           phone = ?,
           country_code = ?,
           country_name = ?,
           address_line1 = ?,
           address_line2 = ?,
           city = ?,
           county = ?,
           postcode = ?,
           shipping_method_id = ?,
           shipping_method_label = ?,
           shipping_estimate = ?,
           shipping_fee = ?,
           quoted_shipping_fee = ?,
           manual_shipping_fee = ?,
           shipping_fee_is_manual = ?,
           subtotal = ?,
           discount = ?,
           total = ?,
           payment_fee = ?,
           final_total = ?,
           notes = ?,
           edit_version = ?,
           updated_at = ?
       WHERE id = ? AND edit_version = ? AND updated_at = ?`,
    ).bind(
      nextCustomerName,
      nextEmail,
      nextPhone,
      nextCountryCode,
      nextCountryName,
      nextAddressLine1,
      nextAddressLine2,
      nextCity,
      nextCounty,
      nextPostcode,
      nextShippingMethodId,
      nextShippingMethodLabel,
      nextShippingEstimate,
      effectiveShippingFee,
      quotedShippingFee,
      manualShippingFee,
      useManualShipping ? 1 : 0,
      subtotal,
      discount,
      nextTotal,
      nextPaymentFee,
      nextFinalTotal,
      nextNotes,
      nextVersion,
      nextUpdatedAt,
      existing.id,
      currentVersion,
      existing.updated_at,
    ),
    ...itemMutations,
    env.DB.prepare(
      `INSERT INTO order_change_events (
         event_id, idempotency_key, order_id, order_number, action, actor,
         changed_fields_json, before_json, after_json, before_total, after_total, currency, note, created_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND edit_version = ? AND updated_at = ?)`,
    ).bind(
      eventId,
      idempotencyKey,
      existing.id,
      orderNumber,
      "edit_order",
      actor,
      JSON.stringify(changedFields),
      JSON.stringify(beforeDiff),
      JSON.stringify(afterDiff),
      prevFinalTotal,
      nextFinalTotal,
      existing.currency,
      cleanText(body.editReason, 300),
      nextUpdatedAt,
      existing.id,
      nextVersion,
      nextUpdatedAt,
    ),
  ];

  const batchResults = await env.DB.batch(statements);
  if (!Number(batchResults[0]?.meta?.changes ?? 0)) {
    return h.jsonResponse(
      request,
      { error: "订单已被其他操作并发修改，未覆盖数据，请刷新后重试。", code: "ORDER_CONFLICT" },
      409,
      PRIVATE_NO_STORE,
    );
  }

  // Optional explicit CRM default address sync (NEVER runs unless admin opted in).
  let crmAddressSynced = false;
  if (syncCrmAddress) {
    try {
      const link = await h.d1First<{ customer_id: string }>(
        env,
        { endpoint: "/admin/orders/:order_number", label: "order_edit_crm_link_lookup", limit: 1 },
        "SELECT customer_id FROM crm_order_links WHERE order_number = ? AND relationship_status = 'active' LIMIT 1",
        [orderNumber],
      );
      if (link?.customer_id) {
        const defaultAddr = await h.d1First<{ id: string }>(
          env,
          { endpoint: "/admin/orders/:order_number", label: "order_edit_crm_default_addr", limit: 1 },
          "SELECT id FROM crm_customer_addresses WHERE customer_id = ? AND is_default = 1 LIMIT 1",
          [link.customer_id],
        );
        if (defaultAddr?.id) {
          await h.d1Run(
            env,
            { endpoint: "/admin/orders/:order_number", label: "order_edit_crm_addr_update" },
            `UPDATE crm_customer_addresses
             SET recipient_name = ?, phone = ?, address_line1 = ?, address_line2 = ?,
                 city = ?, county = ?, postcode = ?, country_code = ?, country_name = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
              nextCustomerName, nextPhone, nextAddressLine1, nextAddressLine2 || "",
              nextCity, nextCounty || "", nextPostcode, nextCountryCode, nextCountryName,
              defaultAddr.id,
            ],
          );
        } else {
          await h.d1Run(
            env,
            { endpoint: "/admin/orders/:order_number", label: "order_edit_crm_addr_insert" },
            `INSERT INTO crm_customer_addresses (
               id, customer_id, label, recipient_name, phone, address_line1, address_line2,
               city, county, postcode, country_code, country_name, is_default
             ) VALUES (?, ?, '默认收货地址', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [
              crypto.randomUUID(), link.customer_id, nextCustomerName, nextPhone,
              nextAddressLine1, nextAddressLine2 || "", nextCity, nextCounty || "",
              nextPostcode, nextCountryCode, nextCountryName,
            ],
          );
        }
        crmAddressSynced = true;
      }
    } catch {
      // Do not fail order save if optional CRM address sync encountered an issue.
    }
  }

  const updated = await readAdminOrderDetailV2(env, orderNumber, h);
  return h.jsonResponse(
    request,
    { order: updated, eventId, crmAddressSynced },
    200,
    PRIVATE_NO_STORE,
  );
}
