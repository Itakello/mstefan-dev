import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const exactPaths = new Set([
  "AGENTS.md",
  "DESIGN.md",
  ".github/workflows/visual-review.yml",
  ".github/workflows/chromatic.yml",
  ".github/workflows/ai-visual-review.yml",
  ".github/workflows/ai-visual-review-pending.yml",
  "tests/ai-visual-review.test.mjs",
  "tests/chromatic-visual-review.test.mjs",
  "middleware.ts",
  "proxy.ts",
  "payload.config.ts",
  "tests/cms/offline-fetch.mjs",
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
  "package.json",
  "playwright.config.js",
  "playwright.config.mjs",
  "playwright.config.ts",
  "pnpm-lock.yaml",
  "postcss.config.js",
  "postcss.config.mjs",
  "tailwind.config.js",
  "tailwind.config.ts",
  "tsconfig.json",
]);

const pathPrefixes = [
  ".codex/agents/playwright_test_",
  "app/",
  "components/",
  ".storybook/",
  "workshop/",
  "e2e/",
  "lib/",
  "migrations/",
  "public/",
  "scripts/visual-review/",
  "specs/",
  "tests/fixtures/visual-icons/",
];

const faviconPaths = new Set([
  "app/[locale]/layout.tsx", "app/global-not-found.tsx",
  "public/icon.svg", "public/icon.png", "public/icon-light.png",
]);

export const WORKSHOP_DELEGATION_POLICY = 'Indexed Workshop pixel comparisons may be delegated to the required Chromatic check.';

export function delegateWorkshopComparisons(baseDesign, chromaticEnabled) {
  return chromaticEnabled && baseDesign.includes(WORKSHOP_DELEGATION_POLICY);
}

export function isUiImpactingPath(path) {
  return exactPaths.has(path) || pathPrefixes.some((prefix) => path.startsWith(prefix));
}

export function classifyVisualReview(paths, { force = false } = {}) {
  const normalized = [...new Set(paths.map((path) => path.trim()).filter(Boolean))].sort();
  const matched = normalized.filter(isUiImpactingPath);
  const nativeFavicon = normalized.some(path => faviconPaths.has(path));

  if (force) {
    return {
      run: true,
      reason: "forced by the visual-review pull-request label",
      changed: normalized,
      matched,
      nativeFavicon,
    };
  }

  return {
    run: matched.length > 0,
    reason: matched.length > 0
      ? `UI-impacting paths changed: ${matched.join(", ")}`
      : "no UI-impacting paths changed",
    changed: normalized,
    matched,
    nativeFavicon,
  };
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function runCli() {
  const filesPath = argumentValue("--files");
  if (!filesPath) throw new Error("Usage: classify.mjs --files <newline-delimited-paths> [--force]");

  const result = classifyVisualReview(readFileSync(filesPath, "utf8").split("\n"), {
    force: process.argv.includes("--force"),
  });
  const baseDesignPath = argumentValue("--base-design");
  const delegateWorkshop = baseDesignPath && delegateWorkshopComparisons(
    readFileSync(baseDesignPath, "utf8"), process.argv.includes("--chromatic-enabled"),
  );
  const outputPath = process.env.GITHUB_OUTPUT;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;

  if (outputPath) appendFileSync(outputPath, `run=${result.run}\nreason=${result.reason}\nnative_favicon=${result.nativeFavicon}\ndelegate_workshop=${Boolean(delegateWorkshop)}\n`);
  if (summaryPath) {
    appendFileSync(summaryPath, [
      "## Visual review classification",
      "",
      `**Decision:** ${result.run ? "run Playwright" : "skip Playwright"}`,
      "",
      `**Reason:** ${result.reason}`,
      "",
    ].join("\n"));
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
