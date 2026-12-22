# P13: Physical movement and work flow

Status: **built (2026-12-22)**, branch `polish/motion-unified`. It contains the realism passes (`polish/office-realism`, `polish/office-realism-2`) and P12 (`claude/elegant-curie-gsdry2`), merged.

## 1. Goal and demo
Make bodies and things behave as if they take up space, and make it visible how a request travels through the company.

**Demo:** open the office at 30× and look at a department floor. Two people who meet in the aisle each step to their right. Someone gets up: the chair rolls back and turns a little. A courier reaches a reviewer: the paper falls onto the pile. Above the building, "Dòng việc" counts the work at each stage; press "Đang kiểm duyệt", pick a task, and the camera goes to whoever has it.

## 2. What was built
### T01 Stepping around people (`src/scene/director/avoidance.ts`, `director.ts`)
- Walkers predict about a second ahead. If two paths would pass closer than 0.55 m, they step aside early, by just enough (at most 0.42 m), to their own right when they meet head-on. Behind somebody slower they slow down. People who stand or sit by the path count too (before, they were ignored).
- Only the drawn position moves; paths, arrival points and task timing stay the planner's. A side-step never enters a blocked cell.
- The pause before getting up now applies only to people who have settled. Before, somebody whose plan changed on the way could stop in a lift doorway for several seconds.

### T02 Desk chairs (`chairMotion.ts`, `chairModel.ts`, `OfficeChairs.tsx`)
- Office chairs left the static bake. A chair follows its sitter's turn, is pushed back when they get up, coasts to a stop and is pulled in when they sit down. Which models do this is data: `life.swivelChairs` in `furniture-map.json`.

### T03 Falling papers (`pileDrop.ts`, `DocPiles.tsx`)
- Papers that join a pile fall the last 26 cm, gliding and turning, one after another when several arrive.

### T04 "Dòng việc" (`src/domain/workflow.ts`, `WorkflowStrip.tsx`, `TaskJourney.tsx`)
- Every open task is in exactly one stage: Chờ làm → Đang làm → (Đang vướng) → Đang kiểm duyệt → Chờ Sếp duyệt → Xong hôm nay. A stage opens to its most pressing tasks, who has each and since when. Shown above the 3D office and in the 2D office (phones).
- Each task has a small journey bar with only the approvals it needs. The person drawer shows it for their current task ("Chặng đường").

### T05 Fixes found on the way
- The office was blank after a first sign-in, until a reload (`src/app/gatedRoutes.tsx`). `/admin` had the same fault.
- Tall and short people's steps now match the ground they cover.

### T06–T13 Later passes, after filming people up close
- **T06** Two people walking the same way too close together part, and one falls in behind the other. People stepping out of a lift slow down for whoever is in front (`avoidance.ts`, `closeGap`).
- **T07** Fix: a glance added up frame after frame in clips that hold the neck still, so a seated person's head could turn all the way round. The neck now starts each frame from the pose the clip left (`CharacterVisual.tsx`, `neckPose`).
- **T08** Names never print over each other: the more important one stays (selected, then working, then nearest), and a name keeps off other people's status icons. The followed person's name sits above their status icon instead of on it (`labelDeclutter.ts`).
- **T09** Chairs give way to legs: whoever leaves a desk pushes the chair back and aside instead of walking through it. It stays where it was left until its owner sits down again (`chairMotion.ts`, `bodyNear`).
- **T10** A dot runs along "Dòng việc" when a task changes stage (`useStageMoves.ts`). Decoration only: none under reduced motion, and none when more than four move at once (a jump in time).
- **T11** A paper taken off a pile lifts and goes to its owner instead of vanishing (`takenSheet` in `pileDrop.ts`).
- **T12** Papers are carried level in both hands. The distance between the hands decides between the one-hand and two-hand grip, so it blends with the clips (`TWO_HANDS` in `props.ts`).
- **T13** Fix: at laptop widths the simulator panel covered the end of the view toolbar, "Chú giải" included. The toolbar now goes by the room it has: labels give way to icons with tooltips (`CameraModeBar.tsx`).
- Papers still in the air keep falling when another one arrives.

### T14 Review pass before merging
- **Characters:** a clip change blends on every frame. Frames skipped by the update rate were taken for a paused office, so about half of all changes cut hard. A replaced body frees its bone texture.
- **Chairs:** tucked in when their owner leaves the company; a reset while paused puts them under whoever is seated. They no longer cast into the baked shadow map, which kept their shadow where they had been.
- **Names and piles:** the followed person keeps their name when somebody else is hovered. Piles do not fly about when the feed starts over.
- **"Dòng việc":** "Chờ Sếp duyệt" uses the same rule as the Duyệt page (`bossIds`), so a review the boss stands in for counts there. Work waiting since an earlier day shows its date. Arrow keys scroll the list instead of changing floor, and closing the drawer returns the focus to the stage.
- **Duyệt:** cards decided one after another keep their places, each fades on its own time, and a fading card cannot be decided again from the keyboard.
- **Shell:** the office and admin pages show a placeholder while they download.

## 3. Design choices
| # | Question | Options | Choice | Why |
|---|---|---|---|---|
| D1 (2026-12-22) | Physics engine | rapier / cannon · small models of our own | **Own models** | A few springs, friction and one fall need no engine; the 3D chunk budget and the deterministic director stay intact |
| D2 (2026-12-22) | Where avoidance runs | renderer · director | **Director, as an offset** | It knows the furniture grid and stays deterministic; an offset cannot change deliveries or jam a corridor |
| D3 (2026-12-22) | Chairs | static · instanced and live | **Instanced** | A handful of extra draw calls; matrices are written only while a chair moves |
| D4 (2026-12-22) | Work-flow view | a new page · a strip on the office | **Strip on the office** | The question is "where is the work right now", asked while looking at the building |
| D5 (2026-12-22) | Picking a task | open the task · go to its holder | **Holder** | Tasks have no page of their own; the drawer shows the person, their task and its journey |
| D6 (2026-12-22) | Walking out of a chair | plan a path around it · let the body push it | **Push it** | At every desk the way out starts on the seat itself; the chair is drawn only, so pushing it cannot affect the planner |
| D7 (2026-12-22) | How far a chair may roll | free · bounded | **0.48 m back, 0.46 m aside** | Keeps the aisle and the next desk clear; no sideways room while it is tucked in |
| D8 (2026-12-22) | Names that collide | shrink · move apart · leave one out | **Leave one out** | Moved names would no longer sit over their person; everybody is in the people list |
| D9 (2026-12-22) | Shadows of moving chairs | re-bake whenever one moves · none | **None** | A re-bake draws the whole building again; people already do without for the same reason |

## 4. Measurements
| What | Before | After |
|---|---|---|
| Pass-throughs a simulated day (golden day, 30×, seeds 1/2/3; body centres under 0.36 m) | 368 / 381 / 375 | 48 / 60 / 61 |
| … walker with a standing person, seconds | 29.8 / 39.1 / 32.8 | 0.5 / 2.1 / 2.7 |
| … walker with a seated person, seconds | 44.8 / 42.7 / 46.1 | 1.0 / 1.1 / 0.8 |
| … two walkers, seconds | 21.0 / 25.1 / 21.3 | 9.0 / 10.1 / 11.7 |
| Papers delivered (30×) | 575 | 575 |
| Frames a second overview / floor / follow (80 people, `crowded`, real GPU on the dev Mac) | – | 60 / 60 / 60 |
| Draw calls, same views (budget 600 overview, 350 floor) | – | 270 / 143 / 83 |
| Director tick average, ms, same views (budget 2) | – | 0.21 / 0.30 / 0.32 |

What is left is mostly walkers crossing at corners and lift doors.

## 5. Test checklist for the human
1. Department floor at 30×: people meeting in an aisle pass each other instead of walking through; nobody stands still in a lift doorway.
2. Watch somebody get up from a desk: the chair rolls back, swings out of the way and stays there; nobody walks through their own chair. When they return it is pulled in.
3. Watch a reviewer's desk while a courier arrives: the paper falls onto the pile.
4. Pause: chairs, papers and people freeze. "Giảm chuyển động" on: chairs stay put when someone gets up, papers appear in place.
5. "Dòng việc": the numbers move with the day. Open a stage, pick a task: the camera follows whoever has it and the drawer opens. Esc closes the list.
6. "Chờ Sếp duyệt" lists the same work as the Duyệt page (which also shows questions).
7. On a phone: the strip is three columns, nothing scrolls sideways.
8. Sign out, sign in: the office appears without a reload.
9. Zoom in on a row of desks for a minute: heads glance left and right and never turn all the way round; names do not cover each other.
10. Watch "Dòng việc" at 30×: a small dot runs from the stage a task leaves to the one it reaches.
11. Follow somebody who carries papers: the sheet lies between both hands. At a reviewer's desk a paper that is taken goes to the reviewer.
12. Make the window about 1280 px wide: every button of the view toolbar is visible and has a tooltip.
