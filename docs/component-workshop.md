# Component workshop

Run `pnpm workshop`, then open http://127.0.0.1:3000. Stop the website's dev server first: both commands use its existing loopback development address. The workshop is a local development tool, not a public site route.

The stories import the production brand links, Stack badges, Work explorer, Experience content and Career graph. Use the theme toolbar for light/dark, resize the browser for responsive layouts, and interact with the real controls. Sample content lives only in `workshop/fixtures.ts`; official artwork is preloaded from the existing licensed visual-test fixtures. Notion remains the publication source.

## Verification

- `pnpm build:workshop` builds the isolated workshop.
- `pnpm test:workshop` builds it, serves it on an ephemeral loopback test port, checks every story at desktop/mobile in both themes, and exercises focus, disclosure, selection, scrolling and link targets. External requests fail the check.
- `node scripts/visual-review/run-fixture.mjs` verifies the closest real page journeys and page screenshots.

The page fixture also runs axe WCAG A/AA checks in the existing desktop, mobile, light, dark and bilingual journeys. Full accessibility reports are attached to the Playwright results. Any reported violation fails the check.

CI runs both checks and uploads current component captures alongside page evidence. Once the approved base contract delegates indexed comparisons and Chromatic is enabled, CI uses Chromatic for those pixel comparisons and Playwright for supplemental comparisons and every current capture. Local `pnpm test:workshop` still compares the full matrix. New or intentionally changed references require rendered review against `DESIGN.md` before running `node scripts/visual-review/run-workshop.mjs --update-snapshots` in the matching OS/browser environment. Career's test clock is fixed because its timeline geometry includes the current date. Adding a story automatically adds it to the screenshot matrix.

## Chromatic

The private, unlinked Chromatic project captures every indexed story in four modes (desktop/mobile, light/dark). The credential-free Visual review workflow uploads the built Workshop; the trusted `Chromatic visual regression` workflow verifies the exact head/base and story inventory before publishing the static build. `master` UI changes publish the corresponding baseline. Playwright continues to compare the integrated pages and exercise additional interaction states, including expanded media, keyboard navigation and REC's comparison.

Both Workshop builds emit dependency statistics for TurboSnap. Keep full capture enabled until a provider result can identify each reused story mode separately from intentionally skipped modes. The current action's JUnit report represents both as skipped, so accepting inherited counts alone would weaken the required per-mode check. Static assets must also force capture when TurboSnap is enabled.

Store `CHROMATIC_PROJECT_TOKEN` in the GitHub `chromatic` environment, with deployment restricted to `master`. `MSTEFAN_CHROMATIC_ENABLED=true` enables publication; unset or set it to `false` to pause. Establish and inspect the first full master baseline before requiring the `Chromatic` commit status. The free plan pauses when its included snapshot quota is exhausted; no paid upgrade or auto-accept is configured. Each full build captures four snapshots per story, and duplicate automatic requests for the same PR head/base are suppressed.

Review intentional changes in Chromatic before accepting them. For the unlinked project, rerun the `Chromatic visual regression` workflow as the owner after accepting the changes, or dispatch it on `master` with the successful `Visual review` source run ID. An owner-requested rerun with a provider result for the same PR head and base reuses the branch baseline, so accepted changes remain accepted while a new full matrix is captured. Unreviewed, ignored, incomplete, failed or quota-limited matrices do not publish success. Dispatch with no source run ID to establish a current master baseline. The existing required visual and AI checks continue to apply.
