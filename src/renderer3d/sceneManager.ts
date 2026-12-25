import * as THREE from "three";
import { LightingEnv } from "./lightingEnv";
import {
  DEFAULT_QUALITY_TIER,
  getQualityProfile,
  type QualityProfile,
  type ShadowMapTypeName,
} from "./qualityProfile";

export interface SceneManagerOptions {
  readonly container: HTMLElement;
  readonly maxPixelRatio?: number;
  readonly initialQuality?: QualityProfile;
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

function toThreeShadowMapType(name: ShadowMapTypeName): THREE.ShadowMapType {
  return name === "pcf-soft" ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
}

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
  public readonly lightingEnv: LightingEnv;
  public readonly lightRig: THREE.Group;

  private readonly container: HTMLElement;
  private minPixelRatio: number;
  private maxPixelRatio: number;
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
    const initialQuality =
      options.initialQuality ?? getQualityProfile(DEFAULT_QUALITY_TIER);
    this.maxPixelRatio = Math.max(
      1,
      options.maxPixelRatio ?? initialQuality.maxPixelRatio,
    );
    this.minPixelRatio = Math.min(
      this.maxPixelRatio,
      Math.max(1, initialQuality.minPixelRatio),
    );

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(options.backgroundColor ?? 0x0b1411);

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
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = initialQuality.shadowsEnabled;
    this.renderer.shadowMap.type = toThreeShadowMapType(
      initialQuality.shadowMapType,
    );
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
    this.renderer.setSize(initialWidth, initialHeight, false);

    const canvas = this.renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    this.container.appendChild(canvas);

    this.lightingEnv = new LightingEnv(this.scene, this.renderer, initialQuality);
    this.lightRig = this.lightingEnv.lightRig;

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        this.handleResize(width, height);
      }
    });
    this.resizeObserver.observe(this.container);
  }

  private computeEffectivePixelRatio(): number {
    const rawDpr = Math.min(
      this.maxPixelRatio,
      Math.max(window.devicePixelRatio || 1, this.minPixelRatio),
    );
    if (this.viewportWidth > 0 && this.viewportHeight > 0) {
      const maxDim = Math.min(
        4096,
        this.renderer.capabilities.maxTextureSize || 4096,
      );
      const safeDpr = Math.min(
        maxDim / this.viewportWidth,
        maxDim / this.viewportHeight,
      );
      return safeDpr > 0 ? Math.min(rawDpr, safeDpr) : rawDpr;
    }
    return rawDpr;
  }

  public getMaxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  public applyQuality(profile: QualityProfile): void {
    if (this.disposed) {
      return;
    }

    const nextShadowType = toThreeShadowMapType(profile.shadowMapType);
    const shadowChanged =
      this.renderer.shadowMap.enabled !== profile.shadowsEnabled ||
      this.renderer.shadowMap.type !== nextShadowType;

    this.maxPixelRatio = Math.max(1, profile.maxPixelRatio);
    this.minPixelRatio = Math.min(
      this.maxPixelRatio,
      Math.max(1, profile.minPixelRatio),
    );
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);

    this.renderer.shadowMap.enabled = profile.shadowsEnabled;
    this.renderer.shadowMap.type = nextShadowType;

    this.lightingEnv.applyQuality(profile);

    if (shadowChanged) {
      const flagged = new Set<THREE.Material>();
      this.scene.traverse((obj) => {
        if (!("material" in obj) || !obj.material) {
          return;
        }
        const mat = obj.material as THREE.Material | THREE.Material[];
        const list = Array.isArray(mat) ? mat : [mat];
        for (const item of list) {
          if (
            !flagged.has(item) &&
            (item instanceof THREE.MeshStandardMaterial ||
              item instanceof THREE.MeshPhysicalMaterial)
          ) {
            flagged.add(item);
            item.needsUpdate = true;
          }
        }
      });
      this.renderer.shadowMap.needsUpdate = true;
    }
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
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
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
    this.lightingEnv.dispose();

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
