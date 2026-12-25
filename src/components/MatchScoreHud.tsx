import { ballKindLabelZh } from "../core/rules";
import type {
  MatchPhase,
  MatchState,
  PlayerSeat,
  PottedBallCounts,
  PottedBallKind,
} from "../core/types";

interface MatchTopScoreBarProps {
  readonly phase: MatchPhase;
  readonly match: MatchState;
  readonly activeActorSeat: PlayerSeat | null;
  readonly ballOnText: string;
  readonly ballOnDotClass: string;
}

export function MatchTopScoreBar({
  phase,
  match,
  ballOnText,
  ballOnDotClass,
}: MatchTopScoreBarProps) {
  const [p0, p1] = match.players;
  const isEnded = phase === "FRAME_OVER" || phase === "MATCH_OVER";
  const scoreDiff = p0.frameScore - p1.frameScore;
  const showSnookers = match.snookers.isRequired && !isEnded;
  const formatLabel = match.bestOf === 1 ? "单局 BO1" : `BO${match.bestOf}`;

  return (
    <div className="match-top-bar" aria-label="对局概况">
      <span
        className="match-bar-frames"
        title={`第 ${match.frameNumber} 局 · 先胜 ${match.framesToWin} 局`}
      >
        {formatLabel} · 大比分 <strong>{p0.framesWon}</strong> :{" "}
        <strong>{p1.framesWon}</strong>
      </span>

      <span className="hud-bar-divider" aria-hidden="true" />

      <span className="metric-chip">
        剩分 <strong>{match.remainingPoints}</strong>
      </span>

      {showSnookers && (
        <span
          className="snookers-badge"
          title={`落后 ${match.snookers.pointsBehind} 分，至少需 ${match.snookers.snookersRequired} 杆斯诺克追平`}
        >
          {scoreDiff !== 0
            ? `超分 · 需${match.snookers.snookersRequired}杆`
            : "需斯诺克"}
        </span>
      )}

      <span
        className={`ball-on-pill ${match.isRespottedBlack ? "is-respotted" : ""} ${match.isFreeBallActive ? "is-free-ball" : ""}`}
      >
        <span className={`ball-dot ${ballOnDotClass}`} />
        <span>{ballOnText}</span>
      </span>
    </div>
  );
}

interface MatchCornerScoreboardsProps {
  readonly phase: MatchPhase;
  readonly match: MatchState;
  readonly activeActorSeat: PlayerSeat | null;
}

const POTTED_BALL_ORDER: readonly PottedBallKind[] = [
  "red",
  "yellow",
  "green",
  "brown",
  "blue",
  "pink",
  "black",
];

function PottedBallDots({ counts }: { readonly counts: PottedBallCounts }) {
  const pottedKinds = POTTED_BALL_ORDER.filter((kind) => counts[kind] > 0);
  if (pottedKinds.length === 0) {
    return <span className="match-potted-empty">本局暂无进球</span>;
  }
  return (
    <div className="match-potted-row" aria-label="本局进球统计">
      {pottedKinds.map((kind) => (
        <span
          key={kind}
          className="match-potted-chip"
          title={`${ballKindLabelZh(kind)} ×${counts[kind]}`}
        >
          <span className={`ball-dot ${kind}`} />
          <span>×{counts[kind]}</span>
        </span>
      ))}
    </div>
  );
}

export function MatchCornerScoreboards({
  phase,
  match,
  activeActorSeat,
}: MatchCornerScoreboardsProps) {
  const isEnded = phase === "FRAME_OVER" || phase === "MATCH_OVER";
  const isFoulDecision = phase === "FOUL_DECISION";

  return (
    <>
      {match.players.map((player) => {
        const isActive = !isEnded && activeActorSeat === player.seat;
        const isRight = player.seat === 1;
        const turnBadgeText = isEnded
          ? match.matchWinnerSeat === player.seat
            ? "获胜"
            : "已结束"
          : isActive
            ? isFoulDecision
              ? "决策中"
              : "击球中"
            : "等待中";

        return (
          <aside
            key={player.seat}
            className={`match-corner-card seat-${player.seat} ${isRight ? "is-right" : "is-left"} ${isActive ? "is-active" : "is-standby"}`}
            aria-label={`${player.name} 计分板`}
          >
            <div className="match-corner-accent" aria-hidden="true" />

            <div className="match-corner-header">
              <div className="match-corner-identity">
                <span className="match-turn-lamp" aria-hidden="true" />
                <span className="match-corner-name" title={player.name}>
                  {player.name}
                </span>
              </div>
              <span className={`match-corner-turn-badge ${isActive ? "is-active" : ""}`}>
                {turnBadgeText}
              </span>
            </div>

            <div className="match-corner-hero">
              <div className="match-corner-score-wrap">
                <strong className="match-corner-score">{player.frameScore}</strong>
                <span className="match-corner-score-unit">分</span>
              </div>

              <div className="match-corner-side-stats">
                <div className="match-corner-frames-pill" title={`先胜 ${match.framesToWin} 局`}>
                  <span className="match-corner-frames-val">{player.framesWon}</span>
                  <span className="match-corner-frames-cap">/ {match.framesToWin} 局</span>
                </div>
                <div
                  className={`match-corner-break-pill ${player.currentBreak > 0 ? "is-hot" : ""}`}
                >
                  单杆 <strong>{player.currentBreak}</strong>
                </div>
              </div>
            </div>

            <div className="match-corner-metrics">
              <span>
                局最高 <strong>{player.frameHighestBreak}</strong>
              </span>
              <span>
                场最高 <strong>{player.matchHighestBreak}</strong>
              </span>
              <span>
                犯规失 <strong>{player.frameFoulPointsConceded}</strong>
              </span>
            </div>

            <div className="match-corner-potted">
              <PottedBallDots counts={player.pottedBallCounts} />
            </div>
          </aside>
        );
      })}
    </>
  );
}
