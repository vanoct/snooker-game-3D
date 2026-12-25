import { useState, type FormEvent } from "react";
import type { LocalMatchConfig } from "../app/sessionAdapter";
import type { MatchBestOf, MatchOpeningChoice } from "../core/types";
import {
  MATCH_GUIDELINE_LEVEL_OPTIONS,
  sanitizeMatchGuidelineLevel,
  type MatchGuidelineLevel,
} from "../app/guidelinePolicy";

interface MatchSetupModalProps {
  readonly initialConfig: LocalMatchConfig;
  readonly onCancel: () => void;
  readonly onStart: (config: LocalMatchConfig) => void;
}

const BEST_OF_OPTIONS: readonly { readonly value: MatchBestOf; readonly label: string }[] = [
  { value: 1, label: "单局 (BO1)" },
  { value: 3, label: "三局两胜 (BO3)" },
  { value: 5, label: "五局三胜 (BO5)" },
];

export function MatchSetupModal({
  initialConfig,
  onCancel,
  onStart,
}: MatchSetupModalProps) {
  const [name0, setName0] = useState<string>(initialConfig.playerNames[0]);
  const [name1, setName1] = useState<string>(initialConfig.playerNames[1]);
  const [bestOf, setBestOf] = useState<MatchBestOf>(initialConfig.bestOf);
  const [openingChoice, setOpeningChoice] = useState<MatchOpeningChoice>(
    initialConfig.openingChoice,
  );
  const [guidelineLevel, setGuidelineLevel] = useState<MatchGuidelineLevel>(
    sanitizeMatchGuidelineLevel(initialConfig.guidelineLevel),
  );

  const displayName0 = name0.trim() || "玩家 1";
  const displayName1 = name1.trim() || "玩家 2";

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onStart({
      playerNames: [displayName0.slice(0, 16), displayName1.slice(0, 16)],
      bestOf,
      openingChoice,
      guidelineLevel,
    });
  };

  return (
    <div
      className="modal-backdrop setup-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <form
        className="match-modal"
        role="dialog"
        aria-modal="true"
        aria-label="本地双人对局设置"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="match-modal-header">
          <div>
            <h2 className="match-modal-title">本地双人对局设置</h2>
            <p className="match-modal-sub">同屏轮流击球 · 完整 WPBSA 竞技规则</p>
          </div>
          <button
            type="button"
            className="hud-btn"
            onClick={onCancel}
            title="关闭 (Esc)"
          >
            关闭
          </button>
        </div>

        <div className="match-form-grid">
          <label className="match-field">
            <span className="match-field-label">玩家 1 昵称</span>
            <input
              type="text"
              className="match-text-input"
              maxLength={16}
              value={name0}
              onChange={(event) => setName0(event.target.value)}
              placeholder="玩家 1"
            />
          </label>
          <label className="match-field">
            <span className="match-field-label">玩家 2 昵称</span>
            <input
              type="text"
              className="match-text-input"
              maxLength={16}
              value={name1}
              onChange={(event) => setName1(event.target.value)}
              placeholder="玩家 2"
            />
          </label>
        </div>

        <div className="match-field">
          <span className="match-field-label">赛制局数</span>
          <div className="match-option-row">
            {BEST_OF_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`hud-btn match-option-btn ${bestOf === opt.value ? "is-active" : ""}`}
                aria-pressed={bestOf === opt.value}
                onClick={() => setBestOf(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="match-field">
          <span className="match-field-label">首局先手</span>
          <div className="match-option-row">
            <button
              type="button"
              className={`hud-btn match-option-btn ${openingChoice === 0 ? "is-active" : ""}`}
              aria-pressed={openingChoice === 0}
              onClick={() => setOpeningChoice(0)}
            >
              {displayName0} 先开
            </button>
            <button
              type="button"
              className={`hud-btn match-option-btn ${openingChoice === 1 ? "is-active" : ""}`}
              aria-pressed={openingChoice === 1}
              onClick={() => setOpeningChoice(1)}
            >
              {displayName1} 先开
            </button>
            <button
              type="button"
              className={`hud-btn match-option-btn ${openingChoice === "random" ? "is-active" : ""}`}
              aria-pressed={openingChoice === "random"}
              onClick={() => setOpeningChoice("random")}
            >
              随机掷币
            </button>
          </div>
        </div>

        <div className="match-field">
          <span className="match-field-label">双方统一辅助线档位</span>
          <div className="match-option-row">
            {MATCH_GUIDELINE_LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`hud-btn match-option-btn ${guidelineLevel === opt.value ? "is-active" : ""}`}
                aria-pressed={guidelineLevel === opt.value}
                onClick={() => setGuidelineLevel(opt.value)}
              >
                {opt.label}{opt.value === "standard" ? "（推荐）" : ""}
              </button>
            ))}
          </div>
        </div>

        <p className="match-modal-note">
          竞技模式自动关闭新手预测曲线、定杆提示、自由摆球与悔杆。犯规后由对手 4 选 1 决策：接手打 / 让对方重打 / 复位重打（Miss）/ 启用自由球。
        </p>

        <div className="match-modal-actions">
          <button type="button" className="hud-btn" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="hud-btn hud-btn-primary">
            开始对局
          </button>
        </div>
      </form>
    </div>
  );
}
