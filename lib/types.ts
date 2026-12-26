export type Category = {
  slug: string;
  name: string;
  description: string;
  tone: string;
};

export type ProductMediaGroup =
  | "detail"
  | "model"
  | "size_chart"
  | "product_video"
  | "manufacturing";

export type ProductMediaRouteType =
  | "size-chart"
  | "details"
  | "on-model"
  | "videos"
  | "construction";

export type ProductMediaPresence = {
  size_chart: boolean;
  detail: boolean;
  model: boolean;
  product_video: boolean;
  manufacturing: boolean;
};

export type ProductMediaAssetMeta = {
  glossaryRows?: Array<{ zh: string; en: string }>;
  toleranceNote?: string;
  rotation?: number;
  codedWidth?: number;
  codedHeight?: number;
  displayWidth?: number;
  displayHeight?: number;
  hasAudio?: boolean;
  audioCodec?: string;
};

export type ProductMediaAsset = {
  id?: string;
  mediaGroup: ProductMediaGroup;
  mediaType: "image" | "video";
  position: number;
  url: string;
  thumbUrl?: string;
  posterUrl?: string;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  meta?: ProductMediaAssetMeta | null;
};

export type ProductMediaSectionPayload = {
  product: {
    productCode: string;
    slug: string;
    title: string;
    category: string;
    style: string;
    isCollectorProduct: boolean;
  };
  mediaType: ProductMediaRouteType;
  mediaGroup: ProductMediaGroup;
  items: ProductMediaAsset[];
};

export type Product = {
  id: string;
  /** Stable catalog identity used as the public Product Code. */
  productCode?: string;
  slug: string;
  name: string;
  category: string;
  style: string;
  brand: string;
  priceGBP: number;
  priceEUR?: number;
  priceUSD?: number;
  images: string[];
  colors: string[];
  sizes: string[];
  shortDescription: string;
  description: string;
  /** Optional SEO meta description produced during catalogue preparation. */
  seoDescription?: string;
  /** Optional structured copy exposed by newer catalogue records. */
  productDetails?: string[];
  /** Optional structured key-value specifications (never includes Available Sizes). */
  productSpecs?: Record<string, string>;
  /** Lightweight boolean presence flags for standalone media subpages (zero full media URLs on PDP). */
  mediaPresence?: ProductMediaPresence;
  /** Optional grouped PDP multimedia assets (loaded only on dedicated media subpages). */
  mediaAssets?: ProductMediaAsset[];
  /** Marks products published from the 10004 collector workflow for the new PDP layout. */
  isCollectorProduct?: boolean;
  sizeFit?: string[];
  material?: string | null;
  /** Optional publication status preserved from public catalogue API responses. */
  status?: string;
  featured: boolean;
  newIn: boolean;
};

export type CartItem = {
  /** Stable local cart-row identity; never sent to the order API. */
  cartLineId?: string;
  productId: string;
  productCode?: string;
  slug: string;
  name: string;
  title?: string;
  productUrl?: string;
  priceGBP: number;
  priceEUR?: number;
  priceUSD?: number;
  image?: string;
  color?: string;
  size: string;
  /** Product-specific customer size options persisted with this local cart row. */
  availableSizes?: string[];
  /** Marks a completed read-only lookup so empty results are not fetched again. */
  sizeOptionsResolved?: boolean;
  /** Transient lookup failure; omitted from persisted cart JSON to allow retry. */
  sizeOptionsFailed?: boolean;
  quantity: number;
};

export type CustomerDetails = {
  fullName: string;
  phone: string;
  email?: string;
  country: string;
  countryCode: string;
  countryName: string;
  address: string;
  city: string;
  county?: string;
  postcode: string;
  preferredContact: "WhatsApp" | "Telegram";
  notes?: string;
};

export type OrderStatus =
  | "Order Submitted"
  | "Awaiting Confirmation"
  | "Payment Details Sent"
  | "Payment Received"
  | "Processing"
  | "Shipped"
  | "Completed"
  | "Cancelled";

export type Order = {
  orderNo: string;
  createdAt: string;
  customer: CustomerDetails;
  items: CartItem[];
  subtotal: number;
  shipping: number;
  total: number;
  status: OrderStatus;
};
