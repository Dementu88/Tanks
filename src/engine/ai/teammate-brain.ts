import { BLOCK_SIZE, BULLET_SIZE, FIELD_WIDTH, TANK_SIZE } from '../constants'
import type Bullet from '../entities/Bullet'
import type PowerUp from '../entities/PowerUp'
import type Tank from '../entities/Tank'
import type TerrainMap from '../map/TerrainMap'
import { getDirectionInfo, testCollide } from '../physics/geometry'
import type { Direction, Input, Point } from '../types'
import { bulletSpeed, moveSpeed } from '../values'
import type { AIContext, TankController } from './controller'
import {
  BRICK_LAYER_COST,
  digDistances,
  diggable,
  digPath,
  hasBricks,
  type DigGraph,
} from './dig-path'
import { defenseRoutes } from './defense'
import { RelativePosition } from './env'
import { BULLET_OFFSET, openLane, scanLane, shouldDig, type LaneScan } from './lane'
import { pilotSkill, type PilotSkill } from './pilot-skill'
import type { DebugTankInfo, MateDecision, MateGoalKind, MateMode } from '../debug'
import PathFollower from './path-follower'
import { eagleReachSteps, eagleReachTime } from './eagle-threat'
import {
  avoidAim,
  counterFire,
  exposureCosts,
  holdBeforeAim,
  incomingBullet,
  stepsIntoBullet,
} from './self-defense'
import { N, NR, spotToTankPos } from './spots'

/** bot 这么久（ms）以内能走到打得到老鹰的位置，就优先打它 */
const EAGLE_THREAT_TIME = 4000
/** 打穿砖去打 bot 时，bot 不能太远，否则子弹多半打空 */
const MAX_FIRE_THROUGH_BRICK = 6 * BLOCK_SIZE
/** 射击位与 bot 的横向偏差，bot 会动，留得比子弹宽度紧 */
const ALIGN_TOLERANCE = 4
/** 以下都折算成「多走 / 少走几格」，和寻路代价比较 */
const DANGER_BONUS = 40
/** 没有真人时积极拿道具；有真人在场时留给真人 */
const POWER_UP_BONUS = { eager: 60, withHuman: 10 }
/** 单人时打通妨碍防守的砖，低于防守老鹰 */
const OPEN_DEFENSE_BONUS = 30
/** 双人时跑到对方那半边的代价：距离差不多时各管一边；再大两人都去追近处的 bot，胜率明显下降 */
const SIDE_PENALTY = 5
/** 守家位每偏 8px 的代价 */
const GUARD_OFFSET_COST = 4
/** 最多等这么久，免得被一辆不动的 bot 一直拦着 */
const MAX_AIM_WAIT = 1000
/** 被挡住后，挡路的地方这么久不走 */
const AVOID_DURATION = 2000
/** 要走却一直没挪动、也没在打砖：放弃目标附近 BAN_RADIUS 格一段时间 */
const STALL_LIMIT = 1500
const BAN_DURATION = 5000
const BAN_RADIUS = 2
/** strzał z wyprzedzeniem tylko do wrogów bliżej niż tyle — dalej zdążą skręcić */
const LEAD_RANGE = 7 * BLOCK_SIZE
/** pocisk musi wejść w przewidywany czołg co najmniej tyle px od krawędzi */
const LEAD_MARGIN = 3
/** ostatni żywy: strzela tylko do wrogów, do których ma tyle pól 8 px (albo jadących na orła) */
const LAST_STAND_REACH = 6
/** ostatni żywy: znajdźka ożywia graczy, więc jest warta dużego objazdu (jeśli bezpieczna) */
const LAST_STAND_POWER_UP = 80

const DIRECTIONS: Direction[] = ['up', 'down', 'left', 'right']

interface Goal {
  spot: number
  /** 到位后朝哪个方向；null 表示不用转 */
  face: Direction | null
  cost: number
  /** 按哪张图走过去 */
  graph: DigGraph
  kind: MateGoalKind
  /** 走到 route[0] 后沿 route 走到 spot，而不是走最短路 */
  route?: number[]
}

/** 坦克所在的 spot；四舍五入的那格压到钢、河时，改用向下、向上取整得到的相邻格 */
function startSpot(map: TerrainMap, tank: Tank): number | null {
  const around = (v: number) => [
    Math.round((v + 8) / 8),
    Math.floor((v + 8) / 8),
    Math.ceil((v + 8) / 8),
  ]
  for (const row of around(tank.y)) {
    for (const col of around(tank.x)) {
      if (diggable(map, row * N + col)) return row * N + col
    }
  }
  return null
}

function tankRectAt(t: number) {
  return { ...spotToTankPos(t), width: BLOCK_SIZE, height: BLOCK_SIZE }
}

/** 停在这些 spot 上能吃到道具 */
function spotsOn(powerUp: PowerUp): number[] {
  const spots: number[] = []
  for (let t = 0; t < N * NR; t += 1) {
    if (testCollide(powerUp.rect(), tankRectAt(t), -0.5)) spots.push(t)
  }
  return spots
}

function nearest(graph: DigGraph, spots: number[]): number {
  return Math.min(...spots.map((t) => graph.dist[t]))
}

/** od wylotu lufy do pocisku lecącego w stronę czołgu */
function gapTo(tank: Tank, bullet: Bullet): number {
  const { axis, delta } = getDirectionInfo(tank.direction)
  return delta > 0
    ? bullet[axis] - (tank[axis] + TANK_SIZE)
    : tank[axis] - (bullet[axis] + BULLET_SIZE)
}

/** warianty do pomiaru na arenie (test/mate-arena.test.ts) */
export const TEAM_TRY = { spawnSide: false, defendWithPlayers: false }

/**
 * Zasadzka (w polach 16 px od góry planszy): czeka w pasie [top, bottom] — dość daleko od orła,
 * żeby nie ściągać na niego ognia. Pole strzału wyżej niż top kosztuje upCost za każde 8 px,
 * a czekanie kosztuje base minus długość linii ognia (pola 8 px, najwyżej laneMax).
 */
export const AMBUSH = { top: 5, bottom: 9, upCost: 3, base: 12, laneMax: 16 }
const AMBUSH_FACES: Direction[] = ['up', 'left', 'right']

const laneCache = new WeakMap<
  TerrainMap,
  { version: number; best: Map<number, AmbushLane | null> }
>()
interface AmbushLane {
  face: Direction
  /** długość linii ognia w polach 8 px */
  length: number
}

/** najdłuższa linia ognia z pola (w górę liczy się podwójnie — stamtąd jadą wrogowie) */
function ambushLane(map: TerrainMap, t: number): AmbushLane | null {
  let cached = laneCache.get(map)
  if (cached?.version !== map.version) {
    cached = { version: map.version, best: new Map() }
    laneCache.set(map, cached)
  }
  if (cached.best.has(t)) return cached.best.get(t) ?? null
  const pos = spotToTankPos(t)
  let best: AmbushLane | null = null
  for (const face of AMBUSH_FACES) {
    const lane = openLane(map, pos, face, AMBUSH.laneMax * 8)
    if (lane == null) continue
    const raw = Math.max(lane.width, lane.height) / 8
    const length = Math.min(AMBUSH.laneMax, face === 'up' ? raw * 2 : raw)
    if (best == null || length > best.length) best = { face, length }
  }
  cached.best.set(t, best)
  return best
}

/** wszyscy pozostali gracze są bez czołgu i bez żyć (a jacyś są) */
function lastAlive(tank: Tank, ctx: AIContext): boolean {
  const me = ctx.players.indexOf(tank)
  const others = ctx.out.filter((_, i) => i !== me)
  return others.length > 0 && others.every(Boolean)
}

/** o ile pól 8 px pole leży nad pasem zasadzki */
function aboveAmbush(pos: Point): number {
  return Math.max(0, (AMBUSH.top * BLOCK_SIZE - pos.y) / 8)
}

function sidePenalty(pos: Point, side: number): number {
  const center = pos.x + BLOCK_SIZE / 2 - FIELD_WIDTH / 2
  return side !== 0 && Math.sign(center) === -side ? SIDE_PENALTY : 0
}

/**
 * 托管玩家坦克的 AI。每 300ms 规划一次，在下面这些候选里取代价最小的作为目标：
 * - 射击位：与某辆 bot 同行或同列、子弹通道上先遇到 bot；很快就能打到老鹰的 bot 优先
 * - 道具：值得绕一段路去拿
 * - 单人时打通妨碍防守的砖（见 defenseRoutes），bot 从哪个方向打老鹰都赶得过去
 * - 都没有就回老鹰旁边守着
 * 去哪都可以打砖开路，打一层砖折算成多走几格；尽量不从 bot 炮口前面走。
 * 双人时 P1 偏左半场、P2 偏右半场。路线上有砖就停下打掉再走，被挡住就绕开挡路的地方。
 * 只输出意图，打滑等玩家规则由驱动层处理
 */
export default class TeammateBrain implements TankController {
  private readonly follower = new PathFollower()
  private skill: PilotSkill = pilotSkill()
  /** od ilu ms wróg stoi na linii strzału (poziomy z opóźnionym spustem) */
  private aimTime = 0
  /** pocisk, który właśnie zestrzeliwuje */
  private threat: Bullet | null = null

  /** poziom umiejętności 1–5; można zmieniać w trakcie gry (symulator) */
  setLevel(level: number | undefined): void {
    this.skill = pilotSkill(level)
  }

  /** tryb developera: trasa autopilota (tylko do rysowania) */
  debug(): Pick<DebugTankInfo, 'mode' | 'goal' | 'path' | 'dig' | 'aim'> {
    return {
      mode: this.digging ? 'digging' : this.evading ? 'evading' : 'autopilot',
      goal: this.eagleThreatened ? 'guard' : null,
      path: this.follower.debugPoints(),
      dig: this.digging,
      aim: null,
    }
  }
  /** ostatnia decyzja drzewka (panel dev) */
  private mode: MateMode = 'zwykły'
  private lastAlive = false
  private botsLeft = 0

  /** tryb developera: na której gałęzi drzewka jest teraz towarzysz */
  decision(): MateDecision {
    return {
      mode: this.countering ? 'pocisk' : this.evading ? 'lufa' : this.mode,
      goal: this.goal?.kind ?? null,
      botsLeft: this.botsLeft,
      huntBelow: this.skill.ambush ? this.skill.huntBelow : 0,
      eagleThreat: this.eagleThreatened,
      lastAlive: this.lastAlive,
    }
  }
  private goal: Goal | null = null
  private following = false
  /** 已经在目标上，或者没有目标 */
  private arrived = true
  private digging = false
  /** 正在对射抵消来弹，或者被 bot 正对着在调整站位；完了要按新位置重新规划 */
  private countering = false
  private evading = false
  /** 等子弹从前面过去 */
  private holding = false
  /** 已经在 bot 射线前等了多久 */
  private aimWait = 0
  /** 上次规划时有 bot 很快就能打到老鹰 */
  private eagleThreatened = false
  private replanTimer = 0
  private stall = 0
  private lastX = NaN
  private lastY = NaN
  /** spot → 到这个时刻（ctx.time）之前不再选它当目标 */
  private readonly banned = new Map<number, number>()
  /** spot → 到这个时刻之前寻路不经过它 */
  private readonly avoided = new Map<number, number>()

  move(tank: Tank, ctx: AIContext, delta: number): Input | null {
    this.watchStall(tank, ctx, delta)
    this.digging = false
    this.holding = false
    const skill = this.skill
    const threat = tank.helmetDuration > 0 || !skill.counter ? null : incomingBullet(tank, ctx)
    const counter = threat == null ? null : counterFire(tank, ctx, threat)
    if (counter != null) {
      this.countering = true
      this.threat = threat
      return counter.move
    }
    const evade = tank.helmetDuration > 0 || !skill.evade ? undefined : avoidAim(tank, ctx)
    if (evade !== undefined) {
      this.evading = true
      return evade
    }
    if (this.countering || this.evading) {
      this.countering = false
      this.evading = false
      this.following = false
      this.replanTimer = 0
    }
    this.replanTimer -= delta
    if (this.replanTimer <= 0) {
      this.replanTimer = skill.replanMs
      this.plan(tank, ctx)
    }
    if (this.following) {
      if (this.follower.advancing(tank) != null && shouldDig(ctx.map, tank)) {
        // 停下开火打砖；这段时间不交给 PathFollower，免得被当成卡住
        this.digging = true
        return null
      }
      if (
        skill.watchBullets &&
        this.follower.advancing(tank) != null &&
        stepsIntoBullet(tank, ctx)
      ) {
        // 同打砖：不交给 PathFollower，免得停下来被当成受阻
        this.holding = true
        return null
      }
      const heading = this.follower.heading()
      // 等它开过火、转开或者走开再过去；老鹰告急时不等
      const hold =
        heading == null || this.eagleThreatened || !skill.evade
          ? undefined
          : holdBeforeAim(tank, ctx, heading)
      if (hold === undefined) {
        this.aimWait = 0
      } else if (this.aimWait < MAX_AIM_WAIT) {
        this.aimWait += delta
        this.holding = true
        return hold
      }
      const { move, status } = this.follower.step(tank, delta)
      if (status === 'blocked') {
        this.avoidAhead(tank, ctx)
        this.following = false
        this.replanTimer = 0
        return null
      }
      if (status === 'arrived') {
        this.following = false
        this.arrived = true
      }
      return move
    }
    if (this.goal?.face != null && tank.direction !== this.goal.face) {
      return { type: 'turn', direction: this.goal.face }
    }
    return null
  }

  fire(tank: Tank, ctx: AIContext, delta = 0): boolean {
    if (this.digging) {
      // 打砖时子弹一出膛就打到砖
      return true
    }
    const lane = scanLane(ctx.map, ctx.tanks, tank, tank, tank.direction)
    const { hit, bricks } = lane
    if (this.countering) {
      // zestrzeliwanie pocisku: byle nie przez kolegę, który stoi bliżej niż ten pocisk
      return hit.kind !== 'player' || this.threat == null || hit.distance > gapTo(tank, this.threat)
    }
    const onTarget = hit.kind === 'bot' && (bricks === 0 || hit.distance <= MAX_FIRE_THROUGH_BRICK)
    let shoot: boolean
    if (this.skill.aimDelayMs > 0) {
      // słabszy pilot naciska spust z opóźnieniem — wróg, który tylko przejeżdża, zdąży uciec
      this.aimTime = onTarget ? this.aimTime + delta : 0
      shoot = onTarget && this.aimTime >= this.skill.aimDelayMs
    } else {
      shoot = onTarget || (this.skill.lead && this.leadShot(tank, ctx, lane))
    }
    return shoot && !(this.skill.friendlyCare && this.friendMayCross(tank, ctx, hit.distance))
  }

  /** kolega jest obok toru pocisku, bliżej niż cel, i zdąży w niego wjechać, zanim pocisk go minie */
  private friendMayCross(tank: Tank, ctx: AIContext, reach: number): boolean {
    const { axis, delta: sign } = getDirectionInfo(tank.direction)
    const cross = axis === 'x' ? 'y' : 'x'
    const lo = tank[cross] + BULLET_OFFSET
    const hi = lo + BULLET_SIZE
    const speed = bulletSpeed(tank)
    for (const friend of ctx.players) {
      if (friend == null || friend === tank || !friend.alive) continue
      const ahead =
        sign > 0 ? friend[axis] - (tank[axis] + TANK_SIZE) : tank[axis] - (friend[axis] + TANK_SIZE)
      if (ahead < 0 || ahead >= reach) continue
      const gap = Math.max(0, friend[cross] - hi, lo - (friend[cross] + TANK_SIZE))
      if (gap <= moveSpeed(friend) * ((ahead + TANK_SIZE) / speed)) return true
    }
    return false
  }

  /**
   * Wróg jedzie w poprzek mojej lufy i jeszcze na niej nie jest: strzał teraz trafi go tam,
   * gdzie będzie, gdy doleci pocisk (zakładamy, że nie skręci — stąd limit odległości).
   */
  private leadShot(tank: Tank, ctx: AIContext, lane: LaneScan): boolean {
    if (lane.bricks > 0) return false
    const { axis, delta: sign } = getDirectionInfo(tank.direction)
    const cross = axis === 'x' ? 'y' : 'x'
    const bullet = tank[cross] + BULLET_OFFSET
    const speed = bulletSpeed(tank)
    for (const bot of ctx.tanks) {
      if (bot.side !== 'bot' || !bot.alive || !bot.moving) continue
      const heading = getDirectionInfo(bot.direction)
      if (heading.axis === axis) continue
      const ahead =
        sign > 0 ? bot[axis] - (tank[axis] + TANK_SIZE) : tank[axis] - (bot[axis] + TANK_SIZE)
      // tor musi być wolny aż do wroga (stal, orzeł i kolega po drodze odpadają)
      if (ahead <= 0 || ahead > LEAD_RANGE || lane.hit.distance < ahead) continue
      const at = bot[cross] + heading.delta * moveSpeed(bot) * (ahead / speed)
      if (bullet + BULLET_SIZE > at + LEAD_MARGIN && bullet < at + TANK_SIZE - LEAD_MARGIN) {
        return true
      }
    }
    return false
  }

  /** 被 bot、队友或打不到的砖堵住时 PathFollower 会一直重试同一条路，这里负责换目标 */
  private watchStall(tank: Tank, ctx: AIContext, delta: number): void {
    const moved = tank.x !== this.lastX || tank.y !== this.lastY
    this.lastX = tank.x
    this.lastY = tank.y
    if (
      moved ||
      this.arrived ||
      this.digging ||
      this.countering ||
      this.evading ||
      this.holding ||
      tank.frozenTimeout > 0 ||
      this.goal == null
    ) {
      this.stall = 0
      return
    }
    this.stall += delta
    if (this.stall >= STALL_LIMIT) {
      // 道具、射击位往往相邻好几个 spot 都算，只禁一个会一格一格地试
      for (let dr = -BAN_RADIUS; dr <= BAN_RADIUS; dr += 1) {
        for (let dc = -BAN_RADIUS; dc <= BAN_RADIUS; dc += 1) {
          this.banned.set(this.goal.spot + dr * N + dc, ctx.time + BAN_DURATION)
        }
      }
      this.stall = 0
      this.following = false
      this.replanTimer = 0
    }
  }

  /** 挡路的坦克占着的 spot 暂时不走；不是坦克挡路时（砖、钢的边角）就是正前方那一格 */
  private avoidAhead(tank: Tank, ctx: AIContext): void {
    const { axis, delta } = getDirectionInfo(tank.direction)
    const front = tank.rect()
    if (delta > 0) front[axis] += BLOCK_SIZE
    else front[axis] -= 1
    if (axis === 'x') front.width = 1
    else front.height = 1
    const blockers = ctx.tanks
      .filter((t) => t !== tank && t.alive && testCollide(t.rect(), front, -0.01))
      .map((t) => t.rect())
    const rects = blockers.length > 0 ? blockers : [front]
    for (let t = 0; t < N * NR; t += 1) {
      if (rects.some((rect) => testCollide(rect, tankRectAt(t), -0.01))) {
        this.avoided.set(t, ctx.time + AVOID_DURATION)
      }
    }
  }

  private plan(tank: Tank, ctx: AIContext): void {
    const start = startSpot(ctx.map, tank)
    const goal = start == null ? null : this.chooseGoal(tank, ctx, start)
    if (start == null || goal == null) {
      this.goal = null
      this.following = false
      this.arrived = true
      return
    }
    if (this.goal?.spot === goal.spot && this.following) {
      // 目标没变就接着走，重新开始会多一个原地转向的 tick
      this.goal = goal
      return
    }
    this.goal = goal
    const path =
      goal.route == null
        ? digPath(goal.graph, goal.spot)
        : [...(digPath(goal.graph, goal.route[0]) ?? []), ...goal.route.slice(1)]
    this.following = goal.spot !== start && this.follower.begin(tank, path)
    if (this.following && this.follower.done) {
      this.following = false
    }
    this.arrived = !this.following
  }

  private chooseGoal(tank: Tank, ctx: AIContext, start: number): Goal | null {
    const avoid = (t: number) => (this.avoided.get(t) ?? -Infinity) > ctx.time
    const exposure = this.skill.exposure ? exposureCosts(ctx) : null
    const dig = digDistances(ctx.map, start, {
      avoid,
      extraCost: (t) => (exposure == null ? 0 : exposure[t]),
    })
    const side = this.side(tank, ctx)
    const open = (goal: Goal | null): goal is Goal =>
      goal != null && (this.banned.get(goal.spot) ?? -Infinity) <= ctx.time
    const best = (goals: Goal[]) =>
      goals.filter(open).reduce<Goal | null>((b, g) => (b == null || g.cost < b.cost ? g : b), null)

    this.botsLeft = ctx.botsLeft
    this.lastAlive = this.skill.lastStand && lastAlive(tank, ctx)
    // zasadzka, dopóki wrogów zostało dużo; pod koniec planszy poluje
    const ambush = this.skill.ambush && ctx.botsLeft > this.skill.huntBelow
    const shooting = this.shootingGoals(tank, ctx, start, dig, side, ambush)
    if (this.lastAlive) {
      // nikt inny już nie gra: orzeł, bezpieczna znajdźka (ożywia graczy), a poza tym czeka przy orle
      this.mode = 'ostatni'
      return best([
        ...shooting.filter((g) => g.kind === 'przechwyt' || dig.dist[g.spot] <= LAST_STAND_REACH),
        ...this.powerUpGoals(tank, ctx, dig, LAST_STAND_POWER_UP),
        ...this.guardGoals(ctx, dig, 0),
      ])
    }
    this.mode = !this.skill.ambush
      ? 'zwykły'
      : this.eagleThreatened
        ? 'przechwyt'
        : ambush
          ? 'zasadzka'
          : 'polowanie'
    const goal = best([
      ...shooting,
      ...(ambush ? this.ambushGoals(tank, ctx, start, dig, side) : []),
      ...this.powerUpGoals(tank, ctx, dig),
      ...((side === 0 || TEAM_TRY.defendWithPlayers) && this.skill.guardEagle
        ? this.defenseGoals(ctx, dig, start)
        : []),
    ])
    return goal ?? best(this.guardGoals(ctx, dig, side))
  }

  private shootingGoals(
    tank: Tank,
    ctx: AIContext,
    start: number,
    graph: DigGraph,
    side: number,
    ambush: boolean,
  ): Goal[] {
    const bots = ctx.tanks.filter((t) => t.side === 'bot' && t.alive)
    const others = ctx.tanks.filter((t) => t !== tank && t.alive)
    const reach = eagleReachSteps(ctx)
    const dangerous = (bot: Tank) => eagleReachTime(bot, reach) <= EAGLE_THREAT_TIME
    this.eagleThreatened = this.skill.guardEagle && bots.some(dangerous)
    const goals: Goal[] = []
    for (let t = 0; t < N * NR && bots.length > 0; t += 1) {
      if (graph.dist[t] === Infinity) continue
      const pos = spotToTankPos(t)
      // 和别的坦克重叠的格子站不上去；自己脚下这格除外（bot 出生时可能叠在玩家身上）
      const occupied = others.some((other) => testCollide(other.rect(), tankRectAt(t), -0.01))
      if (occupied && t !== start) continue
      for (const bot of bots) {
        const rel = new RelativePosition(pos, bot)
        for (const face of DIRECTIONS) {
          const { length, offset } = rel.getForwardInfo(face)
          if (length <= 0 || offset > ALIGN_TOLERANCE) continue
          const { hit, bricks } = scanLane(ctx.map, ctx.tanks, tank, pos, face)
          if (hit.kind !== 'bot' || (bricks > 0 && hit.distance > MAX_FIRE_THROUGH_BRICK)) {
            continue
          }
          const urgent = this.skill.guardEagle && dangerous(bot)
          const bonus = urgent ? DANGER_BONUS : 0
          // zasadzka: wroga pod górą planszy nie goni, chyba że jedzie na orła
          const above = ambush && !dangerous(bot) ? aboveAmbush(pos) : 0
          const cost =
            graph.dist[t] +
            sidePenalty(pos, side) +
            bricks * BRICK_LAYER_COST +
            above * AMBUSH.upCost -
            bonus
          goals.push({ spot: t, face, cost, graph, kind: urgent ? 'przechwyt' : 'strzał' })
        }
      }
    }
    return goals
  }

  /** pola w pasie zasadzki z długą linią ognia; stoi tam przodem do niej */
  private ambushGoals(
    tank: Tank,
    ctx: AIContext,
    start: number,
    graph: DigGraph,
    side: number,
  ): Goal[] {
    const others = ctx.tanks.filter((t) => t !== tank && t.alive)
    const top = (AMBUSH.top * BLOCK_SIZE + 8) / 8
    const bottom = (AMBUSH.bottom * BLOCK_SIZE + 8) / 8
    const goals: Goal[] = []
    for (let row = top; row <= bottom; row += 1) {
      for (let col = 0; col < N; col += 1) {
        const t = row * N + col
        if (graph.dist[t] === Infinity) continue
        if (others.some((o) => testCollide(o.rect(), tankRectAt(t), -0.01)) && t !== start) continue
        const lane = ambushLane(ctx.map, t)
        if (lane == null) continue
        const pos = spotToTankPos(t)
        const cost = graph.dist[t] + sidePenalty(pos, side) + AMBUSH.base - lane.length
        goals.push({ spot: t, face: lane.face, cost, graph, kind: 'zasadzka' })
      }
    }
    return goals
  }

  private powerUpGoals(tank: Tank, ctx: AIContext, graph: DigGraph, override?: number): Goal[] {
    const powerUps = this.skill.powerUps ? ctx.powerUps.filter((p) => !p.dead) : []
    if (powerUps.length === 0) {
      return []
    }
    const humanPlaying = ctx.players.some((p, i) => p != null && ctx.pilots[i] === 'human')
    const mate = ctx.players.find((p) => p != null && p !== tank && p.alive)
    const mateStart = humanPlaying || mate == null ? null : startSpot(ctx.map, mate)
    const mateGraph = mateStart == null ? null : digDistances(ctx.map, mateStart)
    const goals: Goal[] = []
    for (const powerUp of powerUps) {
      const spots = spotsOn(powerUp)
      let bonus = override ?? (humanPlaying ? POWER_UP_BONUS.withHuman : POWER_UP_BONUS.eager)
      if (mateGraph != null) {
        const mine = nearest(graph, spots)
        const theirs = nearest(mateGraph, spots)
        const nearer = mine < theirs || (mine === theirs && ctx.players.indexOf(tank) === 0)
        // 两个托管时只有近的那个去拿，不然两个会一起跑过去抢
        if (!nearer) continue
      }
      for (const t of spots) {
        if (graph.dist[t] === Infinity) continue
        goals.push({ spot: t, face: null, cost: graph.dist[t] - bonus, graph, kind: 'znajdźka' })
      }
    }
    return goals
  }

  /** 每条开路路线从近的一端打到另一端；已经在路线上时朝还有砖的那头接着打 */
  private defenseGoals(ctx: AIContext, graph: DigGraph, start: number): Goal[] {
    const goals: Goal[] = []
    for (const route of defenseRoutes(ctx.map)) {
      const k = route.indexOf(start)
      let ordered: number[]
      if (k !== -1) {
        const bricksAfter = route.slice(k + 1).some((t) => hasBricks(ctx.map, t))
        ordered = bricksAfter ? route.slice(k) : route.slice(0, k + 1).reverse()
      } else {
        const fromHead = graph.dist[route[0]] <= graph.dist[route[route.length - 1]]
        ordered = fromHead ? route : [...route].reverse()
      }
      const cost = graph.dist[ordered[0]] - OPEN_DEFENSE_BONUS
      if (cost === Infinity || ordered.length < 2) continue
      goals.push({
        spot: ordered[ordered.length - 1],
        face: null,
        cost,
        graph,
        route: ordered,
        kind: 'obrona',
      })
    }
    return goals
  }

  /** 回老鹰旁边守着。双人时各守一侧，单人守在正上方 */
  private guardGoals(ctx: AIContext, graph: DigGraph, side: number): Goal[] {
    const eagle = ctx.map.eagle
    if (eagle == null) {
      return []
    }
    const target: Point =
      side === 0
        ? { x: eagle.x, y: eagle.y - 1.5 * BLOCK_SIZE }
        : { x: eagle.x + side * 1.5 * BLOCK_SIZE, y: eagle.y }
    const goals: Goal[] = []
    for (let t = 0; t < N * NR; t += 1) {
      if (graph.dist[t] === Infinity) continue
      const pos = spotToTankPos(t)
      const offset = (Math.abs(pos.x - target.x) + Math.abs(pos.y - target.y)) / 8
      const cost = graph.dist[t] + offset * GUARD_OFFSET_COST
      goals.push({ spot: t, face: 'up', cost, graph, kind: 'orzeł' })
    }
    return goals
  }

  /** 双人且两人都在场时 P1 管左半场（-1）、P2 管右半场（1）；否则整个场地都管（0） */
  private side(tank: Tank, ctx: AIContext): number {
    if (ctx.players.filter((p) => p != null).length < 2) {
      return 0
    }
    const index = ctx.players.indexOf(tank)
    const spawn = ctx.spawns[index]
    const eagle = ctx.map.eagle
    if (TEAM_TRY.spawnSide && spawn != null && eagle != null) {
      return spawn.x < eagle.x ? -1 : 1
    }
    return index === 0 ? -1 : 1
  }
}
