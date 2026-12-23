# Curated Non-Slop Typography, Color Palettes & Design Tokens

Pick **ONE** coherent palette and **ONE** font pairing that genuinely fits the user's domain. Lock those tokens in your Design Contract and never mix rogue colors in later sections.

---

## A. Ready-to-Paste Google Fonts Pairings (ALWAYS Include `<link>` in `<head>`)

### 1. Editorial / Culinary / Brand / Portfolio (High-Contrast Serif + Clean Sans)
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
```
- `--font-display: 'Instrument Serif', Georgia, serif;` (use `font-weight: 400`, `letter-spacing: -0.025em`; italicize 1–2 key words for editorial tension)
- `--font-body: 'Plus Jakarta Sans', system-ui, sans-serif;`
- `--font-mono: 'JetBrains Mono', monospace;`

### 2. Literary / Journal / Publishing / Luxury Studio
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400&family=DM+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
```
- `--font-display: 'Newsreader', Georgia, serif;`
- `--font-body: 'DM Sans', system-ui, sans-serif;`
- `--font-mono: 'IBM Plex Mono', monospace;`

### 3. Architectural / Creative Studio / Bold Product
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@500;600;700&family=Public+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
```
- `--font-display: 'Bricolage Grotesque', sans-serif;` (`letter-spacing: -0.035em`)
- `--font-body: 'Public Sans', system-ui, sans-serif;`
- `--font-mono: 'JetBrains Mono', monospace;`

### 4. Precision Engineering / Technical Tool / Industrial Spec (No Serifs)
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
```
- `--font-display: 'Archivo', sans-serif;` (`letter-spacing: -0.03em`)
- `--font-body: 'IBM Plex Sans', system-ui, sans-serif;`
- `--font-mono: 'IBM Plex Mono', monospace;`

---

## B. 6 Non-Cliché Domain Palettes (Zero Purple/Indigo, Zero Default Slate+Teal)

### 1. Warm Editorial Paper (Light — Studios, Coffee, Craft, Writing, Architecture)
```css
:root {
  --ground: #F6F3EC;
  --surface: #EDE8DC;
  --hairline: #D6CFC1;
  --ink: #161513;
  --ink-muted: #5F5A52;
  --accent: #B8421B; /* Burnt Terracotta */
}
```

### 2. Swiss Architectural Monograph (Light — Agencies, Design Systems, Tech Docs)
```css
:root {
  --ground: #FFFFFF;
  --surface: #F4F4F2;
  --hairline: #E2E2DE;
  --ink: #0C0C0B;
  --ink-muted: #575753;
  --accent: #D62828; /* Swiss Vermilion — or stay pure monochrome #0C0C0B */
}
```

### 3. Botanical Archival (Light — Wellness, Agriculture, Sustainability, Food)
```css
:root {
  --ground: #F3F5F0;
  --surface: #E7ECE2;
  --hairline: #CDD6C5;
  --ink: #141F18;
  --ink-muted: #4C5E52;
  --accent: #1F5C3F; /* Deep Pine */
}
```

### 4. Industrial Technical Spec (Light — Hardware, DevTools, Engineering)
```css
:root {
  --ground: #ECECE9;
  --surface: #E2E2DE;
  --hairline: #C7C7C1;
  --ink: #111110;
  --ink-muted: #52524E;
  --accent: #EA580C; /* Signal Orange (Teenage Engineering / Braun inspired) */
}
```

### 5. Midnight Espresso (Dark — Culinary, Music, Luxury, Creative Studio)
```css
:root {
  --ground: #12100E;
  --surface: #1B1815;
  --hairline: #2E2924;
  --ink: #F2ECE1;
  --ink-muted: #A39889;
  --accent: #D98A3C; /* Warm Ochre Brass */
}
```

### 6. Carbon Graphite Monograph (Dark — Developer Tools, Terminals, Finance)
```css
:root {
  --ground: #0E0F10;
  --surface: #16181A;
  --hairline: #26292C;
  --ink: #ECEEEF;
  --ink-muted: #8C9298;
  --accent: #E5A93C; /* Restrained Amber — NOT neon cyan/purple */
}
```

---

## C. Spacing, Radius & Motion Discipline
- **Section Vertical Rhythm**: `clamp(4.5rem, 9vw, 8.5rem)` between major bands; never stack 5 identically padded boxes.
- **Spacing Scale**: Multiples of `4px` (`4, 8, 12, 16, 24, 32, 48, 64, 96`).
- **Radius Contract**:
  - Editorial / Swiss / Brutalist: `0px` to `2px`
  - Tactile Studio / Software Tool: `4px` to `8px`
  - Never `20px–32px` rounded pillows everywhere.
- **Motion**: `150ms cubic-bezier(0.2, 0, 0, 1)` for hover/focus; `220ms` max for panel reveals. Animate only `opacity`, `transform`, `color`, `border-color`.
