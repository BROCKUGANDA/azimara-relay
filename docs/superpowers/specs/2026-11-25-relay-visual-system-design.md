# AZIMARA RELAY — "Precision Onchain" visual system design

Date: 2026-11-25
Status: approved design (implementation pending)

## Context and goals

RELAY is a non-custodial Solana treasury and payout platform for businesses. It
already has a coherent design system (deep navy "Arctic Deep", custom glyphs, a
motion/haptics engine, branded loading and error states). The current result is
competent but reads as generic SaaS rather than a B2B onchain product.

This work re-skins and re-choreographs the entire product — app shell, 20
operational views, public site, standalone marketing page, widgets, glyphs,
loading/error states and imagery — into a distinctive, institutional "Precision
Onchain" language that signals Solana without becoming a consumer-web3 toy.

Goals:

1. A single token-driven theme that can be changed in one place.
2. Solana-native colour energy (lilac + solar mint) held inside a restrained,
   data-dense B2B frame.
3. Deliberate motion and haptics, including a signature *settlement record*
   (vinyl) motif, that never violate reduced-motion or in-app preferences.
4. Error states that are understandable and actionable, with human-facing
   `RLY-####` codes that do **not** change the API contract.
5. Mobile/tablet-first responsiveness and cross-browser parity.
6. Regenerated vector brand assets plus a small number of art-directed hero
   images.

Non-goals:

- No changes to API error codes or response shapes.
- No changes to financial logic, state machine, permissions or billing.
- No light theme in this pass (the product is dark-only by design).
- No new animation library; existing CSS + the motion engine are sufficient.

## Approach chosen

Token-first re-skin: rebuild the palette, motion tokens and shared primitives
centrally, then propagate them through every surface. Rejected alternatives: a
per-component rewrite (high regression risk in a money UI) and a CSS-only
overlay (too shallow to touch widgets, glyphs and error states).

## 1. Theme and tokens

All colours live as CSS custom properties in `src/app/globals.css` and are
exposed through `@theme inline` / Tailwind. No new hardcoded hex in components.

| Token group | Direction |
|---|---|
| Canvas / surface | Keep near-navy base (`#070B14` → `#0A1220`), add faint violet-tinted surface tiers and a subtle noise/grid texture layer |
| Primary | Solana lilac `#9945FF` / `#B47AFF` for primary actions and focus |
| Secondary | Solar mint `#14F195` for settlement/success energy; existing teal `#39C6D8` retained for data/relay signals |
| Semantic | success mint, warning amber, danger coral, info lilac-blue; all ≥ 4.5:1 on surface |
| Gradient | lilac→teal→mint aurora used only on hero surfaces, active nav rail and settlement progress — never on body text |
| Borders | 1px hairline `#1D2E42`, gradient border on active/glass panels |
| Radius / elevation | consistent scale; glass panels use `backdrop-filter` with a solid-colour fallback |

Typography: keep Geist Sans/Mono. Add tabular-monospace numerals for all money,
slots and IDs; consistent uppercase micro-labels with tracking for metadata.

## 2. Motion, haptics and the vinyl motif

`src/lib/client/motion.ts` remains the single source of truth. Add:

- durations: `micro 90`, `state 140`, `panel 220`, `view 380`, `record 1200`
  (slow rotation), `cinematic 720`;
- easings: `solana` (lilac-snap decelerate), `settle` (mint ease-out),
  existing standard/spring retained;
- new haptics: `recordSpin`, `recordLock`, `settle`, `blocked`.

Micro interactions: magnetic press, focus halo, state-flip crossfade, count-up
numerals, shimmer skeleton, row hover rail. Macro: view enter choreography,
aurora drift, staggered list reveals, progress rail along the settlement path.

**Vinyl / settlement record motif.** A grooved disc rendered with CSS
`conic-gradient` + radial rings: `.relay-record` with `--record-speed`, used in
boot splash, loading overlays and transaction progress. Behaviour:

- slow continuous rotation while work is in flight;
- a "needle" arm engages on `processing`, disengages on terminal state;
- one subtle pulse on `COMPLETED`, desaturated stop on failure;
- purely decorative and `aria-hidden`, with text status always adjacent;
- disabled entirely under reduced motion / `motion-off`; replaced by a static
  disc with a progress percentage.

## 3. States, widgets and error codes

- Redesign boot splash, skeleton loaders, empty states, inline alerts and the
  existing `ViewBoundary` to the new tokens.
- Widgets (`ui.tsx`, `widgets.tsx`): card/stat/table/chart/dialog/toast surfaces
  gain the new border treatment, hover rail and focus halo; tables keep
  horizontal scroll on small screens.
- Glyphs (`glyphs.tsx`, `logo.svg`, `icon.svg`): redraw with Solana energy —
  keep the "Relay Conduit" geometry but add lilac→mint rail gradient and a
  settlement node; maintain `currentColor` theming and `aria-hidden`.
- **Error-code layer:** keep `ErrorCode` and all API codes unchanged. Extend
  `src/lib/client/error-messages.ts` into a catalog where each entry has
  `{ code: 'RLY-####', title, message, severity, action, motion, haptic, docAnchor }`.
  Add a `RelayError` component that renders the code chip, cause, recovery
  action and animation. Unknown codes map to `RLY-0000` with the server message.
  Document the catalog in `docs/error-codes.md`.

## 4. Responsive, cross-browser, imagery

- Phone: bottom navigation or collapsible rail, ≥44px touch targets, safe-area
  insets, single-column stacking, horizontally scrollable tables.
- Tablet: compact sidebar, two-column grids, density mode for data views.
- Cross-browser: keep existing autofill/select/scrollbar/`dvh` hardening; add
  `@supports` fallbacks for `backdrop-filter`, `color-mix()` and CSS masks;
  verify Firefox, Chrome/Edge and Safari semantics.
- Imagery: redesign SVG assets and regenerate `favicon.ico`, PWA icons,
  `apple-touch-icon.png`, `og.png` via the existing scripts. Generate at most
  two art-directed hero images (public site marketing hero and a product
  settlement visual), stored in `public/brand/`, with vector chrome on top.

## 5. Implementation slices

1. Theme tokens + global texture/utilities + Tailwind alignment.
2. Motion tokens + vinyl primitives + haptics, with reduced-motion fallbacks.
3. Glyph/logo/icon redraw + generated assets; hero image generation.
4. Shell, widgets and public views re-skin.
5. Loading/empty/error states + `RLY-####` catalog + `RelayError`.
6. Standalone `page.html` / `page.css` alignment.
7. Responsive/cross-browser sweep + documentation + verification.

## 6. Verification

- `bunx tsc --noEmit`, `bun run lint`, `bun run build`.
- Existing API suites remain green (they must not regress).
- `scripts/visual-smoke.js` and `scripts/debug-overflow.js` for 320/375/768/1024/1440 px.
- Reduced-motion and `motion-off` static render checks.
- Manual cross-browser inspection of focus rings, glass fallbacks and vinyl states.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Hardcoded hex across many views | token-first pass; grep audit for leftover hex |
| Motion sickness / accessibility | dual gating, static fallbacks, ARIA text status |
| Glass effects unsupported | solid-colour `@supports` fallback |
| Generated art off-brand | keep it to 2 images, review before final |
| Accidental financial regression | CSS/primitives only; run the full API suite after every slice |
