# Public website review

**Status:** Proposed for pull-request review

**Seed:** `e2e/seed.ts`

**Generated test:** `e2e/mstefan-site.review.spec.ts`

## Review the primary bilingual visitor journey

### Starting state

- Use the isolated production build of the exact pull-request head SHA, with disposable Payload SQLite seeded from the checked-in bilingual copy. Approved bilingual Notion records are synthetic; personal-site browser requests are routed to the same isolated build, website screenshot assets are served from the checked-in captures, and Iconify decoration is stubbed as unavailable; other external requests fail. External integrations are offline; this evidence does not validate live Notion data or deployment.
- Use a fresh Chromium context at a 1280 × 720 viewport.
- Start in light mode.

### Steps and expected outcomes

1. Open each localized home. Check that the header identifies the author once, the rectangular portrait accompanies the role, and the contact form opens beside the link to Journey.
2. Open Journey and select a branch and a project. Each choice updates the detail panel and URL. Use the funnel beside Search to select multiple published types within and across groups. A whole group selects its children, and a partial group shows a mixed state. Keep the menu open while choosing, combine matching rows without duplicates, and clear the selection with All. Verify filtering preserves the open detail and scroll position, stays smooth through rapid changes, combines with search, and survives history and shared links. Keep the master profile available under every category selection without adding it to filtered result counts. Return from a selected project to master without clearing the filters. The profile links to its direct child experiences and projects through the shared branch and commit links, while nested research and degree items stay with their owning branch. Only the branch and commit icons carry the corresponding timeline colors at rest. Link text stays neutral and side borders stay absent. Text search alone still hides the profile when it does not match.
3. On phones, open the timeline from the side rail. Confirm the filter is also available with the timeline collapsed, selecting an entry closes the timeline, and Escape returns focus to the rail. Verify that titles, dates and the selected detail fit at 320 and 390 pixels.
4. The bare localized Projects route serves Journey with HTTP 200 for existing visitors and deployment probes. Follow a legacy link with a project selection. Check the selected project after redirection, then exercise browser history, language switching and both themes.
5. On desktop, scroll the timeline and the selected detail independently. On short displays verify page scrolling and access to the footer.

### Gallery boundaries

- Verify website previews are static desktop/mobile screenshots with no iframe. Missing images, including failures before hydration, retain the external visit link and recover when switching to an available capture.
- Verify additional approved page targets expose a keyboard-accessible selector, preserve desktop/mobile switching on every page, reset to the homepage when changing projects, and localize the homepage label. One-page sites expose no page selector.
- Exercise multiple, one, empty, and failed synthetic publication states; empty/error states never invent gallery entries.
- Verify the 360px gallery viewport has no horizontal overflow, bilingual navigation, light/dark themes, and zero browser errors in the primary journey.
- This proves the production build against controlled records. Configured live Notion schema/membership and deployed public behavior require separate evidence.

### Failure conditions

Any missing assertion, unexpected route, browser error, unavailable production fixture or evidence-packaging failure fails the review. The test must not be skipped, marked `fixme`, or healed by weakening an expectation.
