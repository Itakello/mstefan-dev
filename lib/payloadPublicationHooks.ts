import { revalidateTag } from "next/cache";
import { PUBLICATION_CACHE_TAG } from "@/lib/publicationCache";
import { safelyObservePublication } from "@/lib/publicationObservation";

export async function invalidatePortfolioPublication() {
  await safelyObservePublication({ kind: "event", startedAt: Date.now() });
  revalidateTag(PUBLICATION_CACHE_TAG, { expire: 0 });
}
