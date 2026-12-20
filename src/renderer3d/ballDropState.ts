import type { PocketDropZone } from "../core/pockets";
import { integrateQuat } from "../core/quat";
import type { BallSnapshot, Quat, TableDimensions } from "../core/types";

export const BALL_DROP_SUBSTEP_SECONDS = 1 / 240;
export const BALL_DROP_GRAVITY = 9.81;
export const BALL_DROP_DEPTH_METERS = 0.145;
export const BALL_DROP_DURATION_SECONDS = 0.45;
export const BALL_DROP_WALL_RESTITUTION = 0.26;
export const BALL_DROP_WALL_TANGENTIAL_DAMPING = 0.65;
export const BALL_DROP_MAX_ENTRY_SPEED = 3.2;

const ANGULAR_DAMPING_RATE = 1.1;
const WALL_SPIN_DAMPING = 0.72;
const LIP_PULL_BASE_ACCEL = 4.2;

export interface BallRenderTransform {
  readonly x: number;
  readonly y: number;
  readonly coreZ: number;
  readonly quat: Quat;
  readonly visible: boolean;
}

export interface BallDropControllerOptions {
  readonly durationSeconds?: number;
  readonly dropDepthMeters?: number;
}

interface MutableQuat {
  w: number;
  x: number;
  y: number;
  z: number;
}

interface MutableBallRenderTransform {
  x: number;
  y: number;
  coreZ: number;
  quat: MutableQuat;
  visible: boolean;
}

interface ActiveDropState {
  phase: "on-table" | "dropping" | "settled-potted";
  elapsed: number;
  x: number;
  y: number;
  coreZ: number;
  vx: number;
  vy: number;
  vz: number;
  omegaX: number;
  omegaY: number;
  omegaZ: number;
  quat: MutableQuat;
  enteredWell: boolean;
  funnelRadius: number;
  pocket: PocketDropZone | null;
  lastVx: number;
  lastVy: number;
  lastOmegaX: number;
  lastOmegaY: number;
  lastOmegaZ: number;
}

function findNearestPocket(
  x: number,
  y: number,
  pockets: readonly PocketDropZone[],
): PocketDropZone | null {
  let best: PocketDropZone | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const pocket of pockets) {
    const dx = pocket.x - x;
    const dy = pocket.y - y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = pocket;
    }
  }
  return best;
}

function copyQuatInto(target: MutableQuat, src: Quat): void {
  const len = Math.hypot(src.w, src.x, src.y, src.z);
  if (!Number.isFinite(len) || len <= 1e-12) {
    target.w = 1;
    target.x = 0;
    target.y = 0;
    target.z = 0;
    return;
  }
  target.w = src.w / len;
  target.x = src.x / len;
  target.y = src.y / len;
  target.z = src.z / len;
}

/**
 * Pure-math ballistic visual drop controller for potted balls.
 * Preserves entry inertia, bounces off the leather/well wall, keeps rolling via integrateQuat,
 * and enforces exact torus pocket-lip clearance so the ball never clips the slate rim.
 */
export class BallDropController {
  private readonly pockets: readonly PocketDropZone[];
  private readonly durationSeconds: number;
  private readonly dropDepthMeters: number;
  private readonly states = new Map<number, ActiveDropState>();
  private readonly transforms = new Map<number, MutableBallRenderTransform>();

  constructor(
    pockets: readonly PocketDropZone[],
    options: BallDropControllerOptions = {},
  ) {
    this.pockets = pockets;
    const rawDuration = options.durationSeconds ?? BALL_DROP_DURATION_SECONDS;
    this.durationSeconds = Number.isFinite(rawDuration)
      ? Math.max(1e-4, rawDuration)
      : BALL_DROP_DURATION_SECONDS;
    const rawDepth = options.dropDepthMeters ?? BALL_DROP_DEPTH_METERS;
    this.dropDepthMeters = Number.isFinite(rawDepth)
      ? Math.max(0, rawDepth)
      : BALL_DROP_DEPTH_METERS;
  }

  private writeTransform(
    ballId: number,
    x: number,
    y: number,
    coreZ: number,
    quat: Quat,
    visible: boolean,
  ): void {
    let entry = this.transforms.get(ballId);
    if (!entry) {
      entry = {
        x,
        y,
        coreZ,
        quat: { w: quat.w, x: quat.x, y: quat.y, z: quat.z },
        visible,
      };
      this.transforms.set(ballId, entry);
      return;
    }
    entry.x = x;
    entry.y = y;
    entry.coreZ = coreZ;
    entry.quat.w = quat.w;
    entry.quat.x = quat.x;
    entry.quat.y = quat.y;
    entry.quat.z = quat.z;
    entry.visible = visible;
  }

  private stepBallDropSubstep(
    state: ActiveDropState,
    h: number,
    table: TableDimensions,
  ): void {
    const pocket = state.pocket;
    const rBall = table.ballRadius;
    const restZ = -rBall;
    const rVis = pocket ? pocket.visualRadius : rBall + 0.02;
    const rWellMax = Math.max(0.002, rVis - rBall);

    // 1. Gravity
    state.vz += BALL_DROP_GRAVITY * h;

    // 2. Adaptive gentle guide pull while above the slate rim so zero-speed creeping balls roll in
    // while mid/high-speed entries retain clean straight inertia.
    if (pocket && state.coreZ < 0) {
      const dx = pocket.x - state.x;
      const dy = pocket.y - state.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1e-6) {
        const speed = Math.hypot(state.vx, state.vy);
        const speedFactor = Math.max(0, 1 - speed / 1.4);
        const pull = LIP_PULL_BASE_ACCEL * (0.28 + 0.72 * speedFactor);
        state.vx += (dx / dist) * pull * h;
        state.vy += (dy / dist) * pull * h;
      }
    }

    // 3. Advance position
    state.x += state.vx * h;
    state.y += state.vy * h;
    state.coreZ += state.vz * h;

    // 4. Pocket lip torus constraint + funnel/well wall damped bounce
    if (pocket) {
      let dx = state.x - pocket.x;
      let dy = state.y - pocket.y;
      let dist = Math.hypot(dx, dy);

      if (dist <= rWellMax) {
        state.enteredWell = true;
      } else if (!state.enteredWell) {
        const speed = Math.hypot(state.vx, state.vy);
        const shrinkRate = Math.max(0.35, speed * 0.55);
        state.funnelRadius = Math.max(
          rWellMax,
          Math.min(state.funnelRadius, dist) - shrinkRate * h,
        );
      }

      const boundRadius = state.enteredWell ? rWellMax : state.funnelRadius;
      if (dist > boundRadius && dist > 1e-6) {
        // Project ball strictly back onto the converging funnel or well cylinder wall
        const rx = dx / dist;
        const ry = dy / dist;
        const tx = -ry;
        const ty = rx;

        state.x = pocket.x + rx * boundRadius;
        state.y = pocket.y + ry * boundRadius;
        dx = state.x - pocket.x;
        dy = state.y - pocket.y;
        dist = boundRadius;

        if (dist <= rWellMax) {
          state.enteredWell = true;
        }

        const vr = state.vx * rx + state.vy * ry;
        if (vr > 0) {
          const vt = state.vx * tx + state.vy * ty;
          const nextVr = -vr * BALL_DROP_WALL_RESTITUTION;
          const nextVt = vt * BALL_DROP_WALL_TANGENTIAL_DAMPING;

          state.vx = nextVr * rx + nextVt * tx;
          state.vy = nextVr * ry + nextVt * ty;

          state.omegaX *= WALL_SPIN_DAMPING;
          state.omegaY *= WALL_SPIN_DAMPING;
          state.omegaZ *= WALL_SPIN_DAMPING;

          // Subtle tangential wall tumble coupling
          state.omegaZ += (nextVt / rBall) * 0.22;
          state.omegaX += (ty * nextVt * 0.15) / rBall;
          state.omegaY -= (tx * nextVt * 0.15) / rBall;

          // Never let a wall rebound pop the ball back up out of the well
          if (state.vz < 0) {
            state.vz = 0;
          }
        }
      }

      if (!state.enteredWell && dist > rWellMax) {
        // Exact torus lip height: (rVis - dist)^2 + coreZ^2 >= rBall^2
        const radialGap = Math.max(0, rVis - dist);
        const lipZ =
          dist >= rVis
            ? restZ
            : -Math.sqrt(Math.max(0, rBall * rBall - radialGap * radialGap));

        if (state.coreZ > lipZ) {
          state.coreZ = lipZ;
          if (state.vz > 0) {
            state.vz *= 0.25;
          }
          // Tipping acceleration & soft roll coupling down into the pocket
          const rx = dx / dist;
          const ry = dy / dist;
          const slope = Math.min(1, Math.max(0.25, radialGap / rBall));
          const tipAccel = BALL_DROP_GRAVITY * slope;
          state.vx -= rx * tipAccel * h;
          state.vy -= ry * tipAccel * h;
          // Couple roll over curved rim into angular velocity (+x, +y, +z-down frame)
          state.omegaX += (state.vy / rBall - state.omegaX) * Math.min(1, 10 * h);
          state.omegaY += (-state.vx / rBall - state.omegaY) * Math.min(1, 10 * h);
        }
      }
    }

    // 5. Light angular damping & true 3D quaternion integration
    const spinDecay = Math.exp(-ANGULAR_DAMPING_RATE * h);
    state.omegaX *= spinDecay;
    state.omegaY *= spinDecay;
    state.omegaZ *= spinDecay;

    const nextQ = integrateQuat(
      state.quat,
      state.omegaX,
      state.omegaY,
      state.omegaZ,
      h,
    );
    copyQuatInto(state.quat, nextQ);
  }

  public sync(
    balls: readonly BallSnapshot[],
    dtSeconds: number,
    table: TableDimensions,
  ): ReadonlyMap<number, BallRenderTransform> {
    const safeDt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    const restZ = -table.ballRadius;
    const bottomZ = restZ + this.dropDepthMeters;

    for (const ball of balls) {
      let state = this.states.get(ball.id);

      if (!state) {
        state = {
          phase: ball.potted ? "settled-potted" : "on-table",
          elapsed: ball.potted ? this.durationSeconds : 0,
          x: ball.x,
          y: ball.y,
          coreZ: ball.potted ? bottomZ : restZ,
          vx: 0,
          vy: 0,
          vz: 0,
          omegaX: 0,
          omegaY: 0,
          omegaZ: 0,
          quat: { w: ball.quat.w, x: ball.quat.x, y: ball.quat.y, z: ball.quat.z },
          enteredWell: ball.potted,
          funnelRadius: 0,
          pocket: ball.potted ? findNearestPocket(ball.x, ball.y, this.pockets) : null,
          lastVx: ball.vx,
          lastVy: ball.vy,
          lastOmegaX: ball.omegaX,
          lastOmegaY: ball.omegaY,
          lastOmegaZ: ball.omegaZ,
        };
        copyQuatInto(state.quat, ball.quat);
        this.states.set(ball.id, state);
      } else if (state.phase === "on-table" && ball.potted) {
        const pocket = findNearestPocket(ball.x, ball.y, this.pockets);
        const curSpeed = Math.hypot(ball.vx, ball.vy);
        let entryVx = curSpeed > 1e-6 ? ball.vx : state.lastVx;
        let entryVy = curSpeed > 1e-6 ? ball.vy : state.lastVy;
        const entrySpeed = Math.hypot(entryVx, entryVy);
        if (entrySpeed > BALL_DROP_MAX_ENTRY_SPEED) {
          const scale = BALL_DROP_MAX_ENTRY_SPEED / entrySpeed;
          entryVx *= scale;
          entryVy *= scale;
        }

        const curOmega = Math.hypot(ball.omegaX, ball.omegaY, ball.omegaZ);
        const entryWx = curOmega > 1e-6 ? ball.omegaX : state.lastOmegaX;
        const entryWy = curOmega > 1e-6 ? ball.omegaY : state.lastOmegaY;
        const entryWz = curOmega > 1e-6 ? ball.omegaZ : state.lastOmegaZ;

        const rWellMax = pocket
          ? Math.max(0.002, pocket.visualRadius - table.ballRadius)
          : 0.02;
        const dist = pocket ? Math.hypot(ball.x - pocket.x, ball.y - pocket.y) : 0;

        state.phase = "dropping";
        state.elapsed = 0;
        state.x = ball.x;
        state.y = ball.y;
        state.coreZ = restZ;
        state.vx = entryVx;
        state.vy = entryVy;
        state.vz = 0;
        state.omegaX = entryWx;
        state.omegaY = entryWy;
        state.omegaZ = entryWz;
        copyQuatInto(state.quat, ball.quat);
        state.pocket = pocket;
        state.enteredWell = dist <= rWellMax;
        state.funnelRadius = Math.max(rWellMax, dist);
      } else if (state.phase !== "on-table" && !ball.potted) {
        state.phase = "on-table";
        state.elapsed = 0;
        state.x = ball.x;
        state.y = ball.y;
        state.coreZ = restZ;
        state.vx = 0;
        state.vy = 0;
        state.vz = 0;
        state.omegaX = 0;
        state.omegaY = 0;
        state.omegaZ = 0;
        copyQuatInto(state.quat, ball.quat);
        state.pocket = null;
        state.enteredWell = false;
        state.funnelRadius = 0;
        state.lastVx = ball.vx;
        state.lastVy = ball.vy;
        state.lastOmegaX = ball.omegaX;
        state.lastOmegaY = ball.omegaY;
        state.lastOmegaZ = ball.omegaZ;
      }

      if (state.phase === "on-table") {
        state.x = ball.x;
        state.y = ball.y;
        state.coreZ = restZ;
        copyQuatInto(state.quat, ball.quat);
        state.lastVx = ball.vx;
        state.lastVy = ball.vy;
        state.lastOmegaX = ball.omegaX;
        state.lastOmegaY = ball.omegaY;
        state.lastOmegaZ = ball.omegaZ;
        this.writeTransform(ball.id, state.x, state.y, restZ, state.quat, true);
        continue;
      }

      if (state.phase === "dropping") {
        let remaining = safeDt;
        const maxSteps = 240;
        let steps = 0;
        while (remaining > 1e-9 && steps < maxSteps) {
          const h = Math.min(remaining, BALL_DROP_SUBSTEP_SECONDS);
          this.stepBallDropSubstep(state, h, table);
          state.elapsed += h;
          remaining -= h;
          steps += 1;

          if (state.coreZ >= bottomZ || state.elapsed >= this.durationSeconds) {
            state.phase = "settled-potted";
            state.coreZ = Math.min(state.coreZ, bottomZ);
            break;
          }
        }

        if (state.phase === "settled-potted") {
          this.writeTransform(ball.id, state.x, state.y, state.coreZ, state.quat, false);
        } else {
          this.writeTransform(ball.id, state.x, state.y, state.coreZ, state.quat, true);
        }
        continue;
      }

      this.writeTransform(ball.id, state.x, state.y, state.coreZ, state.quat, false);
    }

    return this.transforms;
  }

  public getTransform(ballId: number): BallRenderTransform | undefined {
    return this.transforms.get(ballId);
  }

  public reset(): void {
    this.states.clear();
    this.transforms.clear();
  }
}
