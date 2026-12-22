"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import { type MetaPixelEventName, type MetaPixelParams, trackMetaEvent } from "@/lib/metaPixel";
import { getOrderAccessTokenStorageKey } from "@/lib/orderAccessTokenKey";

type MetaPixelEventLinkProps = Omit<ComponentProps<typeof Link>, "onClick"> & {
  eventName: MetaPixelEventName;
  eventParams?: MetaPixelParams;
  recordWhatsappClickForOrder?: string;
};

export function MetaPixelEventLink({ eventName, eventParams, children, ...props }: MetaPixelEventLinkProps) {
  const { recordWhatsappClickForOrder, ...linkProps } = props;
  return (
    <Link
      {...linkProps}
      onClick={() => {
        trackMetaEvent(eventName, eventParams);
        if (recordWhatsappClickForOrder) {
          let accessToken = "";
          try {
            accessToken = window.sessionStorage.getItem(
              getOrderAccessTokenStorageKey(recordWhatsappClickForOrder),
            ) || "";
          } catch {
            accessToken = "";
          }
          if (!accessToken) return;
          void fetch(`/api/orders/${encodeURIComponent(recordWhatsappClickForOrder)}/whatsapp-clicked`, {
            method: "POST",
            headers: {
              Accept: "application/json",
              "X-Order-Access-Token": accessToken,
            },
            keepalive: true,
          }).catch(() => undefined);
        }
      }}
    >
      {children}
    </Link>
  );
}
