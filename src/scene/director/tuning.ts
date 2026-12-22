/**
 * Every number the director uses, in one place (P04-T14). Building numbers
 * (cars, capacity, door timing) come from `building.json`, not from here.
 *
 * "Visual seconds" are the director's own clock: real seconds × moveFactor.
 */
export const TUNING = {
  tickSeconds: 0.1,
  maxTicksPerFrame: 5,

  /** 00-overview §7: walk speed 1.3 m/s. */
  walkSpeed: 1.3,
  /** Steering speed for short unplanned moves (queue shuffles, boarding). */
  shuffleSpeed: 1.6,
  turnRate: 9,
  /** m/s²: a walker eases in and out instead of starting at full speed. */
  walkAccel: 3.2,
  /** People walk at their own pace: cruise speed × 1 ± this. */
  gaitSpread: 0.09,
  /** Never crawl slower than this on the last stretch (m/s). */
  walkCreep: 0.45,
  /** Heading error (rad) past which a walker turns almost on the spot first. */
  turnInPlace: 1.9,

  sitSeconds: 0.4,
  /** Seconds to lower into a seat or rise out of it (the clip blend matches). */
  sitDownSeconds: 0.55,
  /** A seat is sat on from this far in front of it (m): step in, turn, lower back. */
  seatFrontMetres: 0.3,
  /** Turning on the spot to put the back to the seat (rad/s). */
  seatTurnRate: 5,
  /** Heading error (rad) under which the body starts to lower. */
  seatTurnSlack: 0.3,
  /** Fastest a body slides between standing spot and seat (m/s). */
  sitGlideSpeed: 0.9,
  fadeSeconds: 0.3,
  /** How far people walk into the stairwell while fading out (and out of it while fading in), m. */
  stairsStepMetres: 0.45,
  dropWaitSeconds: 2.8,
  askChatSeconds: 3,
  askWaveSeconds: 1.2,
  pickSeconds: 0.35,

  /** Sim-speed → movement factor anchors (rate, factor), log-interpolated. */
  moveFactorAnchors: [
    [1, 1],
    [30, 1.25],
    [120, 3],
  ] as ReadonlyArray<readonly [number, number]>,

  catchUp: {
    /** ≥ this many queued errands → fast-forward. */
    mildBacklog: 2,
    mildFactor: 1.5,
    /** ≥ this many, or the oldest older than `staleSimMinutes` → heavy rule. */
    heavyBacklog: 4,
    heavyFactor: 2.4,
    staleSimMinutes: 20,
    /** Hard ceiling (R: backlog never > 6). */
    maxBacklog: 6,
  },

  /** Face-to-face visits and reactions: two people, not one talking to a chair. */
  social: {
    /** Seconds each side speaks before the other takes over. */
    turnSeconds: 2.2,
    /** An asker who set off stays at least this long, even if answered on the way. */
    minChatSeconds: 3.5,
    /** How far a seated host swivels from the desk towards a visitor (rad). */
    maxSwivel: 1.15,
    reachMetres: 2.6,
    reactionSeconds: 4,
    /** A reaction nobody could show (away from the desk) is forgotten. */
    reactionExpirySeconds: 30,
    /** Nobody leaps up the instant work arrives during a break. */
    maxNoticeSeconds: 1.4,
  },

  idle: {
    stayAtDesk: 0.35,
    wander: 0.4,
    leisure: 0.25,
    dwellSimMinutes: [20, 90] as readonly [number, number],
    /** Dwell also ends after this many visual seconds per sim minute, so 1× is not frozen. */
    visualSecondsPerSimMinute: 3.2,
    /** A visit lasts at least this many visual seconds after arrival, at any speed. */
    minHoldSeconds: 8,
    /** At most this share of a department on a leisure floor at once. */
    maxDeptAwayShare: 0.3,
    /** People do not all stand up in the same tick. */
    startJitterSeconds: 9,
    firstDwellScale: 0.5,
    /** P05: a chatting pair takes turns showing the speech bubble. */
    talkTurnSeconds: 2.5,
    /** A chat bubble needs a settled person within this distance on the same choice. */
    chatReachMetres: 3,
  },

  /** Keeping out of each other's way (`avoidance.ts`). */
  separation: {
    /** Two bodies pass comfortably at this distance (m). */
    radius: 0.55,
    /** Seconds ahead a walker predicts, and how far away it looks (m). */
    lookAhead: 1.1,
    reach: 2.6,
    /** Furthest a walker leaves the planned line (m), and how fast it drifts there (m/s). */
    maxOffset: 0.42,
    driftSpeed: 0.75,
    /** Closing in on somebody slower: from this gap (m) down to this share of the pace. */
    followGap: 0.95,
    followPace: 0.45,
    /** Two people going the same way fall in line when closer than this (m). */
    closeGap: 0.6,
  },

  elevator: {
    /** Where a caller waits before a car is assigned, west of the doors (m). */
    lobbyInset: 0.9,
    queueSpacing: 0.55,
    queueLane: 0.55,
    /** Car centre east of the door line (m). */
    carInset: 0.95,
    riderSpread: 0.32,
  },

  /** Chair distance from the desk centre per workspace slot type (blockoutSpec). */
  chairOffset: {
    desk: 0.55,
    review_desk: 0.58,
    private_office: 0.65,
    manager_office: 0.68,
    boss_desk: 0.72,
  } as Readonly<Record<string, number>>,
} as const

/** Real-time movement factor for a feed clock running at `clockRate`× (0 = paused). */
export function moveFactor(clockRate: number): number {
  if (!(clockRate > 0)) return 0
  const anchors = TUNING.moveFactorAnchors
  const first = anchors[0]!
  const last = anchors[anchors.length - 1]!
  if (clockRate <= first[0]) return first[1]
  if (clockRate >= last[0]) return last[1]
  for (let i = 1; i < anchors.length; i += 1) {
    const a = anchors[i - 1]!
    const b = anchors[i]!
    if (clockRate <= b[0]) {
      const t = (Math.log(clockRate) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0]))
      return a[1] + (b[1] - a[1]) * t
    }
  }
  return last[1]
}
