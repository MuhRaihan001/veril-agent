# Concrete Anti-Slop Layout Blueprints (HTML + CSS)

Use these structural patterns to break LLM distributional convergence. **Never** fall back to centered-hero + 3-card-grid. Pick 3–4 *different* blueprints per page so no two adjacent sections share a rhythm.

---

## Blueprint 1 — Asymmetric Editorial Split Hero (Replaces Centered Pill + H1 Hero)

Left-anchored display headline with extreme scale tension; right column carries a concise lead, metadata index, and single sharp primary action separated by a hairline rule.

```css
.hero {
  padding: clamp(5rem, 11vw, 9rem) clamp(1.25rem, 4vw, 3.5rem) clamp(3.5rem, 7vw, 6rem);
  border-bottom: 1px solid var(--hairline);
}
.hero-grid {
  max-width: 1320px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(0, 0.85fr);
  gap: clamp(2rem, 5vw, 5rem);
  align-items: end;
}
.hero h1 {
  font-family: var(--font-display);
  font-size: clamp(3.1rem, 6.8vw, 6.2rem);
  line-height: 0.96;
  letter-spacing: -0.035em;
  font-weight: 400;
  margin: 0;
}
.hero-aside {
  border-left: 1px solid var(--hairline);
  padding-left: clamp(1.25rem, 3vw, 2.5rem);
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}
.hero-aside p {
  margin: 0;
  max-width: 38ch;
  color: var(--ink-muted);
  line-height: 1.6;
}
@media (max-width: 860px) {
  .hero-grid { grid-template-columns: 1fr; }
  .hero-aside { border-left: none; border-top: 1px solid var(--hairline); padding-left: 0; padding-top: 1.5rem; }
}
```

---

## Blueprint 2 — Hairline Specification Ledger (Replaces 3-Card Feature Grid)

Zero cards, zero drop shadows, zero icon boxes. Content is organized as a razor-sharp architectural index with tabular numbering and `1px` rules.

```css
.ledger {
  max-width: 1320px;
  margin: 0 auto;
  padding: clamp(4.5rem, 9vw, 8rem) clamp(1.25rem, 4vw, 3.5rem);
}
.ledger-row {
  display: grid;
  grid-template-columns: 4.5rem minmax(0, 1.1fr) minmax(0, 1.5fr);
  gap: clamp(1rem, 3vw, 3rem);
  padding: 2rem 0;
  border-top: 1px solid var(--hairline);
  align-items: baseline;
  transition: border-color 160ms cubic-bezier(0.2, 0, 0, 1);
}
.ledger-row:last-child { border-bottom: 1px solid var(--hairline); }
.ledger-row:hover { border-top-color: var(--ink); }
.ledger-num {
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}
.ledger-title {
  font-family: var(--font-display);
  font-size: clamp(1.35rem, 2.2vw, 1.85rem);
  letter-spacing: -0.02em;
  margin: 0;
}
.ledger-desc {
  margin: 0;
  color: var(--ink-muted);
  max-width: 52ch;
  line-height: 1.6;
}
@media (max-width: 768px) {
  .ledger-row { grid-template-columns: 1fr; gap: 0.5rem; }
}
```

---

## Blueprint 3 — Asymmetric 12-Column Editorial Split (7 / 5 or 8 / 4)

Breaks symmetry cleanly when presenting two distinct focal points (e.g., primary narrative or interactive tool on 7 columns + structured spec table or secondary artifact on 5 columns).

```css
.asym-band {
  max-width: 1320px;
  margin: 0 auto;
  padding: clamp(4.5rem, 9vw, 8rem) clamp(1.25rem, 4vw, 3.5rem);
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: clamp(1.5rem, 3.5vw, 3.5rem);
  align-items: start;
}
.asym-primary { grid-column: span 7; }
.asym-secondary {
  grid-column: span 5;
  background: var(--surface);
  border: 1px solid var(--hairline);
  padding: clamp(1.5rem, 3vw, 2.5rem);
}
@media (max-width: 900px) {
  .asym-primary, .asym-secondary { grid-column: 1 / -1; }
}
```

---

## Blueprint 4 — Sticky Left Index + Scrolling Right Narrative

Ideal for product walkthroughs, methodologies, architecture explanations, or menus. Keeps vertical pacing dynamic and editorial.

```css
.sticky-section {
  max-width: 1320px;
  margin: 0 auto;
  padding: clamp(4.5rem, 9vw, 8rem) clamp(1.25rem, 4vw, 3.5rem);
  display: grid;
  grid-template-columns: minmax(0, 0.7fr) minmax(0, 1.3fr);
  gap: clamp(2rem, 5vw, 5rem);
  border-top: 1px solid var(--hairline);
}
.sticky-rail {
  position: sticky;
  top: 5.5rem;
  align-self: start;
}
.sticky-stream {
  display: flex;
  flex-direction: column;
  gap: 3.5rem;
}
@media (max-width: 860px) {
  .sticky-section { grid-template-columns: 1fr; }
  .sticky-rail { position: static; }
}
```

---

## Blueprint 5 — Full-Bleed Inverted Contrast Band (Breaks Monotonous Page Color)

Use ONE inverted contrast band (e.g., deep ink background `#141413` on a warm paper `#F6F3EC` site) for a manifesto, key metric statement, or closing call-to-action. Never wrap it inside a rounded gradient box.

```css
.contrast-band {
  background: var(--ink);
  color: var(--ground);
  padding: clamp(5rem, 10vw, 8.5rem) clamp(1.25rem, 4vw, 3.5rem);
}
.contrast-band-inner {
  max-width: 1320px;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-end;
  gap: 2.5rem;
}
```

---

## Subtle Tactile Polish (Without Slop)

- **Micro-Grain Texture** (optional on editorial/warm paper grounds, `opacity: 0.025`, zero performance hit):
  Use an inline SVG `feTurbulence` background overlay on `body::after` (`pointer-events: none`) instead of blurry neon orbs.
- **Architectural Buttons**: Sharp `2px–4px` radius, `1px solid var(--ink)`, crisp inverted hover fill (`160ms`), no gradient fill, no outer glow.
- **Hairline Navigation**: Single-row `56px–64px` top bar with `1px solid var(--hairline)` bottom rule, 3–4 concise links max, no cluttered search bars or 3 competing CTA buttons.
