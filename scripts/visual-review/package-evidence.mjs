import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";

function findFiles(root, extension) {
  const matches = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) matches.push(...findFiles(path, extension));
    else if (entry.isFile() && entry.name.endsWith(extension)) matches.push(path);
  }
  return matches;
}

const resultsDirectory = resolve(process.argv[2] ?? ".artifacts/playwright/test-results");
const evidenceDirectory = resolve(process.argv[3] ?? ".artifacts/playwright/evidence");
mkdirSync(evidenceDirectory, { recursive: true });

const metadata = {
  schemaVersion: 1,
  source: process.env.VISUAL_REVIEW_SOURCE ?? "unspecified",
  repository: process.env.GITHUB_REPOSITORY ?? null,
  pullRequest: process.env.VISUAL_REVIEW_PR_NUMBER ?? null,
  baseSha: process.env.VISUAL_REVIEW_BASE_SHA ?? null,
  headSha: process.env.VISUAL_REVIEW_HEAD_SHA ?? null,
  previewUrl: process.env.PLAYWRIGHT_BASE_URL ?? null,
  plan: "specs/mstefan-site-review.md",
  workflowRun: process.env.GITHUB_RUN_ID
    ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null,
};
writeFileSync(join(evidenceDirectory, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);

const workshopIndex = resolve(".artifacts/workshop/index.json");
metadata.workshopIndex = existsSync(workshopIndex) ? ".artifacts/workshop/index.json" : null;
metadata.workshopStoryIds = existsSync(workshopIndex)
  ? Object.values(JSON.parse(readFileSync(workshopIndex, "utf8")).entries).filter(entry => entry.type === "story").map(entry => entry.id).sort()
  : [];
const workshopEvidenceDirectory = resolve(dirname(resultsDirectory), "workshop");
// Keep each supplemental theme pair at native resolution and the originals in the artifact.
for (const root of [resultsDirectory, workshopEvidenceDirectory]) {
  if (!existsSync(root)) continue;
  const images = findFiles(root, ".png");
  const originals = join(evidenceDirectory, "originals", basename(root));
  for (const light of images) {
    const name = basename(light);
    if (!/^(work-integrated|work-media|dense-stack|stack-journey|portfolio-selected-and-incomplete-draft|experience-child-relation|experience-parent-relation-focus|portrait-download-failed|image-download-failed)-.*-light\.png$/.test(name)) continue;
    const dark = images.find(file => basename(file) === name.replace(/-light\.png$/, "-dark.png"));
    if (!dark) continue;
    mkdirSync(originals, { recursive: true });
    const output = light.replace(/-light\.png$/, "-light-dark.png");
    execFileSync("ffmpeg", ["-loglevel", "error", "-n", "-i", light, "-i", dark,
      "-filter_complex", name.startsWith("portfolio-") ? "vstack" : "hstack", "-frames:v", "1", "-threads", "1", output]);
    renameSync(light, join(originals, name));
    renameSync(dark, join(originals, basename(dark)));
  }
}
metadata.captures = [...findFiles(resultsDirectory, ".png"), ...(existsSync(workshopEvidenceDirectory) ? findFiles(workshopEvidenceDirectory, ".png") : [])].map(path => basename(path)).filter(name => !/-(actual|expected|diff)\.png$/.test(name) && !name.startsWith("test-failed-")).sort();
const nativeFaviconProof = join(resultsDirectory, "native-favicon", "proof.json");
if (existsSync(nativeFaviconProof)) metadata.nativeFavicon = JSON.parse(readFileSync(nativeFaviconProof, "utf8"));

writeFileSync(join(evidenceDirectory, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);
