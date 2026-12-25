interface ShortcutsHelpModalProps {
  readonly open: boolean;
  readonly isMatchMode?: boolean;
  readonly isOnlineMode?: boolean;
  readonly onClose: () => void;
}

export function ShortcutsHelpModal({
  open,
  isMatchMode = false,
  isOnlineMode = false,
  onClose,
}: ShortcutsHelpModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div
      className="help-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="快捷键与操作指南"
      onClick={onClose}
    >
      <div
        className="help-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="help-modal-head">
          <h2 className="help-modal-title">快捷键与操作指南</h2>
          <button
            type="button"
            className="hud-btn"
            onClick={onClose}
            title="关闭 (H / Esc)"
          >
            关闭 (Esc)
          </button>
        </div>
        <div className="help-modal-grid">
          <section className="help-group">
            <h3 className="help-group-title">瞄准与出杆</h3>
            <dl className="help-list">
              <div className="help-item"><dt><kbd>A</kbd> / <kbd>D</kbd> / <kbd>←</kbd> <kbd>→</kbd></dt><dd>微调出杆方向（按住 <kbd>Shift</kbd> 精调）</dd></div>
              <div className="help-item"><dt><kbd>W</kbd> / <kbd>S</kbd> / <kbd>↑</kbd> <kbd>↓</kbd></dt><dd>调节击球力度（按住 <kbd>Shift</kbd> 精调）</dd></div>
              <div className="help-item"><dt><kbd>C</kbd></dt><dd>一键归中母球击球点</dd></div>
              <div className="help-item"><dt>左键</dt><dd>锁定方向 / 锁定态下点击出杆（左拖拉杆调力不出杆）</dd></div>
              <div className="help-item"><dt><kbd>Space</kbd></dt><dd>方向锁定态下出杆击球</dd></div>
              <div className="help-item"><dt>右键 / <kbd>Esc</kbd></dt><dd>解锁方向或取消拖拽</dd></div>
            </dl>
          </section>
          <section className="help-group">
            <h3 className="help-group-title">镜头与视图</h3>
            <dl className="help-list">
              <div className="help-item"><dt><kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd></dt><dd>贴杆 / 环绕 / 顶视机位切换</dd></div>
              <div className="help-item"><dt><kbd>Q</kbd> / <kbd>E</kbd></dt><dd>贴杆视角下降低 / 抬高眼位</dd></div>
              <div className="help-item"><dt>滚轮</dt><dd>贴杆调眼高，环绕 / 顶视缩放镜头</dd></div>
              <div className="help-item"><dt><kbd>V</kbd></dt><dd>切换出杆实时俯视小窗（PiP）</dd></div>
              <div className="help-item">
                <dt><kbd>G</kbd></dt>
                <dd>
                  {isOnlineMode
                    ? "联机房间已统一锁定辅助线档位（不可私自更改）"
                    : isMatchMode
                      ? "循环切换辅助线档位（练习 / 标准 / 硬核）"
                      : "循环切换辅助线档位（新手 / 练习 / 标准 / 硬核）"}
                </dd>
              </div>
              <div className="help-item"><dt><kbd>T</kbd></dt><dd>显示 / 隐藏上一杆轨迹残影</dd></div>
            </dl>
          </section>
          <section className="help-group">
            <h3 className="help-group-title">训练与回放</h3>
            <dl className="help-list">
              <div className="help-item"><dt><kbd>R</kbd></dt><dd>进入 / 退出确定性慢放回放</dd></div>
              <div className="help-item"><dt><kbd>Space</kbd>（回放中）</dt><dd>播放 / 暂停慢放回放</dd></div>
              <div className="help-item"><dt>按住 <kbd>F</kbd></dt><dd>球体运行时 3x 快进模拟</dd></div>
              <div className="help-item">
                <dt><kbd>Z</kbd> / <kbd>Ctrl+Z</kbd></dt>
                <dd>
                  {isMatchMode
                    ? "悔杆恢复上一杆前局面（双人竞技禁用）"
                    : "悔杆恢复上一杆前局面"}
                </dd>
              </div>
              {isOnlineMode && (
                <div className="help-item">
                  <dt>联机观战</dt>
                  <dd>
                    对手回合可自由切换 <kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd> 机位、
                    <kbd>Q</kbd>/<kbd>E</kbd> 调眼高、环绕缩放与 <kbd>V</kbd> 俯视小窗
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <section className="help-group">
            <h3 className="help-group-title">系统控制</h3>
            <dl className="help-list">
              <div className="help-item"><dt><kbd>M</kbd></dt><dd>全局静音 / 取消静音</dd></div>
              <div className="help-item"><dt><kbd>H</kbd></dt><dd>打开 / 关闭快捷键与操作指南</dd></div>
              <div className="help-item"><dt><kbd>Esc</kbd></dt><dd>按优先级关闭弹窗 → 退出回放 → 收起菜单 → 解锁</dd></div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
