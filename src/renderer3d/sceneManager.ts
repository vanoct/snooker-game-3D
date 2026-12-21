import * as THREE from "three";

export interface SceneManagerOptions {
  readonly container: HTMLElement;
  readonly maxPixelRatio?: number;
  readonly backgroundColor?: number;
  readonly cameraFovDeg?: number;
  readonly cameraNear?: number;
  readonly cameraFar?: number;
}

export type FrameCallback = (dtSeconds: number, elapsedSeconds: number) => void;

export interface PipViewportConfig {
  readonly camera: THREE.Camera;
  /** Pixel rect relative to canvas top-left (CSS pixels) */
  readonly getRect: () => {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

const MAX_FRAME_DT_SECONDS = 0.05;

function disposeMaterial(
  material: THREE.Material,
  disposedMaterials: Set<THREE.Material>,
  disposedTextures: Set<THREE.Texture>,
): void {
  if (disposedMaterials.has(material)) {
    return;
  }
  disposedMaterials.add(material);

  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture && !disposedTextures.has(value)) {
      disposedTextures.add(value);
      value.dispose();
    }
  }
  material.dispose();
}

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly lightRig: THREE.Group;

  private readonly container: HTMLElement;
  private readonly maxPixelRatio: number;
  private readonly resizeObserver: ResizeObserver;
  private rafId: number | null = null;
  private lastTimeMs: number | null = null;
  private elapsedSeconds = 0;
  private frameCallback: FrameCallback | null = null;
  private pipConfig: PipViewportConfig | null = null;
  private viewportWidth: number;
  private viewportHeight: number;
  private disposed = false;

  constructor(options: SceneManagerOptions) {
    this.container = options.container;
    this.maxPixelRatio = Math.max(1, options.maxPixelRatio ?? 2);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(options.backgroundColor ?? 0x0b1210);

    const initialWidth = Math.max(1, this.container.clientWidth);
    const initialHeight = Math.max(1, this.container.clientHeight);
    this.viewportWidth = initialWidth;
    this.viewportHeight = initialHeight;
    this.camera = new THREE.PerspectiveCamera(
      options.cameraFovDeg ?? 42,
      initialWidth / initialHeight,
      options.cameraNear ?? 0.05,
      options.cameraFar ?? 30,
    );
    this.camera.position.set(-2.68, 0.78, 0.12);
    this.camera.lookAt(0.35, 0.03, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxPixelRatio));
    this.renderer.setSize(initialWidth, initialHeight, false);

    const canvas = this.renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    this.container.appendChild(canvas);

    this.lightRig = this.createLightRig();
    this.scene.add(this.lightRig);

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        this.handleResize(width, height);
      }
    });
    this.resizeObserver.observe(this.container);
  }

  private createLightRig(): THREE.Group {
    const rig = new THREE.Group();
    rig.name = "snooker-light-rig";

    const hemi = new THREE.HemisphereLight(0xdce8e0, 0x16241d, 0.78);
    rig.add(hemi);

    const key = new THREE.DirectionalLight(0xfff6e5, 2.2);
    key.position.set(0, 3.2, 0.35);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -2.2;
    key.shadow.camera.right = 2.2;
    key.shadow.camera.top = 1.3;
    key.shadow.camera.bottom = -1.3;
    key.shadow.camera.near = 1.0;
    key.shadow.camera.far = 5.0;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.008;
    rig.add(key);

    const lampLeft = new THREE.PointLight(0xfff4de, 1.8, 8, 2);
    lampLeft.position.set(-0.95, 1.85, 0);
    rig.add(lampLeft);

    const lampRight = new THREE.PointLight(0xfff4de, 1.8, 8, 2);
    lampRight.position.set(0.95, 1.85, 0);
    rig.add(lampRight);

    const rim = new THREE.DirectionalLight(0xc2d9ff, 0.55);
    rim.position.set(-2.5, 1.6, -2.0);
    rig.add(rim);

    return rig;
  }

  public setPipViewport(config: PipViewportConfig | null): void {
    this.pipConfig = config;
  }

  public handleResize(width: number, height: number): void {
    if (
      this.disposed ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return;
    }
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxPixelRatio));
    this.renderer.setSize(width, height, false);
  }

  public start(onFrame?: FrameCallback): void {
    if (this.disposed) {
      return;
    }
    this.frameCallback = onFrame ?? null;
    if (this.rafId !== null) {
      return;
    }
    this.lastTimeMs = null;

    const tick = (nowMs: number): void => {
      if (this.disposed) {
        return;
      }
      const dtSeconds =
        this.lastTimeMs === null
          ? 0
          : Math.min(Math.max(0, (nowMs - this.lastTimeMs) / 1000), MAX_FRAME_DT_SECONDS);
      this.lastTimeMs = nowMs;
      this.elapsedSeconds += dtSeconds;

      this.frameCallback?.(dtSeconds, this.elapsedSeconds);
      if (this.disposed || this.rafId === null) {
        return;
      }
      this.renderOnce();
      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTimeMs = null;
  }

  public renderOnce(): void {
    if (this.disposed) {
      return;
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.viewportWidth, this.viewportHeight);
    this.renderer.render(this.scene, this.camera);

    if (this.pipConfig) {
      const rect = this.pipConfig.getRect();
      if (
        rect &&
        Number.isFinite(rect.x) &&
        Number.isFinite(rect.y) &&
        Number.isFinite(rect.width) &&
        Number.isFinite(rect.height) &&
        rect.width > 4 &&
        rect.height > 4
      ) {
        const glY = this.viewportHeight - rect.y - rect.height;
        const prevAutoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.renderer.setScissorTest(true);
        this.renderer.setViewport(rect.x, glY, rect.width, rect.height);
        this.renderer.setScissor(rect.x, glY, rect.width, rect.height);
        this.renderer.clear(true, true, false);
        this.renderer.render(this.scene, this.pipConfig.camera);
        this.renderer.setScissorTest(false);
        this.renderer.setViewport(0, 0, this.viewportWidth, this.viewportHeight);
        this.renderer.autoClear = prevAutoClear;
      }
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.frameCallback = null;
    this.pipConfig = null;
    this.stop();
    this.resizeObserver.disconnect();

    const disposedGeometries = new Set<THREE.BufferGeometry>();
    const disposedMaterials = new Set<THREE.Material>();
    const disposedTextures = new Set<THREE.Texture>();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Light) {
        obj.dispose();
      }
      if ("geometry" in obj && obj.geometry instanceof THREE.BufferGeometry) {
        if (!disposedGeometries.has(obj.geometry)) {
          disposedGeometries.add(obj.geometry);
          obj.geometry.dispose();
        }
      }
      if ("material" in obj && obj.material) {
        const material = obj.material as THREE.Material | THREE.Material[];
        if (Array.isArray(material)) {
          for (const item of material) {
            disposeMaterial(item, disposedMaterials, disposedTextures);
          }
        } else {
          disposeMaterial(material, disposedMaterials, disposedTextures);
        }
      }
    });

    if (this.scene.environment) {
      this.scene.environment.dispose();
      this.scene.environment = null;
    }

    this.renderer.dispose();
    const domElement = this.renderer.domElement;
    if (domElement.parentNode) {
      domElement.parentNode.removeChild(domElement);
    }
  }
}
