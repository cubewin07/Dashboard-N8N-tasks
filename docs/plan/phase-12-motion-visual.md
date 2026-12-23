# P12: Motion and visual polish

Status: **built (2026-12-16; character passes T05–T09 and T10–T12 2026-12-17)**, one branch (`claude/elegant-curie-gsdry2`, see D13).

## 1. Goal and demo
Make the building and the app feel alive and calm: people walk like people (ease in, ease out, lean into the walk, look where they turn, feet that do not slide), the building sits in a sky instead of on a flat colour, people stand on the floor instead of floating, nights look like nights, and the 2D screens move with one consistent, quiet motion language.

**Demo after merge:** open the office at 30×. Follow one person: they speed up and slow down smoothly, lean a little forward while walking, bank into turns, glance toward where they are turning, and their steps match their speed. Each person has a soft shadow at their feet. Run the clock to evening: the sky darkens, windows glow warm, the lobby is still readable. Switch to the queue: the page rises in, cards arrive one after another; approve one: it shows "Đã áp dụng" where it is, then fades out. On a phone, open "Thêm": the sheet slides in from the edge and the close button is reachable. Turn on "Giảm chuyển động" in Cài đặt: page and list animations stop, lean and bank stop, people still walk. Up close (T05–T09): people look rounded with a soft rim of light, stand with their weight on one leg and shift it now and then, breathe, glance at whoever walks past, move their mouths while talking, grin when they celebrate; pausing the office freezes them mid-pose.

## 2. Requirements
- **R1** Character motion is smooth at every sim speed (1×, 30×, 120×) with no visible jumps between director ticks, and no change to the director, the domain or the golden event logs.
- **R2** Walk animation speed follows the measured ground speed (no foot sliding); clip changes blend with durations that suit the pair of clips; crowds do not animate in lockstep.
- **R3** Characters lean and bank with their motion and turn their head into turns; all of it is off with reduced motion.
- **R4** People are grounded (a contact shadow under each), without the "ghost" shadows that moving casters leave in the cached shadow map.
- **R5** A sky gradient and a ground that fades into the horizon; tone mapping that keeps palette hues; nights with lit windows and a readable interior. The existing lighting e2e rules still hold.
- **R6** 2D app: one set of motion tokens; page, list, sheet, dialog, popover, control and badge motion; nothing new in the main bundle beyond CSS; `prefers-reduced-motion` and the in-app "Giảm chuyển động" both respected.
- **R8** (2026-12-17, "the character is nowhere near that polish") Characters read as finished up close: no faceted cloth and limbs, no locked-knee stance, faces that move, people who react to each other; no asset breaks (wardrobe fits, hide ranges, face patches) and reduced motion still calms them.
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

### T05 Character shading (`src/scene/characters/smoothNormals.ts`, `assemble.ts`)
- Garments, hair and shoes come from Blender with split (flat) normals. Each loaded part now gets crease-aware smooth normals once (50°: limbs and cloth read round, soles, cuffs and collars keep their edge), before the per-person shape bake. No asset rebuild.
- The character shader adds a faint rim (`CHARACTER_RIM` 0.28, cubic falloff) in the surface's own colour, so people lift off floors and walls without outlines or a pass.
- Dev pose page: `#/dev/people?full=1` draws the real characters; `&focus=<pose>` (`&side=1`) frames one close up; a focused walker circles at 1.2 m/s.

### T06 Clips (`art/blender/lib/anim.py`, `art/blender/gen_anims.py`, `public/assets/anim/library.*`)
- `plant_feet`: analytic two-bone leg IK after the FK pose. Ankles stay planted (`stance` 0.10 m, toes out 7°), knees bend forward over the toes and never lock (`soft_knees` 6 mm). On every standing clip.
- `idle` is 6 s: weight on one leg (`_weight(side)`: hips over the standing leg, shoulders tilted back, head level), a slow shift to the other, arms trailing the hips, head glances, breathing chest and shoulders (`_breath`). Softer standing arms everywhere; breathing on talk and elevator clips; `elevator_wait` and `drink` shift weight.
- Keys at 30 fps (was 15). Library 165 → 230 KB (anim-check budget 1.2 MB).
- Built with the `bpy` module (Blender 5.3.1) through the unchanged `art:build` + `anim-check --optimize` pipeline; an unchanged rebuild reproduced the committed bodies geometry-for-geometry.

### T07 People react (`src/scene/characters/motion.ts`, `CharacterVisual.tsx`)
- Gaze: standing and seated people look at whoever passes or stands close in front (3.2 m, same floor, never behind), for 2–5 s, then look away for 1.5–4.5 s; a passer-by can cut a look-away short. Neck turn capped at 40°, eased, scaled by pose (typists glance, sleepers and walkers do not), off under reduced motion.
- Standing and seated loops play ±8 % faster or slower per person (`loopRate`), so a room drifts apart instead of repeating.
- Fix: `CharacterPeople` ignored `animDt`, so paused people kept breathing and blinking. Animation now runs on `animDt`; a clip or body that appears while paused is posed once.

### T08 Head (`art/blender/lib/bodyshape.py`)
- The three lowest head rings narrow toward the chin: a soft egg instead of a box. Same rings and vertex/triangle order (wardrobe hide ranges rely on it), all inside the old outline, so hair and hats still fit; the face patches are ray-cast onto the skin and follow.

### T09 Mouths (`art/blender/gen_face_atlas.py`, `face-atlas.json`, `faceAnim.ts`)
- Atlas row 6 (free until now): `mouth_talk_a` (small o), `mouth_talk_b` (open), `mouth_frown`. Existing cells are pixel-identical; none of the new ones is a wardrobe choice.
- A seeded mouth state machine flaps through syllables with breaths while talking or on the phone, holds notes at karaoke, grins on `celebrate`, frowns on `frustrated`. Listeners keep their mouth; gaze turns them to the speaker.

### T10 Surface shading (`assemble.ts`)
- Every vertex carries a surface kind (`aSurf`, a flat varying): hair and beards by slot; shoes, glasses, watches and earrings as gloss; skin wherever the vertex samples the person's skin cells (body, hands, any garment with skin showing); everything else cloth. Still one material, one program, one draw call.
- Hair: roughness 0.5 plus a soft highlight ring where it turns up toward the viewer, in the hair's own hue. Gloss: roughness 0.42. Skin: roughness 0.7, a warmer rim, and warm reddish light in shade instead of grey.
- Diffuse darkens toward the soles (to 72 %, gone by the hips, from bind-pose height): people sit on the floor and the eye goes to faces.
- Crease angle 50 → 66°: six-sided limbs and pant legs read round; 90° edges (soles, cuffs, box shapes) stay crisp.

### T11 Fidgets (`gen_anims.py`, `motion.ts`, `CharacterVisual.tsx`)
- Four one-shot clips: `fidget_stretch`, `fidget_watch`, `fidget_scratch` (standing), `fidget_sit_stretch` (P13: replaced by the realism passes' `sit_stretch`). Arm poses were placed by probing hand positions in Blender (wrist in front of the chest for the watch, hand at the temple for the scratch, hands overhead for the stretches).
- A renderer-side scheduler, like the glances: a person who keeps `idle` / `elevator_wait` or `sit_idle` / `sit_type` for 15–40 s (seated 1.5× longer) does one, picked per person; a pose change cancels it, pause freezes it, reduced motion turns it off. Never while something shows in the hands; a laptop put down on the desk stays down during it.
- Library 230 → 286 KB.

### T12 Brows (`faceAnim.ts`)
- Brows shift inside their atlas cell (a `v` offset on the brow patch only, −8…+12 atlas px ≈ −3…+4.5 mm): speakers lift them on emphasis, singers on long notes, celebrations hold them up, frustration pulls them down. Same mode as the mouth, seeded, eased, written in 2 px steps.

### T13 Hair and cloth without panels (`smoothNormals.ts`, `assemble.ts`, `tessellate.ts`)
- Hair and clothes are painted one shade per face (`COLOR_0` alpha), which read as flat panels however soft the normals were. The shade is blended across soft edges like the normals. Hair's highlight cell becomes a blended weight, coloured per hair colour.
- Rigid hair gets one level of curved (PN-triangle) subdivision: a round outline instead of 14 corners. The bulge is at most 4 mm; hard edges split straight. Hair worn under a hat is left alone, so hats fit as before.

### T14 Turning on the spot (`locomotion.ts`, `motion.ts`, `CharacterVisual.tsx`)
- Standing turns ease over 0.17 s instead of 0.1 s (half a turn takes about 0.6 s), and the walk cycle is blended in, in place, by turn rate: short steps instead of a turntable. Standing poses with empty hands only.

### T15 Sitting down and getting up (`motion.ts`, `CharacterVisual.tsx`)
- The trunk bends forward (22° halfway). Fix: the shoes went through the floor halfway, because blended knees do not match the blended hip height; the feet are measured and the body is carried by what they are short.

### T16 Round bodies up close (`tessellate.ts`, `assemble.ts`, `CharacterVisual.tsx`)
- Within 14 m of the camera, followed or selected: a copy of the body with four triangles for one, rounded like the hair. Freed past 18 m; 12 people at most (2 more if followed or selected); one build every 3 frames. The painted face and the head behind it stay flat.

### T17 No skin through clothes (`tuckSkin.ts`)
- Skin under cloth goes in 9 mm when a person is put together, bare skin right beside it half that. It showed at the armpit when an arm went up, and at skirt hems (a hairline at the armpit and a small nick at a skirt hem can remain).

### T18 Collars and necklines (`items_skinned/tops.py`, `tuckSkin.ts`)
- The fit pushes each vertex clear of the body on its own, which moved the neck edge up through the collar standing on it: polo and shirt collars looked torn, rolled necklines had spikes. The neck edge is now evened out and the collar set again after the fit, 5 mm clear of the shirt. Eight tops rebuilt (`top_tshirt_v`, `_graphic`, `polo`, `shirt_short`, `blouse`, `sweater`, `vest_knit`, `tank`); triangle counts and `hideRegions` unchanged.
- Under a jacket, a top's collar and neck edge are tucked below the jacket. A turtleneck stays in sight.

### T19 Hair shapes (`tessellate.ts`, `assemble.ts`, `items_rigid/starters.py`, `items_rigid/hair.py`)
- Hair may bulge up to 9 mm when it is rounded (cloth stays at 4 mm), and close-up bodies round it a second time: no pointed crowns. Under a hat it stays exactly as it was cut.
- The bob was a wide triangle; it now follows the head and turns in at the ends. The fringes of `hair_bob_bangs_01` and `hair_long_wavy_01` start under the crown instead of cutting jagged edges into it. Their `_hatcut` versions are rebuilt too.

### T20 Every neckline (`art/blender/lib/collar.py`, `garments.py`, `fullbody_outer.py`, `tops.py`, `tuckSkin.ts`)
- The T18 collar fix covered eight tops. It moved to `lib/collar.py` and now serves every top, one-piece and jacket. Folded collars clear the cloth over their whole surface, then sink onto the shoulder at the back and sides.
- Necklines have an inside (32 triangles): before, one looked through the collar at the far shoulder or the wall behind. Not on stand and ribbed collars (ao dai, cardigan, bomber), where it would press into large bodies.
- A garment with `highNeck` in its meta (the turtleneck) stays in sight above a jacket; every other top and one-piece is tucked under the jacket's shoulder, not only under its collar. The layering test (`catalog:layering`) skips that tucked band for the same reason.
- 17 garments rebuilt. Fit limits are unchanged, except that the male suit now allows Heavy up to 0.7 (was 0.65). Four items no longer hide the chest skin (jumpsuit male; polo, short-sleeved shirt and knit vest female); T17 keeps it under the cloth.
- To do on the Mac (the container's Blender cannot read the compressed models): refresh the 36 thumbnails with `npm run thumbs:render -- --only bottom_skirt_midi_01,bottom_skirt_pleated_01,fullbody_dress_office_01,fullbody_dress_simple_01,fullbody_jumpsuit_01,fullbody_suit_set_01,glasses_cat_eye_01,glasses_square_01,glasses_sunglasses_01,hair_bob_01,hair_bob_bangs_01,hair_bun_01,hair_buzz_01,hair_curly_01,hair_long_01,hair_long_wavy_01,hair_ponytail_01,hair_ponytail_high_01,hair_short_01,hair_short_02,hair_side_part_01,hair_twin_buns_01,hair_undercut_01,outer_blazer_01,outer_raincoat_01,top_blouse_01,top_hoodie_01,top_polo_01,top_shirt_office_01,top_shirt_short_01,top_sweater_01,top_tank_01,top_tshirt_crew_01,top_tshirt_graphic_01,top_tshirt_v_01,top_vest_knit_01`, then `npm run assets:manifest && npm run assets:credits`.
- Not done: a small nick in the office dress's collar, and a thin line of shirt that can show behind the blazer's collar.

### T21 Smooth on every body shape (`smoothNormals.ts`, `assemble.ts`)
Body sliders move the vertices, and the smoothed normals were then nudged by the model's own per-face deltas, which brought hard bands back across chests and hips. `reshapedNormals` now averages the normals again on the shape each person really has.

### T22 Long skirts (`items_skinned/bottoms.py`)
Below the knee the midi and pleated skirts follow the shins on both sides and in the middle, so the hem hangs level when standing and drapes when seated.

### T23 Fingers (`assemble.ts`)
The hand is still one mitten-shaped mesh. The shared shader draws three gaps between the fingers and small notches at the tips, on skin only and only from the wrist out.

### T24 Hair the right way out (`lib/rigid_common.py`, `scripts/lib/assets.mjs`, `scripts/assets-check.mjs`)
Ten of the 14 hairstyles and the left arm of three pairs of glasses were built inside out: the app drew the lining, so short hair looked like a dark helmet. `recalc_outward` checks the signed volume of every closed piece and flips the wrong ones. `assets:check` now fails on any closed surface that faces inwards.

### T25 Haircuts instead of helmets (`lib/rigid_common.py`, `items_rigid/hair.py`, `starters.py`, `tessellate.ts`, `smoothNormals.ts`)
- **Hairline:** one curve for ten styles: forehead, sideburn, over the ear, down behind it, a nape that is lowest in the middle and thins out into the neck.
- **Folds:** two rings of the cap crossed at the temples and folded the hair over itself all the way round (`_unfold_rings`).
- **Crowns:** a ring near the top, and the tips sit on the skull. In the bob and the long styles the lining used to come out through the top as a dark point.
- **Rounding:** the lining no longer bulges with the outside (`convexOnly`). Hair with 700 triangles or more is not rounded again from afar.
- **Highlight:** it fades over 4.5 cm by distance (`spreadOverSurface`), so it does not depend on how fine the mesh is.
- **Under hats:** hair close to the head goes on up inside the hat, so no skin shows under the rim; a bun or swept top above the line goes completely instead of leaving a shard.

The `thumbs:render` command under T20 includes the models changed here.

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
| D16 (2026-12-17) | Flat vs smooth people | keep flat (style guide) · rebuild assets smooth · smooth at load | **Smooth at load, crease 50°, characters only** | `assets.md` asks for flat shading, which suits furniture and walls; on people seen up close it read as unfinished. Smoothing at load needs no re-export of ~95 wardrobe items and keeps hard edges where they matter; the building stays flat | The style guide is revised for characters |
| D17 (2026-12-17) | Weight shift without sliding feet | hand-tune leg angles per key · Blender IK constraints · analytic IK in the generator | **Analytic two-bone IK in `lib/anim.py`** | Deterministic, no constraint baking, and the clip author only poses hips and spine | Clips need foot steps (pivots, shuffles) |
| D18 (2026-12-17) | Idle length | 3 s rule · 6 s | **6 s for `idle` only** | A full left→right→left weight shift at a natural pace does not fit in 3 s; loops elsewhere stay 1–3 s | – |
| D19 (2026-12-17) | Gaze | none · look at camera · look at people nearby | **People nearby, in attention phases** | Reads as a living office (listeners look at speakers, people notice passers-by) without anyone staring at the viewer; cheap (scan only at phase changes) | A director-level "attention" signal exists |
| D20 (2026-12-17) | Talking mouths | none · lip-sync · random syllables | **Seeded random syllables with breaths** | There is no audio; a varied open/close rhythm reads as speech at office distance | Voice is added |
| D21 (2026-12-17) | Head reshape vs topology | new head mesh · move existing vertices | **Move vertices only** | Wardrobe hide ranges and fits index the body's vertices and triangles; a new topology would mean re-validating every item | A body v2 is planned |
| D22 (2026-12-17) | Different materials for skin, hair, cloth | split into several materials · per-vertex kind in one material | **Per-vertex `aSurf` in the shared material** | Several materials would multiply draw calls by up to four per person; a flat varying costs one float per vertex and keeps one program | – |
| D23 (2026-12-17) | Who decides fidgets | director (a new pose) · renderer | **Renderer, like the glances** | Pure liveliness with no meaning for the office; the director, contract and golden logs stay unchanged and the real feed gets them too | A fidget needs to mean something (tired, bored) |
| D24 (2026-12-17) | Brow motion | new atlas cells · shift inside the cell | **Shift inside the cell** | The brow drawings leave 20+ px of margin, so an offset moves them with no new cells (the atlas has 13 free) and works for every brow style | – |
| D25 (2026-12-22) | Round outlines | denser models from Blender · subdivide in the browser | **Subdivide in the browser** | ~95 wardrobe items index the body's triangles (hide ranges, fits); subdividing after assembly touches none of them and adds no download | A body v2 is planned |
| D26 (2026-12-22) | Who gets a round body | everyone · near the camera only | **Near, followed or selected** | Everyone would add about 1 M triangles to the overview (budget 1.5 M) and a few MB per person; far away the difference is under a pixel | – |
| D27 (2026-12-22) | Turn, sit and get-up motion | new clips and director poses · renderer layers | **Renderer layers** | Works between any two clips; the director and golden logs stay unchanged | – |
| D28 (2026-12-23) | See-through necklines | double-sided cloth · an inner band | **Inner band** | Double-sided drawing affects the whole shared material (skin, hair, face too); the band is 32 triangles on the garments that need it | – |
| D29 (2026-12-23) | Which tops stay above a jacket | measure the neck height · a flag in the garment's meta | **Flag `highNeck`** | The generator knows what it built; a height threshold would be a guess for every new item | – |
| D30 (2026-12-23) | Fingers | a new hand mesh with finger bones · drawn in the shader | **Shader** | New hands mean a new rig, new clips and new fits for watches and props; at office distance the gaps are what makes it read as a hand | – |
| D31 (2026-12-23) | How to stop inside-out models | fix the ten files · fix the generator and check every asset | **Generator and check** | Blender guesses the outside and can guess wrong for any future shell with a lining | – |
| D32 (2026-12-23) | Finer hair models | round everyone's hair at load · model it finer and skip that step | **Model it finer** | Curved hairlines need the columns anyway; the overview ends up with fewer triangles than before | – |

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

| P12-T13…T17, 80 people, overview / floor / follow (2026-12-22): triangles | 457 k / 161 k / 145 k | 537 k / 191 k / 173 k |
| P12-T19/T20, same scene (2026-12-23): triangles | 537 k / 191 k / 173 k | 549 k / 187 k / 207 k (draw calls 243 / 128 / 88) |
| P12-T21…T25, same scene (2026-12-23): triangles | 549 k / 187 k / 207 k | 533 k / 184 k / 214 k (draw calls 249 / 133 / 88) |
| Same: draw calls (they vary by about ±15 with who is in view) | 257 / 138 / 92 | 252 / 137 / 71 |
| Building one round body (5 000 triangles, Node in this container) | – | 20–25 ms, one every 3 frames |
| Character assembly (once per asset, crease smoothing) | – | ~0.4 ms per 3 000-vertex part, cached for everyone who wears it |
| Animation library (`library.glb`) | 165 KB | 286 KB (30 fps keys, 6 s idle, 4 fidgets) |

Screenshots (left before, right after): `docs/screenshots/p12/characters-before-after.png` (top before, bottom after: shading, stance, head); `characters-polish-2.png` (surface shading before/after, then three fidgets); `characters-polish-3.png` (T13–T18, top before, bottom after: standing, talking, polo collar); `characters-polish-4.png` (T19–T20, top before, bottom after: three hairstyles, three necklines); `characters-polish-5.png` (T21–T25: haircuts, first row before, second after; whole people, left before, right after); `docs/screenshots/p12/before-after-overview-noon.png`, `before-after-overview-night.png`, `before-after-floor-night.png`; 2D: `phone-375.png` (tab bar pill, "Thêm" sheet with its close button).

## 6. Test checklist for the human
1. Office at 30×, follow someone: no stutter at the start and end of walks, slight lean while walking, the head turns into turns, steps match the speed. Repeat at 120×.
2. Watch someone sit down and stand up: the blend is smooth, no pop in height.
3. Each person has a soft shadow at their feet; no dark smudges left where people used to stand.
4. Move the sim clock to night: warm windows, readable interior, dark-blue sky; back to noon: light sky, no seam between the ground and the sky.
5. Navigate Văn phòng → Duyệt → Hoạt động → Cài đặt: each page rises in once; tab switches inside Quản trị do not replay it.
6. Approve an item in Duyệt: the card shows "Đã áp dụng" in place, then fades out.
7. On a phone (or 375 px): the tab bar pill follows the active tab; "Thêm" slides in from the edge and its close button works.
8. Cài đặt → Giảm chuyển động → Bật: page and list animations stop, lean and bank stop, people still walk. Back to "Theo hệ thống".
9. Follow someone standing in the lobby (or open `#/dev/people?full=1&focus=stand` in a debug build): clothes and limbs look rounded, the weight sits on one leg and shifts every few seconds, knees are soft, the chest breathes.
10. Watch two people talking: the speaker's mouth moves in bursts with pauses; the listener looks at them. Walk a third person past a group: heads turn to follow, then look away.
11. Pause the office: everyone freezes mid-pose (no breathing, blinking or mouth movement); resume.
12. Turn on "Giảm chuyển động": no glances, no mouth movement, poses still play.
13. Wardrobe: pick anyone; hair, hats and glasses sit as before on the softer head. Hair shows a soft sheen, shoes a little shine; skin stays warm in shade.
14. Watch someone waiting or typing for a minute: now and then they stretch, check their watch or scratch their head, then go back. Nobody holding a cup, paper or phone does it.
15. Watch a speaker's face up close: the brows lift on some syllables; someone celebrating keeps them up, someone stuck frowns.
16. On the Mac Studio: `?perf=1` overview fps and draw calls are within `performance.md` §2.
17. Follow someone, or open the wardrobe: shoulders, sleeves, head and hair have round outlines; hats, glasses and watches sit as before; at most a hairline of skin shows at the armpits when someone gestures.
18. Watch someone arrive and turn to face a desk or a person: their feet take small steps.
19. Watch someone sit down and get up: they lean forward, and their shoes stay on the floor.
20. Wardrobe → Khuôn mặt: polo and short-sleeved shirt have a clean collar; put a blazer over one: no shirt shows through its shoulders.
21. Wardrobe → Khuôn mặt: try every hairstyle, then a hat on the bob: crowns are round, nothing pokes through the hat.
22. Go through the tops, dresses and jackets: no torn collars, and you do not see through a neckline to the wall behind.
23. Wardrobe → Khuôn mặt: go through the short haircuts from the side and the back: a curved line around the ear, a rounded nape, no dark band or point on top. Then a cap and a nón lá on the bun: nothing sticks out, no skin under the rim.
24. Wardrobe, whole body: no hard dark band across the chest or hips, the long skirts end level, the hands show fingers.
