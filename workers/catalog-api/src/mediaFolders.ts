type FolderEnv = Pick<Env, "DB">;
type FolderRow = {
  id: string;
  parent_id: string | null;
  category_key: string;
  business_key: string | null;
  folder_type: "root" | "product" | "case" | "scene" | "manual" | "unfiled";
  name: string;
  product_code: string;
  product_title_snapshot: string;
  created_at: string;
  updated_at: string;
  asset_count?: number;
  image_count?: number;
  video_count?: number;
  folder_count?: number;
};

export const MEDIA_ROOT_CATEGORIES = [
  { key: "product-photos", id: "folder-product-photos", name: "商品实拍" },
  { key: "size-measurements", id: "folder-size-measurements", name: "尺码实测" },
  { key: "customer-feedback", id: "folder-customer-feedback", name: "客户反馈" },
  { key: "factory-production", id: "folder-factory-production", name: "工厂与生产" },
  { key: "packaging-shipping", id: "folder-packaging-shipping", name: "包装与物流" },
  { key: "brand-website", id: "folder-brand-website", name: "品牌与网站素材" },
  { key: "other", id: "folder-other", name: "其他素材" },
] as const;

const CATEGORY_TO_LEGACY_ID: Record<string, string> = {
  "product-photos": "cat-product",
  "size-measurements": "cat-sizing",
  "customer-feedback": "cat-review",
  "factory-production": "cat-production",
  "packaging-shipping": "cat-packing",
  "brand-website": "cat-campaign",
  other: "cat-other",
};

function json(request: Request, body: unknown, status = 200) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie, Authorization" });
  return Response.json(body, { status, headers });
}

function fail(request: Request, message: string, status: number) {
  return json(request, { error: message }, status);
}

function clean(value: unknown, max = 180) {
  return typeof value === "string" ? value.trim().replace(/[\u0000-\u001f]/g, "").slice(0, max) : "";
}

export function legacyCategoryId(categoryKey: string) {
  return CATEGORY_TO_LEGACY_ID[categoryKey] || CATEGORY_TO_LEGACY_ID.other;
}

export function categoryKeyForLegacyId(categoryId: string | null) {
  const mapping: Record<string, string> = {
    "cat-product": "product-photos", "cat-sizing": "size-measurements", "cat-review": "customer-feedback",
    "cat-factory": "factory-production", "cat-production": "factory-production", "cat-packing": "packaging-shipping",
    "cat-delivery": "packaging-shipping", "cat-campaign": "brand-website", "cat-other": "other",
  };
  return mapping[categoryId || ""] || "other";
}

async function orderSnapshotFolder(env: FolderEnv, categoryKey: string, orderNumber: string, orderItemId: number) {
  const orderItem = await env.DB.prepare(`SELECT i.id, i.product_code, i.title FROM order_items i
    JOIN orders o ON o.id = i.order_id WHERE o.order_number = ? AND i.id = ? LIMIT 1`)
    .bind(orderNumber, orderItemId).first<{ id: number; product_code: string; title: string }>();
  if (!orderItem?.product_code) throw new Error("订单明细不存在或缺少商品快照，未创建虚假商品目录。");
  const businessKey = `order-snapshot:${orderNumber}:${orderItemId}:${categoryKey}`;
  const existing = await env.DB.prepare("SELECT * FROM media_folders WHERE business_key = ? LIMIT 1")
    .bind(businessKey).first<FolderRow>();
  if (existing) return existing;
  const root = MEDIA_ROOT_CATEGORIES.find((item) => item.key === categoryKey)!;
  const folderId = `folder-${crypto.randomUUID()}`;
  const title = clean(orderItem.title, 180) || "历史订单商品";
  await env.DB.prepare(`INSERT OR IGNORE INTO media_folders
    (id,parent_id,category_key,business_key,folder_type,name,product_title_snapshot)
    VALUES(?,?,?,?,'product',?,?)`)
    .bind(folderId, root.id, categoryKey, businessKey, `${title} · 订单 ${orderNumber}`, title).run();
  return await env.DB.prepare("SELECT * FROM media_folders WHERE business_key = ? LIMIT 1")
    .bind(businessKey).first<FolderRow>();
}

export async function ensureUploadFolder(
  env: FolderEnv,
  input: { folderId?: string; categoryKey?: string; productCode?: string; productTitle?: string; orderNumber?: string; orderItemId?: number },
) {
  const categoryKey = MEDIA_ROOT_CATEGORIES.some((item) => item.key === input.categoryKey)
    ? input.categoryKey as string
    : "other";
  const productCode = clean(input.productCode, 40);
  if (input.folderId) {
    const selected = await env.DB.prepare("SELECT * FROM media_folders WHERE id = ? LIMIT 1")
      .bind(input.folderId).first<FolderRow>();
    if (!selected) throw new Error("所选业务文件夹不存在。");
    if (selected.folder_type === "root") throw new Error("请进入具体业务文件夹后再上传。");
    if (selected.category_key !== categoryKey) throw new Error("所选文件夹与素材分类不一致。");
    if (selected.product_code && productCode && selected.product_code !== productCode) throw new Error("所选文件夹商品与素材关联商品不一致。");
    return selected;
  }

  if (productCode) {
    const product = await env.DB.prepare("SELECT product_code, title FROM products WHERE product_code = ? LIMIT 1")
      .bind(productCode).first<{ product_code: string; title: string }>();
    if (!product) {
      if (input.orderNumber && Number.isSafeInteger(Number(input.orderItemId)) && Number(input.orderItemId) > 0) {
        const snapshot = await orderSnapshotFolder(env, categoryKey, clean(input.orderNumber, 40), Number(input.orderItemId));
        if (snapshot) return snapshot;
      }
      throw new Error("指定商品已不存在；只有关联了真实订单明细时才能按订单快照归档。");
    }
    const businessKey = `product:${categoryKey}:${productCode}`;
    const existing = await env.DB.prepare("SELECT * FROM media_folders WHERE business_key = ? LIMIT 1")
      .bind(businessKey).first<FolderRow>();
    if (existing) return existing;
    const root = MEDIA_ROOT_CATEGORIES.find((item) => item.key === categoryKey)!;
    const folderId = `folder-${crypto.randomUUID()}`;
    const title = clean(product.title || input.productTitle, 180) || productCode;
    await env.DB.prepare(`INSERT OR IGNORE INTO media_folders
      (id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot)
      VALUES(?,?,?,?,'product',?,?,?)`)
      .bind(folderId, root.id, categoryKey, businessKey, `${title} · ${productCode}`, productCode, title).run();
    return await env.DB.prepare("SELECT * FROM media_folders WHERE business_key = ? LIMIT 1")
      .bind(businessKey).first<FolderRow>();
  }

  const orderNumber = clean(input.orderNumber, 40);
  const orderItemId = Number(input.orderItemId || 0);
  if (orderNumber && Number.isSafeInteger(orderItemId) && orderItemId > 0) {
    const orderItem = await env.DB.prepare(`SELECT i.id, i.product_code FROM order_items i
      JOIN orders o ON o.id = i.order_id WHERE o.order_number = ? AND i.id = ? LIMIT 1`)
      .bind(orderNumber, orderItemId).first<{ id: number; product_code: string }>();
    if (orderItem?.product_code) {
      const liveProduct = await env.DB.prepare("SELECT product_code, title FROM products WHERE product_code = ? LIMIT 1")
        .bind(orderItem.product_code).first<{ product_code: string; title: string }>();
      if (liveProduct) return ensureUploadFolder(env, { categoryKey, productCode: liveProduct.product_code, productTitle: liveProduct.title });
      return await orderSnapshotFolder(env, categoryKey, orderNumber, orderItemId);
    }
  }

  if (input.folderId) {
    const folder = await env.DB.prepare("SELECT * FROM media_folders WHERE id = ? LIMIT 1").bind(input.folderId).first<FolderRow>();
    if (!folder) throw new Error("所选业务文件夹不存在。");
    if (folder.folder_type === "root") throw new Error("请进入或创建具体业务文件夹后再上传。");
    if (folder.category_key !== categoryKey) throw new Error("所选文件夹与素材分类不一致。");
    return folder;
  }

  if (categoryKey === "other") throw new Error("其他素材必须选择已有业务文件夹或先创建具体文件夹。");
  const pendingKey = `unfiled:${categoryKey}`;
  return await env.DB.prepare("SELECT * FROM media_folders WHERE business_key = ? LIMIT 1")
    .bind(pendingKey).first<FolderRow>();
}

export async function handleMediaFolderRequest(request: Request, env: FolderEnv, pathname: string): Promise<Response | null> {
  const segments = pathname.replace(/^\/admin\/media\/folders\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const url = new URL(request.url);
  if (!segments.length && request.method === "GET") {
    const parentId = clean(url.searchParams.get("parentId"), 80) || null;
    const search = clean(url.searchParams.get("q"), 100);
    const treeCategory = clean(url.searchParams.get("treeCategory"), 80);
    if (treeCategory) {
      const root = MEDIA_ROOT_CATEGORIES.find((item) => item.key === treeCategory);
      if (!root) return fail(request, "素材分类无效。", 400);
      const tree = await env.DB.prepare(`WITH RECURSIVE tree(id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot,path,depth) AS (
        SELECT id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot,name,0
        FROM media_folders WHERE id=? AND parent_id IS NULL
        UNION ALL
        SELECT child.id,child.parent_id,child.category_key,child.business_key,child.folder_type,child.name,child.product_code,child.product_title_snapshot,
          tree.path || ' / ' || child.name,tree.depth+1
        FROM media_folders child JOIN tree ON child.parent_id=tree.id WHERE tree.depth<24
      ) SELECT id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot,path,depth
        FROM tree ORDER BY path COLLATE NOCASE,id`).bind(root.id).all<FolderRow & { path: string; depth: number }>();
      return json(request, { folders: tree.results || [], ancestors: [], roots: MEDIA_ROOT_CATEGORIES });
    }
    const roots = !parentId;
    if (parentId && !await env.DB.prepare("SELECT id FROM media_folders WHERE id = ? LIMIT 1").bind(parentId).first()) {
      return fail(request, "未找到上级文件夹。", 404);
    }
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (search) {
      conditions.push("f.name LIKE ? ESCAPE '\\'");
      values.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
    }
    else if (roots) conditions.push("f.parent_id IS NULL");
    else {
      conditions.push("f.parent_id = ?");
      values.push(parentId);
    }
    const rows = await env.DB.prepare(`WITH RECURSIVE selected AS (
        SELECT f.* FROM media_folders f WHERE ${conditions.join(" AND ")}
      ), tree(root_id,id) AS (
        SELECT id,id FROM selected
        UNION ALL SELECT tree.root_id, child.id FROM media_folders child JOIN tree ON child.parent_id=tree.id
      ), stats AS (
        SELECT tree.root_id, COUNT(a.id) AS asset_count,
          SUM(CASE WHEN a.media_type='image' THEN 1 ELSE 0 END) AS image_count,
          SUM(CASE WHEN a.media_type='video' THEN 1 ELSE 0 END) AS video_count
        FROM tree LEFT JOIN media_assets a ON a.folder_id=tree.id AND a.deleted_at IS NULL AND a.upload_status='ready'
        GROUP BY tree.root_id
      )
      SELECT selected.*, COALESCE(stats.asset_count,0) AS asset_count,
        COALESCE(stats.image_count,0) AS image_count, COALESCE(stats.video_count,0) AS video_count,
        (SELECT COUNT(*) FROM media_folders child WHERE child.parent_id=selected.id) AS folder_count
      FROM selected LEFT JOIN stats ON stats.root_id=selected.id
      ORDER BY CASE WHEN selected.folder_type='unfiled' THEN 1 ELSE 0 END, selected.name COLLATE NOCASE, selected.id`)
      .bind(...values).all<FolderRow>();
    const ancestors: FolderRow[] = [];
    if (parentId) {
      let current = await env.DB.prepare("SELECT * FROM media_folders WHERE id = ? LIMIT 1").bind(parentId).first<FolderRow>();
      while (current) {
        ancestors.unshift(current);
        if (!current.parent_id) break;
        current = await env.DB.prepare("SELECT * FROM media_folders WHERE id = ? LIMIT 1").bind(current.parent_id).first<FolderRow>();
      }
    }
    return json(request, { folders: rows.results || [], ancestors, roots: MEDIA_ROOT_CATEGORIES });
  }

  if (!segments.length && request.method === "POST") {
    const input = await request.json().catch(() => null) as Record<string, unknown> | null;
    const parentId = clean(input?.parentId, 80);
    const name = clean(input?.name, 120);
    if (!parentId || !name) return fail(request, "请填写上级文件夹和文件夹名称。", 400);
    const parent = await env.DB.prepare("SELECT * FROM media_folders WHERE id=? LIMIT 1").bind(parentId).first<FolderRow>();
    if (!parent) return fail(request, "未找到上级文件夹。", 404);
    const id = `folder-${crypto.randomUUID()}`;
    const kind = input?.folderType === "scene" || input?.folderType === "case" ? input.folderType : "manual";
    try {
      await env.DB.prepare("INSERT INTO media_folders(id,parent_id,category_key,folder_type,name) VALUES(?,?,?,?,?)")
        .bind(id, parent.id, parent.category_key, kind, name).run();
    } catch {
      return fail(request, "文件夹创建失败；请检查名称并刷新后重试。", 409);
    }
    return json(request, { folder: await env.DB.prepare("SELECT * FROM media_folders WHERE id=?").bind(id).first() }, 201);
  }

  const folderId = segments[0];
  if (segments.length === 1 && request.method === "PATCH") {
    const folder = await env.DB.prepare("SELECT * FROM media_folders WHERE id=? LIMIT 1").bind(folderId).first<FolderRow>();
    if (!folder) return fail(request, "未找到文件夹。", 404);
    if (folder.folder_type === "root" || folder.folder_type === "unfiled" || folder.business_key?.startsWith("product:")) {
      const input = await request.json().catch(() => null) as Record<string, unknown> | null;
      const name = clean(input?.name, 120);
      if (name && folder.folder_type !== "root" && folder.folder_type !== "unfiled") {
        await env.DB.prepare("UPDATE media_folders SET name=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name, folderId).run();
        return json(request, { folder: await env.DB.prepare("SELECT * FROM media_folders WHERE id=?").bind(folderId).first() });
      }
      return fail(request, "系统分类、待整理目录及商品稳定标识不能重命名；可编辑商品显示标题。", 409);
    }
    const input = await request.json().catch(() => null) as Record<string, unknown> | null;
    const name = input?.name === undefined ? folder.name : clean(input.name, 120);
    const parentId = input?.parentId === undefined ? folder.parent_id : clean(input.parentId, 80);
    if (!name || !parentId) return fail(request, "文件夹名称及上级目录不能为空。", 400);
    const parent = await env.DB.prepare("SELECT * FROM media_folders WHERE id=? LIMIT 1").bind(parentId).first<FolderRow>();
    if (!parent || parent.category_key !== folder.category_key) return fail(request, "只能移动到同一业务分类中的有效文件夹。", 400);
    const cycle = await env.DB.prepare(`WITH RECURSIVE descendants(id) AS (
      SELECT id FROM media_folders WHERE parent_id=? UNION ALL
      SELECT f.id FROM media_folders f JOIN descendants d ON f.parent_id=d.id
    ) SELECT id FROM descendants WHERE id=? LIMIT 1`).bind(folderId, parentId).first();
    if (cycle || parentId === folderId) return fail(request, "不能把文件夹移动到自身或其子目录。", 409);
    await env.DB.prepare("UPDATE media_folders SET name=?, parent_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(name, parentId, folderId).run();
    return json(request, { folder: await env.DB.prepare("SELECT * FROM media_folders WHERE id=?").bind(folderId).first() });
  }

  if (segments.length === 1 && request.method === "DELETE") {
    const folder = await env.DB.prepare("SELECT folder_type FROM media_folders WHERE id=? LIMIT 1").bind(folderId).first<{ folder_type: string }>();
    if (!folder || folder.folder_type === "root" || folder.folder_type === "unfiled") return fail(request, "系统文件夹不能删除。", 409);
    const used = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM media_folders WHERE parent_id=?) AS children,
      (SELECT COUNT(*) FROM media_assets WHERE folder_id=? AND deleted_at IS NULL) AS assets`).bind(folderId, folderId).first<{ children: number; assets: number }>();
    if (Number(used?.children || 0) || Number(used?.assets || 0)) return fail(request, "此文件夹仍包含子文件夹或素材，不能删除。", 409);
    await env.DB.prepare("DELETE FROM media_folders WHERE id=?").bind(folderId).run();
    return json(request, { ok: true });
  }
  return null;
}
