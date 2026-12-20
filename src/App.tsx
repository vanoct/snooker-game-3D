import { useEffect, useRef, useState } from "react";
import { REVISION } from "three";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "./core/config";
import { applyCueStrike, stepPhysicsFixed } from "./core/physics";
import { buildTableGeometry } from "./core/pockets";
import { createStandardOpeningRack } from "./core/rack";
import type { BallState, PhysicsEvent } from "./core/types";
import { BallRenderer, type CueBallStyle } from "./renderer3d/ballRenderer";
import { PreviewOrbitController, type OrbitCameraPose } from "./renderer3d/previewOrbit";
import { SceneManager } from "./renderer3d/sceneManager";
import { buildSnookerTable } from "./renderer3d/tableBuilder";

type CameraPresetId = "baulk" | "overview" | "corner-pocket" | "middle-pocket";

interface CameraPreset {
  readonly id: CameraPresetId;
  readonly label: string;
  readonly pose: OrbitCameraPose;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    id: "baulk",
    label: "开球区视角",
    pose: {
      position: [-2.68, 0.72, 0.1],
      target: [0.25, 0.03, 0],
    },
  },
  {
    id: "overview",
    label: "全场俯视",
    pose: {
      position: [0, 4.15, 0.02],
      target: [0, 0, 0],
    },
  },
  {
    id: "corner-pocket",
    label: "顶袋特写",
    pose: {
      position: [1.3, 0.34, -0.44],
      target: [1.76, 0.01, -0.87],
    },
  },
  {
    id: "middle-pocket",
    label: "中袋特写",
    pose: {
      position: [0.06, 0.34, -0.4],
      target: [0, 0.01, -0.92],
    },
  },
];

const DEMO_SHOT_POSE: OrbitCameraPose = {
  position: [-0.46, 0.38, -0.22],
  target: [0.0, 0.01, -0.78],
};

function createOpeningBalls(): BallState[] {
  return createStandardOpeningRack(
    STANDARD_TABLE_DIMENSIONS,
    DEFAULT_PHYSICS_CONFIG,
    42,
  );
}

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const orbitRef = useRef<PreviewOrbitController | null>(null);
  const ballRendererRef = useRef<BallRenderer | null>(null);
  const ballsRef = useRef<BallState[]>([]);
  const simRunningRef = useRef(false);
  const accumulatorRef = useRef(0);

  const [activePreset, setActivePreset] = useState<CameraPresetId>("baulk");
  const [cueStyle, setCueStyle] = useState<CueBallStyle>("pro-cup");
  const [statusText, setStatusText] = useState("标准开球阵型 · 22 球静态校验");

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) {
      return;
    }

    const table = STANDARD_TABLE_DIMENSIONS;
    const geometry = buildTableGeometry(table);
    const physics = DEFAULT_PHYSICS_CONFIG;

    const sceneManager = new SceneManager({ container });
    const builtTable = buildSnookerTable(table);
    sceneManager.scene.add(builtTable.group);

    const ballRenderer = new BallRenderer(table, geometry.pockets, "pro-cup");
    sceneManager.scene.add(ballRenderer.group);
    ballRendererRef.current = ballRenderer;

    const initialPreset = CAMERA_PRESETS[0].pose;
    const orbit = new PreviewOrbitController({
      camera: sceneManager.camera,
      domElement: sceneManager.renderer.domElement,
      initialPose: initialPreset,
    });
    orbitRef.current = orbit;

    ballsRef.current = createOpeningBalls();
    ballRenderer.sync(ballsRef.current, 0);

    const stepEvents: PhysicsEvent[] = [];
    const fixedDt = physics.fixedStepSeconds;

    sceneManager.start((dtSeconds) => {
      orbit.update(dtSeconds);

      if (simRunningRef.current) {
        accumulatorRef.current = Math.min(accumulatorRef.current + dtSeconds, 0.25);
        let moving = true;
        let potDetected = false;

        while (accumulatorRef.current >= fixedDt) {
          stepEvents.length = 0;
          moving = stepPhysicsFixed(
            ballsRef.current,
            fixedDt,
            table,
            geometry,
            physics,
            stepEvents,
          );
          for (const ev of stepEvents) {
            if (ev.kind === "pot" && ev.ballId === 0) {
              potDetected = true;
            }
          }
          accumulatorRef.current -= fixedDt;
        }

        if (potDetected) {
          setStatusText("母球已入中袋 · 正在播放惯性反弹滚落");
        } else if (!moving) {
          simRunningRef.current = false;
          setStatusText("演示完成 · 可点击「复位开球」重放");
        }
      }

      ballRenderer.sync(ballsRef.current, Math.min(dtSeconds, 0.05));
    });

    return () => {
      simRunningRef.current = false;
      accumulatorRef.current = 0;
      orbit.dispose();
      orbitRef.current = null;
      ballRenderer.dispose();
      ballRendererRef.current = null;
      builtTable.dispose();
      sceneManager.dispose();
    };
  }, []);

  const handleSelectPreset = (preset: CameraPreset): void => {
    setActivePreset(preset.id);
    orbitRef.current?.setPreset(preset.pose);
  };

  const handleToggleCueStyle = (nextStyle: CueBallStyle): void => {
    setCueStyle(nextStyle);
    ballRendererRef.current?.setCueBallStyle(nextStyle);
  };

  const handleResetRack = (): void => {
    simRunningRef.current = false;
    accumulatorRef.current = 0;
    ballsRef.current = createOpeningBalls();
    ballRendererRef.current?.resetDropState();
    ballRendererRef.current?.sync(ballsRef.current, 0);
    setStatusText("标准开球阵型 · 22 球静态校验");
  };

  const handlePlayDemo = (): void => {
    const table = STANDARD_TABLE_DIMENSIONS;
    const physics = DEFAULT_PHYSICS_CONFIG;
    const geometry = buildTableGeometry(table);
    const middlePocket = geometry.pockets.find((p) => p.id === "top-middle");
    if (!middlePocket) {
      return;
    }

    const nextBalls = createOpeningBalls();
    const cueBall = nextBalls.find((b) => b.id === 0);
    if (!cueBall) {
      return;
    }

    // Place cue ball nearly straight in front of top-middle pocket so high-spin roll,
    // inertial entry, leather-wall rebound, and tumbling drop are clearly visible.
    cueBall.x = table.width * 0.5 - 0.16;
    cueBall.y = 0.64;
    const angleToPocket = Math.atan2(
      middlePocket.y - cueBall.y,
      middlePocket.x - cueBall.x,
    );

    applyCueStrike(
      cueBall,
      angleToPocket,
      0.26,
      { x: 0.78, y: 0.85 },
      table,
      physics,
    );

    ballsRef.current = nextBalls;
    ballRendererRef.current?.resetDropState();
    ballRendererRef.current?.sync(ballsRef.current, 0);
    accumulatorRef.current = 0;
    simRunningRef.current = true;
    orbitRef.current?.setPreset(DEMO_SHOT_POSE);
    setActivePreset("middle-pocket");
    setStatusText("演示中 · 高杆右塞滚转入中袋");
  };

  return (
    <div className="snooker-app">
      <div ref={viewportRef} className="snooker-viewport" />

      <header className="hud-top">
        <div className="hud-badge">
          <p className="hud-eyebrow">vanoct / snooker-game-3D · Three r{REVISION}</p>
          <h1 className="hud-title">3D 斯诺克 · T1 视觉验收</h1>
        </div>
        <div className="hud-status">
          <span className="hud-status-dot" />
          <span>{statusText}</span>
          <span className="hud-hint">拖拽环绕 · 滚轮缩放</span>
        </div>
      </header>

      <footer className="hud-bottom">
        <div className="hud-group" role="group" aria-label="相机机位">
          {CAMERA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`hud-btn ${activePreset === preset.id ? "is-active" : ""}`}
              onClick={() => handleSelectPreset(preset)}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="hud-divider" />

        <div className="hud-group" role="group" aria-label="母球样式">
          <button
            type="button"
            className={`hud-btn ${cueStyle === "pro-cup" ? "is-active" : ""}`}
            onClick={() => handleToggleCueStyle("pro-cup")}
          >
            6 红点 Pro-Cup
          </button>
          <button
            type="button"
            className={`hud-btn ${cueStyle === "plain" ? "is-active" : ""}`}
            onClick={() => handleToggleCueStyle("plain")}
          >
            纯白母球
          </button>
        </div>

        <div className="hud-divider" />

        <div className="hud-group" role="group" aria-label="演示控制">
          <button
            type="button"
            className="hud-btn hud-btn-primary"
            onClick={handlePlayDemo}
          >
            演示滚转与落袋
          </button>
          <button
            type="button"
            className="hud-btn"
            onClick={handleResetRack}
          >
            复位开球
          </button>
        </div>
      </footer>
    </div>
  );
}
