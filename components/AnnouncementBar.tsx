"use client";

import { usePathname } from "next/navigation";

export const DEFAULT_ANNOUNCEMENT_TEXT = "DISCOVER THE LATEST STYLES";

type AnnouncementBarProps = {
  channelUrl?: string;
  announcementText?: string;
};

export function AnnouncementBar({ announcementText }: AnnouncementBarProps) {
  const pathname = usePathname();
  const isHomepage = pathname === "/" || pathname === "/index";
  const message = announcementText?.trim() || DEFAULT_ANNOUNCEMENT_TEXT;

  return (
    <div className="announce" data-route-scope={isHomepage ? "home" : "site"}>
      {message}
    </div>
  );
}
