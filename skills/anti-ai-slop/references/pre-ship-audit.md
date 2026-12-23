# Mandatory Pre-Ship De-Slop Code Audit

Run this concrete audit against the actual HTML/CSS/JS you generated **before** presenting the result. If ANY item fails, edit the code immediately — do not ship and apologize.

## A. Automated Code-Level Red Flags (Grep Mentally in Your Output)
1. **Font Import Check**: Does `<head>` contain an actual `<link>` (or `@import`) loading the chosen display & body fonts? Is `Inter`, `Roboto`, `Poppins`, or `Space Grotesk` absent from headings?
2. **Grid Cliché Check**: Does the CSS/HTML contain `repeat(3, 1fr)` or `grid-cols-3` wrapping 3 identical bordered boxes with icon + title + paragraph? If yes → refactor into a Hairline Specification Ledger or Asymmetric 7/5 split.
3. **Gradient & Glass Check**: Are there ANY purple/indigo/blue gradients, `background-clip: text`, `backdrop-filter: blur`, or glowing radial orbs? If yes → delete them.
4. **Carditis & Nesting Check**: Are there bordered cards nested inside bordered cards, or `border-radius` >= `16px` used on layout containers? If yes → flatten to cardless hairline structure.
5. **Badge Soup Check**: Are there more than 2 pill badges on the entire page, or pulsing `● LIVE` dots, or fake stat rows (`99.9%`, `10k+`)? If yes → strip them.
6. **Color Lock Check**: Does every color on the page come strictly from the 4–6 locked hex tokens in the Design Contract? Remove any rogue accent colors.

## B. Composition & Craft Checks
7. **Section Rhythm**: Does every adjacent section use a visibly *different* layout structure (no two grid sections back-to-back)?
8. **Hero Gravity**: Is the hero asymmetric or left-anchored with dramatic display scale (`clamp(3rem, 7vw, 6.2rem)`) and tight tracking (`-0.03em`), NOT a centered SaaS template?
9. **Readable Measure**: Are body paragraphs constrained to `max-width: 58ch–65ch` with `line-height: 1.55–1.65` and WCAG AA contrast (`>= 4.5:1`)?
10. **Copy Authenticity**: Zero buzzwords (*empower, supercharge, unleash, elevate, seamless, next-gen, revolutionize*), zero emoji bullets (`🚀`, `✨`, `⚡`), zero Lorem Ipsum.
11. **Real Interactivity**: Do all buttons, tabs, filters, or forms actually work (no dead `#` controls), with crisp `140–200ms` transitions and visible `:focus-visible` states?
12. **Responsive Integrity**: Zero horizontal overflow at `375px` (mobile), `768px` (tablet), and `1440px` (desktop).
