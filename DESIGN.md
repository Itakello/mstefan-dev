# mstefan.dev design contract

## Intent

A quiet portfolio with a shared visual language across Home, Work, and Experience. Read this contract before changing public UI and compare the result with related existing screens, not only the edited component.

## Foundations

`app/globals.css` owns page, surface, text, selection, accent, and scrollbar tokens for both themes. `tailwind.config.ts` owns the font stacks and layout utilities. Reuse those values rather than introducing local white/black surfaces or copies of token values here.

Use the existing system sans font for content and monospace for Career's branch metadata. Preserve the page heading hierarchy, container widths, and responsive spacing. Purple is the interface accent; Career branch colors identify tracks and are not replacements for interface status colors.

## Icons and brands

- Interface controls use the existing Lucide outline family. Career's branch glyph belongs to its graph representation.
- Brand marks retain their actual silhouettes; do not substitute a generic control icon or redraw a logo.
- `components/BrandIcon.tsx` owns repeated GitHub, LinkedIn, and X marks. Use it for those brand links everywhere. Their monochrome SVGs inherit text color so the same mark stays legible in both themes.
- Technology artwork comes from the canonical Payload Stack `Icon key`, rendered by `StackBadge`. Payload remains the publication source; do not add a production fallback catalog.
- Artwork and its layout wrapper are transparent: no decorative background tile, border, or clipping mask around a logo. Preserve intrinsic brand geometry such as TypeScript's square. In dark mode only, the UniTrento, FBK and ITIS G. Segato marks in Journey rows and detail cards use a rounded white backdrop for contrast. Keep their original colors. In Journey only, round the existing square backgrounds of UvA and The Karakal Times by 4px.
- In Journey rows and detail cards, center each mark at its optical size (20–24px) in a 24px square with an 8px gap to its label. This keeps at least 8px clear of the visible backdrop without moving text between themes.
- For each new file in `public/journey/`, register its optical size in `lib/journeyMarks.ts` and use `JourneyIcon` in both views. Start at 20px for solid marks. Increase up to 24px to compensate for transparent margins, fine detail or wide proportions. Preserve the aspect ratio. Compare the visible artwork against existing marks in rows and cards on desktop and mobile, in both themes. Check contrast, clipping and the 8px gap before accepting new references.
- Outside Journey, comparable marks render at 16px through `BRAND_ICON_CLASS`. Layout and interaction targets may be larger; a small glyph must not shrink the clickable target.
- Contact and repository buttons may retain their shared interactive surface and hover feedback. Those are button boundaries, not baked-in logo backgrounds.
- Equivalent icon links use `ICON_LINK_COLOR_CLASS`: black at 65% in light mode, white at 65% in dark mode, and full text color on hover or visible keyboard focus. Icons inherit their link's color without an extra opacity layer; adjacent labels share it. Technology logos retain their official artwork colors.
- In Journey links to related experiences and projects, only the branch or commit icon may use the corresponding branch color at rest. Labels keep the standard link color. On hover, visible keyboard focus, or in forced colors, the icon inherits the link color.

## Surfaces and scrolling

Use semantic page/surface tokens for component surfaces. Stack category headings and logo wrappers remain transparent. Keep visible focus indicators, readable labels, and theme-aware hover/selection states.

Native scrollbars use the global track, thumb, width, and accent-hover rules. Do not override their appearance per component. Work and Experience share one layout: the list on the left and the selected item inside a surface panel headed by the shared `mstefan / …` toolbar. Work shows every technology without internal scrolling, with up to four logos per column and categories wrapping as units; the Career graph uses a calendar scale. On desktop, Experience fits the header, panes, and footer in the viewport. The timeline and story panes share a height and scroll independently when their content overflows. On narrow or short screens both scroll with the page. Profile and role photos are centered above the story, with shared size limits and their original proportions. Preserve keyboard access and selection visibility in both.

Experience timeline rows use a colored text label for the branch. The role or qualification is the title, with separate lines for the company or school and the month-and-year date range. The selected story also shows the location and metadata icons.

The graph uses calendar months for branch endpoints. A branch ending in the month another starts can hand off its lane at that junction. Keep the original dates in the CMS.

## Verification and AI review

The isolated production fixture must render pinned real icon artwork and fail on missing fixtures. Check Home, Work, Experience, and contact links at desktop/mobile sizes in light/dark themes. Compare approved screenshot baselines and assert actual glyphs, transparent wrappers, consistent GitHub paths, and shared scrollbar styling. Keep named current screenshots in the CI evidence for independent review. Exercise selection, keyboard focus, scrolling, and existing bilingual navigation as well as appearance.

An independent AI reviewer must inspect all authored changes and current rendered evidence against this contract. The visual-review engine first validates the complete exact Git diff against the authoritative changed-file inventory and the full capture inventory. Generated presentation bytes may be represented to the visual model by the exact path, mode, size and byte identities approved in the base branch’s `scripts/visual-review/physiq-export.json`; unknown paths, identities or transformations fail closed. Keep the complete first-party and authored HTML diff, every verbatim player adaptation, source provenance, Home, Work, About and all unfiltered supplemental states in the model context. Identical Workshop story matrices may be omitted from the model input only after every current PNG matches its approved base reference byte for byte. Apply the same byte-for-byte rule to complete footer and supplemental desktop/mobile light/dark matrices. Include every theme and viewport of a new or changed group, with the related page context.

Omit a supplemental group only when its complete list of PNG names and SHA-256 digests matches the reviewed group in the protected base’s scripts/visual-review/supplemental.json. Match filenames by prefix and hash the compact JSON array of [filename, lowercase SHA-256] pairs sorted by filename. Use only complete clean reviews of the merged tree to refresh these references. Keep unlisted states and groups with new, missing or changed images. Changes to the reference file receive full review. Review contract changes retain the full matrix. Record omitted captures and their approved reference identities. This visual projection does not replace independent general or security review of the complete current head. Compare the changed pattern with its callers and related pages. Report a concrete rule, affected locations, and visible evidence for each inconsistency; separate proven violations from subjective suggestions. A passing functional journey or recording alone is not design approval.

Fix proven violations before completion. Review intentional visual changes and their baseline diffs before updating references; never auto-accept a snapshot because a check failed. Keep baseline capture and comparison in the same browser/runtime environment. Preserve accessibility and forced-colors behavior.

## Component workshop

`workshop/*.stories.tsx` imports the owning production components; samples and pinned artwork stay test-scoped. Add meaningful component states here before page integration and inspect both themes, responsive layouts, focus and interactions. Run `pnpm test:workshop` alongside the production-fixture page checks. See `docs/component-workshop.md` for commands and reference review. AI review must inspect new and changed component matrices together with related page evidence; a workshop pass alone does not prove page integration.

Chromatic compares each indexed Workshop story in desktop/mobile and light/dark modes. Its result must account for each named mode and block new or changed snapshots until reviewed. Preserve the Playwright page and interaction checks alongside this component comparison.

Indexed Workshop pixel comparisons may be delegated to the required Chromatic check. Retain the complete current Playwright capture matrix and approved local references for AI review, all functional assertions and every supplemental Playwright comparison. Enable delegation in CI only from this approved base contract on the default branch with Chromatic enabled. Local comparison and explicit reference updates remain available.
