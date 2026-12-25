import { describe, expect, it, vi } from "vitest";
import { createOnlineMatchBridge, type OnlineShotStartEvent } from "../src/app/onlineBridge";
import { createMatchSession } from "../src/core/matchSession";
import { isLikelyStaticHosting } from "../src/net/onlineClient";
import type { ClientToServerMessage, RoomStatePayload } from "../src/shared/protocol";

function makeRoom(
  snapshot: NonNullable<RoomStatePayload["snapshot"]>,
  shotSeq: number,
  guidelineLevel: RoomStatePayload["settings"]["guidelineLevel"] = "hardcore",
): RoomStatePayload {
  return {
    roomCode: "ABCD",
    status: "playing",
    settings: { bestOf: 3, openingChoice: 0, guidelineLevel },
    seats: [
      { seat: 0, name: "房主", connected: true, readyForNext: false },
      { seat: 1, name: "挑战者", connected: true, readyForNext: false },
    ],
    shotSeq,
    snapshot,
  };
}

describe("onlineBridge & isLikelyStaticHosting", () => {
  it("detects static hosting environments accurately", () => {
    expect(isLikelyStaticHosting("user.github.io", "https:")).toBe(true);
    expect(isLikelyStaticHosting("my-game.pages.dev", "https:")).toBe(true);
    expect(isLikelyStaticHosting("snooker.netlify.app", "https:")).toBe(true);
    expect(isLikelyStaticHosting("snooker.vercel.app", "https:")).toBe(true);
    expect(isLikelyStaticHosting("", "file:")).toBe(true);
    // Env override disables static-hosting warning
    expect(isLikelyStaticHosting("user.github.io", "https:", "wss://ws.example.com/ws")).toBe(false);
    // Local LAN / self-hosted origins are not static hosting
    expect(isLikelyStaticHosting("localhost", "http:")).toBe(false);
    expect(isLikelyStaticHosting("192.168.1.20", "http:")).toBe(false);
    expect(isLikelyStaticHosting("play.example.com", "https:")).toBe(false);
  });

  it("locks permissions when not my turn and enforces room guideline level", () => {
    const sent: ClientToServerMessage[] = [];
    const bridge = createOnlineMatchBridge({ sendMessage: (m) => { sent.push(m); return true; } });
    const session = createMatchSession({ seed: 101, playerNames: ["房主", "挑战者"], bestOf: 3, openingChoice: 0 });
    expect(session.placeCueBall(0.62, 0.89)).toBe(true);

    // Join as seat 1 (NOT active seat 0)
    bridge.handleServerMessage({
      type: "room_joined",
      roomCode: "ABCD",
      seat: 1,
      reconnectToken: "tok",
      room: makeRoom(session.getSnapshot(), 0, "hardcore"),
    });

    const view = bridge.getUnifiedView("novice");
    expect(view).not.toBeNull();
    expect(view?.mode).toBe("online-match");
    expect(view?.isOnline).toBe(true);
    expect(view?.isMatch).toBe(true);
    expect(view?.isCompetitive).toBe(true);
    expect(view?.mySeat).toBe(1);
    expect(view?.isMyTurn).toBe(false);
    expect(view?.canStrike).toBe(false);
    expect(view?.canPlaceCueBall).toBe(false);
    expect(view?.needsColorNomination).toBe(false);
    expect(view?.needsFreeBallPick).toBe(false);
    expect(view?.foulDecisionRequired).toBe(false);
    expect(view?.canConcede).toBe(false);
    // Room-locked guideline overrides local practice preference ("novice" -> "hardcore")
    expect(view?.guidelineLevel).toBe("hardcore");
    expect(view?.matchGuideline).toBe("hardcore");

    // Outgoing turn-gated commands are blocked when !isMyTurn
    expect(bridge.sendStrike({ angleRad: 0, power: 0.5, tipOffset: { x: 0, y: 0 } })).toBe(false);
    expect(bridge.sendAimSync(0, 0.5, false, { x: 0, y: 0 }, 0, true)).toBe(false);
    expect(bridge.sendConcedeFrame()).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("prevents double-strikes with awaitingStrikeAck and buffers shot_settled / room_updated / opponent_aim during pendingThrustShot", () => {
    const sent: ClientToServerMessage[] = [];
    const startedEvents: OnlineShotStartEvent[] = [];
    let currentTime = 1000;

    const bridge = createOnlineMatchBridge({
      sendMessage: (m) => { sent.push(m); return true; },
      now: () => currentTime,
      callbacks: {
        onShotStarted: (ev) => startedEvents.push(ev),
      },
    });

    const session = createMatchSession({ seed: 202, playerNames: ["房主", "挑战者"], bestOf: 3, openingChoice: 0 });
    expect(session.placeCueBall(0.62, 0.89)).toBe(true);
    const preShot = session.getSnapshot();

    bridge.handleServerMessage({
      type: "room_joined",
      roomCode: "ABCD",
      seat: 0,
      reconnectToken: "tok0",
      room: makeRoom(preShot, 0, "standard"),
    });

    // Throttling aim_sync (50ms) + immediate send on lock change
    expect(bridge.sendAimSync(0.1, 0.4, false, { x: 0, y: 0 })).toBe(true);
    currentTime += 20;
    expect(bridge.sendAimSync(0.2, 0.4, false, { x: 0, y: 0 })).toBe(false);
    expect(bridge.sendAimSync(0.2, 0.4, true, { x: 0, y: 0 })).toBe(true);

    // sendStrike sets awaitingStrikeAck and rejects duplicate click
    const shot = { angleRad: Math.PI, power: 0.25, tipOffset: { x: 0, y: 0 } };
    expect(bridge.sendStrike(shot)).toBe(true);
    expect(bridge.getState().awaitingStrikeAck).toBe(true);
    expect(bridge.sendStrike(shot)).toBe(false);

    // Server settles shot synchronously (foul -> FOUL_DECISION for seat 1)
    session.strike(shot);
    const settledAfterShot = session.runUntilSettled();
    const settledRoom = makeRoom(settledAfterShot, 1, "standard");

    // Opponent resolves foul decision -> AIMING for seat 1 (same shotSeq 1)
    expect(session.resolveFoulDecision("take-turn")).toBe(true);
    const postDecisionRoom = makeRoom(session.getSnapshot(), 1, "standard");

    // Client receives shot_started -> enters pendingThrustShot (CueRenderer thrust hasn't reached impact yet!)
    bridge.handleServerMessage({
      type: "shot_started",
      shotSeq: 1,
      strikerSeat: 0,
      shot,
      preShotSnapshot: preShot,
    });
    expect(startedEvents).toHaveLength(1);
    expect(bridge.isThrustPending()).toBe(true);
    expect(bridge.isReplaying()).toBe(false);
    expect(bridge.getState().awaitingStrikeAck).toBe(false);

    // shot_settled, same-shotSeq room_updated, AND opponent_aim arrive DURING the 55-85ms thrust animation!
    bridge.handleServerMessage({ type: "shot_settled", shotSeq: 1, room: settledRoom });
    bridge.handleServerMessage({ type: "room_updated", room: postDecisionRoom });
    bridge.handleServerMessage({
      type: "opponent_aim",
      seat: 1,
      angleRad: 0.77,
      power: 0.6,
      isLocked: true,
      tipOffset: { x: 0.1, y: -0.1 },
      elevationRad: 0,
    });

    // Must still be buffered (no rollback / no premature preview swap while cue is thrusting!)
    expect(bridge.isThrustPending()).toBe(true);
    expect(bridge.getOpponentAim()).toBeNull();
    expect(bridge.getRoom()?.shotSeq).toBe(0);

    // CueRenderer onImpact fires -> confirmImpact consumes cue_strike once & starts replay with buffered targets
    const ev = startedEvents[0]!;
    const impact = bridge.confirmImpact(ev.shotSeq, ev.epoch);
    expect(impact).not.toBeNull();
    expect(impact?.replayRecord).not.toBeNull();
    expect(impact?.events.some((e) => e.kind === "cue_strike")).toBe(true);
    expect(bridge.isThrustPending()).toBe(false);
    expect(bridge.isReplaying()).toBe(true);

    // Step replay to completion -> must reconcile onto postDecisionRoom and surface deferred opponent_aim!
    let finished = false;
    for (let i = 0; i < 1200 && bridge.isReplaying(); i++) {
      const res = bridge.stepReplay(1 / 60, 2);
      if (res?.finished) {
        finished = true;
        expect(res.settledRoom).toBe(postDecisionRoom);
        expect(res.roomApplied).toBe(true);
      }
    }
    expect(finished).toBe(true);
    expect(bridge.getRoom()?.snapshot?.phase).toBe("AIMING");
    expect(bridge.getRoom()?.snapshot?.match.activeSeat).toBe(1);
    expect(bridge.getOpponentAim()?.angleRad).toBeCloseTo(0.77, 6);
  });

  it("aborts pendingThrustShot immediately when a frame change or concession arrives mid-thrust", () => {
    const onAbortThrust = vi.fn();
    const startedEvents: OnlineShotStartEvent[] = [];

    const bridge = createOnlineMatchBridge({
      sendMessage: () => true,
      callbacks: {
        onShotStarted: (ev) => startedEvents.push(ev),
        onAbortThrust,
      },
    });

    const session = createMatchSession({ seed: 303, playerNames: ["房主", "挑战者"], bestOf: 3, openingChoice: 0 });
    expect(session.placeCueBall(0.62, 0.89)).toBe(true);
    const preShot = session.getSnapshot();

    bridge.handleServerMessage({
      type: "room_joined",
      roomCode: "WXYZ",
      seat: 0,
      reconnectToken: "tok",
      room: makeRoom(preShot, 0, "practice"),
    });

    bridge.handleServerMessage({
      type: "shot_started",
      shotSeq: 1,
      strikerSeat: 0,
      shot: { angleRad: 0, power: 0.3, tipOffset: { x: 0, y: 0 } },
      preShotSnapshot: preShot,
    });
    expect(bridge.isThrustPending()).toBe(true);

    // Concede arrives while thrusting -> must abort thrust immediately and invalidate stale epoch
    expect(session.concedeFrame(0)).toBe(true);
    const concededRoom = makeRoom(session.getSnapshot(), 1, "practice");
    bridge.handleServerMessage({ type: "room_updated", room: concededRoom });

    expect(onAbortThrust).toHaveBeenCalledTimes(1);
    expect(bridge.isThrustPending()).toBe(false);
    expect(bridge.getRoom()?.snapshot?.phase).toBe("FRAME_OVER");

    // Late onImpact from aborted thrust must be rejected cleanly
    const ev = startedEvents[0]!;
    expect(bridge.confirmImpact(ev.shotSeq, ev.epoch)).toBeNull();
  });

  it("clears room state and notifies onFatalSessionError for ROOM_NOT_FOUND and RECONNECT_EXPIRED during active match", () => {
    for (const fatalCode of ["ROOM_NOT_FOUND", "RECONNECT_EXPIRED"] as const) {
      const onFatalSessionError = vi.fn();
      const bridge = createOnlineMatchBridge({
        sendMessage: () => true,
        callbacks: { onFatalSessionError },
      });

      const session = createMatchSession({
        seed: 404,
        playerNames: ["房主", "挑战者"],
        bestOf: 3,
        openingChoice: 0,
      });
      expect(session.placeCueBall(0.62, 0.89)).toBe(true);
      const preShot = session.getSnapshot();

      bridge.handleServerMessage({
        type: "room_joined",
        roomCode: "DEAD",
        seat: 0,
        reconnectToken: "tok",
        room: makeRoom(preShot, 0, "standard"),
      });
      bridge.handleServerMessage({
        type: "shot_started",
        shotSeq: 1,
        strikerSeat: 0,
        shot: { angleRad: 0, power: 0.25, tipOffset: { x: 0, y: 0 } },
        preShotSnapshot: preShot,
      });
      expect(bridge.isThrustPending()).toBe(true);
      expect(bridge.getUnifiedView("practice")).not.toBeNull();

      bridge.handleServerMessage({
        type: "error",
        code: fatalCode,
        message: `fatal ${fatalCode}`,
      });

      expect(onFatalSessionError).toHaveBeenCalledTimes(1);
      expect(onFatalSessionError).toHaveBeenCalledWith(fatalCode, `fatal ${fatalCode}`);
      expect(bridge.getUnifiedView("practice")).toBeNull();
      expect(bridge.isThrustPending()).toBe(false);
      expect(bridge.isReplaying()).toBe(false);
      expect(bridge.getRoom()).toBeNull();
    }
  });

  it("keeps final visual frame when local replay settles before shot_settled arrives and discards stale shot_settled", () => {
    const sent: ClientToServerMessage[] = [];
    const startedEvents: OnlineShotStartEvent[] = [];
    const bridge = createOnlineMatchBridge({
      sendMessage: (m) => { sent.push(m); return true; },
      callbacks: {
        onShotStarted: (ev) => startedEvents.push(ev),
      },
    });

    const session = createMatchSession({
      seed: 505,
      playerNames: ["房主", "挑战者"],
      bestOf: 1,
      openingChoice: 0,
    });
    expect(session.placeCueBall(0.62, 0.89)).toBe(true);
    const preShot = session.getSnapshot();
    const shot = { angleRad: Math.PI, power: 0.15, tipOffset: { x: 0, y: 0 } };

    bridge.handleServerMessage({
      type: "room_joined",
      roomCode: "LAGG",
      seat: 0,
      reconnectToken: "tok",
      room: makeRoom(preShot, 0, "standard"),
    });

    // While awaitingStrikeAck, sendAimSync must be suppressed
    expect(bridge.sendStrike(shot)).toBe(true);
    expect(bridge.sendAimSync(0.5, 0.5, true, { x: 0, y: 0 }, 0, true)).toBe(false);

    bridge.handleServerMessage({
      type: "shot_started",
      shotSeq: 2,
      strikerSeat: 0,
      shot,
      preShotSnapshot: preShot,
    });

    // Stale shot_settled (shotSeq 1 < active 2) must be dropped cleanly
    bridge.handleServerMessage({
      type: "shot_settled",
      shotSeq: 1,
      room: makeRoom(preShot, 1, "standard"),
    });

    const ev = startedEvents[0]!;
    bridge.confirmImpact(ev.shotSeq, ev.epoch);

    // Step replay to finish WITHOUT shot_settled having arrived yet (high latency!)
    let finishedRes = null;
    for (let i = 0; i < 1200 && bridge.isReplaying(); i++) {
      const res = bridge.stepReplay(1 / 60, 4);
      if (res?.finished) finishedRes = res;
    }
    expect(finishedRes).not.toBeNull();
    expect(finishedRes?.settledRoom).toBeNull();
    expect(finishedRes?.roomApplied).toBe(false);
    // Final settled visual snapshot must be retained instead of snapping back to preShot
    const heldCue = bridge.getVisualSnapshot()?.balls.find((b) => b.kind === "cue");
    const preCue = preShot.balls.find((b) => b.kind === "cue");
    expect(heldCue).toBeDefined();
    expect(preCue).toBeDefined();
    expect(Math.hypot(heldCue!.x - preCue!.x, heldCue!.y - preCue!.y)).toBeGreaterThan(0.05);

    // Once authoritative shot_settled arrives, board reconciles cleanly
    session.strike(shot);
    const settledRoom = makeRoom(session.runUntilSettled(), 2, "standard");
    bridge.handleServerMessage({ type: "shot_settled", shotSeq: 2, room: settledRoom });
    expect(bridge.getRoom()?.shotSeq).toBe(2);
    expect(bridge.getVisualSnapshot()?.phase).toBe(settledRoom.snapshot?.phase);
  });
});
