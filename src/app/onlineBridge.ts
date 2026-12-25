import { createShotReplayRecord, type ShotReplayRecord } from "../core/shotReplay";
import type {
  ColorBallKind,
  CueTipOffset,
  MatchFoulDecisionAction,
  MatchSnapshot,
  PhysicsEvent,
  PlayerSeat,
} from "../core/types";
import { createOnlineShotReplayer, type OnlineShotReplayer } from "../net/onlineReplay";
import type {
  ClientToServerMessage,
  OnlineStrikeInput,
  OpponentPreviewMessage,
  RoomStatePayload,
  ServerToClientMessage,
} from "../shared/protocol";
import type { GuidelineLevel } from "./guidelinePolicy";
import {
  projectMatchSnapshotToView,
  type LocalMatchConfig,
  type UnifiedSessionView,
} from "./sessionAdapter";

export const ONLINE_SYNC_THROTTLE_MS = 50;

export type OnlineBridgeConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

export interface OpponentAimPreviewState {
  readonly seat: PlayerSeat;
  readonly angleRad: number;
  readonly power: number;
  readonly isLocked: boolean;
  readonly tipOffset: CueTipOffset;
  readonly elevationRad: number;
}

export interface OpponentPlacementPreviewState {
  readonly seat: PlayerSeat;
  readonly x: number;
  readonly y: number;
}

export interface PendingThrustShot {
  readonly shotSeq: number;
  readonly strikerSeat: PlayerSeat;
  readonly shot: OnlineStrikeInput;
  readonly preShotSnapshot: MatchSnapshot;
  readonly epoch: number;
  settledRoom: RoomStatePayload | null;
  deferredRoomUpdate: RoomStatePayload | null;
  hasPostShotRoomUpdate: boolean;
  deferredPreview?: OpponentPreviewMessage;
}

export interface OnlineShotStartEvent {
  readonly shotSeq: number;
  readonly strikerSeat: PlayerSeat;
  readonly shot: OnlineStrikeInput;
  readonly preShotSnapshot: MatchSnapshot;
  readonly epoch: number;
}

export interface OnlineConfirmImpactResult {
  readonly shotSeq: number;
  readonly replayRecord: ShotReplayRecord | null;
  readonly events: readonly PhysicsEvent[];
  readonly visualSnapshot: MatchSnapshot | null;
  readonly finished: boolean;
  readonly settledRoom: RoomStatePayload | null;
}

export interface OnlineStepReplayResult {
  readonly visualSnapshot: MatchSnapshot;
  readonly events: readonly PhysicsEvent[];
  readonly finished: boolean;
  readonly settledRoom: RoomStatePayload | null;
  readonly roomApplied: boolean;
  readonly prevMatchActiveSeat: PlayerSeat | null;
  readonly nextMatchActiveSeat: PlayerSeat | null;
  readonly isCleanTurnSwitch: boolean;
}

export interface OnlineBridgeStateSnapshot {
  readonly epoch: number;
  readonly connectionState: OnlineBridgeConnectionState;
  readonly room: RoomStatePayload | null;
  readonly mySeat: PlayerSeat | null;
  readonly awaitingStrikeAck: boolean;
  readonly isThrustPending: boolean;
  readonly isReplaying: boolean;
  readonly lanInviteHosts: readonly string[];
  readonly errorText: string | null;
  readonly opponentAim: OpponentAimPreviewState | null;
  readonly opponentPlacement: OpponentPlacementPreviewState | null;
}

export interface OnlineBridgeCallbacks {
  readonly onStateChange?: () => void;
  readonly onShotStarted?: (event: OnlineShotStartEvent) => void;
  readonly onAbortThrust?: (room: RoomStatePayload | null) => void;
  readonly onRoomApplied?: (
    room: RoomStatePayload,
    meta: { readonly frameChanged: boolean; readonly conceded: boolean; readonly resetAim: boolean },
  ) => void;
  readonly onReplaySettled?: (result: OnlineStepReplayResult) => void;
  readonly onFatalSessionError?: (code: string, message: string) => void;
}

export interface OnlineMatchBridgeOptions {
  readonly sendMessage: (msg: ClientToServerMessage) => boolean;
  readonly now?: () => number;
  readonly throttleMs?: number;
  readonly replayer?: OnlineShotReplayer;
  readonly callbacks?: OnlineBridgeCallbacks;
}

const FATAL_SESSION_ERRORS = new Set([
  "ROOM_NOT_FOUND",
  "INVALID_TOKEN",
  "RECONNECT_EXPIRED",
]);

function roomToMatchConfig(room: RoomStatePayload): LocalMatchConfig {
  return {
    playerNames: [
      room.seats[0]?.name ?? "玩家 1",
      room.seats[1]?.name ?? "玩家 2",
    ],
    bestOf: room.settings.bestOf,
    openingChoice: room.settings.openingChoice,
    guidelineLevel: room.settings.guidelineLevel,
  };
}

function isFrameChangedOrConceded(
  prevSnap: MatchSnapshot | null,
  nextRoom: RoomStatePayload,
): { readonly frameChanged: boolean; readonly concededNow: boolean } {
  const nextSnap = nextRoom.snapshot;
  const frameChanged =
    Boolean(prevSnap && nextSnap) &&
    nextSnap!.match.frameNumber !== prevSnap!.match.frameNumber;
  const concededNow =
    nextSnap?.match.lastFrameSummary?.reason === "conceded" &&
    prevSnap?.match.lastFrameSummary?.reason !== "conceded";
  return { frameChanged, concededNow };
}

function cloneOpponentPreview(
  preview: OpponentPreviewMessage,
): {
  readonly aim: OpponentAimPreviewState | null;
  readonly placement: OpponentPlacementPreviewState | null;
} {
  if (preview.type === "opponent_aim") {
    return {
      aim: {
        seat: preview.seat,
        angleRad: preview.angleRad,
        power: preview.power,
        isLocked: preview.isLocked,
        tipOffset: { x: preview.tipOffset.x, y: preview.tipOffset.y },
        elevationRad:
          typeof preview.elevationRad === "number" && Number.isFinite(preview.elevationRad)
            ? preview.elevationRad
            : 0,
      },
      placement: null,
    };
  }
  return {
    aim: null,
    placement: {
      seat: preview.seat,
      x: preview.x,
      y: preview.y,
    },
  };
}

export interface OnlineMatchBridge {
  getState(): OnlineBridgeStateSnapshot;
  isActive(): boolean;
  isPlaying(): boolean;
  isWaiting(): boolean;
  isMyTurn(): boolean;
  isReplaying(): boolean;
  isThrustPending(): boolean;
  getEpoch(): number;
  getRoom(): RoomStatePayload | null;
  getMySeat(): PlayerSeat | null;
  getVisualSnapshot(): MatchSnapshot | null;
  getUnifiedView(practiceGuideline: GuidelineLevel): UnifiedSessionView | null;
  getOpponentAim(): OpponentAimPreviewState | null;
  getOpponentPlacement(): OpponentPlacementPreviewState | null;

  setConnectionState(state: OnlineBridgeConnectionState): void;
  setError(message: string | null): void;
  clearError(): void;
  handleServerMessage(msg: ServerToClientMessage): void;

  confirmImpact(shotSeq: number, expectedEpoch: number): OnlineConfirmImpactResult | null;
  stepReplay(dtSeconds: number, timeScale?: number): OnlineStepReplayResult | null;
  abortPendingAndReset(): void;
  reset(): void;

  sendAimSync(
    angleRad: number,
    power: number,
    isLocked: boolean,
    tipOffset: CueTipOffset,
    elevationRad?: number,
    force?: boolean,
  ): boolean;
  sendPlacementSync(x: number, y: number, force?: boolean): boolean;
  sendPlaceCueBall(x: number, y: number): boolean;
  sendNominateColor(color: ColorBallKind): boolean;
  sendNominateFreeBall(ballId: number): boolean;
  sendStrike(shot: OnlineStrikeInput): boolean;
  sendFoulDecision(action: MatchFoulDecisionAction): boolean;
  sendConcedeFrame(): boolean;
  sendReadyNextFrame(): boolean;
  sendRequestRematch(): boolean;
}

/**
 * Pure, DOM-free, Node-free, Three.js-free online match bridge managing:
 * - authoritative room state & seat permissions
 * - awaitingStrikeAck anti-double-shot guard
 * - pendingThrustShot race buffer during the 55-85ms cue thrust animation
 * - OnlineShotReplayer 60fps local physics replay & seamless reconciliation
 * - 50ms throttled aim_sync / placement_sync outgoing packets
 */
export function createOnlineMatchBridge(
  options: OnlineMatchBridgeOptions,
): OnlineMatchBridge {
  const sendMessage = options.sendMessage;
  const now = options.now ?? (() => Date.now());
  const throttleMs = options.throttleMs ?? ONLINE_SYNC_THROTTLE_MS;
  const replayer = options.replayer ?? createOnlineShotReplayer();
  const callbacks = options.callbacks ?? {};

  let epoch = 0;
  let connectionState: OnlineBridgeConnectionState = "disconnected";
  let room: RoomStatePayload | null = null;
  let mySeat: PlayerSeat | null = null;
  let awaitingStrikeAck = false;
  let pendingThrustShot: PendingThrustShot | null = null;
  let replayVisualSnapshot: MatchSnapshot | null = null;
  let lanInviteHosts: readonly string[] = [];
  let errorText: string | null = null;
  let opponentAim: OpponentAimPreviewState | null = null;
  let opponentPlacement: OpponentPlacementPreviewState | null = null;

  let lastAimSyncAtMs = -Infinity;
  let lastAimSyncLocked: boolean | null = null;
  let lastPlacementSyncAtMs = -Infinity;

  const notify = (): void => {
    callbacks.onStateChange?.();
  };

  const resetThrottle = (): void => {
    lastAimSyncAtMs = -Infinity;
    lastAimSyncLocked = null;
    lastPlacementSyncAtMs = -Infinity;
  };

  const clearPreviews = (): void => {
    opponentAim = null;
    opponentPlacement = null;
  };

  const applyOpponentPreview = (preview: OpponentPreviewMessage): void => {
    if (mySeat !== null && preview.seat === mySeat) {
      return;
    }
    const next = cloneOpponentPreview(preview);
    opponentAim = next.aim;
    opponentPlacement = next.placement;
  };

  const isMyTurnNow = (): boolean => {
    const snap = replayVisualSnapshot ?? room?.snapshot ?? null;
    if (!room || room.status !== "playing" || !snap || mySeat === null) {
      return false;
    }
    const actorSeat: PlayerSeat =
      snap.phase === "FOUL_DECISION"
        ? (snap.match.pendingFoulDecision?.decisionSeat ?? snap.match.activeSeat)
        : snap.match.activeSeat;
    return actorSeat === mySeat;
  };

  const applyAuthoritativeRoom = (
    nextRoom: RoomStatePayload,
    optionsOverride?: { readonly forceResetAim?: boolean; readonly clearReplay?: boolean },
  ): void => {
    const prevSnap = room?.snapshot ?? null;
    const { frameChanged, concededNow } = isFrameChangedOrConceded(prevSnap, nextRoom);
    const waitingNow = nextRoom.status === "waiting";
    const seatSwitched =
      Boolean(prevSnap && nextRoom.snapshot) &&
      prevSnap!.match.activeSeat !== nextRoom.snapshot!.match.activeSeat;
    const phaseChanged =
      Boolean(prevSnap && nextRoom.snapshot) &&
      prevSnap!.phase !== nextRoom.snapshot!.phase;

    if (optionsOverride?.clearReplay) {
      replayer.clear();
      replayVisualSnapshot = null;
    } else if (!replayer.isActive()) {
      replayVisualSnapshot = null;
    }
    if (frameChanged || concededNow || waitingNow || optionsOverride?.forceResetAim) {
      epoch += 1;
      awaitingStrikeAck = false;
      pendingThrustShot = null;
      replayer.clear();
      replayVisualSnapshot = null;
      resetThrottle();
    }

    room = nextRoom;
    const nextSnap = nextRoom.snapshot;
    if (waitingNow || !nextSnap || nextSnap.phase !== "AIMING") {
      opponentAim = null;
    } else if (mySeat !== null && nextSnap.match.activeSeat === mySeat) {
      opponentAim = null;
    }
    if (waitingNow || !nextSnap || nextSnap.phase !== "PLACING_CUE_BALL") {
      opponentPlacement = null;
    } else if (mySeat !== null && nextSnap.match.activeSeat === mySeat) {
      opponentPlacement = null;
    }

    const resetAim =
      frameChanged ||
      concededNow ||
      seatSwitched ||
      (phaseChanged && nextSnap?.phase === "AIMING") ||
      Boolean(optionsOverride?.forceResetAim);

    callbacks.onRoomApplied?.(nextRoom, {
      frameChanged,
      conceded: concededNow,
      resetAim,
    });
  };

  const abortThrustAndApply = (nextRoom: RoomStatePayload | null): void => {
    pendingThrustShot = null;
    replayer.clear();
    replayVisualSnapshot = null;
    awaitingStrikeAck = false;
    epoch += 1;
    clearPreviews();
    resetThrottle();
    if (nextRoom) {
      room = nextRoom;
    }
    callbacks.onAbortThrust?.(nextRoom);
    if (nextRoom) {
      callbacks.onRoomApplied?.(nextRoom, {
        frameChanged: true,
        conceded: nextRoom.snapshot?.match.lastFrameSummary?.reason === "conceded",
        resetAim: true,
      });
    }
  };

  const handleRoomUpdated = (nextRoom: RoomStatePayload): void => {
    if (pendingThrustShot !== null) {
      const pending = pendingThrustShot;
      if (nextRoom.shotSeq < pending.shotSeq) {
        return;
      }
      const { frameChanged, concededNow } = isFrameChangedOrConceded(
        pending.preShotSnapshot,
        nextRoom,
      );
      if (
        nextRoom.shotSeq > pending.shotSeq ||
        frameChanged ||
        concededNow ||
        nextRoom.status === "waiting"
      ) {
        abortThrustAndApply(nextRoom);
        notify();
        return;
      }
      pending.deferredRoomUpdate = nextRoom;
      pending.hasPostShotRoomUpdate = true;
      notify();
      return;
    }

    if (replayer.isActive()) {
      const action = replayer.reconcileRoomUpdate(nextRoom);
      if (action === "ignore-stale") {
        return;
      }
      if (action === "deferred") {
        // Keep latest seat summaries / connection flags in mind, defer board state until settle
        if (room) {
          room = {
            ...room,
            seats: nextRoom.seats,
          };
        }
        notify();
        return;
      }
      // abort-and-apply
      replayVisualSnapshot = null;
      applyAuthoritativeRoom(nextRoom, { forceResetAim: true, clearReplay: true });
      notify();
      return;
    }

    if (room && nextRoom.shotSeq < room.shotSeq) {
      return;
    }

    awaitingStrikeAck = false;
    applyAuthoritativeRoom(nextRoom);
    notify();
  };

  const handleServerMessage = (msg: ServerToClientMessage): void => {
    switch (msg.type) {
      case "pong":
        return;

      case "room_joined": {
        errorText = null;
        mySeat = msg.seat;
        lanInviteHosts = msg.lanInviteHosts ?? [];
        awaitingStrikeAck = false;
        pendingThrustShot = null;
        replayer.clear();
        replayVisualSnapshot = null;
        clearPreviews();
        resetThrottle();
        epoch += 1;
        applyAuthoritativeRoom(msg.room, { forceResetAim: true, clearReplay: true });
        notify();
        return;
      }

      case "room_updated": {
        handleRoomUpdated(msg.room);
        return;
      }

      case "opponent_connection": {
        if (room) {
          const nextSeats: [RoomStatePayload["seats"][0], RoomStatePayload["seats"][1]] = [
            room.seats[0],
            room.seats[1],
          ];
          const existing = nextSeats[msg.seat];
          if (existing) {
            nextSeats[msg.seat] = {
              ...existing,
              connected: msg.connected,
              leftRoom: msg.leftRoom ?? existing.leftRoom,
            };
          }
          room = { ...room, seats: nextSeats };
          notify();
        }
        return;
      }

      case "opponent_aim":
      case "opponent_placement": {
        if (mySeat !== null && msg.seat === mySeat) {
          return;
        }
        if (pendingThrustShot !== null) {
          pendingThrustShot.deferredPreview = msg;
          return;
        }
        if (replayer.isActive()) {
          replayer.deferOpponentPreview(msg);
          return;
        }
        applyOpponentPreview(msg);
        notify();
        return;
      }

      case "shot_started": {
        errorText = null;
        awaitingStrikeAck = false;
        clearPreviews();
        resetThrottle();

        // If a previous thrust or replay was somehow still running, abort cleanly first
        if (pendingThrustShot !== null || replayer.isActive()) {
          abortThrustAndApply(null);
        }

        const startEvent: OnlineShotStartEvent = {
          shotSeq: msg.shotSeq,
          strikerSeat: msg.strikerSeat,
          shot: msg.shot,
          preShotSnapshot: msg.preShotSnapshot,
          epoch,
        };
        pendingThrustShot = {
          ...startEvent,
          settledRoom: null,
          deferredRoomUpdate: null,
          hasPostShotRoomUpdate: false,
        };
        callbacks.onShotStarted?.(startEvent);
        notify();
        return;
      }

      case "shot_settled": {
        if (pendingThrustShot !== null) {
          if (msg.shotSeq < pendingThrustShot.shotSeq) {
            return;
          }
          if (msg.shotSeq === pendingThrustShot.shotSeq) {
            if (!pendingThrustShot.hasPostShotRoomUpdate) {
              pendingThrustShot.settledRoom = msg.room;
            }
            notify();
            return;
          }
          // Newer shot_settled arrived mid-thrust: abort stale thrust and apply authoritative room
          abortThrustAndApply(msg.room);
          notify();
          return;
        }
        if (replayer.isActive()) {
          const activeSeq = replayer.getShotSeq();
          if (msg.shotSeq < activeSeq) {
            return;
          }
          if (msg.shotSeq === activeSeq) {
            replayer.setSettledRoom(msg.shotSeq, msg.room);
            return;
          }
        }
        if (room && msg.shotSeq < room.shotSeq) {
          return;
        }
        awaitingStrikeAck = false;
        applyAuthoritativeRoom(msg.room);
        notify();
        return;
      }

      case "error": {
        awaitingStrikeAck = false;
        errorText = msg.message;
        if (FATAL_SESSION_ERRORS.has(msg.code)) {
          pendingThrustShot = null;
          replayer.clear();
          replayVisualSnapshot = null;
          room = null;
          mySeat = null;
          lanInviteHosts = [];
          clearPreviews();
          resetThrottle();
          epoch += 1;
          callbacks.onFatalSessionError?.(msg.code, msg.message);
        }
        notify();
        return;
      }
    }
  };

  const confirmImpact = (
    shotSeq: number,
    expectedEpoch: number,
  ): OnlineConfirmImpactResult | null => {
    const pending = pendingThrustShot;
    if (!pending) {
      return null;
    }
    if (pending.shotSeq !== shotSeq || pending.epoch !== expectedEpoch || epoch !== expectedEpoch) {
      return null;
    }
    pendingThrustShot = null;

    const replayRecord = createShotReplayRecord(
      pending.preShotSnapshot.balls,
      pending.shot,
      pending.preShotSnapshot.table,
      pending.preShotSnapshot.physics,
    );

    const strikeEv = replayer.start(
      pending.shotSeq,
      pending.preShotSnapshot,
      pending.shot,
    );

    if (!replayer.isActive()) {
      const targetRoom = pending.deferredRoomUpdate ?? pending.settledRoom;
      if (targetRoom) {
        applyAuthoritativeRoom(targetRoom);
      }
      if (pending.deferredPreview) {
        applyOpponentPreview(pending.deferredPreview);
      }
      notify();
      return {
        shotSeq: pending.shotSeq,
        replayRecord,
        events: strikeEv ? [strikeEv] : [],
        visualSnapshot: targetRoom?.snapshot ?? pending.preShotSnapshot,
        finished: true,
        settledRoom: targetRoom,
      };
    }

    if (pending.settledRoom) {
      replayer.setSettledRoom(pending.shotSeq, pending.settledRoom);
    }
    if (pending.deferredRoomUpdate) {
      const action = replayer.reconcileRoomUpdate(pending.deferredRoomUpdate);
      if (action === "abort-and-apply") {
        replayVisualSnapshot = null;
        applyAuthoritativeRoom(pending.deferredRoomUpdate, {
          forceResetAim: true,
          clearReplay: true,
        });
        notify();
        return {
          shotSeq: pending.shotSeq,
          replayRecord,
          events: [],
          visualSnapshot: pending.deferredRoomUpdate.snapshot,
          finished: true,
          settledRoom: pending.deferredRoomUpdate,
        };
      }
    }
    if (pending.deferredPreview) {
      replayer.deferOpponentPreview(pending.deferredPreview);
    }

    // Consume initial cue_strike event immediately at t=0 so audio & visual trigger exactly once
    const firstStep = replayer.step(0, 1);
    if (!firstStep) {
      replayVisualSnapshot = null;
      notify();
      return {
        shotSeq: pending.shotSeq,
        replayRecord,
        events: strikeEv ? [strikeEv] : [],
        visualSnapshot: null,
        finished: true,
        settledRoom: pending.deferredRoomUpdate ?? pending.settledRoom,
      };
    }

    replayVisualSnapshot = firstStep.snapshot;
    if (firstStep.finished) {
      replayVisualSnapshot = null;
      const targetRoom = firstStep.settledRoom ?? pending.deferredRoomUpdate ?? pending.settledRoom;
      if (targetRoom) {
        applyAuthoritativeRoom(targetRoom);
      }
      if (firstStep.opponentPreview) {
        applyOpponentPreview(firstStep.opponentPreview);
      }
    }

    notify();
    return {
      shotSeq: pending.shotSeq,
      replayRecord,
      events: firstStep.events,
      visualSnapshot: firstStep.snapshot,
      finished: firstStep.finished,
      settledRoom: firstStep.settledRoom,
    };
  };

  const stepReplay = (dtSeconds: number, timeScale = 1): OnlineStepReplayResult | null => {
    if (!replayer.isActive()) {
      return null;
    }
    const prevActiveSeat = room?.snapshot?.match.activeSeat ?? null;
    const stepRes = replayer.step(dtSeconds, timeScale);
    if (!stepRes) {
      return null;
    }

    if (!stepRes.finished) {
      replayVisualSnapshot = stepRes.snapshot;
      return {
        visualSnapshot: stepRes.snapshot,
        events: stepRes.events,
        finished: false,
        settledRoom: null,
        roomApplied: false,
        prevMatchActiveSeat: prevActiveSeat,
        nextMatchActiveSeat: prevActiveSeat,
        isCleanTurnSwitch: false,
      };
    }

    const settledRoom = stepRes.settledRoom;
    let roomApplied = false;
    if (settledRoom) {
      replayVisualSnapshot = null;
      applyAuthoritativeRoom(settledRoom);
      roomApplied = true;
    } else {
      // High-latency guard: keep the final settled visual frame instead of snapping back to pre-shot snapshot
      replayVisualSnapshot = stepRes.snapshot;
    }
    if (stepRes.opponentPreview) {
      applyOpponentPreview(stepRes.opponentPreview);
    }

    const nextSnap = settledRoom?.snapshot ?? room?.snapshot ?? null;
    const nextActiveSeat = nextSnap?.match.activeSeat ?? null;
    const isCleanTurnSwitch =
      nextSnap !== null &&
      nextSnap.phase === "AIMING" &&
      prevActiveSeat !== null &&
      nextActiveSeat !== null &&
      prevActiveSeat !== nextActiveSeat &&
      nextSnap.match.lastOutcome !== null &&
      !nextSnap.match.lastOutcome.isFoul &&
      nextSnap.match.lastOutcome.pointsScored === 0;

    const result: OnlineStepReplayResult = {
      visualSnapshot: stepRes.snapshot,
      events: stepRes.events,
      finished: true,
      settledRoom,
      roomApplied,
      prevMatchActiveSeat: prevActiveSeat,
      nextMatchActiveSeat: nextActiveSeat,
      isCleanTurnSwitch,
    };
    callbacks.onReplaySettled?.(result);
    notify();
    return result;
  };

  const reset = (): void => {
    epoch += 1;
    connectionState = "disconnected";
    room = null;
    mySeat = null;
    awaitingStrikeAck = false;
    pendingThrustShot = null;
    replayer.clear();
    replayVisualSnapshot = null;
    lanInviteHosts = [];
    errorText = null;
    clearPreviews();
    resetThrottle();
    notify();
  };

  const abortPendingAndReset = (): void => {
    epoch += 1;
    awaitingStrikeAck = false;
    pendingThrustShot = null;
    replayer.clear();
    replayVisualSnapshot = null;
    clearPreviews();
    resetThrottle();
    callbacks.onAbortThrust?.(room);
    notify();
  };

  const getUnifiedView = (practiceGuideline: GuidelineLevel): UnifiedSessionView | null => {
    if (!room || room.status !== "playing" || !room.snapshot || mySeat === null) {
      return null;
    }
    const activeSnapshot = replayVisualSnapshot ?? room.snapshot;
    const lockedGuideline = room.settings.guidelineLevel;
    return projectMatchSnapshotToView(activeSnapshot, {
      mode: "online-match",
      epoch,
      matchConfig: roomToMatchConfig(room),
      practiceGuideline,
      matchGuideline: lockedGuideline,
      mySeat,
    });
  };

  return {
    getState(): OnlineBridgeStateSnapshot {
      return {
        epoch,
        connectionState,
        room,
        mySeat,
        awaitingStrikeAck,
        isThrustPending: pendingThrustShot !== null,
        isReplaying: replayer.isActive(),
        lanInviteHosts,
        errorText,
        opponentAim,
        opponentPlacement,
      };
    },
    isActive(): boolean {
      return room !== null;
    },
    isPlaying(): boolean {
      return room !== null && room.status === "playing" && room.snapshot !== null;
    },
    isWaiting(): boolean {
      return room !== null && room.status === "waiting";
    },
    isMyTurn: isMyTurnNow,
    isReplaying(): boolean {
      return replayer.isActive();
    },
    isThrustPending(): boolean {
      return pendingThrustShot !== null;
    },
    getEpoch(): number {
      return epoch;
    },
    getRoom(): RoomStatePayload | null {
      return room;
    },
    getMySeat(): PlayerSeat | null {
      return mySeat;
    },
    getVisualSnapshot(): MatchSnapshot | null {
      return replayVisualSnapshot ?? room?.snapshot ?? null;
    },
    getUnifiedView,
    getOpponentAim(): OpponentAimPreviewState | null {
      return opponentAim;
    },
    getOpponentPlacement(): OpponentPlacementPreviewState | null {
      return opponentPlacement;
    },

    setConnectionState(next: OnlineBridgeConnectionState): void {
      if (connectionState !== next) {
        connectionState = next;
        notify();
      }
    },
    setError(message: string | null): void {
      errorText = message;
      notify();
    },
    clearError(): void {
      if (errorText !== null) {
        errorText = null;
        notify();
      }
    },
    handleServerMessage,

    confirmImpact,
    stepReplay,
    abortPendingAndReset,
    reset,

    sendAimSync(
      angleRad: number,
      power: number,
      isLocked: boolean,
      tipOffset: CueTipOffset,
      _elevationRad = 0,
      force = false,
    ): boolean {
      if (
        !isMyTurnNow() ||
        awaitingStrikeAck ||
        pendingThrustShot !== null ||
        replayer.isActive()
      ) {
        return false;
      }
      if (room?.snapshot?.phase !== "AIMING") {
        return false;
      }
      if (!Number.isFinite(angleRad) || !Number.isFinite(power)) {
        return false;
      }
      const t = now();
      const lockChanged = lastAimSyncLocked !== null && lastAimSyncLocked !== isLocked;
      if (!force && !lockChanged && t - lastAimSyncAtMs < throttleMs) {
        return false;
      }
      const ok = sendMessage({
        type: "aim_sync",
        angleRad,
        power: Math.min(1, Math.max(0, power)),
        isLocked,
        tipOffset: {
          x: Math.min(1, Math.max(-1, tipOffset.x)),
          y: Math.min(1, Math.max(-1, tipOffset.y)),
        },
        elevationRad: 0,
      });
      if (ok) {
        lastAimSyncAtMs = t;
        lastAimSyncLocked = isLocked;
      }
      return ok;
    },
    sendPlacementSync(x: number, y: number, force = false): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      if (room?.snapshot?.phase !== "PLACING_CUE_BALL") {
        return false;
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return false;
      }
      const t = now();
      if (!force && t - lastPlacementSyncAtMs < throttleMs) {
        return false;
      }
      const ok = sendMessage({ type: "placement_sync", x, y });
      if (ok) {
        lastPlacementSyncAtMs = t;
      }
      return ok;
    },
    sendPlaceCueBall(x: number, y: number): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      if (room?.snapshot?.phase !== "PLACING_CUE_BALL") {
        return false;
      }
      return sendMessage({ type: "place_cue_ball", x, y });
    },
    sendNominateColor(color: ColorBallKind): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      if (room?.snapshot?.phase !== "AIMING") {
        return false;
      }
      return sendMessage({ type: "nominate_color", color });
    },
    sendNominateFreeBall(ballId: number): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      if (room?.snapshot?.phase !== "AIMING") {
        return false;
      }
      return sendMessage({ type: "nominate_free_ball", ballId });
    },
    sendStrike(shot: OnlineStrikeInput): boolean {
      if (
        !isMyTurnNow() ||
        awaitingStrikeAck ||
        pendingThrustShot !== null ||
        replayer.isActive()
      ) {
        return false;
      }
      const snap = room?.snapshot;
      if (!snap || snap.phase !== "AIMING") {
        return false;
      }
      if (snap.match.isFreeBallActive && snap.match.freeBallBallId === null) {
        return false;
      }
      if (!Number.isFinite(shot.angleRad) || !Number.isFinite(shot.power) || shot.power <= 0) {
        return false;
      }
      const cleanShot: OnlineStrikeInput = {
        angleRad: shot.angleRad,
        power: Math.min(1, Math.max(0.01, shot.power)),
        tipOffset: shot.tipOffset ?? { x: 0, y: 0 },
        nominatedColor: shot.nominatedColor,
        elevationRad: 0,
      };
      const ok = sendMessage({ type: "strike", shot: cleanShot });
      if (ok) {
        awaitingStrikeAck = true;
        notify();
      }
      return ok;
    },
    sendFoulDecision(action: MatchFoulDecisionAction): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      if (room?.snapshot?.phase !== "FOUL_DECISION") {
        return false;
      }
      return sendMessage({ type: "foul_decision", action });
    },
    sendConcedeFrame(): boolean {
      if (!isMyTurnNow() || pendingThrustShot !== null || replayer.isActive()) {
        return false;
      }
      const phase = room?.snapshot?.phase;
      if (!phase || phase === "SIMULATING" || phase === "FRAME_OVER" || phase === "MATCH_OVER") {
        return false;
      }
      return sendMessage({ type: "concede_frame" });
    },
    sendReadyNextFrame(): boolean {
      if (room?.snapshot?.phase !== "FRAME_OVER") {
        return false;
      }
      return sendMessage({ type: "ready_next_frame" });
    },
    sendRequestRematch(): boolean {
      if (room?.snapshot?.phase !== "MATCH_OVER") {
        return false;
      }
      return sendMessage({ type: "request_rematch" });
    },
  };
}
