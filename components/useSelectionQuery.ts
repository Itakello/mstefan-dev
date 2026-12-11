"use client";

import { useEffect, useState } from "react";

export function useSelectionQuery(parameter: "project" | "experience") {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setValue(new URLSearchParams(window.location.search).get(parameter));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [parameter]);

  function select(slug: string | null) {
    const url = new URL(window.location.href);
    if (url.searchParams.get(parameter) === slug) return;
    if (slug) url.searchParams.set(parameter, slug);
    else url.searchParams.delete(parameter);
    window.history.pushState(null, "", url);
    setValue(slug);
  }

  return [value, select] as const;
}
