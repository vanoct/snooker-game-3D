import { REVISION } from "three";
import { STANDARD_TABLE_DIMENSIONS } from "./core/config";

export function App() {
  const { width, height, ballRadius } = STANDARD_TABLE_DIMENSIONS;
  const ballDiameterMm = (ballRadius * 2 * 1000).toFixed(1);

  return (
    <main className="m0-shell">
      <section className="m0-card" aria-label="M0 底座状态">
        <p className="m0-eyebrow">vanoct / snooker-game-3D</p>
        <h1 className="m0-title">3D 硬核斯诺克模拟器</h1>
        <p className="m0-status">M0 底座就绪，T1 即将接入 3D 球台渲染</p>
        <dl className="m0-metrics">
          <div className="m0-metric">
            <dt>Three.js 版本</dt>
            <dd>r{REVISION}</dd>
          </div>
          <div className="m0-metric">
            <dt>12ft 球台尺寸</dt>
            <dd>
              {width.toFixed(3)} m × {height.toFixed(3)} m
            </dd>
          </div>
          <div className="m0-metric">
            <dt>标准球径</dt>
            <dd>{ballDiameterMm} mm</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
