import { useEffect, useRef, useState } from "react";
import type { MatchBestOf, MatchOpeningChoice } from "../core/types";
import {
  buildOnlineInviteUrl,
  isLikelyStaticHosting,
  type OnlineConnectionState,
} from "../net/onlineClient";
import {
  normalizeRoomCode,
  type OnlineGuidelineLevel,
  type RoomSettings,
  type RoomStatePayload,
} from "../shared/protocol";

function copyTextWithFallback(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackExecCopy(text));
  }
  return Promise.resolve(fallbackExecCopy(text));
}

function fallbackExecCopy(text: string): boolean {
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export interface OnlineLobbyModalProps {
  readonly open: boolean;
  readonly initialTab: "create" | "join";
  readonly initialRoomCode: string;
  readonly connectionState: OnlineConnectionState;
  readonly waitingRoom: RoomStatePayload | null;
  readonly lanInviteHosts: readonly string[];
  readonly errorText: string | null;
  readonly onCreateRoom: (playerName: string, settings: RoomSettings) => void;
  readonly onJoinRoom: (roomCode: string, playerName: string) => void;
  readonly onCancel: () => void;
}

const BEST_OF_OPTIONS: readonly { readonly value: MatchBestOf; readonly label: string }[] = [
  { value: 1, label: "单局 (BO1)" },
  { value: 3, label: "三局两胜 (BO3)" },
  { value: 5, label: "五局三胜 (BO5)" },
];

const GUIDELINE_OPTIONS: readonly { readonly value: OnlineGuidelineLevel; readonly label: string }[] = [
  { value: "practice", label: "练习" },
  { value: "standard", label: "标准（推荐）" },
  { value: "hardcore", label: "硬核" },
];

const GUIDELINE_LABELS: Record<OnlineGuidelineLevel, string> = {
  practice: "练习",
  standard: "标准",
  hardcore: "硬核",
};

export function OnlineLobbyModal({
  open,
  initialTab,
  initialRoomCode,
  connectionState,
  waitingRoom,
  lanInviteHosts,
  errorText,
  onCreateRoom,
  onJoinRoom,
  onCancel,
}: OnlineLobbyModalProps) {
  const [tab, setTab] = useState<"create" | "join">(initialTab);
  const [playerName, setPlayerName] = useState<string>(
    initialTab === "join" ? "挑战者" : "房主",
  );
  const [roomCode, setRoomCode] = useState<string>(normalizeRoomCode(initialRoomCode));
  const [bestOf, setBestOf] = useState<MatchBestOf>(1);
  const [openingChoice, setOpeningChoice] = useState<MatchOpeningChoice>("random");
  const [guidelineLevel, setGuidelineLevel] = useState<OnlineGuidelineLevel>("standard");
  const [copied, setCopied] = useState<boolean>(false);
  const [selectedLanHost, setSelectedLanHost] = useState<string>("");
  const copyTimerRef = useRef<number | null>(null);
  const inviteInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setPlayerName(initialTab === "join" ? "挑战者" : "房主");
      setRoomCode(normalizeRoomCode(initialRoomCode));
      setCopied(false);
    }
  }, [initialRoomCode, initialTab, open]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  if (!open && !(waitingRoom && waitingRoom.status === "waiting")) {
    return null;
  }

  const staticHosting = isLikelyStaticHosting(
    window.location.hostname,
    window.location.protocol,
    import.meta.env.VITE_WS_URL as string | undefined,
  );
  const isReconnecting = connectionState === "reconnecting";
  const isBusy = connectionState === "connecting" || isReconnecting;

  if (waitingRoom && waitingRoom.status === "waiting") {
    const lanHost = lanInviteHosts.includes(selectedLanHost)
      ? selectedLanHost
      : lanInviteHosts[0];
    const inviteUrl = buildOnlineInviteUrl(
      window.location.href,
      waitingRoom.roomCode,
      lanHost,
    );
    const waitingConnLabel =
      connectionState === "connected"
        ? "已连接主机"
        : connectionState === "reconnecting"
          ? "重连中…"
          : connectionState === "connecting"
            ? "连接中…"
            : "已断线";

    const handleCopyInvite = async () => {
      if (inviteUrl === null) return;
      const ok = await copyTextWithFallback(inviteUrl);
      if (!mountedRef.current) return;
      if (!ok && inviteInputRef.current) {
        inviteInputRef.current.focus();
        inviteInputRef.current.select();
      }
      setCopied(ok);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (ok) {
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          if (mountedRef.current) {
            setCopied(false);
          }
        }, 2000);
      }
    };

    return (
      <div className="modal-backdrop setup-modal-backdrop" role="presentation">
        <section
          className="match-modal online-modal"
          role="dialog"
          aria-modal="true"
          aria-label="联机房间等待中"
        >
          <div className="match-modal-header">
            <div>
              <h2 className="match-modal-title">房间已创建 · 等待对手加入</h2>
              <p className="match-modal-sub">跨设备双端实时观战 · 权威服务端防漂移</p>
            </div>
            <span
              className={`online-conn-pill ${connectionState === "connected" ? "is-connected" : "is-warn"}`}
            >
              {waitingConnLabel}
            </span>
          </div>

          <div className="room-code-box">
            <span className="room-code-label">4 位房间号（发给同一局域网好友）</span>
            <strong className="room-code-value">{waitingRoom.roomCode}</strong>
            {lanInviteHosts.length > 1 && (
              <label className="match-field">
                <span className="match-field-label">局域网网卡地址</span>
                <select
                  className="drawer-select"
                  value={lanHost}
                  onChange={(event) => {
                    setSelectedLanHost(event.target.value);
                    setCopied(false);
                  }}
                >
                  {lanInviteHosts.map((host) => (
                    <option key={host} value={host}>
                      {host}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {inviteUrl && (
              <div className="invite-link-row">
                <input
                  ref={inviteInputRef}
                  type="text"
                  className="match-text-input"
                  aria-label="邀请链接"
                  readOnly
                  value={inviteUrl}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button
                  type="button"
                  className="hud-btn is-emerald-btn"
                  onClick={() => void handleCopyInvite()}
                >
                  {copied ? "已复制链接" : "复制邀请链接"}
                </button>
              </div>
            )}
          </div>

          <p className="match-modal-note">
            赛制：
            {waitingRoom.settings.bestOf === 1
              ? "单局 (BO1)"
              : `BO${waitingRoom.settings.bestOf}`}{" "}
            · 锁定辅助线：{GUIDELINE_LABELS[waitingRoom.settings.guidelineLevel]} ·{" "}
            {inviteUrl
              ? "好友打开邀请链接即可直接填入房号并确认加入。"
              : "请让好友打开终端打印的局域网地址，再输入上方房号加入。"}
          </p>

          <div className="match-modal-actions">
            <button type="button" className="hud-btn is-danger" onClick={onCancel}>
              取消等待并关闭房间
            </button>
          </div>
        </section>
      </div>
    );
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanName =
      playerName.trim().slice(0, 16) || (tab === "create" ? "玩家 1" : "玩家 2");
    if (tab === "create") {
      onCreateRoom(cleanName, { bestOf, openingChoice, guidelineLevel });
    } else {
      const cleanCode = normalizeRoomCode(roomCode);
      if (cleanCode.length < 4) return;
      onJoinRoom(cleanCode, cleanName);
    }
  };

  return (
    <div
      className="modal-backdrop setup-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <form
        className="match-modal online-modal"
        role="dialog"
        aria-modal="true"
        aria-label="局域网与在线联机大厅"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="match-modal-header">
          <div>
            <h2 className="match-modal-title">局域网 / 在线双人联机</h2>
            <p className="match-modal-sub">权威服务端物理结算 · 3D 实时观战</p>
          </div>
        </div>

        {staticHosting && (
          <div className="online-static-banner" role="note">
            当前检测到静态网页托管环境且未配置 <code>VITE_WS_URL</code>。联机功能需要配套的 WebSocket
            服务端：请在本机双击 <code>一键启动.bat</code> 或运行 <code>npm run lan</code>{" "}
            启动局域网主机，并通过终端打印的地址访问；若为公网部署，请配置 <code>VITE_WS_URL</code>。
          </div>
        )}

        <div className="match-option-row-2">
          <button
            type="button"
            className={`hud-btn match-option-btn ${tab === "create" ? "is-active" : ""}`}
            onClick={() => setTab("create")}
          >
            创建房间
          </button>
          <button
            type="button"
            className={`hud-btn match-option-btn ${tab === "join" ? "is-active" : ""}`}
            onClick={() => setTab("join")}
          >
            输入房号加入
          </button>
        </div>

        <label className="match-field">
          <span className="match-field-label">你的昵称</span>
          <input
            type="text"
            className="match-text-input"
            maxLength={16}
            value={playerName}
            onChange={(event) => setPlayerName(event.target.value)}
            placeholder={tab === "create" ? "房主" : "挑战者"}
          />
        </label>

        {tab === "join" ? (
          <label className="match-field">
            <span className="match-field-label">4 位房间号</span>
            <input
              type="text"
              maxLength={6}
              className="match-text-input room-code-input"
              value={roomCode}
              onChange={(event) => setRoomCode(normalizeRoomCode(event.target.value))}
              placeholder="例如 8K4P"
              autoFocus
            />
          </label>
        ) : (
          <>
            <div className="match-field">
              <span className="match-field-label">赛制局数</span>
              <div className="match-option-row">
                {BEST_OF_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`hud-btn match-option-btn ${bestOf === opt.value ? "is-active" : ""}`}
                    onClick={() => setBestOf(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="match-field">
              <span className="match-field-label">首局开球权</span>
              <div className="match-option-row">
                <button
                  type="button"
                  className={`hud-btn match-option-btn ${openingChoice === 0 ? "is-active" : ""}`}
                  onClick={() => setOpeningChoice(0)}
                >
                  房主先开
                </button>
                <button
                  type="button"
                  className={`hud-btn match-option-btn ${openingChoice === 1 ? "is-active" : ""}`}
                  onClick={() => setOpeningChoice(1)}
                >
                  挑战者先开
                </button>
                <button
                  type="button"
                  className={`hud-btn match-option-btn ${openingChoice === "random" ? "is-active" : ""}`}
                  onClick={() => setOpeningChoice("random")}
                >
                  随机掷币
                </button>
              </div>
            </div>

            <div className="match-field">
              <span className="match-field-label">双方统一锁定辅助线档位</span>
              <div className="match-option-row">
                {GUIDELINE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`hud-btn match-option-btn ${guidelineLevel === opt.value ? "is-active" : ""}`}
                    onClick={() => setGuidelineLevel(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {errorText && (
          <p className="online-error-box" role="alert">
            {errorText}
          </p>
        )}

        <p className="match-modal-note">
          局域网联机说明：主机双击 <code>一键启动.bat</code> 或运行 <code>npm run lan</code>{" "}
          后，同一 Wi-Fi 下另一台设备打开终端打印的局域网地址即可加入。
        </p>

        <div className="match-modal-actions">
          <button type="button" className="hud-btn" onClick={onCancel}>
            取消
          </button>
          <button
            type="submit"
            className="hud-btn hud-btn-primary"
            disabled={isBusy || (tab === "join" && normalizeRoomCode(roomCode).length < 4)}
          >
            {isReconnecting
              ? "重连中…"
              : isBusy
                ? "连接中…"
                : tab === "create"
                  ? "创建房间"
                  : "加入房间"}
          </button>
        </div>
      </form>
    </div>
  );
}
