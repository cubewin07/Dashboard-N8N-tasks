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

## 3. Design choices
| # | Question | Options | Choice | Why |
|---|---|---|---|---|
| D1 (2026-12-22) | Physics engine | rapier / cannon · small models of our own | **Own models** | A few springs, friction and one fall need no engine; the 3D chunk budget and the deterministic director stay intact |
| D2 (2026-12-22) | Where avoidance runs | renderer · director | **Director, as an offset** | It knows the furniture grid and stays deterministic; an offset cannot change deliveries or jam a corridor |
| D3 (2026-12-22) | Chairs | static · instanced and live | **Instanced** | A handful of extra draw calls; matrices are written only while a chair moves |
| D4 (2026-12-22) | Work-flow view | a new page · a strip on the office | **Strip on the office** | The question is "where is the work right now", asked while looking at the building |
| D5 (2026-12-22) | Picking a task | open the task · go to its holder | **Holder** | Tasks have no page of their own; the drawer shows the person, their task and its journey |

## 4. Measurements
| What | Before | After |
|---|---|---|
| Pass-throughs a simulated day (golden day, 30×, seeds 1/2/3; body centres under 0.36 m) | 368 / 381 / 375 | 65 / 76 / 67 |
| … walker with a standing person, seconds | 29.8 / 39.1 / 32.8 | 1.2 / 3.2 / 2.2 |
| … walker with a seated person, seconds | 44.8 / 42.7 / 46.1 | 2.4 / 1.7 / 1.7 |
| … two walkers, seconds | 21.0 / 25.1 / 21.3 | 15.8 / 13.7 / 14.7 |
| Papers delivered (30×) | 575 | 575 |
| Frames a second overview / floor / follow (80 people, `crowded`, real GPU on the dev Mac) | – | 60 / 60 / 60 |
| Draw calls, same views (budget 600 overview, 350 floor) | – | 259 / 163 / 110 |
| Director tick average, ms, same views (budget 2) | – | 0.21 / 0.30 / 0.37 |

What is left is mostly walkers crossing at corners and lift doors.

## 5. Test checklist for the human
1. Department floor at 30×: people meeting in an aisle pass each other instead of walking through; nobody stands still in a lift doorway.
2. Watch somebody get up from a desk: the chair rolls back and settles. When they return it is pulled in.
3. Watch a reviewer's desk while a courier arrives: the paper falls onto the pile.
4. Pause: chairs, papers and people freeze. "Giảm chuyển động" on: chairs stay put when someone gets up, papers appear in place.
5. "Dòng việc": the numbers move with the day. Open a stage, pick a task: the camera follows whoever has it and the drawer opens. Esc closes the list.
6. "Chờ Sếp duyệt" lists the same work as the Duyệt page (which also shows questions).
7. On a phone: the strip is three columns, nothing scrolls sideways.
8. Sign out, sign in: the office appears without a reload.
