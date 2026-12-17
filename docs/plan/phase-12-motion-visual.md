# P12: Motion and visual polish

Status: **built (2026-12-16)**, one branch (`claude/elegant-curie-gsdry2`, see D13).

## 1. Goal and demo
Make the building and the app feel alive and calm: people walk like people (ease in, ease out, lean into the walk, look where they turn, feet that do not slide), the building sits in a sky instead of on a flat colour, people stand on the floor instead of floating, nights look like nights, and the 2D screens move with one consistent, quiet motion language.

**Demo after merge:** open the office at 30×. Follow one person: they speed up and slow down smoothly, lean a little forward while walking, bank into turns, glance toward where they are turning, and their steps match their speed. Each person has a soft shadow at their feet. Run the clock to evening: the sky darkens, windows glow warm, the lobby is still readable. Switch to the queue: the page rises in, cards arrive one after another; approve one: it shows "Đã áp dụng" where it is, then fades out. On a phone, open "Thêm": the sheet slides in from the edge and the close button is reachable. Turn on "Giảm chuyển động" in Cài đặt: page and list animations stop, lean and bank stop, people still walk.

## 2. Requirements
- **R1** Character motion is smooth at every sim speed (1×, 30×, 120×) with no visible jumps between director ticks, and no change to the director, the domain or the golden event logs.
- **R2** Walk animation speed follows the measured ground speed (no foot sliding); clip changes blend with durations that suit the pair of clips; crowds do not animate in lockstep.
- **R3** Characters lean and bank with their motion and turn their head into turns; all of it is off with reduced motion.
- **R4** People are grounded (a contact shadow under each), without the "ghost" shadows that moving casters leave in the cached shadow map.
- **R5** A sky gradient and a ground that fades into the horizon; tone mapping that keeps palette hues; nights with lit windows and a readable interior. The existing lighting e2e rules still hold.
- **R6** 2D app: one set of motion tokens; page, list, sheet, dialog, popover, control and badge motion; nothing new in the main bundle beyond CSS; `prefers-reduced-motion` and the in-app "Giảm chuyển động" both respected.
- **R7** Budgets in `performance.md` hold (initial JS, route chunks, draw calls); typecheck, lint, unit tests, build and e2e pass.

## 3. What was built
### T01 Character locomotion (`src/scene/render/locomotion.ts`, `src/scene/characters/motion.ts`)
- A render-side **locomotion layer** between the interpolated director positions and the visuals. Per person: critically damped springs (SmoothDamp) for position (smooth time 0.11 s, lag capped at 0.22 m) and yaw (0.1 s, shortest arc). Snaps instead of smoothing on first sight, while invisible, on a floor change or a jump over 1.2 m; riders in an elevator car follow the car exactly.
- While walking, the body faces the direction of travel (blended in between 0.35 and 0.9 m/s), so turns follow the path instead of the director's heading steps.
- **Lean** (forward with speed and acceleration, back when braking) and **bank** (into turns, from yaw rate × speed) are under-damped springs (ω 13, ζ 0.62), so they settle with a slight, natural overshoot. Zero when seated, riding or with reduced motion.
- **Walk clip time scale** = measured ground speed / 1.3 m/s (clamped 0.35–3). Idle-like clips (idle, think, elevator wait) keep walking while the body is still moving (hysteresis 0.5 / 0.22 m/s), so arrivals do not skate.
- **Crossfades** by clip pair (0.2 s walk↔walk, 0.45 s sit↔stand, 0.6 s into bed, …) instead of one 0.25 s constant; walk↔carry walk keeps the stride phase; looping clips start at a per-person phase.
- **Head lead:** the neck turns toward the turn (up to 0.38 rad), applied after the mixer update.
- Seat height eases instead of popping when someone sits.
- Every spring **comes to rest**: inside 0.1 mm / 1 mm/s (and 1e-4 rad) it lands on its target and stops, so a paused office is exactly still; People keeps requesting frames while anyone is still settling (on-demand rendering in the e2e build).

### T02 3D look (`sky.ts`, `SkyDome.tsx`, `ContactShadows.ts`, `Environment.tsx`, `DayNight.tsx`, `Lights.tsx`, `OfficeCanvas.tsx`)
- **Tone mapping:** Neutral (Khronos PBR Neutral) at exposure 1, lights rebalanced (hemi 0.62, sun 1.75, env 0.42).
- **Sky dome:** one back-faced sphere that follows the camera, zenith → horizon → ground gradient driven by `DayNight` from the scene background colour; no texture.
- **Horizon ground:** the outer ring became a 170 m disc in the lawn colour that fades into the horizon colour (shader patch on the standard material), so there is no hard edge.
- **Contact shadows:** one instanced, depth-write-free quad per visible person (soft radial falloff, stretched while walking, wider when seated), one draw call for everyone. People no longer cast into the cached shadow map.
- **Nights:** window glass glows warm, emissive signs brighten, the hemisphere light warms, the night floor is higher (hemi 0.68) so interiors stay readable.

### T03 Elevator and camera easing
Checked, no change: elevator doors are already smoothstep-eased, and camera-controls already damps every move. The follow camera inherits the new smoothed positions.

### T04 2D motion system (`src/index.css`, `src/components/PageTransition.tsx`, `components/ui/*`, `AppLayout.tsx`)
- **Tokens:** `--dur-fast/base/slow`, `--stagger-step`, `ease-out-expo`, `ease-out-quart`, `ease-in-quart`, `ease-spring` (a damped spring as CSS `linear()`), `--shadow-lift`.
- **Page transition:** a 320 ms rise-and-fade on page change through the Web Animations API (no remount; nested admin paths and search-param changes do not replay it).
- **Lists:** `.stagger-in` children rise one after another (org floors, boss and department queues, settings cards). A resolved queue card keeps its index, holds its "Đã áp dụng" state and fades out in place (it used to jump to the end of the list).
- **Overlays:** sheets slide with weight (from fully off-screen on phones), dialogs grow from 96 %, popovers and tooltips grow from their Radix transform origin. Backdrops dim but do not blur (D14).
- **Controls:** buttons, tabs and 3D HUD buttons press in; the switch thumb springs; checkbox and radio marks pop; inputs ease their border.
- **Navigation:** sidebar active bar grows in; phone tab bar shows a pill behind the active icon; the queue badge bounces when its count changes.
- **Loading and login:** skeletons shimmer instead of blinking; the login card rises in over two slow tinted glows.
- **Reduced motion:** the in-app "Giảm chuyển động" now also applies to 2D (mirrored onto `<html data-reduce-motion>`); the OS setting always wins; delays are zeroed so staggered content never hides behind its delay.
- **Fixes found on the way:** eleven e2e specs expected a bare `#/` after login and raced the office writing `?cam=overview`; they now accept the query like the other specs. The sheet close button sat under the sticky sheet header (hidden and untappable); the 3D HUD used `bg-muted`, which is not a token, so its hover and badge backgrounds never showed.

## 4. Design choices
| # | Topic | Options | Choice | Reason | Revisit if |
|---|---|---|---|---|---|
| D1 (2026-12-16) | Where smoothing lives | director (pure TS) · render layer | **Render layer** | The director, domain and golden logs stay untouched, and the real feed gets the same smoothing for free | A future feed sends positions at a much lower rate |
| D2 (2026-12-16) | Smoothing model | lerp · fixed delay buffer · critically damped spring | **SmoothDamp with a lag cap and snaps** | No overshoot on position, frame-rate independent, bounded lag (0.22 m); snaps avoid rubber-banding on teleports and floor changes | Lag becomes visible at 120× |
| D3 (2026-12-16) | Lean and bank | baked clips · procedural springs | **Procedural, under-damped (ζ 0.62)** | No new assets; a slight settle reads as weight; easy to switch off | Animators provide lean variants |
| D4 (2026-12-16) | Foot sliding | fixed clip speed · speed-matched time scale | **Time scale from measured speed** | Works at 1×, 30× and 120× and during ease-in/out without new clips | Run cycles are added |
| D5 (2026-12-16) | People shadows | shadow-map casters · contact shadows | **Instanced contact shadows** | The shadow map is cached (P11) and only refreshed when the building changes, so moving casters left ghosts; contact shadows cost one draw call and no shadow pass | The shadow map becomes per-frame again |
| D6 (2026-12-16) | Tone mapping | none · ACES · AgX · Neutral | **Neutral** | Rolls off highlights while keeping the palette's hues and lightness close; ACES and AgX shift the jade and warm tones | A full PBR pass is done |
| D7 (2026-12-16) | Sky | background colour · HDR env map · gradient dome | **Gradient dome mesh** | No download, one draw call, driven by DayNight; not a post-processing pass (`performance.md` §3, item 9) | An art pass wants clouds |
| D8 (2026-12-16) | 2D animation tool | `motion` library · CSS + Web Animations API | **CSS + WAAPI** | No JS added to the initial chunk (≤ 250 KB budget); Radix already drives enter and exit through CSS animations. `motion` stays an unused dependency | Shared-layout animations are wanted |
| D9 (2026-12-16) | Page transition | re-key the page · WAAPI on the wrapper | **WAAPI** | No remount, focus and scroll stay where the router put them, and no transform is left behind | – |
| D10 (2026-12-16) | Reduced motion in 2D | OS only · OS and in-app setting | **Both; OS wins** | The setting was labelled for 3D only; users who turn it on expect the whole app to calm down. CSS cannot undo the OS rule, so "Tắt" never brings back motion the OS removed | – |
| D11 (2026-12-16) | Resolved queue card | jump to the end · stay in place | **Stay in place and fade** | The boss sees the result where they clicked; nothing under the pointer moves while it is shown | – |
| D12 (2026-12-16) | Elevator and camera | re-tune · leave | **Leave** | Already eased (doors smoothstep, camera-controls damping); the new character smoothing removes the remaining jitter in follow mode | – |
| D13 (2026-12-16) | Branch | `stack/p12-…` per `stacked-prs.md` · session branch | **Session branch `claude/elegant-curie-gsdry2`** | The session may push only to that branch; commits are still one per task | – |
| D14 (2026-12-17) | Sheet and dialog backdrop | dim · dim + 2 px blur | **Dim only** | A blur over the live 3D canvas is recomputed every frame. Under software rendering (CI) frames behind the open first-run legend went from ~205 to ~380 ms and pushed the CI job past its 45-minute limit | – |
| D15 (2026-12-17) | Sky and outer ground cost | as first built · cheaper drawing | **Sky on the far plane, drawn after opaque objects; ground as a ring outside the plaza** | Same pixels, but only background pixels are shaded once; nothing under the plaza is drawn twice | – |

## 5. Measurements
Measured in this container with SwiftShader (frame rates are meaningless there). Motion: rendered positions of everyone on the lobby floor, sampled every animation frame for 12 s at 1×; "abrupt" = an acceleration above 20 m/s² (a dead start, stop or corner snap).

| What | Before | After |
|---|---|---|
| Character acceleration p50 / p90 / p99 (m/s², lobby, 12 s) | 0.08 / 7.42 / 22.41 | 0.14 / 4.98 / 9.50 |
| Share of frames with an abrupt jump | 1.1 % | 0 % |
| Noon sky sample (RGB) | flat background | 230 / 233 / 237 |
| Night sky sample (RGB, e2e rule: R < noon − 50, B > R) | – | 149 / 151 / 174 |
| Main chunk `index-*.js` (gzip) | 173.9 KB | 174.6 KB (+0.7 KB; the rest is CSS) |
| Draw calls overview / floor / follow (`crowded`, 30×, 80 people, `VITE_DEBUG=1` build) | 203 / 126 / 70 | 206 / 129 / 83 (sky dome and contact shadows; the follow view differs a little because the followed body is now smoothed) |
| Triangles overview / floor / follow | 454 k / 136 k / 94 k | 451 k / 135 k / 106 k |
| Shader programs (overview) | 32 | 35 (sky, contact shadows, horizon ground) |
| Frame time p50 under SwiftShader, overview at 30×, legend open / closed (2026-12-17) | 205 / 202 ms | 227 / 224 ms (it was 377 / 258 ms with the backdrop blur, see D14) |

Screenshots (left before, right after): `docs/screenshots/p12/before-after-overview-noon.png`, `before-after-overview-night.png`, `before-after-floor-night.png`; 2D: `phone-375.png` (tab bar pill, "Thêm" sheet with its close button).

## 6. Test checklist for the human
1. Office at 30×, follow someone: no stutter at the start and end of walks, slight lean while walking, the head turns into turns, steps match the speed. Repeat at 120×.
2. Watch someone sit down and stand up: the blend is smooth, no pop in height.
3. Each person has a soft shadow at their feet; no dark smudges left where people used to stand.
4. Move the sim clock to night: warm windows, readable interior, dark-blue sky; back to noon: light sky, no seam between the ground and the sky.
5. Navigate Văn phòng → Duyệt → Hoạt động → Cài đặt: each page rises in once; tab switches inside Quản trị do not replay it.
6. Approve an item in Duyệt: the card shows "Đã áp dụng" in place, then fades out.
7. On a phone (or 375 px): the tab bar pill follows the active tab; "Thêm" slides in from the edge and its close button works.
8. Cài đặt → Giảm chuyển động → Bật: page and list animations stop, lean and bank stop, people still walk. Back to "Theo hệ thống".
9. On the Mac Studio: `?perf=1` overview fps and draw calls are within `performance.md` §2.
