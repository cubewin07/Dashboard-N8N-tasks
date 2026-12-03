# P11: Polish, performance and handover

## 1. Goal and demo
Make the whole thing demo-ready and leave a clean base for the real AI work: smooth on the Mac Studio, complete on a phone, legacy screens gone, a guided tour for dad, proof that the simulator can be removed without touching the 3D code, and up-to-date docs.

**Demo after merge:** on the Mac Studio the boss presses **"Chế độ trình diễn"**. For five minutes the camera tours the building with Vietnamese captions: the whole building, one department at work, a document riding the elevator to the boss floor, the boss approving, the waiting seats filling during a rush, lunch nap, the games floor, a new hire arriving, a quick outfit change. Then dad picks up his phone, opens the same URL and approves an item from the queue in the 2D fallback.

## 2. Requirements
- **R1** Performance budgets in `performance.md` §2 are met on the reference scene (seed org + 10 temps, all floors, overview camera) and the numbers are recorded in the PR.
- **R2** Phone fallback is complete: Sơ đồ (org), Duyệt (queue with approve / request changes / reject), Hoạt động (activity), Tủ đồ (wardrobe), Cài đặt. Bottom tab bar, no horizontal scroll at 375×812, no three.js download unless the wardrobe preview or "Xem 3D" is opened.
- **R3** Phones can opt into 3D through "Xem 3D (thử nghiệm)" with a warning about battery and data; the choice is remembered per device and can be turned off.
- **R4** Legacy screens and their data layer are deleted (§3.2). `grep -r "lib/mock" src` returns nothing. Bundle size of the initial chunk does not grow versus P10.
- **R5** Simulator removal is proven: a CI job builds and runs the E2E smoke with the sim adapter aliased to a stub, and `docs/plan/removing-the-simulator.md` lists the exact steps.
- **R6** Guided demo mode exists (§3.4): start, pause, skip step, exit; runs unattended for ~5 minutes; restores the previous camera and sim state on exit.
- **R7** First-run legend/onboarding explains the visual language (working ring, desk status colours, paper piles, waiting seats, platform badges, elevator = work, stairs = break) and can be reopened from the help button.
- **R8** The canvas is wrapped in an error boundary; WebGL context loss shows a calm message and recovers on restore or with "Tải lại cảnh"; if WebGL is unavailable the app falls back to the 2D screens with an explanation.
- **R9** Every screen has loading, empty and error states with Vietnamese copy.
- **R10** Accessibility: the `web-design-guidelines` audit has no open high-severity item; the 3D page is operable by keyboard through the people list, floor picker and camera bar; `prefers-reduced-motion` disables camera fly-throughs and the tour's motion (cuts instead of moves).
- **R11** Vietnamese copy pass done by one agent across all features (consistent terms table, §3.6); `en` keys complete.
- **R12** Settings reworked: language, account (role, change password, sign out), display (3D quality, reduced motion override), Giới thiệu (version, contract version, asset credits from `credits.json`), simulator link (only when the sim is present).
- **R13** Branding: title, favicon, PWA-less meta tags, app name from i18n ("Shop HQ" placeholder until the boss names it).
- **R14** Docs are current: `README.md`, `AGENTS.md`, `00-overview.md` (status → built), `after-this-phase.md` (what was actually built, deviations), `docs/plan/demo-script.md`.
- **R15** Final whole-stack review (`stacked-prs.md` §6.2) is done and its findings are fixed or ticketed.

## 3. Specs
### 3.1 Performance pass (method)
1. Add `?perf=1` overlay (r3f-perf, dev and preview builds only) and `window.__office_debug.stats()` returning `{fps, frameMsP95, drawCalls, triangles, geometries, textures, programs, jsHeapMB}`.
2. Playwright perf spec (`e2e/perf.spec.ts`, runs on the Mac locally, not in CI): loads the reference scene, waits 20 s, samples 10 s, writes `perf-report.json`.
3. Fix in this order, measuring after each: instancing gaps (furniture not instanced), per-frame allocations (vectors in `useFrame`), animation LOD (off-focus floors update mixers at 10 Hz, hidden floors at 0), shadow cost (one directional light, shadow map only for the focused floor), text glyph count (names only for focused floor / followed person), React re-renders (why-did-you-render style check on store selectors), texture and geometry disposal on layout rebuild.
4. Bundle: `vite build --report`; 3D chunk lazy; wardrobe chunk separate; supabase-js dynamic; no legacy code.
5. Loading: building shell first (< 2 s on the Mac), furniture and people stream in; a progress bar in Vietnamese; assets cached with hashed filenames.

### 3.2 Legacy removal (T07)
Delete: `src/features/{overview,inbox,tasks,start,team}/`, `src/lib/mock/`, `src/lib/api.ts`, `src/lib/commands.ts` (old), `src/lib/payloads.ts`, `src/lib/database.types.ts` (old hand-written; the generated one lives in `adapters/supabase`), `src/hooks/queries.ts`, `src/hooks/useCommand.ts` (replaced by the office command hook from P03), `src/app/RealtimeProvider.tsx`, `src/app/startWork.tsx`, their i18n files, per-employee tint tokens (`--emp-*`) in `src/index.css`, `ownerTint` in `src/lib/status.ts`.
Keep: design tokens, `components/ui`, shared components still used, `src/lib/time.ts`.
**Library + Drive (decided):** keep `src/features/library`, `src/app/drive.tsx`, `src/lib/drive.ts` **frozen and unrouted** behind `VITE_FEATURE_LIBRARY=1`. Their read of mock artifacts is replaced by a tiny fixture `src/features/library/demoArtifacts.ts` so the code keeps compiling and typechecking without the mock store. It returns when real media exists (`after-this-phase.md` §5).
Routes after cleanup: `/login`, `/reset-password`, `/` (office or, on phones, org), `/org`, `/queue`, `/activity`, `/wardrobe`, `/admin`, `/settings`. Old hashes (`#/inbox`, `#/tasks`, `#/team`, `#/start`) redirect to `/queue`, `/activity`, `/org`, `/`.

### 3.3 Simulator-removal proof (T09)
- `vite.config.ts` gains an alias switch: `VITE_FEED=none` aliases `@/adapters/sim` to `src/adapters/_nosim/index.ts`, a 20-line `NullFeed` (empty snapshot from config, no events, `send` rejects with `no_feed`, no control panel).
- CI job `no-sim`: build with `VITE_FEED=none`, run the E2E smoke (building renders, people sit idle at desks, org list works, wardrobe works).
- A lint/test check asserts no file outside `src/office/feedRegistry.ts` and `src/adapters/sim/**` imports `adapters/sim`.
- `removing-the-simulator.md`: (1) implement `SupabaseFeed` per `after-this-phase.md` §7; (2) set `VITE_FEED=supabase`; (3) delete `src/adapters/sim/` and the registry line; (4) delete sim i18n keys and the settings link; (5) run the `no-sim` job as the regression test. States which files are touched: none under `src/scene/**`, `src/domain/**`, `src/features/**` except settings.

### 3.4 Guided demo mode ("Chế độ trình diễn")
- Lives in `src/features/office/tour/`. A tour is data: `tour.vi.json` = ordered steps `{ id, caption: Label, durationSec, camera: {mode, floorKey?, followRole?, shot?}, sim?: {scenario?, speed?}, waitFor?: eventType, highlight?: selector }`.
- The runner talks to the camera rig through its public API and to the simulator **only through the optional extension** `officeExtensions.tourControls` (run scenario, set speed, set seed). When the sim is absent, steps with `sim` are skipped, so the tour still works on real data later.
- Default tour (about 5 min): 1 building overview → 2 lobby and manager receiving a Telegram request → 3 task lands on a CS desk (follow the courier) → 4 working desk close-up with status and platform badge → 5 review pile at the reviewer desk → 6 elevator ride to the boss floor → 7 boss pile; caption invites the viewer to approve (auto-approves after 10 s) → 8 rush hour: waiting seats fill → 9 cross-department help (Marketing asks Design) → 10 lunch nap and games floor → 11 a temp hire arrives; cap drops one idle temp → 12 wardrobe teaser → 13 overview, closing caption.
- Uses a fixed sim seed so the tour is repeatable. Captions bottom-centre, large type, readable from across a room; progress dots; Space = pause, → = next, Esc = exit.

### 3.5 Resilience
- `CanvasErrorBoundary` + `webglcontextlost/restored` handlers; one automatic retry, then a manual button.
- Capability check at boot (WebGL2, `MAX_TEXTURE_SIZE`, device memory): chooses quality `high | medium | low | off`; the user can override in Settings.
- Feed errors (invalid event) are counted and shown in Settings → Giới thiệu → Chẩn đoán, never thrown to the UI.
- Tab hidden → sim keeps time but rendering pauses; on return people snap to their current planned positions (no 10-minute catch-up walk).

### 3.6 Copy terms (Vietnamese, used everywhere)
| Concept | Term |
|---|---|
| Office (3D) | Văn phòng |
| Org list | Sơ đồ |
| Approval queue | Duyệt / Chờ duyệt |
| Activity feed | Hoạt động |
| Wardrobe | Tủ đồ |
| Admin | Quản trị |
| Boss / Manager / Dept manager / Lead / Reviewer / Worker | Sếp / Quản lý / Trưởng phòng / Trưởng nhóm / Kiểm duyệt / Nhân viên |
| Temp staff | Nhân viên tạm |
| Help request | Nhờ hỗ trợ |
| Demo mode | Chế độ trình diễn |
| Simulator | Mô phỏng |

### 3.7 Screen × state checklist (T06, 2026-11-28)
Forced in `e2e/p11-states.spec.ts` (desktop and 375 px; screenshots `p11-state-<state>-<screen>.png` in the test output). Loading = a replay log that never answers; empty = `feed=none`; error = a replay log that does not exist.

| Screen | Loading | Empty | Error |
|---|---|---|---|
| Văn phòng (3D) | canvas skeleton + asset progress | building from config, nobody busy | load error + Thử lại above the scene; badge "Mất kết nối" |
| Văn phòng (phone) / Sơ đồ | list skeleton (no fake "Rảnh") | everyone idle | load error + Thử lại |
| Duyệt (both tabs) | list skeleton, no count chip | "Chưa có công việc…" | load error + Thử lại |
| Hoạt động | list skeleton | "Chưa có hoạt động…" | load error + Thử lại |
| Tủ đồ · Quản trị · Cài đặt | config is local: never blocked by the feed | – | – |
| LiveBadge | "Đang kết nối…" (grey) | "Trực tuyến" | "Mất kết nối" + offline banner |

### 3.8 Accessibility audit (T12, 2026-11-28)
`web-design-guidelines` (vercel-labs, fetched 2026-11-28) over the P11 screens: TourOverlay, OfficePage, View3dOptIn, AppLayout (phone tab bar), QueuePage, ActivityPage, OrgTabs, CreditsPage, LiveBadge, ListSkeleton; WCAG contrast computed from the tokens in `src/index.css`. Keyboard walk-through: Tab → skip link → main; 3D page through the floor picker, camera bar, people list (P05/P06 specs) and the tour controls.

| # | Finding | Severity | Status |
|---|---|---|---|
| A1 | Tour: focus lost when the start button unmounts on start, and again on exit | High | Fixed: focus to Tạm dừng, back to the start button (`e2e/p11-a11y.spec.ts`) |
| A2 | Tour: Space on a focused tour button toggled pause twice | High | Fixed: Space on a button/link is that control's click |
| A3 | Small status text below 4.5:1 (done 2.9, waiting 2.9–3.2, blocked 4.3) | High | Fixed: darker status tokens, now 5.1–6.5:1 |
| A4 | No skip link to the main content | Medium | Fixed: "Bỏ qua, đến nội dung chính" + focusable `<main>` |
| A5 | Loading regions used `aria-label` on a plain `div` (not announced) | Medium | Fixed: `role="status"` + sr-only text |
| A6 | Phone "Sơ đồ" tab had no `aria-current` on `/org` | Low | Fixed |
| A7 | No `touch-action: manipulation` / tap highlight choice | Low | Fixed in the base layer |
| A8 | Queue answer input without `name` / `autocomplete` | Low | Fixed |
| A9 | Credits page renders ~400 rows without virtualisation | Low | Accepted: rows sit in collapsed groups; one-off page |
| A10 | `outline-none` on `<main>` | Low | Accepted: programmatic focus target only (skip link), not interactive |
| A11 | Title Case for headings/buttons | – | Not applicable: Vietnamese sentence case per §3.6 |

## 4. Design choices
| # | Topic | Options | Choice | Reason | Revisit if |
|---|---|---|---|---|---|
| D1 | Legacy screens | keep as "Bản cũ" · delete | **Delete** | Two data models and two simulators confuse both users and agents; queue/activity/org cover them | Dad misses a specific old screen → rebuild it on the office store |
| D2 | Library + Drive | delete · keep routed on fixtures · keep frozen, unrouted | **Frozen, unrouted, flag-gated** | Needed again with real media; showing fake media now would mislead | Media arrives earlier than workers |
| D3 | Sim-removal proof | written procedure only · CI job with stub | **CI job + procedure** | A promise that is not tested rots; the job is cheap | – |
| D4 | Tour implementation | hard-coded sequence · data-driven steps | **Data-driven JSON** | Captions and order will be tuned after showing dad; no code change needed | – |
| D5 | Phone 3D | never · opt-in · auto by capability | **Opt-in with warning** | Requirement says fallback without 3D; modern phones can still show it on request | Phones handle it well → auto on capable devices |
| D6 | Perf test in CI | yes · local only | **Local on the Mac Studio** (CI uses software GL, numbers meaningless) | Real target hardware gives real numbers | A GPU runner becomes available |
| D7 | PWA / offline | add · skip | **Skip** | Not requested; service workers complicate Pages deploys | Dad wants a home-screen app |
| D8 | Settings rework timing (2026-11-28) | p11b with T08 · p11a | **p11a** | T07 removed the Drive / n8n / demo cards and T05 needed a home for 3D quality and Chẩn đoán; the page would have been half-empty in between. Branding and the credits-page check stay in T08 (p11b) | – |
| D9 | NullFeed connection (2026-11-28) | `offline` · `live` | **`live`** | Nothing is broken in a build without a simulator; `offline` would show a red badge for a working app. Commands are refused with `no_feed` instead | The NullFeed is used where a feed was expected |
| D10 | English dictionary (2026-11-28) | in the main chunk · loaded on demand | **On demand** | Saves about 28 KB gzip of the 250 KB initial budget; Vietnamese is the default and English loads in a moment when chosen (the stored choice loads at startup) | – |
| D11 | TanStack Query scope (2026-11-28) | app-wide provider · only where used | **Only where used (`QueryScope`)** | Only the credits page uses it; keeping it out of the shell keeps the initial chunk under budget | More screens fetch with it |
| D12 | Hidden-tab catch-up (2026-11-28) | replay walks · snap | **Snap when hidden > 2 feed-minutes** | Walking everyone to where they should be after a long absence looks like a stampede; short absences still walk | – |
| D13 | Feed diagnostics (2026-11-28) | console only · counted in the store | **Optional `OfficeFeed.onIssue` (contract v1.4, additive) + `src/office/diagnostics.ts`** | Invalid events must be visible to the boss without throwing; optional keeps sim and future feeds unchanged | – |
| D14 | Quality tiers (2026-11-28) | fixed · capability-based | **`high` / `medium` / `low` / `off` from WebGL2, `MAX_TEXTURE_SIZE`, `deviceMemory`, cores; user override in Settings** | Older laptops get no shadows and dpr 1 instead of stuttering; `off` (no WebGL2) can never be overridden into 3D | Real-device reports disagree |
| D15 | Context loss (2026-11-28) | reload page · rebuild canvas | **Wait 2.5 s for the browser, then rebuild the canvas once, then a "Tải lại cảnh" button**; disposed canvases are ignored | R3F forces a context loss when it disposes a canvas, which must not count as a failure | – |
| D16 | `?perf=1` overlay (2026-11-28) | r3f-perf · own panel | **Own panel** (`src/scene/debug/PerfOverlay.tsx`), any build | No new dependency for a debug view; it shows exactly `stats()`; read-only and cheap, so not limited to dev/preview | We need GPU timer queries |
| D17 | Perf run (2026-11-28) | replace `perf-check.mjs` · add the spec | **Both**: `e2e/perf.spec.ts` is the local Mac run (stats per preset + React commits per renderer); `perf-check.mjs` stays the scripted check | Baseline numbers (M4 Pro, not a Mac Studio) already meet every §2 budget; T02 fixed the per-frame debug object and a badge re-rendering on every commit | – |
| D18 | Phone tab bar (2026-11-28) | five fixed tabs · four + "Thêm" | **Sơ đồ · Duyệt · Hoạt động · Tủ đồ + Thêm (Cài đặt, Quản trị, sign-out)** | Five targets fit 375 px; settings and admin are rare on a phone. On a phone `/` is the 2D Sơ đồ, so the first tab is "Sơ đồ" until the boss opts into 3D ("Văn phòng") | – |
| D19 | One company per browser profile (2026-11-28) | per-tab sims · shared sim | **`LinkedSimFeed`: the tab holding a Web Lock runs the sim; other tabs follow over a BroadcastChannel and forward commands** | T04's acceptance (approve on the phone-sized window, the desktop pile drops) needs one company. Limits: a hidden leader tab is throttled by the browser so the shared sim runs slower; when the leader closes, a follower takes over from the last config (the company restarts from its seed) | Real feed replaces the sim |
| D20 | Phone 3D warning (2026-11-28) | exact size · rough size | **"vài MB"** (a few MB) | GLBs total about 7.7 MB and change with assets; a wrong exact number is worse than a rough one | – |
| D21 | Page titles (2026-11-28) | static · per page | **`useDocumentTitle` in `PageHeader`: "<page> · Shop HQ"** | Browser tabs and history read as the page; titles come from i18n | – |
| D22 | Credits source links (2026-11-28) | licence only · licence + source | **Both; our own files link to the generator script on GitHub** | Every credited file is traceable without opening the repo | – |
| D23 | Feed phase (2026-11-28) | per-screen checks · one hook | **`useFeedPhase()`: connecting / failed / ready** | Screens showed "nothing waiting" and everyone "Rảnh" before the first snapshot, and a failed feed left the badge green; one rule fixes all screens | – |
| D24 | Tour sim state (2026-11-28) | snapshot + rewind · restart | **`tourControls.begin` remembers speed, seed, auto-approve and restarts from the tour seed; `end` puts them back (the company restarts from its own seed)** | The sim cannot rewind; a fixed seed makes every showing the same. Without a sim, scenario steps are skipped and camera-only steps still play | The real feed needs a tour |
| D25 | Tour data file (2026-11-28) | `tour.vi.json` · one bilingual file | **`defaultTour.json` with `Label` captions** | Captions follow the language switch like all config data | – |
| D26 | Tour start (2026-11-28) | auto on first login · button | **Button "Chế độ trình diễn" on the 3D office** (answers §9 open question) | A tour that starts by itself would surprise; the legend already greets first-time users | – |
| D27 | First-run legend (2026-11-28) | once per browser · once per user | **Once per user id (`office.legendSeen.v1:<id>`); E2E builds only when a spec opts in** | Dad and a stylist may share the Mac; an auto-opening sheet would block every other E2E spec | – |
| D28 | Status colours (2026-11-28) | keep · darken | **Darken one step** (§3.8 A3) | Small status text failed AA everywhere; one token change fixes every screen | – |
| D29 | Copy terms guard (2026-11-28) | one-off grep · test | **`src/i18n/__tests__/terms.test.ts`** | Banned variants (hàng chờ, nhật ký except "Nhật ký thay đổi", giám đốc, người duyệt, thời vụ/tạm thời, giả lập, trợ giúp, demo) fail the build; English must cover every non-empty Vietnamese string and contain no Vietnamese letters (except the names "Tiếng Việt", "Tết"). Seed data (a person called "Giám đốc", role descriptions, the sim's "Ban Giám đốc" task titles) is company data the boss edits in Quản trị, not UI copy | A new term is needed → add it to §3.6 and the test together |
| D30 | Tour sim directions (2026-11-28, T15 review) | in the tour JSON · with the sim | **With the sim: `adapters/sim/content/tourDirections.json` by step id; the tour marks `simOnly` scenes** | The whole-stack review found `check:sim-removable` failing: scenario keys in `defaultTour.json` shipped sim vocabulary in a no-sim build. The tour stays data on both sides, and `tourControls.apply(stepId)` is the only link | A real feed wants scripted tour moments |
| D31 | Face-to-face visits (2026-12-03, realism pass) | asker talks to a static host · both take part | **Both take part**: the host swivels the chair (≤ 66°) toward a visitor within 2.6 m and they take turns talking (`talk` / `listen`); couriers, help visits and returned work all face the person they came for; sleepers and players are never interrupted (`director/social.ts`) | A one-sided conversation read as someone talking to a wall | – |
| D32 | Walking (2026-12-03) | constant speed · eased | **Eased start and stop (`walkAccel`), turn in place before a sharp turn, sit / stand glide time from the distance; stride rate from the measured ground speed** (no foot sliding); 30× walks at 1.25× instead of 1.6× | Constant-speed sliding figures were the most visible fake; at 30× the sim still delivers every paper (measured 578 delivered, 0 collapsed) | Couriers start missing deadlines at 30× |
| D33 | Seated clips (2026-12-03) | stand up to talk / react · seated versions | **`sit_talk`, `sit_listen`, `sit_pleased` (one-shot), `sit_frustrated`, plus `listen` standing**; review verdicts show at the worker's desk; typing, napping and the sofa were FK-checked so hands meet the desk and feet the floor | People popping out of their chairs to talk looked broken | – |
| D34 | Character shadows (2026-12-03) | cast into the cached sun map · contact blobs | **Instanced soft contact shadows** (one draw call), characters do not cast into the sun map | The sun map is cached and redrawn on demand; moving casters would force a redraw every frame | Shadow quality tier gains a dynamic option |
| D35 | Head look-at and props (2026-12-03) | none · per-person | **Heads turn (≤ 57°) toward the nearest person within 2.4 m in talk, listen, greet and wait poses; a seated reader holds the paper and a caller the phone** | Cheap (one bone, after the mixer) and it makes conversations read from the overview camera | – |
| D36 | Lunch (2026-12-03) | nap all hour · eat, then nap | **12:00–12:20 eat (`lunch_eat` at the desk, or `lunch_together` at the tea tables), then `lunch_nap` until 13:00**; new pose `eat` → clip `sit_eat` with `held_bowl_01` on the left hand (one extra draw call per eater); lunch weights 40 so lunch beats day options. P05-T11's check becomes ≥ 80 % eating at 12:05 and ≥ 80 % napping at 12:45 | Vietnamese offices eat first and nap after (ngủ trưa); a whole floor asleep at 12:01 was not believable | Dad wants a canteen floor |
| D37 | Sitting down and getting up (2026-12-03, realism pass 2) | glide standing, then pop to seated · step in, turn, lower | **Step in front of the seat, turn the back to it, lower into it over 0.55 s while the seated clip blends in; getting up rises on the spot for 0.55 s, then steps off**. Clips between seated and standing crossfade over the same 0.55 s | The body slid into chairs in the standing clip and dropped into the seat in a 0.2 s blend; it happened every few seconds somewhere. Deliveries over 3 sim hours unchanged (109, none collapsed) | – |
| D38 | Stairs (2026-12-03) | fade on the spot · walk through the fade | **Walk 0.45 m into the stairwell while fading out; appear a step inside it on the new floor and walk out** | With the stride tied to ground speed, the old fade showed people walking on the spot | People should be seen on the flights |
| D39 | Walking pace (2026-12-03) | one speed · personal | **Cruise speed × (1 ± 0.09), stable per person** (`gaitOf`) | A crowd at one speed moves in lockstep | – |
| D40 | Waiting on a bench (2026-12-03) | sit still · phone | **Two in three check their phone (`sit_phone`); a courier holding a paper just sits** | People waiting look at their phones | – |
| D41 | Idle at the desk (2026-12-03) | always the phone · variety | **New options `desk_lean_back` (hands behind the head) and `desk_stretch` (one-shot)** next to `stay_at_desk`; the night-shift check accepts any at-desk option | The phone filled 21 % of all person-time | – |
| D42 | Held prop orientation (2026-12-03) | follow the hand bone · body frame | **Grip position from the hand, rotation per kind in the body frame**: cups and the bowl upright, screens and pages tilted toward the eyes, carried papers at the side (`HELD_PROP_ORIENT`) | Measured in three.js: the cup was 84-103° off vertical while drinking and the phone screen faced away. The hand bones' axes differ per clip, so one fixed offset could not fix all | A clip needs the prop to tilt with the hand (pouring, sipping) |

## 5. Tasks
- [x] **P11-T01** Perf tooling: `?perf=1`, `__office_debug.stats()`, `e2e/perf.spec.ts`, baseline report. *Files:* `src/scene/debug/*`, `e2e/perf.spec.ts`, `performance.md` (baseline table). *Acceptance:* baseline numbers committed to `performance.md` §4 before any fix.
- [x] **P11-T02** Perf fixes per §3.1.3 until R1 holds. *Files:* `src/scene/**`. *Acceptance:* report meets every budget; before/after table in the PR; no visual regression in the screenshot specs.
- [x] **P11-T03** ∥ Bundle and loading: chunking, dynamic imports, progressive scene load, progress UI. *Acceptance:* initial JS (gz) and 3D chunk sizes within `performance.md` §2; phone route loads no `three` chunk (network assertion in E2E).
- [x] **P11-T04** ∥ Phone fallback completion + bottom tab bar + "Xem 3D" opt-in. *Files:* `src/app/AppLayout.tsx`, `src/app/deviceGate.ts`, `src/features/{org,queue,activity,settings}/*`. *Acceptance:* R2, R3; Playwright 375×812 screenshots of all five tabs; approve from the phone queue changes the pile count in a desktop session of the same browser profile.
- [x] **P11-T05** ∥ Resilience: error boundary, context loss, capability check, hidden-tab handling, diagnostics. *Acceptance:* R8; test forces `WEBGL_lose_context` and asserts recovery; diagnostics list shows a deliberately malformed replay event as skipped.
- [x] **P11-T06** ∥ Loading / empty / error states on every screen. *Acceptance:* R9; a checklist table (screen × state) in the PR with screenshots.
- [x] **P11-T07** Legacy removal per §3.2 + redirects + token cleanup. *Acceptance:* R4; typecheck, lint, tests, E2E green; `git grep -n "lib/mock\|hooks/queries\|RealtimeProvider"` empty; old hash URLs redirect.
- [x] **P11-T08** (settings part done in p11a; branding + credits page check in p11b) Settings rework + credits page + branding. *Files:* `src/features/settings/*`, `index.html`, `public/favicon.svg`. *Acceptance:* R12, R13; credits page lists every row of `credits.json` with licence and link.
- [x] **P11-T09** Simulator-removal proof per §3.3. *Files:* `src/adapters/_nosim/index.ts`, `vite.config.ts`, `.github/workflows/ci.yml`, `docs/plan/removing-the-simulator.md`. *Acceptance:* R5; `no-sim` job green; import-boundary test passes.
- [x] **P11-T10** Tour runner + default tour + `tourControls` extension. *Files:* `src/features/office/tour/*`, `src/office/extensions.ts`, `src/adapters/sim/ui/tourControls.ts`, i18n. *Acceptance:* R6; unit test for the step runner with fake timers; full run completes unattended twice with the same seed; reduced motion uses cuts.
- [x] **P11-T11** ∥ Legend / onboarding. *Files:* `src/features/office/Legend.tsx`. *Acceptance:* R7; shown once per user (localStorage flag), reopenable; each legend row matches the actual 3D visuals (reviewer checks against `phase-05` §3).
- [x] **P11-T12** Accessibility audit and fixes. *Steps:* run the `web-design-guidelines` skill on all features; keyboard walk-through script; contrast check on overlays over the 3D scene. *Acceptance:* R10; findings table with status in the PR.
- [x] **P11-T13** Vietnamese copy pass + `en` completion. *Acceptance:* R11; terms table respected (`grep` for banned variants listed in the task); a native-reader check by the human is on the test checklist.
- [x] **P11-T14** Docs: `demo-script.md` (what to say and click, 10 minutes, including recovery tips), README, AGENTS.md refresh, overview status, `after-this-phase.md` update. *Acceptance:* R14; links resolve; `AGENTS.md` repo layout matches `tree -L 2 src`.
- [x] **P11-T15** Final whole-stack review + release checklist + human test checklist. *Steps:* `git diff main...stack/p11-polish` review per `stacked-prs.md` §6.2; contract/version consistency; duplicated helpers; boundary rules; licence ledger; size budgets. *Acceptance:* R15; review comment posted on the PR; checklist file `docs/plan/release-checklist.md` ticked.

### Human test checklist (goes into the PR and `release-checklist.md`)
1. Mac Studio, Chrome and Safari: open the live URL, log in as boss, run Chế độ trình diễn to the end.
2. Orbit, zoom, free mode, focus each floor, follow three different people from the list.
3. Type a request to the Manager; watch it become a task and travel.
4. Approve, request changes and reject one item each from the boss queue.
5. Quản trị: add a department, hire two people, lower the temp cap, test a rule.
6. Phone: log in as stylist → only Tủ đồ; change a look → it changes on the Mac.
7. Phone as boss: all five tabs; approve one item; try "Xem 3D".
8. Turn Wi-Fi off and on: badge goes reconnecting → live, nothing breaks.
9. Read every screen once for odd Vietnamese.

## 6. Dependencies
- **Needs:** everything before it; in particular `performance.md`, P05 visual language, P08b wardrobe, P09 runbook, P10 admin.
- **Later work relies on:** the `NullFeed`/alias and removal doc (feed swap), the tour data format (re-usable on real data), diagnostics (first tool when real events arrive), the cleaned routes and store (no legacy data model left to confuse the worker integration).

## 7. Branch and PR
- Branch `stack/p11-polish` from `stack/p10-boss-controls`. PR base `stack/p10-boss-controls`. Title: `[P11] Polish, performance, phone fallback, legacy removal, demo mode`.
- If large, split: `stack/p11a-cleanup-perf` (T01–T03, T05, T07, T09) and `stack/p11b-demo-polish` (the rest).
- Description template:
```md
<stack map>
## What
Perf pass, complete phone fallback, legacy screens removed, simulator-removal proof, guided demo mode, a11y + copy pass, docs.
## Numbers (Mac Studio, reference scene)
| metric | budget | before | after |
## Deleted
<list of legacy paths, net line count>
## Evidence
- no-sim CI job: …
- a11y findings table: …
- 375px screenshots: …
## Human test checklist
<the 9 steps>
```

## 8. Review checklist
- [ ] Budgets met with numbers from the target machine, not from CI.
- [ ] No legacy import remains; no dead i18n keys for deleted screens; old URLs redirect.
- [ ] `no-sim` build works and no file under `src/scene`, `src/domain`, `src/features` (except settings) imports the simulator.
- [ ] The tour uses only public camera API + optional `tourControls`; exits cleanly; works with reduced motion.
- [ ] Context loss and no-WebGL paths verified.
- [ ] Phone never downloads the 3D chunk unless asked.
- [ ] Credits page complete; licence check and size budget scripts green.
- [ ] Docs match the code (layout, commands, contract version).
- [ ] Whole-stack review findings all resolved or explicitly deferred in `after-this-phase.md`.

## 9. Risks and open questions
- **Perf fixes can ripple** into P04–P07 code. Keep each fix a separate commit with its measurement so regressions are bisectable.
- **Deleting legacy screens is irreversible in spirit** (git keeps them). If dad liked the old Inbox, the new queue must be at least as clear; compare side by side before T07.
- **Safari WebGL differences** (context limits, colour space). Test Safari early in T02.
- **Tour timing depends on the sim.** Steps use `waitFor` events with timeouts so a slow scenario cannot hang the tour.
- **App name and logo** are still placeholders (question for the boss).
- Open: should the tour auto-start on first login for role boss? Assumed no; a visible button on the office page instead.
