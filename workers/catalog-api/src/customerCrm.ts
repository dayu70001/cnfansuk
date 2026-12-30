import { mediaV3CaseCategory, mediaV3CasePhotoIds, standaloneMedia, unfiledProductMedia } from "./mediaV3Queries";

type CrmEnv = { DB: D1Database };
type Row = Record<string, unknown>;

const NO_STORE = "private, no-store, max-age=0";
const CUSTOMER_TYPES = new Set(["潜在客户", "新客户", "老客户", "批发客户", "其他"]);
const FIT_PREFERENCES = new Set(["修身", "正常", "宽松", "Oversized", "Baggy", "未确认"]);
const FIT_RESULTS = new Set(["未确认","尚未收到","合适","偏小","偏大","袖长偏短","袖长偏长","裤长偏短","裤长偏长","其他"]);
const PAID_STATUSES = "'payment_confirmed','confirmed','paid','processing','shipped','completed'";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(request: Request, data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": NO_STORE, "Vary": "Authorization, Cookie" } });
}

function fail(request: Request, message: string, status: number) { return json(request, { error: message }, status); }
function text(value: unknown, max = 300) { return typeof value === "string" ? value.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max) : ""; }
function number(value: unknown, min = 0, max = 300) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= min && result <= max ? result : NaN;
}
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
async function body(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 64_000) return null;
  const value: unknown = await request.json().catch(() => null);
  return isRecord(value) ? value : null;
}
function id() { return crypto.randomUUID(); }
function normalizePhone(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  return digits ? `${trimmed.startsWith("+") ? "+" : ""}${digits}` : "";
}
function customerCode() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const random = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase().padStart(6, "0").slice(-6);
  return `CUS-${date}-${random}`;
}
function sqlLike(value: string) { return `%${value.replace(/[\\%_]/g, "\\$&")}%`; }
function safeProductLookup(value: string) {
  const query = value.trim();
  if (!query) return { slug: "", term: "" };
  if (/^https?:\/\//i.test(query) || query.startsWith("/")) {
    try {
      const url = new URL(query.startsWith("/") ? `https://www.cnfans.co.uk${query}` : query);
      if (url.protocol !== "https:" || !["cnfans.co.uk", "www.cnfans.co.uk"].includes(url.hostname.toLowerCase())) return null;
      const parts = url.pathname.split("/").filter(Boolean);
      const index = parts.indexOf("product");
      if (index < 0 || !parts[index + 1]) return null;
      return { slug: decodeURIComponent(parts[index + 1]), term: "" };
    } catch { return null; }
  }
  return { slug: "", term: sqlLike(query) };
}
async function all<T extends Row>(env: CrmEnv, sql: string, values: unknown[] = []) {
  const result = await env.DB.prepare(sql).bind(...values as (string | number | null)[]).all<T>();
  return result.results || [];
}
async function first<T extends Row>(env: CrmEnv, sql: string, values: unknown[] = []) {
  return env.DB.prepare(sql).bind(...values as (string | number | null)[]).first<T>();
}
async function run(env: CrmEnv, sql: string, values: unknown[] = []) {
  return env.DB.prepare(sql).bind(...values as (string | number | null)[]).run();
}

async function listCustomers(request: Request, env: CrmEnv) {
  const url = new URL(request.url);
  const q = text(url.searchParams.get("q"), 100);
  const country = text(url.searchParams.get("country"), 3).toUpperCase();
  const type = text(url.searchParams.get("type"), 40);
  const tag = text(url.searchParams.get("tag"), 40);
  const archived = url.searchParams.get("archived") === "1" ? 1 : 0;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
  const limit = Math.max(1, Math.min(50, Number.parseInt(url.searchParams.get("limit") || "20", 10) || 20));
  const conditions = ["c.is_archived = ?"];
  const values: Array<string | number> = [archived];
  if (q) {
    conditions.push(`(c.name LIKE ? ESCAPE '\\' OR c.nickname LIKE ? ESCAPE '\\' OR c.whatsapp_raw LIKE ? ESCAPE '\\'
      OR c.whatsapp_normalized LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.customer_code LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM crm_order_links l WHERE l.customer_id = c.id AND l.order_number LIKE ? ESCAPE '\\'))`);
    const escaped = sqlLike(q);
    values.push(escaped, escaped, escaped, escaped, escaped, escaped, escaped);
  }
  if (country) { conditions.push("c.country_code = ?"); values.push(country); }
  if (CUSTOMER_TYPES.has(type)) { conditions.push("c.customer_type = ?"); values.push(type); }
  if (tag) { conditions.push("EXISTS (SELECT 1 FROM crm_customer_tags t WHERE t.customer_id = c.id AND t.tag = ? COLLATE NOCASE)"); values.push(tag); }
  const where = conditions.join(" AND ");
  const skipStats = url.searchParams.get("skipStats") === "1";
  const [count, baseRows, total] = await Promise.all([
    first<{ total: number }>(env, `SELECT COUNT(*) AS total FROM crm_customers c WHERE ${where}`, values),
    all(env, `SELECT c.* FROM crm_customers c WHERE ${where} ORDER BY c.updated_at DESC, c.id DESC LIMIT ? OFFSET ?`, [...values, limit, (page - 1) * limit]),
    skipStats
      ? Promise.resolve(null)
      : first<{ total: number; no_recorded_trades: number; new_buyers: number; repeat_buyers: number; archived: number }>(env,
        `SELECT COUNT(*) AS total,
         SUM(CASE WHEN COALESCE(ol.cnt, 0) + COALESCE(mt.cnt, 0) = 0 THEN 1 ELSE 0 END) AS no_recorded_trades,
         SUM(CASE WHEN COALESCE(ol.cnt, 0) + COALESCE(mt.cnt, 0) = 1 THEN 1 ELSE 0 END) AS new_buyers,
         SUM(CASE WHEN COALESCE(ol.cnt, 0) + COALESCE(mt.cnt, 0) > 1 THEN 1 ELSE 0 END) AS repeat_buyers,
         SUM(CASE WHEN c.is_archived = 1 THEN 1 ELSE 0 END) AS archived
         FROM crm_customers c
         LEFT JOIN (
           SELECT l.customer_id, COUNT(*) AS cnt
           FROM crm_order_links l
           JOIN orders o ON o.order_number = l.order_number
           WHERE l.relationship_status = 'active' AND o.status IN (${PAID_STATUSES})
           GROUP BY l.customer_id
         ) ol ON ol.customer_id = c.id
         LEFT JOIN (
           SELECT customer_id, COUNT(*) AS cnt
           FROM crm_manual_transactions
           WHERE confirmed_actual_trade = 1
           GROUP BY customer_id
         ) mt ON mt.customer_id = c.id`),
  ]);

  // Batch enrich ONLY the current page's customers (eliminates 15 correlated subqueries per row)
  const pageIds = baseRows.map((row) => String(row.id));
  const profileByCustomer = new Map<string, { height_cm: unknown; weight_kg: unknown; upper_reference_size: unknown; trouser_reference_size: unknown }>();
  const orderStatsByCustomer = new Map<string, { cnt: number; max_at: string | null }>();
  const manualStatsByCustomer = new Map<string, { cnt: number; max_at: string | null }>();
  const tagsByCustomer = new Map<string, string>();

  if (pageIds.length > 0) {
    const ph = pageIds.map(() => "?").join(",");
    const [wearerRows, orderStatRows, manualStatRows, tagRows] = await Promise.all([
      all(env, `SELECT w.customer_id, p.height_cm, p.weight_kg, p.upper_reference_size, p.trouser_reference_size
        FROM crm_wearers w
        JOIN crm_wearer_size_profiles p ON p.wearer_id = w.id AND p.is_current = 1
        WHERE w.customer_id IN (${ph})
        ORDER BY w.is_default DESC, w.created_at ASC`, pageIds),
      all(env, `SELECT l.customer_id, COUNT(*) AS cnt, MAX(o.created_at) AS max_at
        FROM crm_order_links l
        JOIN orders o ON o.order_number = l.order_number
        WHERE l.customer_id IN (${ph}) AND l.relationship_status = 'active' AND o.status IN (${PAID_STATUSES})
        GROUP BY l.customer_id`, pageIds),
      all(env, `SELECT customer_id, COUNT(*) AS cnt, MAX(occurred_at) AS max_at
        FROM crm_manual_transactions
        WHERE customer_id IN (${ph}) AND confirmed_actual_trade = 1
        GROUP BY customer_id`, pageIds),
      all(env, `SELECT customer_id, GROUP_CONCAT(tag, ' · ') AS tags
        FROM crm_customer_tags
        WHERE customer_id IN (${ph})
        GROUP BY customer_id`, pageIds),
    ]);
    for (const row of wearerRows) {
      const cid = String(row.customer_id);
      if (!profileByCustomer.has(cid)) {
        profileByCustomer.set(cid, {
          height_cm: row.height_cm ?? null,
          weight_kg: row.weight_kg ?? null,
          upper_reference_size: row.upper_reference_size ?? null,
          trouser_reference_size: row.trouser_reference_size ?? null,
        });
      }
    }
    for (const row of orderStatRows) {
      orderStatsByCustomer.set(String(row.customer_id), { cnt: Number(row.cnt || 0), max_at: (row.max_at as string | null) ?? null });
    }
    for (const row of manualStatRows) {
      manualStatsByCustomer.set(String(row.customer_id), { cnt: Number(row.cnt || 0), max_at: (row.max_at as string | null) ?? null });
    }
    for (const row of tagRows) {
      tagsByCustomer.set(String(row.customer_id), String(row.tags || ""));
    }
  }

  const rows = baseRows.map((row) => {
    const cid = String(row.id);
    const prof = profileByCustomer.get(cid);
    const oStat = orderStatsByCustomer.get(cid);
    const mStat = manualStatsByCustomer.get(cid);
    const tradeCount = (oStat?.cnt || 0) + (mStat?.cnt || 0);
    const oMax = oStat?.max_at || null;
    const mMax = mStat?.max_at || null;
    const recentOrderAt = oMax && mMax ? (oMax > mMax ? oMax : mMax) : (oMax || mMax);
    return {
      ...row,
      height_cm: prof?.height_cm ?? null,
      weight_kg: prof?.weight_kg ?? null,
      upper_reference_size: prof?.upper_reference_size ?? null,
      trouser_reference_size: prof?.trouser_reference_size ?? null,
      linked_order_count: tradeCount,
      paid_order_count: tradeCount,
      recent_order_at: recentOrderAt,
      tags: tagsByCustomer.get(cid) ?? null,
    };
  });
  return json(request, { customers: rows, pagination: { page, limit, total: count?.total || 0, pages: Math.ceil((count?.total || 0) / limit) }, stats: total });
}

async function createCustomer(request: Request, env: CrmEnv, source?: Row) {
  const input = source || await body(request);
  if (!input) return fail(request, "客户资料格式无效或内容超过64KB。", 400);
  const name = text(input.name, 120);
  const nickname = text(input.nickname, 80);
  const whatsappRaw = text(input.whatsappRaw ?? input.whatsapp, 80);
  const email = text(input.email, 160);
  const phone = text(input.phone, 80);
  const telegram = text(input.telegram, 100);
  const type = text(input.customerType, 40) || "新客户";
  const tags = Array.isArray(input.tags) ? [...new Set(input.tags.map((item) => text(item, 40)).filter(Boolean))].slice(0, 20) : [];
  if (!name && !nickname && !whatsappRaw && !email && !phone && !telegram) return fail(request, "至少填写姓名、称呼或一种联系方式。", 400);
  if (!CUSTOMER_TYPES.has(type)) return fail(request, "客户类型无效。", 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(request, "邮箱格式无效。", 400);
  const address = isRecord(input.address) ? input.address : null;
  const wearer = isRecord(input.wearer) ? input.wearer : null;
  const profile = isRecord(input.sizeProfile) ? input.sizeProfile : null;
  const manualTrade = isRecord(input.manualTrade) ? input.manualTrade : null;
  const tradeDescription = text(manualTrade?.description, 1200);
  if (tradeDescription && manualTrade?.confirmedActualTrade !== true) return fail(request, "手工交易记录必须明确确认是已实际完成的交易。", 400);
  const orderNumber = text(input.orderNumber, 40);
  const orderSizeRecord = isRecord(input.orderSizeRecord) ? input.orderSizeRecord : null;
  let order: Row | null = null;
  let orderItems: Row[] = [];
  if (orderNumber) {
    order = await first<Row>(env, "SELECT * FROM orders WHERE order_number=?", [orderNumber]);
    if (!order) return fail(request, "订单不存在，未创建客户档案。", 404);
    const linked = await first<{ customer_id: string }>(env, "SELECT customer_id FROM crm_order_links WHERE order_number=?", [orderNumber]);
    if (linked) return fail(request, "此订单已经关联客户，请选择已有客户或核查订单关系。", 409);
    orderItems = await all(env, "SELECT * FROM order_items WHERE order_id=? ORDER BY id LIMIT 50", [order.id]);
  }
  const selectedOrderItemId = Number(orderSizeRecord?.orderItemId || 0);
  const selectedOrderItem = selectedOrderItemId > 0 ? orderItems.find((item) => Number(item.id) === selectedOrderItemId) : null;
  if (selectedOrderItemId > 0 && !selectedOrderItem) return fail(request, "所选订单商品不属于当前订单，未创建客户资料。", 409);
  if (selectedOrderItemId > 0 && !orderNumber) return fail(request, "单商品尺码记录必须关联真实订单。", 400);
  const actualMeasurementInput = isRecord(orderSizeRecord?.actualMeasurements) ? orderSizeRecord.actualMeasurements : {};
  const actualMeasurements = Object.fromEntries(Object.entries(actualMeasurementInput).map(([key, value]) => [
    key.replace(/[^a-z0-9_]/gi, "").slice(0, 60), number(value, 0, 300),
  ]));
  if (Object.values(actualMeasurements).some((value) => typeof value === "number" && Number.isNaN(value))) {
    return fail(request, "商品实测尺寸必须是有效数值。", 400);
  }
  const customerId = id();
  const code = customerCode();
  const statements: D1PreparedStatement[] = [env.DB.prepare(`INSERT INTO crm_customers
    (id, customer_code, name, nickname, whatsapp_raw, whatsapp_normalized, email, phone, telegram, country_code, country_name, language, source, customer_type, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(customerId, code, name, nickname, whatsappRaw, normalizePhone(whatsappRaw), email, phone, telegram,
      text(input.countryCode, 3).toUpperCase(), text(input.countryName, 80), text(input.language, 40), text(input.source, 80), type, text(input.note, 4000))];
  for (const tag of tags) statements.push(env.DB.prepare("INSERT OR IGNORE INTO crm_customer_tags (id, customer_id, tag) VALUES (?, ?, ?)").bind(id(), customerId, tag));

  if (address) {
    const fields = addressFields(address);
    if (fields.some(Boolean)) statements.push(env.DB.prepare(`INSERT INTO crm_customer_addresses
      (id,customer_id,label,recipient_name,phone,address_line1,address_line2,city,county,postcode,country_code,country_name,is_default)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id(), customerId, ...fields as [string,string,string,string,string,string,string,string,string,string], address.isDefault === false ? 0 : 1));
  }

  let wearerId: string | null = null;
  let wearerSizeSnapshot: Record<string, unknown> = {};
  const wearerLabel = text(wearer?.label, 80);
  if (wearerLabel) {
    wearerId = id();
    statements.push(env.DB.prepare("INSERT INTO crm_wearers(id,customer_id,label,is_default,note,relationship) VALUES(?,?,?,?,?,?)")
      .bind(wearerId, customerId, wearerLabel, wearer?.isDefault === false ? 0 : 1, text(wearer?.note, 1000), text(wearer?.relationship, 80)));
  }
  if (wearerId && profile) {
    const fields: Array<[string, number | null]> = [
      ["height_cm", number(profile.heightCm, 30, 260)], ["weight_kg", number(profile.weightKg, 2, 400)],
      ["body_chest_cm", number(profile.bodyChestCm)], ["body_waist_cm", number(profile.bodyWaistCm)], ["body_hip_cm", number(profile.bodyHipCm)],
      ["upper_pit_to_pit_cm", number(profile.upperPitToPitCm)], ["upper_length_cm", number(profile.upperLengthCm)],
      ["upper_shoulder_cm", number(profile.upperShoulderCm)], ["upper_sleeve_cm", number(profile.upperSleeveCm)], ["upper_hem_cm", number(profile.upperHemCm)],
      ["trouser_waist_flat_cm", number(profile.trouserWaistFlatCm)], ["trouser_hip_flat_cm", number(profile.trouserHipFlatCm)],
      ["trouser_outseam_cm", number(profile.trouserOutseamCm)], ["trouser_inseam_cm", number(profile.trouserInseamCm)],
      ["trouser_thigh_cm", number(profile.trouserThighCm)], ["trouser_rise_cm", number(profile.trouserRiseCm)], ["trouser_hem_cm", number(profile.trouserHemCm)],
    ];
    if (fields.some(([, value]) => typeof value === "number" && Number.isNaN(value))) return fail(request, "身高、体重、围度和衣物平铺尺寸必须分别填写有效数值。", 400);
    const fit = text(profile.fitPreference, 30) || "未确认";
    if (!FIT_PREFERENCES.has(fit)) return fail(request, "穿着偏好无效。", 400);
    const customMeasurements = Array.isArray(profile.customMeasurements) ? profile.customMeasurements.slice(0, 30) : [];
    const custom = customMeasurements.filter(isRecord).map((item) => ({ label: text(item.label, 80), value: text(item.value, 40), unit: item.unit === "inch" ? "inch" : "cm" })).filter((item) => item.label && item.value);
    const profileId = id();
    wearerSizeSnapshot = {
      ...Object.fromEntries(fields.map(([key, value]) => [key, value])),
      usualSize: text(profile.usualSize, 60), fitPreference: fit, upperType: text(profile.upperType, 80),
      upperReferenceSize: text(profile.upperReferenceSize, 60), trouserFitPreference: text(profile.trouserFitPreference, 80),
      trouserReferenceSize: text(profile.trouserReferenceSize, 60), measurementMethod: text(profile.measurementMethod, 100),
      customMeasurements: custom, sourceValues: isRecord(profile.sourceValues) ? profile.sourceValues : {},
    };
    const columns = fields.map(([key]) => key);
    const values: Array<string | number | null> = [profileId, wearerId, 1, ...fields.map(([, value]) => value),
      text(profile.usualSize, 60), fit, text(profile.upperType, 80), text(profile.upperReferenceSize, 60),
      text(profile.trouserFitPreference, 80), text(profile.trouserReferenceSize, 60), text(profile.measurementMethod, 100),
      text(profile.inputNotes, 1000), JSON.stringify(isRecord(profile.sourceValues) ? profile.sourceValues : {}), JSON.stringify(custom), text(profile.note, 1000)];
    statements.push(env.DB.prepare(`INSERT INTO crm_wearer_size_profiles
      (id,wearer_id,version_number,${columns.join(",")},usual_size,fit_preference,upper_type,upper_reference_size,
       trouser_fit_preference,trouser_reference_size,measurement_method,input_notes,source_values_json,custom_measurements_json,note)
      VALUES(${values.map(() => "?").join(",")})`).bind(...values));
  }

  if (tradeDescription && manualTrade) {
    const occurredAt = text(manualTrade.occurredAt, 40) || new Date().toISOString();
    if (Number.isNaN(Date.parse(occurredAt))) return fail(request, "历史交易日期无效。", 400);
    statements.push(env.DB.prepare(`INSERT INTO crm_manual_transactions
      (id,customer_id,source,external_reference,description,occurred_at,confirmed_actual_trade,note)
      VALUES(?,?,'whatsapp',?,?,?,?,?)`).bind(id(), customerId, text(manualTrade.externalReference, 100) || null,
        tradeDescription, occurredAt, 1, text(manualTrade.note, 1000)));
  }
  if (order && orderNumber && selectedOrderItem) {
    const received = orderSizeRecord?.receivedConfirmed === true;
    const selectedWearerLabel = text(orderSizeRecord?.wearerLabel, 80) || wearerLabel || "";
    statements.push(env.DB.prepare(`INSERT INTO crm_product_size_records
      (id,customer_id,wearer_id,product_code,product_title_snapshot,product_type,order_number,order_item_id,ordered_size,
       actual_made_size,actual_shipped_size,fit_status,feedback,received_confirmed,fit_confirmed,confirmed_at,note,
       wearer_label_snapshot,wearer_size_snapshot_json,actual_measurements_json,order_item_snapshot_json)
      VALUES(?,?,?,?,?,?,?, ?, ?, ?, ?, ?, '', ?, 0, NULL, ?, ?, ?, ?, ?)`)
      .bind(id(), customerId, wearerId, text(selectedOrderItem.product_code, 120), text(selectedOrderItem.title, 300), "其他",
        orderNumber, selectedOrderItemId, text(selectedOrderItem.size, 60), text(orderSizeRecord?.actualMadeSize, 60),
        text(orderSizeRecord?.actualShippedSize, 60), received ? "未确认" : "尚未收到", received ? 1 : 0,
        text(orderSizeRecord?.actualMakeNotes, 1000), selectedWearerLabel, JSON.stringify(wearerSizeSnapshot),
        JSON.stringify(actualMeasurements), JSON.stringify(selectedOrderItem)));
  }
  if (order && orderNumber) statements.push(env.DB.prepare("INSERT INTO crm_order_links(order_number,customer_id,order_snapshot_json) VALUES(?,?,?)")
    .bind(orderNumber, customerId, JSON.stringify({ order, items: orderItems })));
  await env.DB.batch(statements);
  const customer = await first(env, "SELECT * FROM crm_customers WHERE id = ?", [customerId]);
  return json(request, { customer, createdAddress: Boolean(address), createdWearer: Boolean(wearerId), linkedOrder: orderNumber || null }, 201);
}

async function customerExists(env: CrmEnv, customerId: string) {
  if (!ID.test(customerId)) return false;
  return Boolean(await first(env, "SELECT id FROM crm_customers WHERE id = ?", [customerId]));
}

async function customerDetail(request: Request, env: CrmEnv, customerId: string) {
  if (!ID.test(customerId)) return fail(request, "客户编号无效。", 400);
  const customer = await first<Row>(env, "SELECT * FROM crm_customers WHERE id = ?", [customerId]);
  if (!customer) return fail(request, "未找到客户。", 404);
  const [addresses, wearers, sizeHistory, sizeRecords, communications, orders, tags, media, manualTransactions, paidOrderAgg, manualTradeAgg] = await Promise.all([
    all(env, "SELECT * FROM crm_customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, updated_at DESC", [customerId]),
    all(env, `SELECT w.*, p.id AS profile_id, p.version_number, p.height_cm, p.weight_kg, p.body_chest_cm, p.body_waist_cm, p.body_hip_cm,
      p.usual_size, p.fit_preference, p.upper_pit_to_pit_cm, p.upper_length_cm, p.upper_shoulder_cm, p.upper_sleeve_cm, p.upper_hem_cm,
      p.upper_type, p.upper_reference_size, p.trouser_waist_flat_cm, p.trouser_hip_flat_cm, p.trouser_outseam_cm, p.trouser_inseam_cm,
      p.trouser_thigh_cm, p.trouser_rise_cm, p.trouser_hem_cm, p.trouser_fit_preference, p.trouser_reference_size, p.input_notes, p.note AS profile_note
      FROM crm_wearers w LEFT JOIN crm_wearer_size_profiles p ON p.wearer_id = w.id AND p.is_current = 1
      WHERE w.customer_id = ? ORDER BY w.is_default DESC, w.created_at`, [customerId]),
    all(env, `SELECT p.*, w.label AS wearer_label FROM crm_wearer_size_profiles p JOIN crm_wearers w ON w.id=p.wearer_id
      WHERE w.customer_id=? ORDER BY p.created_at DESC, p.version_number DESC LIMIT 200`, [customerId]),
    all(env, "SELECT * FROM crm_product_size_records WHERE customer_id=? ORDER BY created_at DESC LIMIT 100", [customerId]),
    all(env, "SELECT * FROM crm_communications WHERE customer_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 100", [customerId]),
    all(env, `SELECT l.order_number, COALESCE(o.created_at,json_extract(l.order_snapshot_json,'$.order.created_at')) AS created_at,
      COALESCE(o.status,json_extract(l.order_snapshot_json,'$.order.status')) AS status,
      COALESCE(o.currency,json_extract(l.order_snapshot_json,'$.order.currency')) AS currency,
      COALESCE(o.final_total,json_extract(l.order_snapshot_json,'$.order.final_total')) AS final_total,
      COALESCE(o.total,json_extract(l.order_snapshot_json,'$.order.total')) AS total, l.relationship_status,
      json_extract(l.order_snapshot_json,'$.items') AS items_snapshot,
      (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id) AS item_count,
      (SELECT GROUP_CONCAT(i.title || ' · ' || i.size, ' / ') FROM order_items i WHERE i.order_id = o.id) AS item_summary
      FROM crm_order_links l LEFT JOIN orders o ON o.order_number = l.order_number WHERE l.customer_id = ? ORDER BY COALESCE(o.created_at,l.linked_at) DESC LIMIT 100`, [customerId]),
    all(env, "SELECT tag FROM crm_customer_tags WHERE customer_id = ? ORDER BY tag COLLATE NOCASE", [customerId]),
    all(env, `SELECT a.id, a.display_name, a.media_type, a.category_id, a.visibility, a.upload_status, a.is_archived, a.updated_at
      FROM media_asset_customers r JOIN media_assets a ON a.id = r.asset_id WHERE r.customer_id = ? ORDER BY a.updated_at DESC LIMIT 100`, [customerId]),
    all(env, "SELECT * FROM crm_manual_transactions WHERE customer_id=? ORDER BY occurred_at DESC,created_at DESC LIMIT 100", [customerId]),
    first<{ cnt: number; max_at: string | null }>(env,
      `SELECT COUNT(*) AS cnt, MAX(o.created_at) AS max_at
       FROM crm_order_links l JOIN orders o ON o.order_number = l.order_number
       WHERE l.customer_id = ? AND l.relationship_status = 'active' AND o.status IN (${PAID_STATUSES})`,
      [customerId]),
    first<{ cnt: number; max_at: string | null }>(env,
      `SELECT COUNT(*) AS cnt, MAX(mt.occurred_at) AS max_at
       FROM crm_manual_transactions mt
       WHERE mt.customer_id = ? AND mt.confirmed_actual_trade = 1`,
      [customerId]),
  ]);
  const totalTrades = Number(paidOrderAgg?.cnt || 0) + Number(manualTradeAgg?.cnt || 0);
  const oMax = paidOrderAgg?.max_at || null;
  const mMax = manualTradeAgg?.max_at || null;
  const stats = {
    order_count: totalTrades,
    paid_order_count: totalTrades,
    recent_order_at: oMax && mMax ? (oMax > mMax ? oMax : mMax) : (oMax || mMax),
  };
  const ordersWithSnapshots = orders.map((row) => {
    let snapshot: { items?: Array<{ title?: string; size?: string; quantity?: number }> } = {};
    try { snapshot = typeof row.items_snapshot === "string" ? JSON.parse(row.items_snapshot) : {}; } catch { snapshot = {}; }
    const snapshotItems = Array.isArray(snapshot.items) ? snapshot.items : [];
    return { ...row, item_count: Number(row.item_count || snapshotItems.length),
      item_summary: row.item_summary || snapshotItems.map((item) => `${item.title || "商品"} · ${item.size || "尺码未记录"} × ${item.quantity || 1}`).join(" / ") };
  });
  return json(request, { customer, addresses, wearers, sizeHistory, sizeRecords, communications, orders: ordersWithSnapshots,
    manualTransactions, tags: tags.map((row) => row.tag), media, stats });
}

async function updateCustomer(request: Request, env: CrmEnv, customerId: string) {
  const currentCustomer = await first<{ id: string; updated_at: string }>(env, "SELECT id, updated_at FROM crm_customers WHERE id = ?", [customerId]);
  if (!currentCustomer) return fail(request, "未找到客户。", 404);
  const input = await body(request);
  if (!input) return fail(request, "客户资料格式无效。", 400);
  const expectedUpdatedAt = text(input.expectedUpdatedAt, 60);
  if (expectedUpdatedAt && currentCustomer.updated_at !== expectedUpdatedAt) {
    return fail(request, "客户资料已被其他管理员更新，请刷新后重试。", 409);
  }
  const fields: Record<string, [string, (v: unknown) => unknown]> = {
    name: ["name", (v) => text(v, 120)], nickname: ["nickname", (v) => text(v, 80)],
    whatsapp: ["whatsapp_raw", (v) => text(v, 80)], email: ["email", (v) => text(v, 160)],
    phone: ["phone", (v) => text(v, 80)], telegram: ["telegram", (v) => text(v, 100)],
    countryCode: ["country_code", (v) => text(v, 3).toUpperCase()], countryName: ["country_name", (v) => text(v, 80)],
    language: ["language", (v) => text(v, 40)], source: ["source", (v) => text(v, 80)],
    customerType: ["customer_type", (v) => text(v, 40)], note: ["note", (v) => text(v, 4000)],
  };
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, [column, convert]] of Object.entries(fields)) {
    if (!(key in input)) continue;
    const value = convert(input[key]);
    if (key === "customerType" && !CUSTOMER_TYPES.has(String(value))) return fail(request, "客户类型无效。", 400);
    if (key === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) return fail(request, "邮箱格式无效。", 400);
    sets.push(`${column} = ?`); values.push(value);
    if (key === "whatsapp") { sets.push("whatsapp_normalized = ?"); values.push(normalizePhone(String(value))); }
  }
  if ("archived" in input) {
    const archived = input.archived === true;
    sets.push("is_archived = ?", "archived_at = ?"); values.push(archived ? 1 : 0, archived ? new Date().toISOString() : null);
  }
  if (!sets.length && !Array.isArray(input.tags)) return fail(request, "没有可更新的字段。", 400);
  const statements = sets.length ? [env.DB.prepare(`UPDATE crm_customers SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(...values as (string | number | null)[], customerId)] : [];
  if (Array.isArray(input.tags)) {
    const tags = [...new Set(input.tags.map((item) => text(item, 40)).filter(Boolean))].slice(0, 20);
    statements.push(env.DB.prepare("DELETE FROM crm_customer_tags WHERE customer_id = ?").bind(customerId));
    for (const tag of tags) statements.push(env.DB.prepare("INSERT INTO crm_customer_tags (id, customer_id, tag) VALUES (?, ?, ?)").bind(id(), customerId, tag));
  }
  await env.DB.batch(statements);
  return customerDetail(request, env, customerId);
}

function addressFields(input: Row) {
  return [text(input.label, 80), text(input.recipientName, 120), text(input.phone, 80), text(input.addressLine1, 180), text(input.addressLine2, 180),
    text(input.city, 100), text(input.county, 100), text(input.postcode, 30), text(input.countryCode, 3).toUpperCase(), text(input.countryName, 80)];
}
async function addressRoute(request: Request, env: CrmEnv, customerId: string, addressId?: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  const input = await body(request);
  if (request.method === "POST") {
    if (!input) return fail(request, "地址数据无效。", 400);
    const fields = addressFields(input);
    if (!fields[3] || !fields[5] || !fields[7] || !fields[9]) return fail(request, "请填写地址、城市、邮编和国家。", 400);
    const newId = id();
    const makeDefault = input.isDefault === true;
    const statements = [] as D1PreparedStatement[];
    if (makeDefault) statements.push(env.DB.prepare("UPDATE crm_customer_addresses SET is_default = 0 WHERE customer_id = ?").bind(customerId));
    statements.push(env.DB.prepare(`INSERT INTO crm_customer_addresses (id, customer_id, label, recipient_name, phone, address_line1, address_line2, city, county, postcode, country_code, country_name, is_default)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(newId, customerId, ...fields as [string,string,string,string,string,string,string,string,string,string], makeDefault ? 1 : 0));
    await env.DB.batch(statements);
    return json(request, { address: await first(env, "SELECT * FROM crm_customer_addresses WHERE id = ?", [newId]) }, 201);
  }
  if (!addressId || !ID.test(addressId)) return fail(request, "地址编号无效。", 400);
  const existing = await first<Row>(env, "SELECT * FROM crm_customer_addresses WHERE id = ? AND customer_id = ?", [addressId, customerId]);
  if (!existing) return fail(request, "未找到该客户地址。", 404);
  if (request.method === "DELETE") {
    await run(env, "DELETE FROM crm_customer_addresses WHERE id = ? AND customer_id = ?", [addressId, customerId]);
    return json(request, { ok: true });
  }
  if (request.method === "PATCH") {
    if (!input) return fail(request, "地址数据无效。", 400);
    const mergedFields = [
      "label" in input ? text(input.label, 80) : String(existing.label ?? ""),
      "recipientName" in input ? text(input.recipientName, 120) : String(existing.recipient_name ?? ""),
      "phone" in input ? text(input.phone, 80) : String(existing.phone ?? ""),
      "addressLine1" in input ? text(input.addressLine1, 180) : String(existing.address_line1 ?? ""),
      "addressLine2" in input ? text(input.addressLine2, 180) : String(existing.address_line2 ?? ""),
      "city" in input ? text(input.city, 100) : String(existing.city ?? ""),
      "county" in input ? text(input.county, 100) : String(existing.county ?? ""),
      "postcode" in input ? text(input.postcode, 30) : String(existing.postcode ?? ""),
      "countryCode" in input ? text(input.countryCode, 3).toUpperCase() : String(existing.country_code ?? ""),
      "countryName" in input ? text(input.countryName, 80) : String(existing.country_name ?? ""),
    ];
    const makeDefault = input.isDefault === true;
    const statements = [] as D1PreparedStatement[];
    if (makeDefault) statements.push(env.DB.prepare("UPDATE crm_customer_addresses SET is_default = 0 WHERE customer_id = ?").bind(customerId));
    statements.push(env.DB.prepare(`UPDATE crm_customer_addresses SET label = ?, recipient_name = ?, phone = ?, address_line1 = ?, address_line2 = ?, city = ?, county = ?, postcode = ?, country_code = ?, country_name = ?, is_default = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND customer_id = ?`)
      .bind(...mergedFields as [string,string,string,string,string,string,string,string,string,string], makeDefault ? 1 : (input.isDefault === false ? 0 : Number(existing.is_default || 0)), addressId, customerId));
    await env.DB.batch(statements);
    return json(request, { address: await first(env, "SELECT * FROM crm_customer_addresses WHERE id = ?", [addressId]) });
  }
  return fail(request, "不支持的地址操作。", 405);
}

async function wearerRoute(request: Request, env: CrmEnv, customerId: string, wearerId?: string, action?: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  if (request.method === "GET" && !wearerId) {
    return json(request, {
      wearers: await all(
        env,
        `SELECT w.*, p.id AS profile_id, p.version_number, p.height_cm, p.weight_kg,
                p.body_chest_cm, p.body_waist_cm, p.body_hip_cm, p.upper_pit_to_pit_cm,
                p.upper_length_cm, p.upper_shoulder_cm, p.upper_sleeve_cm, p.upper_hem_cm,
                p.trouser_waist_flat_cm, p.trouser_hip_flat_cm, p.trouser_outseam_cm,
                p.trouser_inseam_cm, p.trouser_thigh_cm, p.trouser_rise_cm, p.trouser_hem_cm,
                p.usual_size, p.fit_preference, p.upper_type, p.upper_reference_size,
                p.trouser_fit_preference, p.trouser_reference_size, p.measurement_method,
                p.input_notes, p.source_values_json, p.custom_measurements_json,
                p.note AS profile_note, p.created_at AS profile_created_at
         FROM crm_wearers w
         LEFT JOIN crm_wearer_size_profiles p ON p.wearer_id=w.id AND p.is_current=1
         WHERE w.customer_id=?
         ORDER BY w.is_default DESC`,
        [customerId],
      ),
    });
  }
  const input = await body(request);
  if (request.method === "POST" && !wearerId) {
    const label = text(input?.label, 80);
    if (!label) return fail(request, "请填写穿着者档案名称。", 400);
    const wearerIdNew = id();
    const makeDefault = input?.isDefault === true;
    const statements = [] as D1PreparedStatement[];
    if (makeDefault) statements.push(env.DB.prepare("UPDATE crm_wearers SET is_default=0 WHERE customer_id=?").bind(customerId));
    statements.push(env.DB.prepare("INSERT INTO crm_wearers (id, customer_id, label, is_default, note, relationship) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(wearerIdNew, customerId, label, makeDefault ? 1 : 0, text(input?.note, 1000), text(input?.relationship, 80)));
    await env.DB.batch(statements);
    return json(request, { wearer: await first(env, "SELECT * FROM crm_wearers WHERE id=?", [wearerIdNew]) }, 201);
  }
  if (!wearerId || !ID.test(wearerId)) return fail(request, "穿着者编号无效。", 400);
  const wearer = await first(env, "SELECT * FROM crm_wearers WHERE id=? AND customer_id=?", [wearerId, customerId]);
  if (!wearer) return fail(request, "未找到该穿着者档案。", 404);
  if (request.method === "POST" && action === "size-profiles") {
    if (!input) return fail(request, "尺码资料格式无效。", 400);
    const fit = text(input.fitPreference, 30) || "未确认";
    if (!FIT_PREFERENCES.has(fit)) return fail(request, "穿着偏好无效。", 400);
    const fields: Array<[string, unknown]> = [
      ["height_cm", number(input.heightCm, 30, 260)], ["weight_kg", number(input.weightKg, 2, 400)], ["body_chest_cm", number(input.bodyChestCm)],
      ["body_waist_cm", number(input.bodyWaistCm)], ["body_hip_cm", number(input.bodyHipCm)], ["upper_pit_to_pit_cm", number(input.upperPitToPitCm)],
      ["upper_length_cm", number(input.upperLengthCm)], ["upper_shoulder_cm", number(input.upperShoulderCm)], ["upper_sleeve_cm", number(input.upperSleeveCm)],
      ["upper_hem_cm", number(input.upperHemCm)], ["trouser_waist_flat_cm", number(input.trouserWaistFlatCm)], ["trouser_hip_flat_cm", number(input.trouserHipFlatCm)],
      ["trouser_outseam_cm", number(input.trouserOutseamCm)], ["trouser_inseam_cm", number(input.trouserInseamCm)], ["trouser_thigh_cm", number(input.trouserThighCm)],
      ["trouser_rise_cm", number(input.trouserRiseCm)], ["trouser_hem_cm", number(input.trouserHemCm)],
    ];
    if (fields.some(([, value]) => typeof value === "number" && Number.isNaN(value))) return fail(request, "尺码数据必须是有效的厘米或公斤数值。", 400);
    const prior = await first<{ max_version: number | null }>(env, "SELECT MAX(version_number) AS max_version FROM crm_wearer_size_profiles WHERE wearer_id=?", [wearerId]);
    const custom = (Array.isArray(input.customMeasurements) ? input.customMeasurements : []).slice(0, 30).filter(isRecord)
      .map((item) => ({ label: text(item.label, 80), value: text(item.value, 40), unit: item.unit === "inch" ? "inch" : "cm" }))
      .filter((item) => item.label && item.value);
    const profileId = id();
    const values: unknown[] = [profileId, wearerId, (prior?.max_version || 0) + 1, ...fields.map(([, value]) => value), text(input.usualSize, 60), fit,
      text(input.upperType, 80), text(input.upperReferenceSize, 60), text(input.trouserFitPreference, 80), text(input.trouserReferenceSize, 60),
      text(input.measurementMethod, 100), text(input.inputNotes, 1000), JSON.stringify(isRecord(input.sourceValues) ? input.sourceValues : {}), JSON.stringify(custom), text(input.note, 1000)];
    const columns = fields.map(([key]) => key);
    await env.DB.batch([
      env.DB.prepare("UPDATE crm_wearer_size_profiles SET is_current=0 WHERE wearer_id=? AND is_current=1").bind(wearerId),
      env.DB.prepare(`INSERT INTO crm_wearer_size_profiles (id, wearer_id, version_number, ${columns.join(", ")}, usual_size, fit_preference, upper_type, upper_reference_size, trouser_fit_preference, trouser_reference_size, measurement_method, input_notes, source_values_json, custom_measurements_json, note)
        VALUES (${values.map(() => "?").join(", ")})`).bind(...values as (string | number | null)[]),
    ]);
    return json(request, { profile: await first(env, "SELECT * FROM crm_wearer_size_profiles WHERE id=?", [profileId]) }, 201);
  }
  return fail(request, "不支持的穿着者操作。", 405);
}

async function communicationRoute(request: Request, env: CrmEnv, customerId: string, communicationId?: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  const input = await body(request);
  if (request.method === "POST" && !communicationId) {
    const content = text(input?.body, 5000);
    if (!content) return fail(request, "沟通内容不能为空。", 400);
    const itemId = id();
    await run(env, "INSERT INTO crm_communications (id, customer_id, kind, body, order_number, product_code, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [itemId, customerId, text(input?.kind, 40) || "普通沟通", content, text(input?.orderNumber, 40), text(input?.productCode, 120), text(input?.occurredAt, 40) || new Date().toISOString()]);
    return json(request, { communication: await first(env, "SELECT * FROM crm_communications WHERE id=?", [itemId]) }, 201);
  }
  if (!communicationId || !ID.test(communicationId)) return fail(request, "沟通记录编号无效。", 400);
  const existing = await first<Row>(env, "SELECT * FROM crm_communications WHERE id=? AND customer_id=?", [communicationId, customerId]);
  if (!existing) return fail(request, "未找到沟通记录。", 404);
  if (request.method === "DELETE") { await run(env, "DELETE FROM crm_communications WHERE id=? AND customer_id=?", [communicationId, customerId]); return json(request, { ok: true }); }
  if (request.method === "PATCH" && input) {
    const content = "body" in input ? text(input.body, 5000) : String(existing.body ?? "");
    if (!content) return fail(request, "沟通内容不能为空。", 400);
    const kind = "kind" in input ? (text(input.kind, 40) || "其他") : String(existing.kind ?? "普通沟通");
    const orderNumber = "orderNumber" in input ? text(input.orderNumber, 40) : String(existing.order_number ?? "");
    const productCode = "productCode" in input ? text(input.productCode, 120) : String(existing.product_code ?? "");
    const occurredAt = "occurredAt" in input ? (text(input.occurredAt, 40) || String(existing.occurred_at ?? new Date().toISOString())) : String(existing.occurred_at ?? new Date().toISOString());
    await run(env, `UPDATE crm_communications SET kind=?, body=?, order_number=?, product_code=?, occurred_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_id=?`,
      [kind, content, orderNumber, productCode, occurredAt, communicationId, customerId]);
    return json(request, { communication: await first(env, "SELECT * FROM crm_communications WHERE id=?", [communicationId]) });
  }
  return fail(request, "不支持的沟通记录操作。", 405);
}

async function manualTransactionRoute(request: Request, env: CrmEnv, customerId: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  if (request.method !== "POST") return fail(request, "不支持的交易记录操作。", 405);
  const input = await body(request);
  if (!input || input.confirmedActualTrade !== true) return fail(request, "请明确确认这是已经实际完成的交易。", 400);
  const description = text(input.description, 1200);
  if (!description) return fail(request, "请填写可核对的历史交易说明。", 400);
  const occurredAt = text(input.occurredAt, 40) || new Date().toISOString();
  if (Number.isNaN(Date.parse(occurredAt))) return fail(request, "交易日期无效。", 400);
  const source = input.source === "other" ? "other" : "whatsapp";
  const externalReference = text(input.externalReference, 100) || null;
  const transactionId = id();
  try {
    await run(env, `INSERT INTO crm_manual_transactions
      (id,customer_id,source,external_reference,description,occurred_at,confirmed_actual_trade,note)
      VALUES(?,?,?,?,?,?,1,?)`, [transactionId, customerId, source, externalReference, description, occurredAt, text(input.note, 1000)]);
  } catch {
    return fail(request, "交易记录重复或保存失败；请检查外部交易编号。", 409);
  }
  return json(request, { transaction: await first(env, "SELECT * FROM crm_manual_transactions WHERE id=?", [transactionId]) }, 201);
}

async function sizeRecordRoute(request: Request, env: CrmEnv, customerId: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  const input = await body(request);
  if (request.method !== "POST" || !input) return fail(request, "尺码记录请求无效。", 400);
  const wearerId = text(input.wearerId, 40);
  const wearer = wearerId ? await first<Row>(env, "SELECT id,label FROM crm_wearers WHERE id=? AND customer_id=?", [wearerId, customerId]) : null;
  if (wearerId && !wearer) return fail(request, "穿着者档案不属于该客户。", 409);
  const orderNumber = text(input.orderNumber, 40);
  const orderItemId = Number(input.orderItemId || 0);
  let orderItem: Row | null = null;
  if (orderNumber) {
    const order = await first<{ id: string }>(env, "SELECT id FROM orders WHERE order_number=?", [orderNumber]);
    if (!order) return fail(request, "未找到真实订单。", 404);
    if (orderItemId) orderItem = await first(env, "SELECT * FROM order_items WHERE id=? AND order_id=?", [orderItemId, order.id]);
    if (orderItemId && !orderItem) return fail(request, "订单明细不属于所选订单。", 409);
  }
  const productCode = text(input.productCode ?? orderItem?.product_code, 120);
  const product = productCode ? await first<Row>(env, "SELECT product_code, title FROM products WHERE product_code=?", [productCode]) : null;
  const titleSnapshot = text(input.productTitle ?? product?.title ?? orderItem?.title, 180);
  if (!productCode && !titleSnapshot) return fail(request, "请关联商品或提供历史商品名称。", 400);
  const fitStatus = text(input.fitStatus, 40) || "未确认";
  if (!FIT_RESULTS.has(fitStatus)) return fail(request, "试穿结果无效。", 400);
  const received = input.receivedConfirmed === true;
  const confirmed = input.fitConfirmed === true;
  if (confirmed && !received) return fail(request, "未确认已收到商品，不能标记尺码反馈已确认。", 409);
  const inputMeasurements = isRecord(input.actualMeasurements) ? input.actualMeasurements : {};
  const measurementKeys = ["chest_width_cm","length_cm","shoulder_cm","sleeve_cm","waist_width_cm","hip_width_cm","outseam_cm","inseam_cm","thigh_width_cm","rise_cm","hem_width_cm"];
  const actualMeasurements = Object.fromEntries(measurementKeys.map((key) => [key, number(inputMeasurements[key], 0, 300)]));
  if (Object.values(actualMeasurements).some((value) => typeof value === "number" && Number.isNaN(value))) return fail(request, "商品实测尺寸必须是厘米制有效数值。", 400);
  const wearerSizeSnapshot = wearerId ? await first<Row>(env, `SELECT p.* FROM crm_wearer_size_profiles p
    WHERE p.wearer_id=? AND p.is_current=1 ORDER BY p.version_number DESC LIMIT 1`, [wearerId]) : null;
  const recordId = id();
  await run(env, `INSERT INTO crm_product_size_records (id, customer_id, wearer_id, product_code, product_title_snapshot, product_type, order_number, order_item_id,
    ordered_size, actual_made_size, actual_shipped_size, fit_status, feedback, received_confirmed, fit_confirmed, confirmed_at, note,
    wearer_label_snapshot,wearer_size_snapshot_json,actual_measurements_json,order_item_snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [recordId, customerId, wearerId || null, productCode, titleSnapshot, text(input.productType, 40) || "其他", orderNumber, orderItemId || null,
      text(orderItem?.size ?? input.orderedSize, 60), text(input.actualMadeSize, 60), text(input.actualShippedSize, 60), fitStatus,
      text(input.feedback, 2000), received ? 1 : 0, confirmed ? 1 : 0, confirmed ? new Date().toISOString() : null, text(input.note, 1000),
      text(wearer?.label, 80), JSON.stringify(wearerSizeSnapshot || {}), JSON.stringify(actualMeasurements), JSON.stringify(orderItem || {})]);
  return json(request, { record: await first(env, "SELECT * FROM crm_product_size_records WHERE id=?", [recordId]) }, 201);
}

async function lookupOrder(request: Request, env: CrmEnv, orderNumber: string) {
  const order = await first<Row>(env, "SELECT * FROM orders WHERE order_number=?", [orderNumber]);
  if (!order) return fail(request, "未找到该订单。", 404);
  const email = text(order.email, 160).toLowerCase();
  const whatsapp = normalizePhone(text(order.whatsapp, 80));
  const phone = normalizePhone(text(order.phone, 80));
  const [items, possibleMatches, linked] = await Promise.all([
    all(env, "SELECT id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency FROM order_items WHERE order_id=? ORDER BY id LIMIT 50", [order.id]),
    all(env, `SELECT id, customer_code, name, nickname, whatsapp_raw, email, country_name FROM crm_customers
    WHERE is_archived=0 AND ((? <> '' AND LOWER(email)=?) OR (? <> '' AND whatsapp_normalized=?) OR (? <> '' AND REPLACE(REPLACE(REPLACE(phone,' ',''),'-',''),'+','')=?)) LIMIT 10`,
      [email, email, whatsapp, whatsapp, phone, phone.replace(/^\+/, "")]),
    first(env, "SELECT l.customer_id, c.customer_code, c.name FROM crm_order_links l JOIN crm_customers c ON c.id=l.customer_id WHERE l.order_number=?", [orderNumber]),
  ]);
  return json(request, { order: { ...order, items }, possibleMatches, linkedCustomer: linked });
}

async function linkOrder(request: Request, env: CrmEnv, customerId: string) {
  if (!await customerExists(env, customerId)) return fail(request, "未找到客户。", 404);
  const input = await body(request);
  const orderNumber = text(input?.orderNumber, 40);
  if (!orderNumber) return fail(request, "请输入订单号。", 400);
  const order = await first<Row>(env, "SELECT id, order_number, created_at, status, currency, total, final_total, customer_name, country_name FROM orders WHERE order_number=?", [orderNumber]);
  if (!order) return fail(request, "未找到真实订单，未建立关联。", 404);
  const existing = await first<{ customer_id: string }>(env, "SELECT customer_id FROM crm_order_links WHERE order_number=?", [orderNumber]);
  if (existing && existing.customer_id !== customerId && input?.replace !== true) return json(request, { error: "该订单已关联到另一位客户。请明确确认后更正关联。", linkedCustomerId: existing.customer_id }, 409);
  if (existing?.customer_id === customerId) return json(request, { ok: true, alreadyLinked: true, orderNumber });
  const items = await all(env, "SELECT * FROM order_items WHERE order_id=? ORDER BY id LIMIT 50", [order.id]);
  const snapshot = { order: { ...order }, items };
  await run(env, `INSERT INTO crm_order_links (order_number, customer_id, order_snapshot_json) VALUES (?, ?, ?)
    ON CONFLICT(order_number) DO UPDATE SET customer_id=excluded.customer_id, order_snapshot_json=excluded.order_snapshot_json, relationship_status='active', updated_at=CURRENT_TIMESTAMP`,
    [orderNumber, customerId, JSON.stringify(snapshot)]);
  await run(env, "UPDATE crm_customers SET updated_at=CURRENT_TIMESTAMP WHERE id=?", [customerId]);
  return json(request, { ok: true, orderNumber, order });
}

async function unlinkOrder(request: Request, env: CrmEnv, customerId: string, orderNumber: string) {
  const result = await run(env, "DELETE FROM crm_order_links WHERE order_number=? AND customer_id=?", [orderNumber, customerId]);
  if (!result.meta.changes) return fail(request, "未找到该客户的订单关联。", 404);
  return json(request, { ok: true, orderNumber });
}

async function privacyErase(request: Request, env: CrmEnv, customerId: string) {
  const input = await body(request);
  if (!input || input.confirm !== true) return fail(request, "需要明确确认隐私删除。", 400);
  const customer = await first<{ id: string; customer_code: string }>(env, "SELECT id, customer_code FROM crm_customers WHERE id=?", [customerId]);
  if (!customer) return fail(request, "未找到客户。", 404);
  if (text(input.customerCode, 40) !== customer.customer_code) return fail(request, "客户编号确认不匹配。", 409);
  const publicAssets = await first<{ total: number }>(env, `SELECT COUNT(DISTINCT a.id) AS total FROM media_assets a
    WHERE a.visibility='public' AND (EXISTS (SELECT 1 FROM media_asset_customers r WHERE r.asset_id=a.id AND r.customer_id=?)
      OR EXISTS (SELECT 1 FROM media_fit_case_assets x JOIN media_fit_cases f ON f.id=x.case_id WHERE x.asset_id=a.id AND f.customer_id=?)
      OR EXISTS (SELECT 1 FROM media_feedback_case_assets x JOIN media_feedback_cases f ON f.id=x.case_id WHERE x.asset_id=a.id AND f.customer_id=?))`,
    [customerId, customerId, customerId]);
  if (Number(publicAssets?.total || 0) > 0) return json(request, { error: "该客户仍关联公开素材。请先在素材库撤销公开并核对CDN清理，再执行隐私删除。", publicAssetCount: publicAssets?.total }, 409);
  const statements = [
    env.DB.prepare(`UPDATE media_fit_cases SET customer_id=NULL, wearer_id=NULL, customer_label_snapshot='', wearer_label_snapshot='',
      wearer_height_cm=NULL, wearer_weight_kg=NULL, reference_size_snapshot_json='{}', is_public_authorized=0, is_anonymized=1, updated_at=CURRENT_TIMESTAMP WHERE customer_id=?`).bind(customerId),
    env.DB.prepare(`UPDATE media_feedback_cases SET customer_id=NULL, original_text='', note_zh='', public_permission=0, anonymized=1, updated_at=CURRENT_TIMESTAMP WHERE customer_id=?`).bind(customerId),
    env.DB.prepare("DELETE FROM media_asset_customers WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_communications WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_product_size_records WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_customer_addresses WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_wearers WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_customer_tags WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_order_links WHERE customer_id=?").bind(customerId),
    env.DB.prepare("DELETE FROM crm_manual_transactions WHERE customer_id=?").bind(customerId),
    env.DB.prepare(`UPDATE crm_customers SET name='', nickname='', whatsapp_raw='', whatsapp_normalized='', email='', phone='', telegram='',
      country_code='', country_name='', language='', source='隐私删除', customer_type='其他', note='', is_archived=1,
      archived_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(customerId),
  ];
  await env.DB.batch(statements);
  return json(request, { ok: true, customerId, customerCode: customer.customer_code, archived: true, historicalOrdersPreserved: true,
    mediaAssetsPreserved: true, removed: ["客户联系方式", "地址", "尺码档案", "沟通记录", "客户订单关联"],
    anonymized: ["关联实测客户快照", "客户反馈原文和内部备注"] });
}

async function fromOrder(request: Request, env: CrmEnv) {
  const input = await body(request);
  const orderNumber = text(input?.orderNumber, 40);
  if (!orderNumber) return fail(request, "请输入订单号。", 400);
  const order = await first<Row>(env, "SELECT * FROM orders WHERE order_number=?", [orderNumber]);
  if (!order) return fail(request, "未找到真实订单。", 404);
  const existingLink = await first<Row>(env, "SELECT c.* FROM crm_order_links l JOIN crm_customers c ON c.id=l.customer_id WHERE l.order_number=?", [orderNumber]);
  if (existingLink) return json(request, { error: "该订单已经关联客户。", linkedCustomer: existingLink }, 409);
  if (input?.existingCustomerId) {
    const customerId = text(input.existingCustomerId, 40);
    const customer = await first<Row>(env, "SELECT * FROM crm_customers WHERE id=?", [customerId]);
    if (!customer) return fail(request, "所选客户不存在。", 404);
    const fake = new Request(request.url, { method: "POST", headers: request.headers, body: JSON.stringify({ orderNumber }) });
    const linkResp = await linkOrder(fake, env, customerId);
    if (!linkResp.ok) return linkResp;
    const linkBody = await linkResp.json().catch(() => ({})) as Record<string, unknown>;
    return json(request, { ...linkBody, customer });
  }
  const email = text(order.email, 160).toLowerCase();
  const phone = normalizePhone(text(order.whatsapp || order.phone, 80));
  const matches = await all(env, `SELECT id, customer_code, name, nickname, whatsapp_raw, email, country_name FROM crm_customers WHERE is_archived=0
    AND ((? <> '' AND LOWER(email)=?) OR (? <> '' AND whatsapp_normalized=?)) LIMIT 10`, [email, email, phone, phone]);
  if (matches.length && input?.confirmNew !== true) return json(request, { needsConfirmation: true, possibleMatches: matches, order: { order_number: order.order_number, customer_name: order.customer_name, email: order.email } }, 409);
  const address = isRecord(input?.address) ? input.address : {
    label: "订单收货地址", recipientName: order.customer_name, phone: order.phone,
    addressLine1: order.address_line1, addressLine2: order.address_line2, city: order.city,
    county: order.county, postcode: order.postcode, countryCode: order.country_code,
    countryName: order.country_name, isDefault: true,
  };
  return createCustomer(request, env, {
    ...input,
    name: input?.name || text(order.customer_name, 120),
    email: input?.email || text(order.email, 160),
    phone: input?.phone || text(order.phone, 80),
    whatsapp: input?.whatsapp || text(order.whatsapp, 80),
    countryCode: input?.countryCode || text(order.country_code, 3),
    countryName: input?.countryName || text(order.country_name, 80),
    source: "订单导入", customerType: "新客户", orderNumber, address,
  });
}

export async function handleCustomerCrm(request: Request, env: CrmEnv, pathname: string): Promise<Response> {
  const segments = pathname.replace(/^\/admin\/customers\/?/, "").split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  if (!segments.length) {
    if (request.method === "GET") return listCustomers(request, env);
    if (request.method === "POST") return createCustomer(request, env);
    return fail(request, "不支持的客户操作。", 405);
  }
  if (segments[0] === "from-order" && request.method === "POST") return fromOrder(request, env);
  if (segments[0] === "orders" && segments[1] === "lookup" && request.method === "GET") {
    const orderNumber = text(new URL(request.url).searchParams.get("orderNumber"), 40);
    return orderNumber ? lookupOrder(request, env, orderNumber) : fail(request, "请输入订单号。", 400);
  }
  const customerId = segments[0];
  if (segments.length === 1) {
    if (request.method === "GET") return customerDetail(request, env, customerId);
    if (request.method === "PATCH") return updateCustomer(request, env, customerId);
    return fail(request, "不支持的客户操作。", 405);
  }
  const section = segments[1];
  if (section === "addresses") return addressRoute(request, env, customerId, segments[2]);
  if (section === "wearers") return wearerRoute(request, env, customerId, segments[2], segments[3]);
  if (section === "communications") return communicationRoute(request, env, customerId, segments[2]);
  if (section === "manual-transactions" && segments.length === 2) return manualTransactionRoute(request, env, customerId);
  if (section === "size-records" && request.method === "POST") return sizeRecordRoute(request, env, customerId);
  if (section === "privacy-delete" && request.method === "POST") return privacyErase(request, env, customerId);
  if (section === "orders") {
    if (request.method === "POST" && segments.length === 2) return linkOrder(request, env, customerId);
    if (request.method === "DELETE" && segments[2]) return unlinkOrder(request, env, customerId, segments[2]);
  }
  return fail(request, "客户接口不存在。", 404);
}

async function nextMediaCaseNumber(env: CrmEnv, parentId: string, labelPrefix: string) {
  await run(env, `INSERT OR IGNORE INTO media_folder_case_counters(parent_id,next_number)
    SELECT ?, COALESCE(MAX(CAST(SUBSTR(name, length(?) + 1) AS INTEGER)),0)+1
    FROM media_folders WHERE parent_id=? AND folder_type='case' AND name LIKE ?`,
    [parentId, labelPrefix, parentId, `${labelPrefix}%`]);
  const allocated = await env.DB.prepare(`UPDATE media_folder_case_counters SET next_number=next_number+1
    WHERE parent_id=? RETURNING next_number-1 AS case_number`).bind(parentId).first<{ case_number: number }>();
  if (!allocated?.case_number) throw new Error("无法分配业务案例编号。");
  return allocated.case_number;
}

async function createFitCaseFolder(env: CrmEnv, product: Row, productCode: string, actualSize: string, caseId: string) {
  const title = text(product.title, 180);
  const productKey = `product:size-measurements:${productCode}`;
  await run(env, `INSERT OR IGNORE INTO media_folders
    (id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
    VALUES(?, 'folder-size-measurements','size-measurements',?,'product',?,?,?)`,
    [`folder-${id()}`, productKey, `${text(title, 80)} · ${productCode}`, productCode, title]);
  const productFolder = await first<Row>(env, "SELECT id FROM media_folders WHERE business_key=? LIMIT 1", [productKey]);
  if (!productFolder?.id) throw new Error("无法创建商品尺码文件夹。");

  const normalizedSize = actualSize.toLocaleLowerCase().replace(/\s+/g, " ");
  const sizeKey = `size:${productCode}:${normalizedSize}`;
  await run(env, `INSERT OR IGNORE INTO media_folders
    (id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
    VALUES(?,?, 'size-measurements',?,'scene',?,?,?)`,
    [`folder-${id()}`, String(productFolder.id), sizeKey, actualSize, productCode, title]);
  const sizeFolder = await first<Row>(env, "SELECT id FROM media_folders WHERE business_key=? LIMIT 1", [sizeKey]);
  if (!sizeFolder?.id) throw new Error("无法创建实际尺码目录。");

  const caseKey = `fit-case:${caseId}`;
  const existingFolder = await first(env, "SELECT * FROM media_folders WHERE business_key=?", [caseKey]);
  if (existingFolder) {
    if (existingFolder.parent_id !== sizeFolder.id) throw new Error("此批次已对应其他尺码目录。");
    return { folder: existingFolder, caseNumber: Number(String(existingFolder.name).match(/^实测案例(\d+)$/)?.[1] || 0) };
  }
  const caseNumber = await nextMediaCaseNumber(env, String(sizeFolder.id), "实测案例");
  const caseFolderId = `folder-${id()}`;
  const caseName = `实测案例${String(caseNumber).padStart(3, "0")}`;
  await run(env, `INSERT OR IGNORE INTO media_folders(id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
    VALUES(?,?,'size-measurements',?,'case',?,?,?)`,
    [caseFolderId, String(sizeFolder.id), caseKey, caseName, productCode, title]);
  const folder = await first<Row>(env, "SELECT * FROM media_folders WHERE business_key=? LIMIT 1", [caseKey]);
  if (folder?.parent_id !== sizeFolder.id) throw new Error("此批次已对应其他尺码目录。");
  return {
    folder,
    caseNumber,
  };
}

type FitMeasurement = {
  key: string; label: string; value: number; unit: "cm" | "inch";
  kind: "flat-width" | "circumference" | "length" | "other";
};

function fitMeasurements(input: unknown): FitMeasurement[] | null {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 30) return null;
  const measurements: FitMeasurement[] = [];
  const seen = new Set<string>();
  for (const row of input) {
    if (!isRecord(row)) return null;
    const label = text(row.label, 80);
    const key = text(row.key, 80) || label.toLowerCase();
    const value = number(row.value, 0.01, 1000);
    const unit = row.unit;
    const kind = row.kind ?? "other";
    if (!label || !key || seen.has(key) || !value || !Number.isFinite(value)) return null;
    if (unit !== "cm" && unit !== "inch") return null;
    if (kind !== "flat-width" && kind !== "circumference" && kind !== "length" && kind !== "other") return null;
    seen.add(key);
    measurements.push({ key, label, value, unit, kind });
  }
  return measurements;
}

function addFitMeasurements(env: CrmEnv, caseId: string, measurements: FitMeasurement[]) {
  return measurements.map(({ key, label, value, unit, kind }) => env.DB.prepare(
    `INSERT INTO media_fit_measurements (id,case_id,measurement_key,measurement_label,value_cm,source_value,source_unit,measurement_kind)
      VALUES (?,?,?,?,?,?,?,?)`
  ).bind(id(), caseId, key, label, unit === "inch" ? value * 2.54 : value, value, unit, kind));
}

async function fitCaseAssets(env: CrmEnv, assetIds: string[], productCode: string, caseId: string) {
  if (!assetIds.length) return [];
  const slots = assetIds.map(() => "?").join(",");
  const rows = await all(env, `SELECT id,category_id,original_extension,sequence_number FROM media_assets a
    WHERE a.id IN (${slots}) AND a.upload_status='ready' AND a.deleted_at IS NULL AND a.visibility='private'
    AND NOT EXISTS (SELECT 1 FROM media_fit_case_assets r WHERE r.asset_id=a.id AND r.case_id<>?)
    AND NOT EXISTS (SELECT 1 FROM media_asset_products p WHERE p.asset_id=a.id AND p.relationship_status='active' AND p.product_code<>?)`,
    [...assetIds, caseId, productCode]);
  return rows.length === assetIds.length && rows.every((row) => row.category_id === "cat-sizing") ? rows : null;
}

function fitAssetIds(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20 || !value.every((item) => typeof item === "string" && ID.test(item))) return null;
  return [...new Set(value as string[])];
}

function moveFitAssets(env: CrmEnv, caseId: string, folderId: string, assetIds: string[]) {
  return assetIds.flatMap((assetId) => [
    env.DB.prepare("INSERT OR IGNORE INTO media_fit_case_assets(case_id,asset_id) VALUES(?,?)").bind(caseId, assetId),
    env.DB.prepare("UPDATE media_assets SET folder_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(folderId, assetId),
  ]);
}

async function mediaV3CaseAssets(env: CrmEnv, fitCase: Row) {
  return all(env, `SELECT a.id,a.display_name,a.category_id,a.media_type,a.visibility,a.public_key,a.thumbnail_key,
      COALESCE(link.media_slot,'') AS slot,
      (SELECT GROUP_CONCAT(t.name,'|') FROM media_asset_tags at JOIN media_tags t ON t.id=at.tag_id WHERE at.asset_id=a.id) AS tags
    FROM media_assets a LEFT JOIN media_fit_case_assets link ON link.asset_id=a.id AND link.case_id=?
    WHERE a.deleted_at IS NULL AND a.upload_status='ready' AND (link.case_id IS NOT NULL OR
      (? = '' AND a.category_id IN ('cat-product','cat-sizing') AND EXISTS
       (SELECT 1 FROM media_upload_sessions s WHERE s.asset_id=a.id AND s.batch_id=? AND s.target='original')))
    ORDER BY a.sequence_number,a.id`, [fitCase.id, fitCase.media_edit_token, fitCase.id]);
}

async function listMediaV3Folders(request: Request, env: CrmEnv, url: URL, limit: number, offset: number) {
  const category = url.searchParams.get("categoryId");
  if (category !== "cat-product" && category !== "cat-sizing") return fail(request, "分类无效。", 400);
  const sourceCategories = category === "cat-product" ? "'cat-product','cat-sizing'" : `'${category}'`;
  const query = text(url.searchParams.get("q"), 120);
  const rows = await all(env, `WITH standalone AS (
    SELECT a.id,a.updated_at,a.folder_id FROM media_assets a
     WHERE a.category_id IN (${sourceCategories}) AND a.deleted_at IS NULL AND a.upload_status='ready' AND a.is_archived=0 AND ${standaloneMedia}
  ), asset_products AS (
    SELECT a.id,a.updated_at,ap.product_code,ap.product_title_snapshot FROM standalone a JOIN media_asset_products ap ON ap.asset_id=a.id
    UNION ALL SELECT a.id,a.updated_at,f.product_code,f.product_title_snapshot FROM standalone a JOIN media_folders f ON f.id=a.folder_id
    UNION ALL SELECT a.id,a.updated_at,o.product_code,'' FROM standalone a JOIN media_asset_orders o ON o.asset_id=a.id
  ), records AS (
    SELECT c.product_code,c.product_title_snapshot,c.order_number,c.updated_at FROM media_fit_cases c
    WHERE c.media_archived_at IS NULL AND ${mediaV3CaseCategory(category)}
    UNION ALL SELECT a.product_code,a.product_title_snapshot,COALESCE(o.order_number,''),a.updated_at FROM asset_products a
      LEFT JOIN media_asset_orders o ON o.asset_id=a.id AND (o.product_code='' OR o.product_code=a.product_code)
  ), matched AS (
    SELECT r.product_code,COALESCE(NULLIF(p.title,''),MAX(NULLIF(r.product_title_snapshot,'')),r.product_code) AS title,
      MAX(r.updated_at) AS updated_at
    FROM records r LEFT JOIN products p ON p.product_code=r.product_code WHERE r.product_code<>''
      ${query ? "AND (r.product_code LIKE ? ESCAPE '\\' OR r.product_title_snapshot LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR r.order_number LIKE ? ESCAPE '\\')" : ""}
    GROUP BY r.product_code,p.title
  ), page AS (
    SELECT * FROM matched ORDER BY updated_at DESC,product_code LIMIT ? OFFSET ?
  )
  SELECT product_code,title,updated_at,0 AS unfiled FROM page
  UNION ALL SELECT '','',NULL,1 WHERE ?=0 AND EXISTS (SELECT 1 FROM standalone a WHERE ${unfiledProductMedia})
  ORDER BY unfiled DESC,updated_at DESC,product_code`,
  [(category === "cat-sizing" ? category : undefined), ...(query ? Array(4).fill(sqlLike(query)) : []), limit + 1, offset, query ? 1 : offset].filter((value) => value !== undefined));
  // Unassociated historical assets remain accessible, without inventing a product code.
  const folders = rows.filter((row) => !row.unfiled);
  return json(request, { folders: folders.slice(0, limit), more: folders.length > limit, unfiled: rows.some((row) => row.unfiled) });
}

async function handleMediaV3Cases(request: Request, env: CrmEnv, caseId?: string) {
  const url = new URL(request.url);
  if (request.method === "GET" && !caseId) {
    const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0);
    const limit = Math.min(24, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "24", 10) || 24));
    if (url.searchParams.get("view") === "folders") return listMediaV3Folders(request, env, url, limit, offset);
    const filter = [url.searchParams.get("archived") === "1" ? "c.media_archived_at IS NOT NULL" : "c.media_archived_at IS NULL"];
    const values: unknown[] = [];
    const productCode = text(url.searchParams.get("productCode"), 120);
    if (productCode) { filter.push("c.product_code=?"); values.push(productCode); }
    if (url.searchParams.has("orderItemId")) {
      filter.push("c.order_number=? AND COALESCE(c.order_item_id,0)=?");
      values.push(text(url.searchParams.get("orderNumber"), 40), Number(url.searchParams.get("orderItemId")) || 0);
    }
    const q = text(url.searchParams.get("q"), 120);
    if (q) {
      filter.push(`(c.product_code LIKE ? ESCAPE '\\' OR c.product_title_snapshot LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\'
        OR c.order_number LIKE ? ESCAPE '\\' OR c.actual_made_size LIKE ? ESCAPE '\\')`);
      values.push(...Array(5).fill(sqlLike(q)));
    }
    const category = url.searchParams.get("categoryId");
    if (category === "cat-product" || category === "cat-sizing") {
      filter.push(mediaV3CaseCategory(category));
      if (category === "cat-sizing") values.push(category);
    }
    const rows = await all(env, `SELECT c.id,c.product_code,c.product_title_snapshot,c.order_number,c.order_item_id,c.actual_made_size,
      c.media_template,c.top_actual_size,c.bottom_actual_size,
      c.measured_at,c.updated_at,c.media_edit_token,p.category,p.subcategory,
       EXISTS(SELECT 1 FROM media_fit_measurements m WHERE m.case_id=c.id AND m.value_cm IS NOT NULL) AS has_measurements,
       (SELECT COUNT(*) FROM media_assets a WHERE a.id IN (${mediaV3CasePhotoIds})
         AND a.category_id='cat-product' AND a.media_type='image' AND a.upload_status='ready' AND a.deleted_at IS NULL) AS product_photo_count,
       (SELECT COUNT(*) FROM media_assets a WHERE a.id IN (${mediaV3CasePhotoIds})
         AND a.category_id='cat-sizing' AND a.media_type='image' AND a.upload_status='ready' AND a.deleted_at IS NULL) AS measurement_photo_count,
      CASE WHEN ?='cat-product' THEN (SELECT a.id FROM media_assets a
        LEFT JOIN media_fit_case_assets l ON l.asset_id=a.id AND l.case_id=c.id
        WHERE a.id IN (${mediaV3CasePhotoIds}) AND a.category_id='cat-product' AND a.media_type='image'
          AND a.upload_status='ready' AND a.deleted_at IS NULL
        ORDER BY CASE WHEN l.media_slot IN ('front','top-front') THEN 0 ELSE 1 END,a.sequence_number,a.id LIMIT 1) END AS cover_id
      FROM media_fit_cases c LEFT JOIN products p ON p.product_code=c.product_code
      WHERE ${filter.join(" AND ")} ORDER BY c.updated_at DESC,c.id LIMIT ? OFFSET ?`, [category || "", ...values, limit+1, offset]);
    return json(request, { cases: rows.slice(0,limit), more: rows.length > limit });
  }
  if (!caseId || !ID.test(caseId)) return fail(request, "实测案例无效。", 404);
  const fitCase = await first(env, `SELECT c.*, p.category, p.subcategory FROM media_fit_cases c LEFT JOIN products p
    ON p.product_code=c.product_code WHERE c.id=?`, [caseId]);
  if (!fitCase) return fail(request, "未找到实测案例。", 404);
  if (request.method === "GET") {
    if (fitCase.media_archived_at) return fail(request, "请先恢复归档案例。", 409);
    const [assets, measurements] = await Promise.all([
      mediaV3CaseAssets(env, fitCase),
      all(env, "SELECT * FROM media_fit_measurements WHERE case_id=? ORDER BY measurement_label", [caseId]),
    ]);
    return json(request, { case: fitCase, assets, measurements });
  }
  if (request.method !== "PATCH") return fail(request, "不支持此案例操作。", 405);
  const input = await body(request);
  const operation = text(input?.operationId, 36);
  if (!input || !ID.test(operation) || typeof input.revision !== "string") return fail(request, "保存请求无效。", 400);
  if (fitCase.media_edit_token === operation) return json(request, { ok: true, revision: operation });
  if (fitCase.media_edit_token !== input.revision) return fail(request, "案例已经更新，请刷新后再编辑。", 409);
  if (input.restore === true && fitCase.media_archived_at) {
    const result = await env.DB.prepare(`UPDATE media_fit_cases SET media_archived_at=NULL,media_edit_token=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND media_edit_token=? AND media_archived_at IS NOT NULL`).bind(operation,caseId,input.revision).run();
    return result.meta.changes ? json(request,{ok:true,revision:operation}) : fail(request,"案例已经更新。",409);
  }
  if (fitCase.media_archived_at) return fail(request,"请先恢复归档案例。",409);
  const previousAssets = await mediaV3CaseAssets(env, fitCase);
  const archived = input.archive === true;
  const size = text(input.actualMadeSize, 60);
  const templateRaw = typeof input.templateType === "string" ? input.templateType.trim() : undefined;
  if (templateRaw !== undefined && !["", "tops", "bottoms", "sets", "generic"].includes(templateRaw)) {
    return fail(request, "素材模板类型无效。", 400);
  }
  const mediaTemplate = templateRaw !== undefined ? templateRaw : String(fitCase.media_template || "");
  const topActualSize = input.topActualSize !== undefined ? text(input.topActualSize, 60) : String(fitCase.top_actual_size || "");
  const bottomActualSize = input.bottomActualSize !== undefined ? text(input.bottomActualSize, 60) : String(fitCase.bottom_actual_size || "");
  const measurements = fitMeasurements(input.measurements);
  const removeKeys = input.removeMeasurements ?? [];
  const photos = input.photos;
  if (!archived && (!size || !measurements || !Array.isArray(removeKeys) || removeKeys.length > 30
    || !removeKeys.every((key) => typeof key === "string" && key.length > 0 && key.length <= 80)
    || !Array.isArray(photos) || photos.length > 60)) return fail(request, "请核对实际尺码、照片和测量数值。", 400);
  const selected = new Map<string,string>();
  if (!archived && Array.isArray(photos)) {
    const previousSet = new Set(previousAssets.map((asset) => String(asset.id)));
    const newAssetIds: string[] = [];
    for (const photo of photos) {
      if (!isRecord(photo) || !ID.test(String(photo.id)) || selected.has(String(photo.id))
        || typeof photo.slot !== "string" || !/^[a-z0-9-]{0,60}$/.test(photo.slot)) return fail(request, "照片位置无效。", 400);
      const assetId = String(photo.id);
      selected.set(assetId, photo.slot);
      if (!previousSet.has(assetId)) newAssetIds.push(assetId);
    }
    if (newAssetIds.length) {
      const placeholders = newAssetIds.map(() => "?").join(",");
      const validRows = await all(env, `SELECT a.id FROM media_assets a
        WHERE a.id IN (${placeholders}) AND a.visibility='private' AND a.media_type='image' AND a.upload_status='ready' AND a.deleted_at IS NULL
        AND a.category_id IN ('cat-product','cat-sizing') AND EXISTS (SELECT 1 FROM media_upload_sessions s
          WHERE s.asset_id=a.id AND s.batch_id=? AND s.target='original')
        AND NOT EXISTS (SELECT 1 FROM media_fit_case_assets l WHERE l.asset_id=a.id AND l.case_id<>?)`,
      [...newAssetIds, caseId, caseId]);
      if (validRows.length !== newAssetIds.length) return fail(request, "照片未上传完成，或不属于当前案例。", 409);
    }
  }
  // Published URLs and actual-size lookups depend on these links and the actual size, not on numeric values.
  const changesPublicContext = archived || size !== fitCase.actual_made_size;
  const protectedAssets = previousAssets.filter((asset) => changesPublicContext || selected.get(String(asset.id)) !== asset.slot);
  if (protectedAssets.some((asset) => asset.visibility === "public")) {
    return fail(request, "修改实际尺码、公开照片关联或归档前，请先核对并撤销相关素材的公开状态。", 409);
  }
  const changedIds = JSON.stringify(protectedAssets.map((asset) => asset.id));
  const guard = "EXISTS (SELECT 1 FROM media_fit_cases WHERE id=? AND media_edit_token=?)";
  const statements = [env.DB.prepare(`UPDATE media_fit_cases SET media_edit_token=?, updated_at=CURRENT_TIMESTAMP,
    media_archived_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE NULL END,
    actual_made_size=CASE WHEN ?=1 THEN actual_made_size ELSE ? END,
    media_template=CASE WHEN ?=1 THEN media_template ELSE ? END,
    top_actual_size=CASE WHEN ?=1 THEN top_actual_size ELSE ? END,
    bottom_actual_size=CASE WHEN ?=1 THEN bottom_actual_size ELSE ? END,
    measurements_confirmed=CASE WHEN ?=1 AND NOT EXISTS (SELECT 1 FROM media_assets a
      WHERE a.visibility='public' AND (EXISTS (SELECT 1 FROM media_fit_case_assets l WHERE l.asset_id=a.id AND l.case_id=?)
        OR (?='' AND EXISTS (SELECT 1 FROM media_upload_sessions s WHERE s.asset_id=a.id AND s.batch_id=? AND s.target='original'))))
      THEN 0 ELSE measurements_confirmed END
    WHERE id=? AND media_edit_token=? AND media_archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM json_each(?) changed JOIN media_assets a ON a.id=changed.value WHERE a.visibility='public')`)
    .bind(operation, Number(archived), Number(archived), size,
      Number(archived), mediaTemplate, Number(archived), topActualSize, Number(archived), bottomActualSize,
      Number(Boolean(archived || measurements?.length || (Array.isArray(removeKeys) && removeKeys.length))),
      caseId,input.revision,caseId,caseId,input.revision,changedIds)];
  if (archived) {
    for (const asset of previousAssets) statements.push(env.DB.prepare(
      `INSERT OR IGNORE INTO media_fit_case_assets(case_id,asset_id) SELECT ?,? WHERE ${guard}`)
      .bind(caseId,String(asset.id),caseId,operation));
  }
  if (!archived && measurements && Array.isArray(removeKeys)) {
    for (const asset of previousAssets) {
      if (!selected.has(String(asset.id))) {
        statements.push(env.DB.prepare(
          `DELETE FROM media_fit_case_assets WHERE case_id=? AND asset_id=? AND ${guard}`).bind(caseId, String(asset.id), caseId, operation));
        if (fitCase.order_number && Number(fitCase.order_item_id || 0) > 0) {
          statements.push(env.DB.prepare(
            `DELETE FROM media_asset_orders WHERE asset_id=? AND order_number=? AND order_item_id=? AND ${guard}`
          ).bind(String(asset.id), String(fitCase.order_number), Number(fitCase.order_item_id), caseId, operation));
        }
      }
    }
    for (const [assetId, slot] of selected) statements.push(env.DB.prepare(
      `INSERT INTO media_fit_case_assets(case_id,asset_id,media_slot) SELECT ?,?,? WHERE ${guard}
        ON CONFLICT(case_id,asset_id) DO UPDATE SET media_slot=excluded.media_slot`).bind(caseId, assetId, slot, caseId, operation));
    for (const key of removeKeys) statements.push(env.DB.prepare(
      `DELETE FROM media_fit_measurements WHERE case_id=? AND measurement_key=? AND ${guard}`).bind(caseId, key, caseId, operation));
    for (const m of measurements) statements.push(env.DB.prepare(
      `INSERT INTO media_fit_measurements(id,case_id,measurement_key,measurement_label,value_cm,source_value,source_unit,measurement_kind)
      SELECT ?,?,?,?,?,?,?,? WHERE ${guard} ON CONFLICT(case_id,measurement_key) DO UPDATE SET
      measurement_label=excluded.measurement_label,value_cm=excluded.value_cm,source_value=excluded.source_value,
      source_unit=excluded.source_unit,measurement_kind=excluded.measurement_kind,updated_at=CURRENT_TIMESTAMP`)
      .bind(id(),caseId,m.key,m.label,m.unit==="inch"?m.value*2.54:m.value,m.value,m.unit,m.kind,caseId,operation));
  }
  const result = await env.DB.batch(statements);
  return result[0].meta.changes ? json(request, { ok: true, revision: operation, archived })
    : fail(request, "案例已经更新，请刷新后再编辑。", 409);
}

export async function handleMediaRelations(request: Request, env: CrmEnv, pathname: string): Promise<Response> {
  const rest = pathname.replace(/^\/admin\/media-relations\/?/, "").split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  const url = new URL(request.url);
  if (rest[0] === "fit-cases-v3" && rest.length <= 2) return handleMediaV3Cases(request, env, rest[1]);
  if (rest[0] === "products" && request.method === "GET") {
    const q = text(url.searchParams.get("q"), 500);
    if (!q) return json(request, { products: [] });
    const parsed = safeProductLookup(q);
    if (!parsed) return fail(request, "只接受CNFANS站内商品链接、商品编号或名称。", 400);
    if (parsed.slug) {
      const products = await all(env, `SELECT p.product_code, p.slug, p.title, p.status,p.category,p.subcategory,
        (SELECT CASE WHEN COUNT(DISTINCT option_value)=1 THEN MIN(option_value) END
          FROM product_options o WHERE o.product_code=p.product_code AND LOWER(option_name) IN ('color','colour')
          AND TRIM(option_value)<>'') AS color,
        (SELECT image_url FROM product_images i WHERE i.product_code=p.product_code ORDER BY position,id LIMIT 1) AS image_url,
        (SELECT GROUP_CONCAT(option_value, ', ') FROM (SELECT option_value FROM product_options o WHERE o.product_code=p.product_code AND LOWER(option_name)='size' ORDER BY position,id LIMIT 20)) AS sizes
        FROM products p WHERE p.slug=? LIMIT 20`, [parsed.slug]);
      return json(request, { products });
    }
    const term = parsed.term;
    const products = await all(env, `SELECT p.product_code, p.slug, p.title, p.status,p.category,p.subcategory,
        (SELECT CASE WHEN COUNT(DISTINCT option_value)=1 THEN MIN(option_value) END
          FROM product_options o WHERE o.product_code=p.product_code AND LOWER(option_name) IN ('color','colour')
          AND TRIM(option_value)<>'') AS color,
      (SELECT image_url FROM product_images i WHERE i.product_code=p.product_code ORDER BY position,id LIMIT 1) AS image_url,
      (SELECT GROUP_CONCAT(option_value, ', ') FROM (SELECT option_value FROM product_options o WHERE o.product_code=p.product_code AND LOWER(option_name)='size' ORDER BY position,id LIMIT 20)) AS sizes
      FROM products p WHERE p.product_code LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' ORDER BY CASE WHEN p.product_code=? THEN 0 ELSE 1 END, p.title LIMIT 20`, [term, term, term, q]);
    return json(request, { products });
  }
  if (rest[0] === "customers" && request.method === "GET") {
    const q = text(url.searchParams.get("q"), 100);
    if (!q) return json(request, { customers: [] });
    const term = sqlLike(q);
    const customers = await all(env, `SELECT id, customer_code, name, nickname, whatsapp_raw, country_name FROM crm_customers
      WHERE is_archived=0 AND (customer_code LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR nickname LIKE ? ESCAPE '\\' OR whatsapp_normalized LIKE ? ESCAPE '\\')
      ORDER BY updated_at DESC LIMIT 20`, [term, term, term, term]);
    return json(request, { customers });
  }
  if (rest[0] === "orders" && rest[1] && request.method === "GET") {
    const order = await first<Row>(env, "SELECT id,order_number,created_at,status,currency,final_total FROM orders WHERE order_number=?", [rest[1]]);
    if (!order) return fail(request, "未找到该订单。", 404);
    const items = await all(env, `SELECT i.id,i.product_code,i.title,i.slug,i.product_url,
      COALESCE(NULLIF(i.image_url,''),(SELECT image_url FROM product_images WHERE product_code=i.product_code ORDER BY position,id LIMIT 1)) AS image_url,
      i.size,i.color,i.quantity,i.unit_price,i.line_total,i.currency,p.category,p.subcategory,p.status AS product_status,
      p.title AS current_title,p.slug AS current_slug
      FROM order_items i LEFT JOIN products p ON p.product_code=i.product_code WHERE i.order_id=? ORDER BY i.id`, [order.id]);
    const customer = await first(env, "SELECT c.id, c.customer_code, c.name FROM crm_order_links l JOIN crm_customers c ON c.id=l.customer_id WHERE l.order_number=?", [rest[1]]);
    return json(request, { order: { order_number: order.order_number, created_at: order.created_at, status: order.status, currency: order.currency, final_total: order.final_total }, items, customer });
  }
  if (rest[0] === "assets" && rest[1] && request.method === "GET") {
    const asset = await first(env, "SELECT id, display_name, media_type, category_id, visibility, upload_status FROM media_assets WHERE id=?", [rest[1]]);
    if (!asset) return fail(request, "未找到素材。", 404);
    const [products, orders, customers, fitCases, feedback] = await Promise.all([
      all(env, `SELECT r.*, CASE WHEN p.product_code IS NULL OR p.status <> 'active' THEN 'unavailable' ELSE r.relationship_status END AS current_status
        FROM media_asset_products r LEFT JOIN products p ON p.product_code=r.product_code WHERE r.asset_id=? ORDER BY r.created_at`, [rest[1]]),
      all(env, `SELECT r.*, CASE WHEN o.order_number IS NULL OR (r.order_item_id <> 0 AND i.id IS NULL) THEN 'unavailable' ELSE r.relationship_status END AS current_status
        FROM media_asset_orders r LEFT JOIN orders o ON o.order_number=r.order_number
        LEFT JOIN order_items i ON i.id=r.order_item_id AND i.order_id=o.id WHERE r.asset_id=? ORDER BY r.created_at`, [rest[1]]),
      all(env, "SELECT r.*, c.name, c.customer_code FROM media_asset_customers r JOIN crm_customers c ON c.id=r.customer_id WHERE r.asset_id=?", [rest[1]]),
      all(env, "SELECT c.*, (SELECT COUNT(*) FROM media_fit_case_assets a WHERE a.case_id=c.id) AS asset_count FROM media_fit_cases c JOIN media_fit_case_assets a ON a.case_id=c.id WHERE a.asset_id=?", [rest[1]]),
      all(env, "SELECT c.*, (SELECT COUNT(*) FROM media_feedback_case_assets a WHERE a.case_id=c.id) AS asset_count FROM media_feedback_cases c JOIN media_feedback_case_assets a ON a.case_id=c.id WHERE a.asset_id=?", [rest[1]]),
    ]);
    return json(request, { asset, products, orders, customers, fitCases, feedback });
  }
  if (rest[0] === "assets" && rest[1] && request.method === "POST" && rest[2] === "apply") {
    const input = await body(request);
    if (!input || !ID.test(rest[1])) return fail(request, "素材关联请求无效。", 400);
    const asset = await first(env, "SELECT id FROM media_assets WHERE id=? AND upload_status='ready'", [rest[1]]);
    if (!asset) return fail(request, "素材不存在或尚未处理完成。", 404);
    const mode = input.mode === "replace" ? "replace" : "append";
    const products = Array.isArray(input.products) ? input.products.slice(0, 20) : [];
    const orders = Array.isArray(input.orders) ? input.orders.slice(0, 20) : [];
    const customers = Array.isArray(input.customers) ? input.customers.slice(0, 10) : [];
    if (products.length + orders.length + customers.length > 40) return fail(request, "一次关联数量不能超过40个目标。", 400);
    const statements: D1PreparedStatement[] = [];
    if (mode === "replace") {
      if (input.replaceProducts === true) statements.push(env.DB.prepare("DELETE FROM media_asset_products WHERE asset_id=?").bind(rest[1]));
      if (input.replaceOrders === true) statements.push(env.DB.prepare("DELETE FROM media_asset_orders WHERE asset_id=?").bind(rest[1]));
      if (input.replaceCustomers === true) statements.push(env.DB.prepare("DELETE FROM media_asset_customers WHERE asset_id=?").bind(rest[1]));
    }
    for (const item of products) {
      if (!isRecord(item)) return fail(request, "商品关联格式无效。", 400);
      const raw = text(item.productCode ?? item.productUrl, 500);
      const parsed = safeProductLookup(raw);
      if (!parsed) return fail(request, "商品关联只接受CNFANS站内链接、商品编号或名称。", 400);
      const product = parsed.slug
        ? await first<Row>(env, "SELECT product_code, slug, title FROM products WHERE slug=?", [parsed.slug])
        : await first<Row>(env, "SELECT product_code, slug, title FROM products WHERE product_code=? OR title=? LIMIT 1", [text(item.productCode, 120), text(item.productCode, 120)]);
      if (!product) return fail(request, `商品不存在：${raw || "空编号"}。`, 404);
      const urlValue = `/product/${encodeURIComponent(text(product.slug, 180))}`;
      statements.push(env.DB.prepare(`INSERT INTO media_asset_products (asset_id, product_code, product_title_snapshot, product_slug_snapshot, product_url_snapshot)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(asset_id, product_code) DO UPDATE SET product_title_snapshot=excluded.product_title_snapshot,
        product_slug_snapshot=excluded.product_slug_snapshot, product_url_snapshot=excluded.product_url_snapshot, relationship_status='active'`)
        .bind(rest[1], product.product_code, product.title, product.slug, urlValue));
    }
    for (const item of orders) {
      if (!isRecord(item)) return fail(request, "订单关联格式无效。", 400);
      const orderNumber = text(item.orderNumber, 40);
      const order = await first<Row>(env, "SELECT id FROM orders WHERE order_number=?", [orderNumber]);
      if (!order) return fail(request, `订单不存在：${orderNumber || "空订单号"}。`, 404);
      const orderItemId = Number(item.orderItemId || 0);
      if (!Number.isInteger(orderItemId) || orderItemId < 0) return fail(request, "订单明细编号无效。", 400);
      let orderItem: Row | null = null;
      if (orderItemId) orderItem = await first(env, "SELECT id, product_code, title, slug, product_url, size, color, quantity FROM order_items WHERE id=? AND order_id=?", [orderItemId, order.id]);
      if (orderItemId && !orderItem) return fail(request, "该订单明细不属于所选订单。", 409);
      if (!orderItem && Number(item.orderItemId) !== 0) return fail(request, "订单明细不存在。", 404);
      const productCode = text(item.productCode ?? orderItem?.product_code, 120);
      if (orderItem && item.productCode && productCode !== orderItem.product_code) return fail(request, "所选商品与订单明细不一致。", 409);
      const orderSize = text(orderItem?.size, 60);
      const snapshot = orderItem ? JSON.stringify(orderItem) : "{}";
      statements.push(env.DB.prepare(`INSERT INTO media_asset_orders (asset_id, order_number, order_item_id, product_code, order_size_snapshot, actual_made_size, actual_shipped_size, order_item_snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(asset_id, order_number, order_item_id) DO UPDATE SET product_code=excluded.product_code,
        order_size_snapshot=excluded.order_size_snapshot, actual_made_size=excluded.actual_made_size, actual_shipped_size=excluded.actual_shipped_size,
        order_item_snapshot_json=excluded.order_item_snapshot_json, relationship_status='active', updated_at=CURRENT_TIMESTAMP`)
        .bind(rest[1], orderNumber, orderItemId, productCode, orderSize, text(item.actualMadeSize, 60), text(item.actualShippedSize, 60), snapshot));
      const link = await first<{ customer_id: string }>(env, "SELECT customer_id FROM crm_order_links WHERE order_number=?", [orderNumber]);
      if (link) statements.push(env.DB.prepare(`INSERT OR IGNORE INTO media_asset_customers (asset_id, customer_id, customer_code_snapshot, wearer_label_snapshot)
        SELECT ?, id, customer_code, '' FROM crm_customers WHERE id=?`).bind(rest[1], link.customer_id));
    }
    for (const item of customers) {
      if (!isRecord(item)) return fail(request, "客户关联格式无效。", 400);
      const customerId = text(item.customerId, 40);
      const customer = await first<Row>(env, "SELECT id, customer_code FROM crm_customers WHERE id=?", [customerId]);
      if (!customer) return fail(request, "所选客户不存在。", 404);
      const wearerId = text(item.wearerId, 40);
      if (wearerId && !await first(env, "SELECT id FROM crm_wearers WHERE id=? AND customer_id=?", [wearerId, customerId])) return fail(request, "穿着者档案不属于所选客户。", 409);
      const wearer = wearerId ? await first<{ label: string }>(env, "SELECT label FROM crm_wearers WHERE id=?", [wearerId]) : null;
      statements.push(env.DB.prepare(`INSERT INTO media_asset_customers (asset_id, customer_id, wearer_id, customer_code_snapshot, wearer_label_snapshot)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(asset_id, customer_id, wearer_id) DO UPDATE SET customer_code_snapshot=excluded.customer_code_snapshot,
        wearer_label_snapshot=excluded.wearer_label_snapshot`).bind(rest[1], customerId, wearerId || null, customer.customer_code, wearer?.label || ""));
    }
    if (!statements.length) return fail(request, "请选择需要建立或解除的关联。", 400);
    await env.DB.batch(statements);
    return json(request, { ok: true, mode, linked: products.length + orders.length + customers.length });
  }
  if (rest[0] === "bulk-apply" && request.method === "POST") {
    const input = await body(request);
    const ids = Array.isArray(input?.assetIds) ? [...new Set(input.assetIds.filter((value): value is string => typeof value === "string" && ID.test(value)))].slice(0, 100) : [];
    if (!input || !ids.length || ids.length > 100) return fail(request, "请选择1至100个有效素材。", 400);
    const mode = input.mode === "replace" ? "replace" : "append";
    const products = Array.isArray(input.products) ? input.products.slice(0, 20) : [];
    const orders = Array.isArray(input.orders) ? input.orders.slice(0, 20) : [];
    const customers = Array.isArray(input.customers) ? input.customers.slice(0, 10) : [];
    if (products.length + orders.length + customers.length > 40) return fail(request, "一次关联数量不能超过40个目标。", 400);

    // Resolve all target products, orders, and customers ONCE instead of N times per asset.
    const resolvedProducts: Array<{ product_code: string; title: string; slug: string; urlValue: string }> = [];
    for (const item of products) {
      if (!isRecord(item)) return fail(request, "商品关联格式无效。", 400);
      const raw = text(item.productCode ?? item.productUrl, 500);
      const parsed = safeProductLookup(raw);
      if (!parsed) return fail(request, "商品关联只接受CNFANS站内链接、商品编号或名称。", 400);
      const product = parsed.slug
        ? await first<Row>(env, "SELECT product_code, slug, title FROM products WHERE slug=?", [parsed.slug])
        : await first<Row>(env, "SELECT product_code, slug, title FROM products WHERE product_code=? OR title=? LIMIT 1", [text(item.productCode, 120), text(item.productCode, 120)]);
      if (!product) return fail(request, `商品不存在：${raw || "空编号"}。`, 404);
      resolvedProducts.push({
        product_code: String(product.product_code),
        title: String(product.title || ""),
        slug: String(product.slug || ""),
        urlValue: `/product/${encodeURIComponent(text(product.slug, 180))}`,
      });
    }
    const resolvedOrders: Array<{
      orderNumber: string; orderItemId: number; productCode: string; orderSize: string;
      actualMadeSize: string; actualShippedSize: string; snapshot: string; customerId: string | null;
    }> = [];
    for (const item of orders) {
      if (!isRecord(item)) return fail(request, "订单关联格式无效。", 400);
      const orderNumber = text(item.orderNumber, 40);
      const order = await first<Row>(env, "SELECT id FROM orders WHERE order_number=?", [orderNumber]);
      if (!order) return fail(request, `订单不存在：${orderNumber || "空订单号"}。`, 404);
      const orderItemId = Number(item.orderItemId || 0);
      if (!Number.isInteger(orderItemId) || orderItemId < 0) return fail(request, "订单明细编号无效。", 400);
      let orderItem: Row | null = null;
      if (orderItemId) orderItem = await first(env, "SELECT id, product_code, title, slug, product_url, size, color, quantity FROM order_items WHERE id=? AND order_id=?", [orderItemId, order.id]);
      if (orderItemId && !orderItem) return fail(request, "该订单明细不属于所选订单。", 409);
      if (!orderItem && Number(item.orderItemId) !== 0) return fail(request, "订单明细不存在。", 404);
      const productCode = text(item.productCode ?? orderItem?.product_code, 120);
      if (orderItem && item.productCode && productCode !== orderItem.product_code) return fail(request, "所选商品与订单明细不一致。", 409);
      const link = await first<{ customer_id: string }>(env, "SELECT customer_id FROM crm_order_links WHERE order_number=?", [orderNumber]);
      resolvedOrders.push({
        orderNumber, orderItemId, productCode, orderSize: text(orderItem?.size, 60),
        actualMadeSize: text(item.actualMadeSize, 60), actualShippedSize: text(item.actualShippedSize, 60),
        snapshot: orderItem ? JSON.stringify(orderItem) : "{}", customerId: link?.customer_id || null,
      });
    }
    const resolvedCustomers: Array<{ customerId: string; wearerId: string | null; customerCode: string; wearerLabel: string }> = [];
    for (const item of customers) {
      if (!isRecord(item)) return fail(request, "客户关联格式无效。", 400);
      const customerId = text(item.customerId, 40);
      const customer = await first<Row>(env, "SELECT id, customer_code FROM crm_customers WHERE id=?", [customerId]);
      if (!customer) return fail(request, "所选客户不存在。", 404);
      const wearerId = text(item.wearerId, 40);
      if (wearerId && !await first(env, "SELECT id FROM crm_wearers WHERE id=? AND customer_id=?", [wearerId, customerId])) return fail(request, "穿着者档案不属于所选客户。", 409);
      const wearer = wearerId ? await first<{ label: string }>(env, "SELECT label FROM crm_wearers WHERE id=?", [wearerId]) : null;
      resolvedCustomers.push({ customerId, wearerId: wearerId || null, customerCode: String(customer.customer_code || ""), wearerLabel: wearer?.label || "" });
    }
    const hasReplaceDeletes = mode === "replace" && (input.replaceProducts === true || input.replaceOrders === true || input.replaceCustomers === true);
    if (!hasReplaceDeletes && !resolvedProducts.length && !resolvedOrders.length && !resolvedCustomers.length) {
      return fail(request, "请选择需要建立或解除的关联。", 400);
    }

    const readyRows = await all(env, `SELECT id FROM media_assets WHERE id IN (${ids.map(() => "?").join(",")}) AND upload_status='ready'`, ids);
    const readySet = new Set(readyRows.map((row) => String(row.id)));
    const readyIds = ids.filter((assetId) => readySet.has(assetId));
    const failed: Array<{ assetId: string; error: string }> = ids
      .filter((assetId) => !readySet.has(assetId))
      .map((assetId) => ({ assetId, error: "素材不存在或尚未处理完成。" }));

    if (readyIds.length) {
      const statements: D1PreparedStatement[] = [];
      for (const assetId of readyIds) {
        if (mode === "replace") {
          if (input.replaceProducts === true) statements.push(env.DB.prepare("DELETE FROM media_asset_products WHERE asset_id=?").bind(assetId));
          if (input.replaceOrders === true) statements.push(env.DB.prepare("DELETE FROM media_asset_orders WHERE asset_id=?").bind(assetId));
          if (input.replaceCustomers === true) statements.push(env.DB.prepare("DELETE FROM media_asset_customers WHERE asset_id=?").bind(assetId));
        }
        for (const p of resolvedProducts) {
          statements.push(env.DB.prepare(`INSERT INTO media_asset_products (asset_id, product_code, product_title_snapshot, product_slug_snapshot, product_url_snapshot)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(asset_id, product_code) DO UPDATE SET product_title_snapshot=excluded.product_title_snapshot,
            product_slug_snapshot=excluded.product_slug_snapshot, product_url_snapshot=excluded.product_url_snapshot, relationship_status='active'`)
            .bind(assetId, p.product_code, p.title, p.slug, p.urlValue));
        }
        for (const o of resolvedOrders) {
          statements.push(env.DB.prepare(`INSERT INTO media_asset_orders (asset_id, order_number, order_item_id, product_code, order_size_snapshot, actual_made_size, actual_shipped_size, order_item_snapshot_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(asset_id, order_number, order_item_id) DO UPDATE SET product_code=excluded.product_code,
            order_size_snapshot=excluded.order_size_snapshot, actual_made_size=excluded.actual_made_size, actual_shipped_size=excluded.actual_shipped_size,
            order_item_snapshot_json=excluded.order_item_snapshot_json, relationship_status='active', updated_at=CURRENT_TIMESTAMP`)
            .bind(assetId, o.orderNumber, o.orderItemId, o.productCode, o.orderSize, o.actualMadeSize, o.actualShippedSize, o.snapshot));
          if (o.customerId) {
            statements.push(env.DB.prepare(`INSERT OR IGNORE INTO media_asset_customers (asset_id, customer_id, customer_code_snapshot, wearer_label_snapshot)
              SELECT ?, id, customer_code, '' FROM crm_customers WHERE id=?`).bind(assetId, o.customerId));
          }
        }
        for (const c of resolvedCustomers) {
          statements.push(env.DB.prepare(`INSERT INTO media_asset_customers (asset_id, customer_id, wearer_id, customer_code_snapshot, wearer_label_snapshot)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(asset_id, customer_id, wearer_id) DO UPDATE SET customer_code_snapshot=excluded.customer_code_snapshot,
            wearer_label_snapshot=excluded.wearer_label_snapshot`).bind(assetId, c.customerId, c.wearerId, c.customerCode, c.wearerLabel));
        }
      }
      if (statements.length) await env.DB.batch(statements);
    }
    return json(request, { ok: failed.length === 0, succeeded: readyIds.length, failedCount: failed.length, failed });
  }
  if (rest[0] === "fit-cases" && request.method === "GET") {
    if (rest[1]) {
      const fitCase = await first(env, "SELECT * FROM media_fit_cases WHERE id=?", [rest[1]]);
      if (!fitCase) return fail(request, "未找到实测案例。", 404);
      const measurements = await all(env, "SELECT * FROM media_fit_measurements WHERE case_id=? ORDER BY measurement_label", [rest[1]]);
      return json(request, { case: fitCase, measurements });
    }
    const productCode = text(url.searchParams.get("productCode"), 120);
    const size = text(url.searchParams.get("actualSize"), 60);
    if (!productCode || !size) return fail(request, "请输入商品编号及实际制作尺码。", 400);
    const cases = await all(env, `SELECT c.id,c.measured_at,c.actual_color,c.actual_made_size,c.order_number,c.order_item_id,c.measurements_confirmed,f.name,
      (SELECT COUNT(*) FROM media_fit_case_assets r JOIN media_assets a ON a.id=r.asset_id
       WHERE r.case_id=c.id AND a.media_type='image' AND a.deleted_at IS NULL) AS photo_count
      FROM media_fit_cases c JOIN media_folders f ON f.business_key='fit-case:' || c.id
      WHERE c.product_code=? AND lower(c.actual_made_size)=lower(?) ORDER BY c.measured_at DESC,c.id LIMIT 50`, [productCode, size]);
    return json(request, { cases });
  }
  if (rest[0] === "fit-cases" && rest[1] && request.method === "PATCH") {
    const input = await body(request);
    if (!input) return fail(request, "实测数据无效。", 400);
    const caseId = rest[1];
    const fitCase = await first(env, "SELECT * FROM media_fit_cases WHERE id=?", [caseId]);
    if (!fitCase) return fail(request, "未找到实测案例。", 404);
    const measurements = fitMeasurements(input.measurements);
    const assetIds = fitAssetIds(input.assetIds);
    if (!measurements || !assetIds) return fail(request, "请检查素材或实测数据格式。", 400);
    const folder = await first(env, "SELECT * FROM media_folders WHERE business_key=?", [`fit-case:${caseId}`]);
    if (assetIds.length || input.quickRetry === true) {
      if (!folder || input.productCode !== fitCase.product_code
        || text(input.actualMadeSize, 60).toLowerCase() !== text(fitCase.actual_made_size, 60).toLowerCase()
        || text(input.orderNumber, 40) !== text(fitCase.order_number, 40)
        || Number(input.orderItemId || 0) !== Number(fitCase.order_item_id || 0)
        || !await fitCaseAssets(env, assetIds, String(fitCase.product_code), caseId)) {
        return fail(request, "仅可追加同商品、尺码及订单明细的私有实测素材。已归入其他案例的文件不会移动。", 409);
      }
    }
    if (input.quickRetry === true && assetIds.length) {
      const slots = assetIds.map(() => "?").join(",");
      const matching = await first(env, `SELECT COUNT(*) AS count FROM media_assets a
        WHERE a.id IN (${slots}) AND a.folder_id=?
          AND NOT EXISTS (SELECT 1 FROM media_asset_orders o WHERE o.asset_id=a.id
            AND (o.order_number<>? OR o.order_item_id<>?))`,
      [...assetIds, folder!.id, text(fitCase.order_number, 40), Number(fitCase.order_item_id || 0)]);
      if (Number(matching?.count) !== assetIds.length) return fail(request, "照片的归档目录或订单明细与所选案例不一致。", 409);
    }
    const existing = await all(env, "SELECT measurement_key,measurement_label,source_value,source_unit,measurement_kind FROM media_fit_measurements WHERE case_id=?", [caseId]);
    const newMeasurements = measurements.filter(({ key }) => !existing.some((row) => row.measurement_key === key));
    if (measurements.some(({ key, label, value, unit, kind }) => existing.some((row) => row.measurement_key === key
      && (input.quickRetry !== true || row.measurement_label !== label || Number(row.source_value) !== value
        || row.source_unit !== unit || row.measurement_kind !== kind)))) {
      return fail(request, "该测量部位已经记录，现有数值未覆盖。", 409);
    }
    const confirm = input.confirmMeasurements === true;
    if (newMeasurements.length && await first(env, `SELECT a.id FROM media_fit_case_assets r
      JOIN media_assets a ON a.id=r.asset_id WHERE r.case_id=? AND a.visibility='public' AND a.deleted_at IS NULL LIMIT 1`, [caseId])) {
      return fail(request, "补录前请先撤销本案例素材的公开状态。", 409);
    }
    if (confirm && !measurements.length && !existing.some((row) => Number(row.source_value) > 0)) return fail(request, "请先填写至少一项实测值。", 400);
    if (input.quickRetry !== true && !measurements.length && !assetIds.length && !confirm) return fail(request, "请选择要补录的测量数据或素材。", 400);
    const statements = addFitMeasurements(env, caseId, newMeasurements);
    if (folder) statements.push(...moveFitAssets(env, caseId, String(folder.id), assetIds));
    if (confirm || newMeasurements.length) statements.push(env.DB.prepare(
      "UPDATE media_fit_cases SET measurements_confirmed=?, updated_at=CURRENT_TIMESTAMP WHERE id=?"
    ).bind(confirm ? 1 : 0, caseId));
    if (statements.length) {
      try { await env.DB.batch(statements); } catch { return fail(request, "实测记录已变化，请刷新后再补录。", 409); }
    }
    return json(request, { ok: true, folder, linkedAssets: assetIds.length });
  }
  if (rest[0] === "fit-cases" && !rest[1] && request.method === "POST") {
    const input = await body(request);
    const productCode = text(input?.productCode, 120);
    const orderNumber = text(input?.orderNumber, 40);
    const orderItemId = Number(input?.orderItemId || 0);
    if (Boolean(orderNumber) !== Boolean(orderItemId) || !Number.isSafeInteger(orderItemId) || orderItemId < 0) {
      return fail(request, "关联订单时请选择具体商品明细。", 400);
    }
    const orderItem = orderNumber ? await first(env, `SELECT i.size,i.product_code,i.title FROM order_items i
      JOIN orders o ON o.id=i.order_id WHERE o.order_number=? AND i.id=?`, [orderNumber, orderItemId]) : null;
    if (orderNumber && (!orderItem || orderItem.product_code !== productCode)) return fail(request, "订单明细与实测商品不一致。", 409);
    const catalogProduct = await first<Row>(env, "SELECT product_code, title FROM products WHERE product_code=?", [productCode]);
    const product = catalogProduct || (orderItem ? { product_code: String(orderItem.product_code), title: String(orderItem.title || productCode) } : null);
    if (!input || !product) return fail(request, "请选择现有商品。", 404);
    const requestId = text(input.requestId, 80);
    if (requestId && !ID.test(requestId)) return fail(request, "实测案例请求无效。", 400);
    const caseId = requestId || id();
    const customerId = text(input.customerId, 40) || null;
    const wearerId = text(input.wearerId, 40) || null;
    if (customerId && !await customerExists(env, customerId)) return fail(request, "客户资料不存在。", 404);
    if (wearerId && (!customerId || !await first(env, "SELECT id FROM crm_wearers WHERE id=? AND customer_id=?", [wearerId, customerId]))) return fail(request, "穿着者档案无效。", 409);
    const profile = wearerId ? await first<Row>(env, "SELECT height_cm, weight_kg, upper_pit_to_pit_cm, trouser_waist_flat_cm, fit_preference FROM crm_wearer_size_profiles WHERE wearer_id=? AND is_current=1", [wearerId]) : null;
    const customerLabel = customerId ? await first<{customer_code:string}>(env,"SELECT customer_code FROM crm_customers WHERE id=?",[customerId]) : null;
    const wearer = wearerId ? await first<{label:string}>(env,"SELECT label FROM crm_wearers WHERE id=?",[wearerId]) : null;
    const measurements = fitMeasurements(input.measurements);
    const assetIds = fitAssetIds(input.assetIds);
    const actualMadeSize = text(input.actualMadeSize, 60);
    if (!measurements || !assetIds || !actualMadeSize) return fail(request, "请填写实际制作尺码并核对实测字段。", 400);
    if (requestId) {
      const existing = await first(env, "SELECT * FROM media_fit_cases WHERE id=?", [caseId]);
      if (existing) {
        if (assetIds.length || existing.product_code !== productCode || existing.actual_made_size !== actualMadeSize
          || existing.order_number !== orderNumber || Number(existing.order_item_id || 0) !== orderItemId) {
          return fail(request, "此批次已经用于其他实测案例。", 409);
        }
        return json(request, { case: existing, folder: await first(env, "SELECT * FROM media_folders WHERE business_key=?", [`fit-case:${caseId}`]) });
      }
    }
    const sizingAssets = await fitCaseAssets(env, assetIds, productCode, caseId);
    if (!sizingAssets) return fail(request, "实测素材必须是当前商品的私有文件，且尚未属于其他案例。", 409);
    const { folder: caseFolder, caseNumber } = await createFitCaseFolder(env, product, productCode, actualMadeSize, caseId);
    if (!caseFolder) return fail(request, "实测案例文件夹未能创建。", 503);
    const mediaTemplateRaw = typeof input.templateType === "string" ? input.templateType.trim() : "";
    if (!["", "tops", "bottoms", "sets", "generic"].includes(mediaTemplateRaw)) return fail(request, "素材模板类型无效。", 400);
    const topActualSize = text(input.topActualSize, 60);
    const bottomActualSize = text(input.bottomActualSize, 60);
    const statements: D1PreparedStatement[] = [env.DB.prepare(`INSERT INTO media_fit_cases
      (id, product_code, product_title_snapshot, order_number, order_item_id, customer_id, wearer_id, customer_label_snapshot, wearer_label_snapshot,
      wearer_height_cm, wearer_weight_kg, reference_size_snapshot_json, actual_made_size, actual_shipped_size, actual_color, measured_at, notes, order_size_snapshot, measurements_confirmed, media_template, top_actual_size, bottom_actual_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(caseId, productCode, product.title, orderNumber, orderItemId || null,
        customerId, wearerId, customerLabel?.customer_code || "", wearer?.label || "", profile?.height_cm ?? number(input.heightCm,30,260),
        profile?.weight_kg ?? number(input.weightKg,2,400), JSON.stringify(profile || {}), actualMadeSize, text(input.actualShippedSize,60),
        text(input.color,80), text(input.measuredAt,40) || new Date().toISOString(), text(input.notes,2000),
        text(orderItem?.size,60), input.confirmMeasurements === true && measurements.length ? 1 : 0, mediaTemplateRaw, topActualSize, bottomActualSize)];
    for (const assetId of assetIds) statements.push(env.DB.prepare("INSERT OR IGNORE INTO media_fit_case_assets (case_id, asset_id) SELECT ?, id FROM media_assets WHERE id=? AND upload_status='ready'").bind(caseId, assetId));
    if (caseFolder && caseNumber) {
      const firstMeasurement = measurements.find((measurement) => isRecord(measurement) && text(measurement.label, 80));
      const measurementLabel = isRecord(firstMeasurement) ? text(firstMeasurement.label, 40) : "";
      const displayBase = `${text(product.title, 65)} - ${actualMadeSize} - Case${String(caseNumber).padStart(3, "0")}${measurementLabel ? ` - ${measurementLabel}` : ""}`
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").slice(0, 140).trim();
      for (const asset of sizingAssets) statements.push(env.DB.prepare(`UPDATE media_assets SET folder_id=?,display_name_base=?,
        display_name=? || ' - ' || printf('%03d',COALESCE(sequence_number,0)) || '.' || lower(original_extension),updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND category_id='cat-sizing' AND upload_status='ready'`)
        .bind(String(caseFolder.id), displayBase, displayBase, String(asset.id)));
    }
    statements.push(...addFitMeasurements(env, caseId, measurements));
    await env.DB.batch(statements);
    return json(request, { case: await first(env, "SELECT * FROM media_fit_cases WHERE id=?", [caseId]), measurements: await all(env, "SELECT * FROM media_fit_measurements WHERE case_id=?", [caseId]), linkedAssets: assetIds.length, folder: caseFolder, caseNumber }, 201);
  }
  if (rest[0] === "feedback-cases" && request.method === "POST") {
    const input = await body(request);
    if (!input) return fail(request, "反馈数据格式无效。", 400);
    const customerId = text(input.customerId,40) || null;
    if (customerId && !await customerExists(env, customerId)) return fail(request, "客户资料不存在。", 404);
    const assetIds = Array.isArray(input.assetIds) ? [...new Set(input.assetIds.filter((value): value is string => typeof value === "string" && ID.test(value)))].slice(0, 20) : [];
    const productCodes = Array.isArray(input.productCodes) ? [...new Set(input.productCodes.map((value) => text(value,120)).filter(Boolean))].slice(0, 20) : [];
    const caseId = id();
    const feedbackType = text(input.feedbackType,60) || "其他";
    const publicPermission = input.publicPermission === true ? 1 : 0;
    const anonymized = input.anonymized === true ? 1 : 0;
    if (publicPermission && !anonymized) return fail(request, "客户反馈在完成隐私脱敏前不能登记为可公开使用。", 400);
    const products: Row[] = [];
    for (const productCode of productCodes) {
      const product = await first<Row>(env, "SELECT product_code, title FROM products WHERE product_code=?", [productCode]);
      if (!product) return fail(request, `商品不存在：${productCode}。`, 404);
      products.push(product);
    }
    const scene = /收货|配送/.test(feedbackType) ? "delivery" : /购物|客服|整体/.test(feedbackType) ? "shopping" : "wear";
    const sceneFolderId = ({ wear: "folder-customer-feedback-wear", delivery: "folder-customer-feedback-delivery", shopping: "folder-customer-feedback-shopping" } as const)[scene];
    let caseFolder: Row | null = null;
    let feedbackAssets: Row[] = [];
    let caseNumber: number | null = null;
    let assetDisplayBase = "";
    let productForFolder: Row | null = null;
    if (assetIds.length) {
      feedbackAssets = (await all(env, `SELECT id,category_id,original_extension,sequence_number FROM media_assets
        WHERE id IN (${assetIds.map(() => "?").join(",")}) AND upload_status='ready'`, assetIds))
        .filter((asset) => asset.category_id === "cat-review");
    }
    if (feedbackAssets.length) {
      let parentId: string = sceneFolderId;
      productForFolder = products.length === 1 && scene !== "shopping" ? products[0] : null;
      if (productForFolder) {
        const productCode = text(productForFolder.product_code,120);
        const productKey = `feedback-product:${scene}:${productCode}`;
        await run(env, `INSERT OR IGNORE INTO media_folders
          (id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
          VALUES(?,?, 'customer-feedback',?,'product',?,?,?)`,
          [`folder-${id()}`, sceneFolderId, productKey, `${text(productForFolder.title,80)} · ${productCode}`, productCode, text(productForFolder.title,180)]);
        const productFolder = await first<Row>(env, "SELECT id FROM media_folders WHERE business_key=? LIMIT 1", [productKey]);
        if (!productFolder?.id) return fail(request, "无法创建商品反馈目录；反馈记录尚未保存。", 503);
        parentId = String(productFolder.id);
      }
      try { caseNumber = await nextMediaCaseNumber(env, parentId, "反馈案例"); }
      catch (cause) { return fail(request, cause instanceof Error ? `${cause.message} 反馈记录尚未保存。` : "无法分配反馈案例编号。", 503); }
      const folderId = `folder-${id()}`;
      const caseName = `反馈案例${String(caseNumber).padStart(3,"0")}`;
      await run(env, `INSERT INTO media_folders(id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
        VALUES(?,?,'customer-feedback',?,'case',?,?,?)`,
        [folderId, parentId, `feedback-case:${caseId}`, caseName, productForFolder ? text(productForFolder.product_code,120) : "", productForFolder ? text(productForFolder.title,180) : ""]);
      caseFolder = await first<Row>(env, "SELECT * FROM media_folders WHERE id=? LIMIT 1", [folderId]);
      assetDisplayBase = `${text(productForFolder?.title || feedbackType,65)} - Case${String(caseNumber).padStart(3,"0")}`
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g,"-").replace(/\s+/g," ").slice(0,140).trim();
    }
    const statements: D1PreparedStatement[] = [env.DB.prepare(`INSERT INTO media_feedback_cases (id, customer_id, order_number, feedback_type, feedback_date, original_text,
      note_zh, worn_size, received_confirmed, fit_confirmed, public_permission, anonymized) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(caseId, customerId, text(input.orderNumber,40), feedbackType, text(input.feedbackDate,40), text(input.originalText,5000),
        text(input.noteZh,2000), text(input.wornSize,60), input.receivedConfirmed === true ? 1 : 0, input.fitConfirmed === true ? 1 : 0, publicPermission, anonymized)];
    if (caseFolder && caseNumber) for (const asset of feedbackAssets) statements.push(env.DB.prepare(`UPDATE media_assets SET folder_id=?,display_name_base=?,
      display_name=? || ' - ' || printf('%03d',COALESCE(sequence_number,0)) || '.' || lower(original_extension),updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND category_id='cat-review' AND upload_status='ready'`)
      .bind(String(caseFolder.id), assetDisplayBase, assetDisplayBase, String(asset.id)));
    for (const assetId of assetIds) statements.push(env.DB.prepare("INSERT OR IGNORE INTO media_feedback_case_assets (case_id, asset_id) SELECT ?, id FROM media_assets WHERE id=? AND upload_status='ready'").bind(caseId, assetId));
    for (const product of products) {
      const productCode = String(product.product_code);
      statements.push(env.DB.prepare("INSERT INTO media_feedback_case_products (case_id, product_code, product_title_snapshot) VALUES (?, ?, ?)").bind(caseId, productCode, product.title));
    }
    await env.DB.batch(statements);
    return json(request, { case: await first(env,"SELECT * FROM media_feedback_cases WHERE id=?",[caseId]), linkedAssets: assetIds.length, linkedProducts: productCodes.length, folder: caseFolder, caseNumber }, 201);
  }
  return fail(request, "素材关联接口不存在。", 404);
}
