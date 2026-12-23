"use client";

import { RefreshRouteOnSave } from "@payloadcms/live-preview-react";
import { useRouter } from "next/navigation";

export function PortfolioPreviewRefresh() {
  const router = useRouter();
  return <RefreshRouteOnSave serverURL={typeof window === "undefined" ? "" : window.location.origin} refresh={router.refresh} />;
}
