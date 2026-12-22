"use client";

import { FormEvent, useRef, useState } from "react";
import { catalogCategories, catalogSubcategories, catalogTaxonomyVersion } from "@/lib/catalogTaxonomy";
import { AdminClassificationPanel } from "@/components/AdminClassificationPanel";
import { quickUploadHref } from "@/lib/mediaQuickUpload";

type AdminImage = { imageUrl?: string; image_url?: string };
type AdminProduct = {
  id: number;
  product_code: string;
  slug: string;
  title: string;
  category: string;
  subcategory: string | null;
  brand: string | null;
  updated_at: string;
  images?: AdminImage[];
};
type ProductSearchResult = { products?: AdminProduct[]; error?: string };

async function requestProducts(search: string) {
  const response = await fetch(`/api/admin/products?q=${encodeURIComponent(search.trim())}&limit=20`, { cache: "no-store" });
  const result = await response.json().catch(() => ({})) as ProductSearchResult;
  return { response, result };
}

export function ProductAdminPanel() {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const savedProducts = useRef(new Map<string, AdminProduct>());
  const lastSearchedQueryRef = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [message, setMessage] = useState("");
  const [categoryProduct, setCategoryProduct] = useState<AdminProduct | null>(null);
  const [categoryValue, setCategoryValue] = useState("");
  const [subcategoryValue, setSubcategoryValue] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState("");

  async function searchProducts() {
    if (loading) return;
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      setProducts([]);
      setHasSearched(false);
      lastSearchedQueryRef.current = null;
      setMessage("请输入商品标题、商品编号或品牌后搜索。");
      return;
    }
    if (hasSearched && lastSearchedQueryRef.current === cleanQuery) {
      return;
    }
    setLoading(true);
    setHasSearched(true);
    setMessage("");
    const { response, result } = await requestProducts(cleanQuery);
    if (!response.ok) setMessage(result.error || "读取产品失败。");
    const found = response.ok ? result.products || [] : [];
    if (response.ok) lastSearchedQueryRef.current = cleanQuery;
    savedProducts.current = new Map(found.map((product) => [product.product_code, product]));
    setProducts(found);
    setLoading(false);
  }

  function updateProduct(productCode: string, field: "title" | "brand", value: string) {
    setProducts((current) => current.map((product) => product.product_code === productCode
      ? { ...product, [field]: value }
      : product));
  }

  async function saveProduct(product: AdminProduct) {
    if (!product.title.trim()) {
      setMessage("商品标题不能为空。");
      return;
    }
    if (!window.confirm(`确认保存“${product.title}”的标题和品牌吗？分类请使用“修改分类”单独保存。`)) return;
    setMessage(`正在保存 ${product.product_code}…`);
    const saved = savedProducts.current.get(product.product_code);
    const response = await fetch(`/api/admin/products/${encodeURIComponent(product.product_code)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(saved?.title !== product.title ? { title: product.title } : {}),
        ...(saved?.brand !== product.brand ? { brand: product.brand || "" } : {}),
      }),
    });
    const result = await response.json().catch(() => ({})) as { product?: AdminProduct; error?: string };
    if (!response.ok || !result.product) {
      setMessage(result.error || "保存失败，请重试。");
      return;
    }
    savedProducts.current.set(result.product.product_code, result.product);
    setProducts((current) => current.map((item) => item.product_code === result.product?.product_code ? result.product : item));
    setMessage(`已保存到 D1 并重新读取确认：${result.product.product_code}`);
  }

  function openCategoryEditor(product: AdminProduct) {
    setCategoryProduct(product);
    setCategoryValue(product.category);
    setSubcategoryValue(product.subcategory || "");
    setCategoryError("");
  }

  async function saveCategory() {
    if (!categoryProduct || !categoryValue || !subcategoryValue) {
      setCategoryError("请选择合法的一级和二级分类。");
      return;
    }
    if (categoryValue === categoryProduct.category && subcategoryValue === (categoryProduct.subcategory || "")) {
      setCategoryError("分类没有变化，无需保存。");
      return;
    }
    const nextCategory = catalogCategories.find((item) => item.value === categoryValue)?.value;
    const nextSubcategory = catalogSubcategories[categoryValue]?.find((item) => item.value === subcategoryValue)?.value;
    if (!nextCategory || !nextSubcategory) {
      setCategoryError("所选二级分类与一级分类不匹配。");
      return;
    }
    setCategorySaving(true);
    setCategoryError("");
    try {
      const response = await fetch(`/api/admin/products/by-id/${categoryProduct.id}/category`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productCode: categoryProduct.product_code,
          expectedTitle: categoryProduct.title,
          expectedSlug: categoryProduct.slug,
          expectedUpdatedAt: categoryProduct.updated_at,
          expectedCategory: categoryProduct.category,
          expectedSubcategory: categoryProduct.subcategory,
          category: nextCategory,
          subcategory: nextSubcategory,
          taxonomyVersion: catalogTaxonomyVersion,
        }),
      });
      const result = await response.json().catch(() => ({})) as { product?: AdminProduct; error?: string };
      if (!response.ok || !result.product) throw new Error(result.error || "分类保存失败，请刷新后重试。");
      const updated = result.product;
      savedProducts.current.set(updated.product_code, updated);
      setProducts((current) => current.map((item) => item.product_code === updated.product_code ? { ...item, ...updated } : item));
      setCategoryProduct(null);
      setMessage(`分类已通过专用接口更新并重新读取确认：${updated.product_code}`);
    } catch (error) {
      setCategoryError(error instanceof Error ? error.message : "分类保存失败，请重试。");
    } finally {
      setCategorySaving(false);
    }
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    void searchProducts();
  }

  const selectedSubcategories = catalogSubcategories[categoryValue] || [];

  return (
    <section className="admin-product-manager">
      <form className="admin-toolbar" onSubmit={submitSearch}>
        <input aria-label="搜索产品" placeholder="输入商品标题、商品编号或品牌" value={query} onChange={(event) => setQuery(event.target.value)} />
        <button className="btn btn-solid" type="submit">搜索</button>
        <button className="btn" type="button" onClick={() => { setQuery(""); setProducts([]); setHasSearched(false); lastSearchedQueryRef.current = null; setMessage(""); }}>清空</button>
      </form>
      {message ? <p className="admin-status">{message}</p> : null}
      {loading ? <p>正在搜索产品…</p> : null}
      {!loading && !hasSearched ? <p>搜索后才会显示对应商品，不再默认展示全部产品。</p> : null}
      {!loading && hasSearched && products.length === 0 ? <p>没有找到符合条件的产品。</p> : null}
      <div className="admin-product-results">
        {products.map((product) => {
          const image = product.images?.[0]?.imageUrl || product.images?.[0]?.image_url;
          return (
            <article className="admin-product-card" key={product.product_code}>
              <a className="admin-product-image" href={`/product/${product.slug}`} target="_blank" rel="noreferrer">
                {image ? <img src={image} alt={product.title} /> : <span>暂无图片</span>}
              </a>
              <div className="admin-product-copy">
                <h2>{product.title}</h2>
                <p>商品编号：{product.product_code}</p>
                <p>当前分类：{product.category} / {product.subcategory || "未分配"}</p>
                <a href={`/product/${product.slug}`} target="_blank" rel="noreferrer">打开前台商品页 →</a>
                <a href={quickUploadHref(product.product_code)}>上传商品素材</a>
              </div>
              <label><span>商品标题</span><input value={product.title} onChange={(event) => updateProduct(product.product_code, "title", event.target.value)} /></label>
              <label><span>品牌</span><input value={product.brand || ""} onChange={(event) => updateProduct(product.product_code, "brand", event.target.value)} /></label>
              <div className="admin-product-actions"><button className="btn" type="button" onClick={() => openCategoryEditor(product)}>修改分类</button><button className="btn btn-solid" type="button" onClick={() => void saveProduct(product)}>保存标题 / 品牌</button></div>
            </article>
          );
        })}
      </div>
      {categoryProduct ? <div className="admin-category-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !categorySaving) setCategoryProduct(null); }}><section className="admin-category-modal" role="dialog" aria-modal="true" aria-labelledby="admin-category-title"><h2 id="admin-category-title">修改商品分类</h2><div className="admin-category-product"><img src={categoryProduct.images?.[0]?.imageUrl || categoryProduct.images?.[0]?.image_url || ""} alt="" /><div><strong>{categoryProduct.title}</strong><small>ID {categoryProduct.id} · SKU {categoryProduct.product_code}</small><span>原分类：{categoryProduct.category} / {categoryProduct.subcategory || "未分配"}</span></div></div><label><span>新一级分类</span><select value={categoryValue} onChange={(event) => { setCategoryValue(event.target.value); setSubcategoryValue(""); }}><option value="">选择一级分类</option>{catalogCategories.map((category) => <option value={category.value} key={category.value}>{category.label} · {category.labelZh}</option>)}</select></label><label><span>新二级分类</span><select value={subcategoryValue} onChange={(event) => setSubcategoryValue(event.target.value)} disabled={!categoryValue}><option value="">选择二级分类</option>{selectedSubcategories.map((item) => <option value={item.value} key={item.value}>{item.label} · {item.labelZh}</option>)}</select></label><p className="admin-category-preview">新分类：{categoryValue || "—"} / {subcategoryValue || "—"}</p>{categoryError ? <p className="admin-category-error" role="alert">{categoryError}</p> : null}<div className="admin-category-actions"><button className="btn" type="button" disabled={categorySaving} onClick={() => setCategoryProduct(null)}>取消</button><button className="btn btn-solid" type="button" disabled={categorySaving || !categoryValue || !subcategoryValue} onClick={() => void saveCategory()}>{categorySaving ? "正在保存…" : "确认修改分类"}</button></div></section></div> : null}
      <AdminClassificationPanel />
    </section>
  );
}
