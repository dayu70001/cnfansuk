export type Garment = "upper" | "trousers";
export type MeasureKind = "flat-width" | "length" | "other";
export type PhotoRole = { key: string; zh: string; en: string; kind?: MeasureKind };
export type DraftMeasurement = { value: string; unit: "cm" | "inch" };
export type QuickMeasurement = { key: string; label: string; kind: MeasureKind; value: number; unit: "cm" | "inch" };
export type QuickFile = { id: string; file: File; role: PhotoRole; customNote?: string };
export type QuickProduct = {
  product_code: string; title: string; slug: string; status: string; image_url: string | null;
  category: string | null; subcategory: string | null; color?: string | null;
};
export type QuickOrderItem = {
  id: number; product_code: string; title: string; slug: string; image_url: string | null;
  size: string; color: string | null; quantity: number; category: string | null; subcategory: string | null;
  product_status: string | null; current_title?: string | null; current_slug?: string | null;
};
export type QuickBatch = {
  id: string; product: QuickProduct; order?: { number: string; item: QuickOrderItem };
  actualSize: string; garment: Garment; files: QuickFile[]; measurements: QuickMeasurement[];
  fitCaseId?: string; confirmMeasurements: boolean; actualColor: string; shippedSize: string;
  measuredDate: string; notes: string; tags: string; independent: boolean;
};

const front = { key: "front", zh: "正面", en: "Front View" };
const back = { key: "back", zh: "反面", en: "Back View" };
const inside = { key: "inside", zh: "内里", en: "Inside View" };

export const reversibleRoles: PhotoRole[] = [
  { key: "a-front", zh: "A面正面", en: "Side A - Front View" },
  { key: "a-back", zh: "A面反面", en: "Side A - Back View" },
  { key: "b-front", zh: "B面正面", en: "Side B - Front View" },
  { key: "b-back", zh: "B面反面", en: "Side B - Back View" },
];

export const photoRoles: Record<Garment, PhotoRole[]> = { upper: [front, back, inside], trousers: [front, back] };
export const measureRoles: Record<Garment, PhotoRole[]> = {
  upper: [
    { key: "chest-width", zh: "平铺胸宽", en: "Flat Chest Width", kind: "flat-width" },
    { key: "body-length", zh: "衣长", en: "Body Length", kind: "length" },
    { key: "sleeve-length", zh: "袖长", en: "Sleeve Length", kind: "length" },
  ],
  trousers: [
    { key: "waist-width", zh: "平铺腰宽", en: "Flat Waist Width", kind: "flat-width" },
    { key: "trouser-length", zh: "裤长", en: "Trouser Length", kind: "length" },
  ],
};
export const extraMeasureRoles: PhotoRole[] = [
  { key: "shoulder-width", zh: "肩宽", en: "Shoulder Width", kind: "flat-width" },
  { key: "hip-width", zh: "臀宽", en: "Hip Width", kind: "flat-width" },
  { key: "inseam", zh: "内侧裤长", en: "Inseam Length", kind: "length" },
  { key: "hem-width", zh: "裤脚宽", en: "Leg Opening Width", kind: "flat-width" },
  { key: "custom-measure", zh: "自定义部位", en: "Additional Measurement", kind: "other" },
];
export const detailRoles: PhotoRole[] = [
  { key: "detail", zh: "其他细节", en: "Additional View" }, { key: "side", zh: "侧面", en: "Side View" }, inside,
  { key: "fabric", zh: "面料细节", en: "Fabric Detail" }, { key: "embroidery", zh: "刺绣细节", en: "Embroidery Detail" },
  { key: "logo", zh: "Logo细节", en: "Logo Detail" }, { key: "zipper", zh: "拉链", en: "Zipper Detail" },
  { key: "pocket", zh: "口袋", en: "Pocket Detail" }, { key: "button", zh: "纽扣", en: "Button Detail" },
  { key: "label", zh: "标签", en: "Label Detail" }, { key: "on-body", zh: "上身效果", en: "On-Body View" },
  { key: "custom", zh: "自定义", en: "Additional View" },
];

export function initialGarment(category?: string | null): Garment {
  return category === "bottoms" ? "trousers" : "upper";
}

export function namingForQuickPhoto(title: string, size: string, role: PhotoRole, caseName?: string, orderNumber?: string) {
  const clean = (value: string) => {
    let result = value.trim();
    if (orderNumber) result = result.split(orderNumber).join("");
    return result.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim();
  };
  const product = clean(title).slice(0, 75) || "Product";
  const madeSize = clean(size).slice(0, 40);
  const caseNumber = caseName?.match(/^实测案例(\d+)$/)?.[1];
  return {
    base: [product, madeSize, caseNumber ? "Case" + caseNumber : "", role.en].filter(Boolean).join(" - "),
    alt: [product, role.en, madeSize ? "Size " + madeSize : ""].filter(Boolean).join(" - "),
  };
}

export function quickMeasurement(garment: Garment, role: PhotoRole, draft?: DraftMeasurement, description?: string): QuickMeasurement | null {
  if (!draft?.value.trim() || !role.kind) return null;
  const value = Number(draft.value);
  if (!Number.isFinite(value) || value < 0.01 || value > 1000) throw new Error(`${role.zh}请输入 0.01 至 1000 之间的数值。`);
  const custom = description?.trim().slice(0, 45);
  const key = custom ? `${role.key}:${custom.toLowerCase()}` : role.key;
  return { key: `${garment}:${key}`, label: custom || role.en, kind: role.kind, unit: draft.unit, value };
}

export function quickUploadHref(productCode: string, orderNumber?: string, orderItemId?: number) {
  const query = new URLSearchParams({ quick: "1", product: productCode });
  if (orderNumber && orderItemId) {
    query.set("order", orderNumber);
    query.set("item", String(orderItemId));
  }
  return `/admin/media?${query}`;
}

export function hasQuickDraft(change: {
  photoCount: number; setupCount: number; fields: string[]; measurements: DraftMeasurement[]; failedCount?: number;
}) {
  return change.photoCount > 0 || change.setupCount > 0 || Boolean(change.failedCount)
    || change.fields.some((value) => value.trim())
    || change.measurements.some(({ value, unit }) => value.trim() || unit !== "cm");
}

export function retainPhotoRoles<T extends { slot: string }>(photos: T[], allowed: ReadonlySet<string>): T[] {
  return photos.map((photo) => photo.slot && !allowed.has(photo.slot) ? { ...photo, slot: "" } : photo);
}

export function quickPhotosBySlot<T extends { id: string; slot: string }>(photos: readonly T[]) {
  const bySlot = new Map<string, T[]>();
  const seen = new Set<string>();
  for (const photo of photos) {
    if (seen.has(photo.id)) continue;
    seen.add(photo.id);
    const group = bySlot.get(photo.slot);
    if (group) group.push(photo);
    else bySlot.set(photo.slot, [photo]);
  }
  return bySlot;
}
