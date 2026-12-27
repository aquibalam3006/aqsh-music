# Reference analysis: alessandroressia.com

Phase 1.2. Captured 2026-12-15.

## Sources and how reliable they are

| Source | What it gave | Reliability |
|---|---|---|
| Production CSS (`index-*.css`, `Overview-*.css`, `Focus-*.css`) | Exact grid, type scale, colours, fades, breakpoints | **Verified** (read from source) |
| Production JS (`index-*.js`, `Overview-*.js`) | Collage geometry, scale formula, interactions, timings | **Verified** (read from minified source) |
| Headless Edge captures at 1440×900 and 390×844 (`docs/reference/`) | Visual composition | **Verified, with caveats** (see §11) |
| User screenshot | None was attached. The two recent screenshots on disk show an unrelated dropdown. | **Not available** |

The site is a Vue + Vite app. The home collage is built with **Three.js** (WebGL) and **GSAP**; no smooth-scroll library is used. The font is **BD Lifeless Grotesk**, a commercial typeface. We will not copy it, its code or its imagery; we reuse only the design language.

---

## 1. Overall page composition

- The home page fills exactly one screen (`100dvh`) and does not scroll.
- Three layers, from back to front:
  1. White background. There is also an optional blurred pink gradient band at the top and bottom with a grain overlay (`.blob`, pink `#e5c1f1`, 80px blur). It is hidden on the Work view.
  2. A full-screen WebGL canvas holding the image collage.
  3. Fixed UI: a header at the top and a bottom bar.
- Two white fades let the images dissolve under the UI:
  - top: `240px`, white → transparent (`.app-shell::before`, z-index 1000)
  - bottom: `150px`, transparent → white (`.overview::after`)
- The result reads like a gallery wall: the UI is tiny and sits at the edges, and the pictures carry all the visual weight.

## 2. Header and navigation positioning

- `position: fixed; top: 0`. An **8-column grid** of equal `minmax(0,1fr)` columns, with no outer margin; each cell has `12px 13px` padding.
- **Columns 1–6, brand**: two stacked lines, the name and then the role (for example "Cinematographer"). It is a button: clicking copies the email address, and hovering swaps the text.
- **Column 7, main nav**: Home / Work / About, stacked vertically with a `.15em` gap and `line-height: 1.1`.
- **Column 8, filter**: All / Commercial / Music Video / Narrative, stacked the same way (`aria-pressed` toggles).
- Active item: a **6px pink dot** (`#e5c1f1`) placed 9px to the left of the label. Hover colour is the same pink, with a 150ms transition.
- There are no backgrounds, borders, logo, icons or hamburger menu.

## 3. Floating image collage structure

The collage is **not** a 2D layout. Each project's first frame is a textured plane in 3D:

- Planes are placed on a **sphere of radius 5** using a **Fibonacci (golden-angle) distribution**: `θ = i·π(3−√5)`, `y = 1 − 2i/(n−1)`. Each point gets a small deterministic jitter (`sin(i·12.9898)`, `cos(i·7.233)`).
- Every plane always faces the camera (billboarded).
- Camera: perspective with **FOV 55°**, at `z = 11`. `zoom = max(1, aspect / 1.46)`, so wide screens zoom in rather than spread out.
- The sphere group rotates. Whichever plane is closest to the camera becomes the "current" project.
- There are about 30 projects, so about 30 images.

## 4. Dominant image positioning and sizing

- The dominant image is whichever plane is at the **front of the sphere**. Selecting a project rotates its plane to face the camera at the centre of the screen.
- Scale is driven by depth. Let `depth = (z + 5) / 10`, from 0 at the back to 1 at the front, and `o = max(0, (depth − .45)/.55)^.85`. Then:
  `scale = (base·(1 + .72·o) + .24·o) · (1 + .38·o)`
- Each image's `base` is `0.46 + (sin(i·8.17)+1)·0.09`, which ranges from 0.46 to 0.64.
- Images in the back half of the sphere stay at `base` size; only the front half grows. This is what makes the cluster of large images.
- Calculated for 1440×900: the front image is about **25–32% of viewport height (≈225–290px)**. The capture confirms this: the largest frames are about 270px tall. The width follows the image's own aspect ratio.

## 5. Secondary image distribution

- The other planes are spread over the sphere, so the visible spread is even but organic: a few medium images around the front, and many small ones scattered further out.
- Back-of-sphere images measure about **3–4% of viewport height (≈27–38px)**, matching the tiny thumbnails in the capture.
- Planes overlap freely; the nearer one is drawn on top. There are no rotations, shadows, borders or rounded corners.
- New planes fade in from opacity 0 with easing (×0.91 per frame).

## 6. Image aspect ratios and spacing

- Every plane keeps its **source image's natural aspect ratio** (`ratio = width/height`); nothing is cropped to a uniform shape.
- The sources are film stills, mostly **16:9 (1.78)** with some **2.39:1 scope** frames.
- There is no gutter system. Spacing comes from the sphere layout and perspective, which leaves large irregular gaps between images.
- On the Work page, image strips use a fixed height of `19.125vw` (`49.5vw` on mobile, max width `88vw`), with width set by aspect ratio and no gaps between frames.

## 7. Typography placement

- One typeface at one weight (400). Text is never bold or uppercase.
- UI size: `clamp(13px, .875vw, 15px)` (above 1920px: `min(.8vw, 24px)`), `letter-spacing: .02em`, `line-height ~1.1`.
- Colour `#0a0a0a` on white. Text selection uses the pink background.
- Every piece of text sits on the 8-column grid with the same 13px inset:
  - top left: brand, 2 lines
  - top col 7: nav
  - top col 8: filters
  - bottom left (cols 1–4): **current project name**, which fades in letter by letter (20ms stagger, 350ms each)
  - bottom col 7: **Prev**; bottom col 8: **Next**
- About page: a large paragraph at `clamp(27px, 1.81vw, 31px)`, `line-height: 1`, hyphenated, set at the bottom left across cols 1–5, with links in cols 7–8.

## 8. Empty space and visual balance

- The UI takes up less than 5% of the screen. The text appears only in the four corner zones (top left, top right, bottom left, bottom right). The centre belongs to the images.
- The sphere leaves negative space between image clusters, and the white fades keep the edges calm, so the picture area never meets the UI with a hard line.
- The only colour accent is pale pink, used sparingly (dots, hover, selection, cursor glow, scrollbar). All other colour comes from the photographs.

## 9. Visible interactions and page behaviour (from source)

| Behaviour | Detail | In scope now? |
|---|---|---|
| Preloader | White screen; the name types in letter by letter (24ms stagger). Sometimes shows a "Tap to enter" button. Then the brand moves up into the header position (0.85s, `cubic-bezier(.75,0,0,1)`) and the background fades out. | Later phase |
| Intro | The sphere starts tilted 25°, then turns the selected project to the front (1.4s, `power3.out`). | Later |
| Drag / wheel | Rotates the sphere (×0.22 sensitivity, eased by 0.05 per frame, or 0.12 on touch). When it settles, the closest image becomes the current project. | Later |
| Prev / Next / click a far image | Rotates that project to the front: GSAP slerp over 1.1–2.0s depending on angle, `power3.out`. | Later |
| Click the front image | Opens a video player overlay (Vimeo). | Later (and no built-in player per scope) |
| Hover an image | The cursor turns into a pointer and a white **"Play" / "View" label** follows it. A video preview is loaded. | Later |
| Hover "ink" shader | A brush trail under the cursor shows a soft, tone-mapped version of the image, fading over about 300ms. | Later (advanced) |
| Mouse parallax | The whole sphere tilts up to ±0.06 rad following the pointer (gyroscope on mobile). | Later |
| Custom cursor | A 100px white circle with `blur(30px)` and `mix-blend-mode: difference`; hidden on touch devices. | Later |
| Page transitions | A white full-screen wipe: fade in 0.5s, fade out 0.75s. | Later |
| Scrollbar | Native scrollbar hidden; a 6px pink dot slides along the right edge as a thumb. | Later |
| Reduced motion | Every animation has a `prefers-reduced-motion` branch: snap or 0.15s. | **Required throughout** |
| WebGL failure | Falls back to the Work list view. | Required |

## 10. Responsive layout behaviour

- Breakpoint: **≤768px**.
- The header grid becomes `minmax(0,1fr) minmax(0,1fr) 20% 24%`: brand in cols 1–2, nav in col 3, filter in col 4. Side padding shrinks to 11px.
- The bottom bar uses the same 4 columns: name in cols 1–2, Prev in col 3, Next in col 4. Touch targets are at least 44px, and it respects `safe-area-inset-bottom`.
- The collage keeps the same 3D sphere. Because the portrait camera does not zoom, images look larger relative to the screen width and spill off the edges (see the 390px capture). Pixel ratio is capped at 1.5 on touch devices.
- The custom cursor and hover effects are switched off on `(hover:none)`.
- About page on mobile: the text is vertically centred and the links sit below it.

## 11. Unverified or limitations

- **The user's screenshot**: none was provided, so I could not compare against it. The two recent screenshots in `Pictures/Screenshots` are unrelated.
- **The captures** come from headless Edge using a software WebGL renderer. The current project ("Manifesto – Shablo") appears low and partly faded at the bottom, which matches the code's **pre-intro tilt of 25°**. The capture was probably taken before the intro rotation finished, so the settled frame would have that image centred at the front.
- The 390px capture appears clipped on the right (the filter column is cut off). This is probably a headless viewport artefact, not real behaviour.
- The **hover, drag, preloader and ink effects** were read from code but not observed live.
- The **pink blob background** is in the code but was not visible in the captures; when it appears is unconfirmed.
- The exact copy behind the brand's hover swap (probably the email address) is unconfirmed.

---

## Translation to the music website

The visual system stays the same; only the meaning changes:

| Reference | Music site |
|---|---|
| Name / "Cinematographer" | Artist name / role (for example "Musician & Producer") |
| Project frames on the sphere | Release artwork, music-video stills, live and studio photos |
| Bottom-left project name | Current release or track title (with year and type in later phases) |
| Prev / Next | The same |
| "Play" / "View" hover label | "Listen" / "Watch". These link out to Spotify or YouTube; there is no built-in player in Phase 1. |
| Filters: Commercial / Music Video / Narrative | All / Releases / Videos / Live |
| Home / Work / About | Home / Work (or Music) / About |

Album artwork is square (1:1), unlike the 16:9 film stills. Mixing 1:1 covers with 16:9 video stills gives the same varied aspect ratios, so it is a good match.

**Font:** we will not use BD Lifeless Grotesk unless the user buys a licence. Default: **Geist**, which is already loaded through `next/font` and is a similar neutral grotesk at weight 400.
