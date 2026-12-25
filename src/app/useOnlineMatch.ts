import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearSavedOnlineSession,
  createOnlineClient,
  loadSavedOnlineSession,
  type OnlineClient,
  type OnlineConnectionState,
} from "../net/onlineClient";
import { normalizeRoomCode, type RoomSettings, type RoomStatePayload } from "../shared/protocol";
import {
  createOnlineMatchBridge,
  type OnlineBridgeStateSnapshot,
  type OnlineMatchBridge,
  type OnlineShotStartEvent,
  type OnlineStepReplayResult,
} from "./onlineBridge";
import type { GuidelineLevel } from "./guidelinePolicy";
import type { UnifiedSessionView } from "./sessionAdapter";

export interface UseOnlineMatchCallbacks {
  readonly onShotStarted?: (event: OnlineShotStartEvent) => void;
  readonly onAbortThrust?: (room: RoomStatePayload | null) => void;
  readonly onRoomApplied?: (
    room: RoomStatePayload,
    meta: { readonly frameChanged: boolean; readonly conceded: boolean; readonly resetAim: boolean },
  ) => void;
  readonly onReplaySettled?: (result: OnlineStepReplayResult) => void;
  readonly onFatalSessionError?: (code: string, message: string) => void;
}

const EMPTY_BRIDGE_STATE: OnlineBridgeStateSnapshot = {
  epoch: 0,
  connectionState: "disconnected",
  room: null,
  mySeat: null,
  awaitingStrikeAck: false,
  isThrustPending: false,
  isReplaying: false,
  lanInviteHosts: [],
  errorText: null,
  opponentAim: null,
  opponentPlacement: null,
};

export interface UseOnlineMatchResult {
  readonly bridge: OnlineMatchBridge;
  readonly state: OnlineBridgeStateSnapshot;
  readonly connectionState: OnlineConnectionState;
  readonly isLobbyOpen: boolean;
  readonly lobbyInitialTab: "create" | "join";
  readonly lobbyInitialRoomCode: string;
  readonly activeView: UnifiedSessionView | null;
  readonly waitingRoom: RoomStatePayload | null;
  readonly isOnlineActive: boolean;
  readonly isPlaying: boolean;
  openLobby(tab?: "create" | "join", initialRoomCode?: string): void;
  closeLobby(): void;
  createRoom(playerName: string, settings: RoomSettings): void;
  joinRoom(roomCode: string, playerName: string): void;
  leaveRoom(): void;
}

function readInviteRoomCodeFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("room");
    return raw ? normalizeRoomCode(raw) : "";
  } catch {
    return "";
  }
}

export function useOnlineMatch(
  practiceGuideline: GuidelineLevel,
  callbacks: UseOnlineMatchCallbacks = {},
): UseOnlineMatchResult {
  const callbacksRef = useRef<UseOnlineMatchCallbacks>(callbacks);
  callbacksRef.current = callbacks;

  const clientRef = useRef<OnlineClient | null>(null);
  const bridgeRef = useRef<OnlineMatchBridge | null>(null);

  if (!bridgeRef.current) {
    bridgeRef.current = createOnlineMatchBridge({
      sendMessage: (msg) => clientRef.current?.send(msg) ?? false,
      callbacks: {
        onStateChange: () => {
          syncStateRef.current();
        },
        onShotStarted: (event) => callbacksRef.current.onShotStarted?.(event),
        onAbortThrust: (room) => callbacksRef.current.onAbortThrust?.(room),
        onRoomApplied: (room, meta) => callbacksRef.current.onRoomApplied?.(room, meta),
        onReplaySettled: (res) => callbacksRef.current.onReplaySettled?.(res),
        onFatalSessionError: (code, message) =>
          callbacksRef.current.onFatalSessionError?.(code, message),
      },
    });
  }

  const [state, setState] = useState<OnlineBridgeStateSnapshot>(EMPTY_BRIDGE_STATE);
  const [isLobbyOpen, setIsLobbyOpen] = useState<boolean>(false);
  const [lobbyInitialTab, setLobbyInitialTab] = useState<"create" | "join">("create");
  const [lobbyInitialRoomCode, setLobbyInitialRoomCode] = useState<string>("");

  const syncStateRef = useRef<() => void>(() => {});
  syncStateRef.current = () => {
    const bridge = bridgeRef.current;
    if (bridge) {
      setState(bridge.getState());
    }
  };

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge) return;

    const client = createOnlineClient({
      onConnectionChange: (connState) => {
        bridge.setConnectionState(connState);
      },
      onMessage: (msg) => {
        bridge.handleServerMessage(msg);
        if (msg.type === "room_joined" && msg.room.status === "playing") {
          setIsLobbyOpen(false);
        }
        if (msg.type === "room_updated" && msg.room.status === "playing") {
          setIsLobbyOpen(false);
        }
      },
      onConnectionError: (message) => {
        bridge.setError(message);
      },
    });
    clientRef.current = client;

    // Auto-detect ?room=XXXX invite link or resume saved sessionStorage room
    const inviteCode = readInviteRoomCodeFromUrl();
    const saved = loadSavedOnlineSession();
    if (inviteCode.length >= 4) {
      if (saved && saved.roomCode === inviteCode) {
        client.reconnectSaved(saved);
      } else {
        clearSavedOnlineSession();
        setLobbyInitialTab("join");
        setLobbyInitialRoomCode(inviteCode);
        setIsLobbyOpen(true);
      }
    } else if (saved) {
      client.reconnectSaved(saved);
    }

    return () => {
      client.dispose();
      clientRef.current = null;
      bridge.reset();
    };
  }, []);

  const openLobby = useCallback((tab: "create" | "join" = "create", initialCode = ""): void => {
    bridgeRef.current?.clearError();
    setLobbyInitialTab(tab);
    setLobbyInitialRoomCode(normalizeRoomCode(initialCode));
    setIsLobbyOpen(true);
  }, []);

  const closeLobby = useCallback((): void => {
    const bridge = bridgeRef.current;
    if (bridge?.isWaiting()) {
      clientRef.current?.leaveAndDisconnect();
      bridge.reset();
    } else {
      bridge?.clearError();
    }
    setIsLobbyOpen(false);
  }, []);

  const createRoom = useCallback((playerName: string, settings: RoomSettings): void => {
    bridgeRef.current?.clearError();
    clientRef.current?.createRoom(playerName, settings);
  }, []);

  const joinRoom = useCallback((roomCode: string, playerName: string): void => {
    bridgeRef.current?.clearError();
    clientRef.current?.joinRoom(roomCode, playerName);
  }, []);

  const leaveRoom = useCallback((): void => {
    clientRef.current?.leaveAndDisconnect();
    bridgeRef.current?.reset();
    setIsLobbyOpen(false);
  }, []);

  const bridge = bridgeRef.current;
  const activeView = bridge.getUnifiedView(practiceGuideline);
  const waitingRoom = state.room && state.room.status === "waiting" ? state.room : null;

  return {
    bridge,
    state,
    connectionState: state.connectionState,
    isLobbyOpen,
    lobbyInitialTab,
    lobbyInitialRoomCode,
    activeView,
    waitingRoom,
    isOnlineActive: state.room !== null,
    isPlaying: state.room !== null && state.room.status === "playing" && activeView !== null,
    openLobby,
    closeLobby,
    createRoom,
    joinRoom,
    leaveRoom,
  };
}
