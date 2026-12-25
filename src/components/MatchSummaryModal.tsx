import type { FrameResultSummary, MatchPhase, MatchState } from "../core/types";

export interface MatchSummaryOnlineState {
  readonly myReady: boolean;
  readonly opponentReady: boolean;
  readonly opponentName: string;
  readonly opponentConnected: boolean;
  readonly opponentLeftRoom?: boolean;
}

interface MatchSummaryModalProps {
  readonly phase: MatchPhase;
  readonly match: MatchState;
  readonly onlineState?: MatchSummaryOnlineState | null;
  readonly onStartNextFrame: () => void;
  readonly onRematch: () => void;
  readonly onOpenNewSetup: () => void;
  readonly onExitToPractice: () => void;
}

const REASON_LABELS: Record<FrameResultSummary["reason"], string> = {
  cleared: "清台决胜",
  "respotted-black": "平分争黑决胜",
  conceded: "对手认输本局",
};

export function MatchSummaryModal({
  phase,
  match,
  onlineState = null,
  onStartNextFrame,
  onRematch,
  onOpenNewSetup,
  onExitToPractice,
}: MatchSummaryModalProps) {
  if (phase !== "FRAME_OVER" && phase !== "MATCH_OVER") {
    return null;
  }
  const summary = match.lastFrameSummary;
  if (!summary) {
    return null;
  }

  const [p0, p1] = match.players;
  const isMatchOver = phase === "MATCH_OVER";
  const frameWinner = match.players[summary.winnerSeat];
  const matchWinner =
    match.matchWinnerSeat !== null
      ? match.players[match.matchWinnerSeat]
      : frameWinner;
  const nextBreaker = match.players[match.breakerSeat === 0 ? 1 : 0];

  return (
    <div className="modal-backdrop summary-modal-backdrop" role="presentation">
      <section
        className="match-modal summary-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isMatchOver ? "整场对局战报" : "单局战报"}
      >
        <div className="match-modal-header">
          <div>
            <h2 className="match-modal-title">
              {isMatchOver
                ? `总冠军 · ${matchWinner.name} 赢下比赛！`
                : `第 ${summary.frameNumber} 局结束 · ${frameWinner.name} 获胜`}
            </h2>
            <p className="match-modal-sub">
              {match.bestOf === 1
                ? "单局赛 (BO1)"
                : `BO${match.bestOf}（先胜 ${match.framesToWin} 局）`}
            </p>
          </div>
          <span className="summary-reason-pill">{REASON_LABELS[summary.reason]}</span>
        </div>

        <div className="summary-headline-score">
          <div className="summary-side">
            <span className="summary-side-name">{p0.name}</span>
            <strong className="summary-side-frames">{p0.framesWon}</strong>
          </div>
          <span className="summary-vs">大比分</span>
          <div className="summary-side is-right">
            <strong className="summary-side-frames">{p1.framesWon}</strong>
            <span className="summary-side-name">{p1.name}</span>
          </div>
        </div>

        <div className="summary-stats-table">
          <div className="summary-stat-row is-head">
            <span>{p0.name}</span>
            <span>统计项目</span>
            <span>{p1.name}</span>
          </div>
          <div className="summary-stat-row">
            <strong>{summary.scores[0]}</strong>
            <span>本局得分</span>
            <strong>{summary.scores[1]}</strong>
          </div>
          <div className="summary-stat-row">
            <strong>{summary.highestBreaks[0]}</strong>
            <span>单局最高单杆</span>
            <strong>{summary.highestBreaks[1]}</strong>
          </div>
          {isMatchOver && (
            <>
              <div className="summary-stat-row">
                <strong>{p0.matchHighestBreak}</strong>
                <span>整场最高单杆</span>
                <strong>{p1.matchHighestBreak}</strong>
              </div>
              <div className="summary-stat-row">
                <strong>{p0.matchFoulPointsConceded}</strong>
                <span>累计犯规失分</span>
                <strong>{p1.matchFoulPointsConceded}</strong>
              </div>
            </>
          )}
        </div>

        {match.frameHistory.length > 0 && (
          <div className="summary-history-list">
            {match.frameHistory.map((item) => (
              <span key={item.frameNumber} className="summary-history-chip">
                第 {item.frameNumber} 局：{item.scores[0]} : {item.scores[1]}（
                {match.players[item.winnerSeat].name}胜）
              </span>
            ))}
          </div>
        )}

        {onlineState && (
          <p className="match-modal-note">
            {onlineState.opponentLeftRoom
              ? `${onlineState.opponentName} 已离开房间，可返回练球或重新建房。`
              : !onlineState.opponentConnected
                ? `${onlineState.opponentName} 当前已掉线，等待其重连后再继续。`
                : onlineState.myReady
                  ? `你已就绪，正在等待 ${onlineState.opponentName} 确认…`
                  : onlineState.opponentReady
                    ? `${onlineState.opponentName} 已就绪，请点击按钮确认开始。`
                    : "双方均点击确认后立即进入下一局 / 再来一场。"}
          </p>
        )}

        <div className="match-modal-actions">
          {!isMatchOver ? (
            <button
              type="button"
              className="hud-btn hud-btn-primary"
              disabled={
                onlineState !== null &&
                (onlineState.myReady ||
                  Boolean(onlineState.opponentLeftRoom) ||
                  !onlineState.opponentConnected)
              }
              onClick={onStartNextFrame}
            >
              {onlineState
                ? onlineState.myReady
                  ? "已就绪 · 等待对手…"
                  : `准备开始第 ${match.frameNumber + 1} 局（${nextBreaker.name} 开球）`
                : `开始第 ${match.frameNumber + 1} 局（${nextBreaker.name} 开球）`}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="hud-btn hud-btn-primary"
                disabled={
                  onlineState !== null &&
                  (onlineState.myReady ||
                    Boolean(onlineState.opponentLeftRoom) ||
                    !onlineState.opponentConnected)
                }
                onClick={onRematch}
              >
                {onlineState
                  ? onlineState.myReady
                    ? "已申请再来一场 · 等待对手…"
                    : "准备再来一场（同配置）"
                  : "再来一场（同配置）"}
              </button>
              {!onlineState && (
                <button
                  type="button"
                  className="hud-btn is-amber"
                  onClick={onOpenNewSetup}
                >
                  修改对局设置
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="hud-btn"
            onClick={onExitToPractice}
          >
            {onlineState ? "离开房间并返回练球" : "返回单人练球"}
          </button>
        </div>
      </section>
    </div>
  );
}
