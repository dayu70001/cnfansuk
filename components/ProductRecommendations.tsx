"use client";

import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/formatMoney";
import { getProductPrice } from "@/lib/productPrice";
import type { RecommendedProductCardItem } from "@/lib/productRecommendations";
import { useCurrency } from "@/lib/useCurrency";
import styles from "./ProductRecommendations.module.css";

export function ProductRecommendations({
  items,
}: {
  items: RecommendedProductCardItem[];
}) {
  const { currency } = useCurrency();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [imagesActivated, setImagesActivated] = useState(false);

  useEffect(() => {
    if (!items.length || imagesActivated) return;
    const node = sectionRef.current;
    if (!node) return;

    if (typeof IntersectionObserver === "undefined") {
      const frame = window.requestAnimationFrame(() => setImagesActivated(true));
      return () => window.cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setImagesActivated(true);
          observer.disconnect();
        }
      },
      {
        rootMargin: "0px",
        threshold: 0.01,
      },
    );
    observer.observe(node);

    return () => observer.disconnect();
  }, [imagesActivated, items.length]);

  if (!items.length) return null;

  return (
    <section
      ref={sectionRef}
      className={styles.section}
      aria-labelledby="pdp-recommendations-heading"
      data-pdp-recommendations="true"
      data-images-activated={imagesActivated ? "true" : "false"}
    >
      <div className={styles.head}>
        <h2 id="pdp-recommendations-heading" className={styles.heading}>
          You may also like
        </h2>
      </div>

      <div className={styles.grid}>
        {items.map((item) => {
          const price = getProductPrice(item, currency);
          return (
            <article className={styles.card} key={item.id} data-recommendation-id={item.id}>
              <a
                href={`/product/${item.slug}`}
                className={styles.shot}
                aria-label={item.name}
              >
                {imagesActivated ? (
                  <img
                    src={item.image}
                    alt={item.name}
                    decoding="async"
                    className={styles.img}
                    onError={(event) => event.currentTarget.classList.add(styles.imgError)}
                  />
                ) : (
                  <span className={styles.placeholder} aria-hidden="true" />
                )}
              </a>
              <div className={styles.meta}>
                <a
                  href={`/product/${item.slug}`}
                  className={styles.name}
                >
                  {item.name}
                </a>
                <span className={styles.price}>{formatMoney(price, currency)}</span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
