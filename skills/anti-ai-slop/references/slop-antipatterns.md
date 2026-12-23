# Catalog of AI UI Slop Anti-Patterns (Obvious & Subtle "Level-2" Tells)

LLMs often avoid *obvious* slop (purple gradients) only to fall straight into **Level-2 AI Slop** (dark-slate + teal dashboards, badge soup, uniform bento grids, and fake SaaS stats). Eliminate BOTH levels.

---

## 1. Level-1 (Obvious) AI Slop — Instant Reject
| Banned Pattern | Why It Screams "AI-Generated" | Intentional Replacement |
|---|---|---|
| Purple/indigo-to-blue gradients (`#6366f1 → #3b82f6`) | #1 statistical default in LLM training data | Monochrome ground + 1 domain-grounded accent (terracotta, forest, oxblood, vermilion, cobalt ink) |
| Floating radial blur orbs / glowing mesh blobs | Decorative noise pretending to be atmosphere | Crisp tonal surface steps, `1px` structural hairlines, or ultra-subtle paper grain (`opacity: 0.025`) |
| `backdrop-filter: blur(20px)` glassmorphism cards everywhere | Masks poor contrast and lazy layering | Solid high-contrast surfaces with deliberate `1px` borders |
| `background-clip: text` gradient headlines | Generic AI landing-page cliché | High-contrast solid ink with bold scale tension & tight tracking (`-0.035em`) |
| Centered pill badge (`✨ Powered by AI`) + centered H1 + 2 buttons + 3 identical cards | The exact v0/Lovable/Tailwind boilerplate skeleton | Asymmetric 65/35 editorial hero + hairline ledger or sticky-index split |

---

## 2. Level-2 (Subtle) AI Slop — The Trap Most "Anti-Slop" Prompts Miss
| Subtle AI Tell (ALSO BANNED) | Why It Still Looks AI-Generated | Intentional Replacement |
|---|---|---|
| **Dark Slate + Teal/Emerald Fallback** (`#0F172A` + `#2DD4BF`) | The #2 LLM fallback whenever purple is banned | Choose light editorial paper, warm stone, Swiss white, or deep espresso/forest matched to the domain |
| **Badge Soup / Eyebrow Cliché** (`01 · CAPABILITIES`, `● LIVE`, `NEW`, pill tags above every H2) | Artificial structure used to decorate weak typography | Use plain uppercase `11px` mono labels without pill borders, or let the heading stand on its own |
| **Carditis (Cards Inside Cards)** | Wrapping every section, metric, and list item in `border + rounded-xl + shadow` | Remove 70% of boxes. Use whitespace, column alignment, and `1px` horizontal rules (`border-top`) |
| **Fake SaaS Proof Strips** (`99.9% Uptime`, `10,000+ Teams`, `4.9/5 Rating`, circular `JD` avatar testimonials) | Invented vanity numbers destroy credibility instantly | Use real product facts, concrete technical specs, or omit testimonials entirely |
| **Uniform Bento / 3-Column Icon Squares** (even when styled nicely) | Identical height, identical 2-line copy, identical `40px` icon square in top-left | Vary column spans (`7/5`, `8/4`), vary content density, drop decorative icon squares |
| **Phantom Google Fonts** (writing `font-family: 'Instrument Serif'` in CSS without `<link>` in `<head>`) | Silently falls back to Times New Roman / Arial, looking broken | ALWAYS include the exact `<link href="https://fonts.googleapis.com/css2?...">` in `<head>` |
| **Full-Width Stretching Body Copy** (`100%` width paragraphs across 1200px) | Unreadable 140-character lines | Constrain reading prose to `max-width: 58ch–65ch` |
| **Emoji Bullets & Buzzwords** (`🚀 Fast`, *"Empower, Supercharge, Seamless, Elevate, Next-gen"*) | Unmistakable LLM copywriting fingerprint | Direct, specific verbs, concrete nouns, zero decorative emojis |

---

## 3. Interaction & Polish Slop
- **BANNED**: `transition: all 0.3s ease`, hover cards that leap `-8px` with massive shadows, infinite floating/pulsing dots, dead placeholder buttons (`href="#"` with no behavior).
- **USE**: Crisp `140ms–180ms cubic-bezier(0.2, 0, 0, 1)` transitions on border/ink/opacity, subtle `translateX(3px)` arrow nudges, visible `:focus-visible` outlines, and working interactive controls.
