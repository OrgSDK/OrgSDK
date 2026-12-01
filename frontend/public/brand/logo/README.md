# OrgSDK — Logo & Brand Assets

The **Orbit-O** mark and lockups for OrgSDK (multi-agent sandbox orchestration).
The source artwork is editable SVG. Ready-to-use PNG and ICO files are also available.

## Brand Palette

| Token | Hex | Use |
|-------|-----|-----|
| Indigo (primary) | `#4f46e5` | Mark ring, accents, primary surfaces (matches dashboard) |
| Indigo deep | `#4338ca` | Wordmark "SDK" on light |
| Violet | `#8b5cf6` | Mark node (the orbiting agent) |
| Ink | `#0f172a` | Wordmark "Org" / headings on light |
| Light fg | `#e2e8f0` | Wordmark on dark |

Font: **Inter** (700 for wordmark, tight tracking).

## Primary Mark — Orbit-O

A bold indigo ring (the "O" / org hub) with a violet agent node orbiting its
upper-right edge.

**Why:** ownable (a ringed initial is unmistakably ours), scales from hero to
favicon (just two elements — ring + node — survive 16px), and carries the
product concept (an agent orbiting the org hub = orchestration) without a
cliché robot. The violet node is the signature that separates it from a plain
letter "O".

**Construction:** the ring is a `<circle>` with `fill="none"` + a thick
`stroke`; the node is a filled `<circle>`. Tune the ring with `r` (size),
`stroke-width` (thickness), `stroke` (color). One mark works at every size —
no separate outline/solid variant.

## Canonical files

| File | Use |
|------|-----|
| `primary.svg` | The mark, transparent (any surface, any size). |
| `lockup-integrated.svg` | **Primary lockup** — the mark forms the "O" in "OrgSDK". |
| `lockup-light.svg` | Mark + full "OrgSDK" wordmark (mark separate from text), light surfaces. |
| `lockup-dark.svg` | Lockup for dark surfaces (secondary / on-demand). |
| `favicon.svg` | The mark, transparent (browser tab). |
| `app-icon.svg` | Mark on an indigo rounded tile (app stores, GitHub / social avatar). |
| `og-image.svg` | 1200×630 social / OG card (lockup + tagline + URL on white). |

`primary-solid.svg` is kept as an alias of `primary.svg` for any existing
references; prefer `primary.svg`.

## Ready-to-use images

Choose the file for the surface where the logo will appear.

| Surface | Image | Editable source |
|---|---|---|
| Home screen | [192 px](../../192.png), [512 px](../../512.png), [Apple touch icon](../../apple-touch-icon.png) | [App icon](app-icon.svg) |
| Browser tab | [Favicon](../../favicon.ico) | [Primary mark](primary.svg) |
| Social preview | [1200 × 630 card](../../og-image.png) | [Social card](og-image.svg) |
| Profile or banner | [512 px profile](raster/profile-512.png), [1024 px profile](raster/profile-1024.png), [square](raster/square-1080.png), [banner](raster/banner-1500x500.png) | |

`fonts/Inter-Regular.ttf` and `fonts/Inter-Bold.ttf` are the OFL-licensed Inter
weights used by every wordmark-bearing SVG; keep them alongside the sources so
the render is self-contained.

## Direction (light-first, indigo)

OrgSDK's surfaces are **light** with an **indigo `#4f46e5`** accent — matching
the dashboard, which is the reference surface. The earlier teal palette and the
near-black `#06080f` terminal background are **deprecated** and are being
removed from the product (landing theme). `lockup-dark.svg` is the only dark
asset, kept for the rare genuinely-dark surface.

## Usage notes

- Marks are transparent and adapt to any background.
- Wordmarks use **Inter 700**. For print, convert the wordmark text to paths in your design tool.
- Minimum clear space = the mark's height on all sides.
- For single-color contexts (print, embroidery, watermark), set the ring's
  `stroke` and the node's `fill` to the same single value.
