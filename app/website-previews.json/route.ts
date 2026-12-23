import { fetchProjectsFromPayload } from "@/lib/payloadPortfolio";
import { approvedWebsiteUrls } from "@/lib/websiteShowcase";

export const dynamic = "force-dynamic";

export async function GET() {
  const projects = await fetchProjectsFromPayload();
  approvedWebsiteUrls(projects);
  return Response.json(projects.flatMap(({ websiteUrl, previewUrls }) =>
    websiteUrl ? [{ websiteUrl, previewUrls: previewUrls ?? [] }] : []));
}
