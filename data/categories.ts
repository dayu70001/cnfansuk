import type { Category } from "@/lib/types";
import { cnfansProductTaxonomy } from "@/lib/catalogTaxonomy";

export const categories: Category[] = [
  { slug: "new-in", name: "New In", description: "Latest arrivals across apparel, sets and daily essentials.", tone: "graphite" },
  ...cnfansProductTaxonomy.categories.map((category, index) => ({
    slug: category.slug,
    name: category.name,
    description: category.definition,
    tone: (["charcoal", "forest", "ink", "navy"] as const)[index],
  })),
  // Retained shortcut routes. The five primary header entries come from the
  // shared taxonomy; these older paths remain available for existing links.
  { slug: "hoodies", name: "Hoodies", description: "Hoodies, sweatshirts, tees and shirts for clean daily outfits.", tone: "forest" },
  { slug: "tracksuits", name: "Tracksuits", description: "Matching sets and tracksuits for a clean, complete look.", tone: "navy" },
  { slug: "t-shirts", name: "T-Shirts", description: "Hoodies, sweatshirts, tees and shirts for clean daily outfits.", tone: "stone" },
  { slug: "jackets", name: "Jackets", description: "Jackets and coats selected for everyday city layering.", tone: "charcoal" },
  { slug: "jeans-trousers", name: "Jeans & Trousers", description: "Jeans, trousers and shorts selected for clean everyday styling.", tone: "ink" },
  { slug: "sets", name: "Sets", description: "Matching sets and tracksuits for a clean, complete look.", tone: "moss" },
];

export function getCategory(slug: string) {
  return categories.find((category) => category.slug === slug);
}
