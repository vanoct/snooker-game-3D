import * as THREE from "three";
import type { QualityProfile } from "./qualityProfile";

export interface RealtimeLightSpec {
  readonly id: "key" | "fill-rim" | "hemi";
  readonly kind: "directional" | "hemisphere";
  readonly canCastShadow: boolean;
}

export const REALTIME_LIGHT_SPECS: readonly RealtimeLightSpec[] = [
  { id: "key", kind: "directional", canCastShadow: true },
  { id: "fill-rim", kind: "directional", canCastShadow: false },
  { id: "hemi", kind: "hemisphere", canCastShadow: false },
];

function makeHdrMaterial(r: number, g: number, b: number): THREE.MeshBasicMaterial {
  const color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  return new THREE.MeshBasicMaterial({
    color,
    toneMapped: false,
  });
}

/**
 * Builds a disposable procedural snooker hall virtual scene for PMREM baking.
 * Uses unlit HDR panels so PMREMGenerator captures crisp overhead canopy reflections
 * and warm wood wainscoting without any runtime lights.
 */
export function buildSnookerHallEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();

  // Outer room shell: deep forest charcoal
  const roomGeo = new THREE.BoxGeometry(10, 5.2, 8);
  const roomMat = new THREE.MeshBasicMaterial({
    color: 0x0b1411,
    side: THREE.BackSide,
    toneMapped: false,
  });
  const roomMesh = new THREE.Mesh(roomGeo, roomMat);
  envScene.add(roomMesh);

  // Lower-half warm dark wainscoting on all 4 walls
  const wainscotMat = new THREE.MeshBasicMaterial({
    color: 0x281810,
    toneMapped: false,
  });
  const wainscotH = 2.55;
  const wainscotY = -2.6 + wainscotH * 0.5;
  const wallNSGeo = new THREE.PlaneGeometry(9.96, wainscotH);
  const wallEWGeo = new THREE.PlaneGeometry(7.96, wainscotH);

  const northPanel = new THREE.Mesh(wallNSGeo, wainscotMat);
  northPanel.position.set(0, wainscotY, -3.96);
  envScene.add(northPanel);

  const southPanel = new THREE.Mesh(wallNSGeo, wainscotMat);
  southPanel.position.set(0, wainscotY, 3.96);
  southPanel.rotation.y = Math.PI;
  envScene.add(southPanel);

  const westPanel = new THREE.Mesh(wallEWGeo, wainscotMat);
  westPanel.position.set(-4.96, wainscotY, 0);
  westPanel.rotation.y = Math.PI * 0.5;
  envScene.add(westPanel);

  const eastPanel = new THREE.Mesh(wallEWGeo, wainscotMat);
  eastPanel.position.set(4.96, wainscotY, 0);
  eastPanel.rotation.y = -Math.PI * 0.5;
  envScene.add(eastPanel);

  // Bottom green baize bounce plane simulating upward cloth indirect fill
  const floorGeo = new THREE.PlaneGeometry(9.92, 7.92);
  const floorMat = new THREE.MeshBasicMaterial({
    color: 0x0c2c1b,
    toneMapped: false,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI * 0.5;
  floorMesh.position.y = -2.56;
  envScene.add(floorMesh);

  // Elevated emerald baize bounce disc just beneath the ball lower-hemisphere horizon
  const tableBounceGeo = new THREE.PlaneGeometry(8.5, 6.5);
  const tableBounceMat = new THREE.MeshBasicMaterial({
    color: 0x145e36,
    toneMapped: false,
  });
  const tableBounceMesh = new THREE.Mesh(tableBounceGeo, tableBounceMat);
  tableBounceMesh.rotation.x = -Math.PI * 0.5;
  tableBounceMesh.position.y = -0.55;
  envScene.add(tableBounceMesh);

  // Warm deep mahogany reflection ring around the horizon band (y = -0.15 .. +0.35)
  const mahoganyRingMat = new THREE.MeshBasicMaterial({
    color: 0x4a2214,
    toneMapped: false,
  });
  const ringHeight = 0.5;
  const ringY = 0.1;
  const ringNSGeo = new THREE.PlaneGeometry(9.88, ringHeight);
  const ringEWGeo = new THREE.PlaneGeometry(7.88, ringHeight);

  const ringNorth = new THREE.Mesh(ringNSGeo, mahoganyRingMat);
  ringNorth.position.set(0, ringY, -3.9);
  envScene.add(ringNorth);

  const ringSouth = new THREE.Mesh(ringNSGeo, mahoganyRingMat);
  ringSouth.position.set(0, ringY, 3.9);
  ringSouth.rotation.y = Math.PI;
  envScene.add(ringSouth);

  const ringWest = new THREE.Mesh(ringEWGeo, mahoganyRingMat);
  ringWest.position.set(-4.9, ringY, 0);
  ringWest.rotation.y = Math.PI * 0.5;
  envScene.add(ringWest);

  const ringEast = new THREE.Mesh(ringEWGeo, mahoganyRingMat);
  ringEast.position.set(4.9, ringY, 0);
  ringEast.rotation.y = -Math.PI * 0.5;
  envScene.add(ringEast);

  // Overhead triple HDR softbox canopy with dark housing dividers
  const canopyFrameGeo = new THREE.BoxGeometry(3.84, 0.08, 1.06);
  const canopyFrameMat = new THREE.MeshBasicMaterial({
    color: 0x101412,
    toneMapped: false,
  });
  const canopyFrame = new THREE.Mesh(canopyFrameGeo, canopyFrameMat);
  canopyFrame.position.set(0, 2.4, 0);
  envScene.add(canopyFrame);

  const softboxGeo = new THREE.PlaneGeometry(1.06, 0.78);
  const sideSoftboxMat = makeHdrMaterial(3.4, 3.3, 3.0);
  const centerSoftboxMat = makeHdrMaterial(3.9, 3.75, 3.4);

  const softboxPositions: readonly { x: number; mat: THREE.MeshBasicMaterial }[] = [
    { x: -1.22, mat: sideSoftboxMat },
    { x: 0, mat: centerSoftboxMat },
    { x: 1.22, mat: sideSoftboxMat },
  ];
  for (const box of softboxPositions) {
    const panel = new THREE.Mesh(softboxGeo, box.mat);
    panel.rotation.x = Math.PI * 0.5;
    panel.position.set(box.x, 2.35, 0);
    envScene.add(panel);
  }

  // Dark divider ribs across the canopy light bar
  const dividerGeo = new THREE.BoxGeometry(0.12, 0.04, 0.92);
  for (const divX of [-0.61, 0.61]) {
    const divider = new THREE.Mesh(dividerGeo, canopyFrameMat);
    divider.position.set(divX, 2.355, 0);
    envScene.add(divider);
  }

  // Subtle warm wall sconce accents for natural specular catchlights on sphere edges
  const sconceGeo = new THREE.PlaneGeometry(0.36, 0.22);
  const sconceMat = makeHdrMaterial(1.45, 0.96, 0.56);
  const sconces: readonly { x: number; z: number; rotY: number }[] = [
    { x: -2.4, z: -3.92, rotY: 0 },
    { x: 2.4, z: -3.92, rotY: 0 },
    { x: -2.4, z: 3.92, rotY: Math.PI },
    { x: 2.4, z: 3.92, rotY: Math.PI },
    { x: -4.92, z: 0, rotY: Math.PI * 0.5 },
    { x: 4.92, z: 0, rotY: -Math.PI * 0.5 },
  ];
  for (const s of sconces) {
    const sconce = new THREE.Mesh(sconceGeo, sconceMat);
    sconce.position.set(s.x, 0.65, s.z);
    sconce.rotation.y = s.rotY;
    envScene.add(sconce);
  }

  return envScene;
}

function disposeEnvScene(envScene: THREE.Scene): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  envScene.traverse((obj) => {
    if ("geometry" in obj && obj.geometry instanceof THREE.BufferGeometry) {
      geometries.add(obj.geometry);
    }
    if ("material" in obj && obj.material) {
      const mat = obj.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) {
        for (const item of mat) {
          materials.add(item);
        }
      } else {
        materials.add(mat);
      }
    }
  });

  for (const g of geometries) {
    g.dispose();
  }
  for (const m of materials) {
    m.dispose();
  }
  envScene.clear();
}

function disposeShadowTargets(light: THREE.DirectionalLight): void {
  if (light.shadow.map) {
    light.shadow.map.dispose();
    light.shadow.map = null;
  }
  if (light.shadow.mapPass) {
    light.shadow.mapPass.dispose();
    light.shadow.mapPass = null;
  }
}

export class LightingEnv {
  public readonly lightRig: THREE.Group;
  public readonly keyLight: THREE.DirectionalLight;
  public readonly fillRimLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly envRT: THREE.WebGLRenderTarget;
  private lastShadowsEnabled: boolean;
  private lastShadowMapSize: number;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    initialQuality: QualityProfile,
  ) {
    this.scene = scene;
    this.renderer = renderer;

    // Offline procedural PMREM baking; dispose generator and temporary scene immediately
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envScene = buildSnookerHallEnvScene();
    try {
      this.envRT = pmremGenerator.fromScene(envScene, 0.035);
    } finally {
      disposeEnvScene(envScene);
      pmremGenerator.dispose();
    }

    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1.0;

    this.lightRig = new THREE.Group();
    this.lightRig.name = "snooker-light-rig";

    // Strictly 3 realtime lights matching REALTIME_LIGHT_SPECS
    this.keyLight = new THREE.DirectionalLight(0xfff4e2, 1.45);
    this.keyLight.name = "snooker-key-light";
    this.keyLight.position.set(0.0, 3.4, 0.08);
    this.keyLight.shadow.camera.left = -2.15;
    this.keyLight.shadow.camera.right = 2.15;
    this.keyLight.shadow.camera.top = 1.25;
    this.keyLight.shadow.camera.bottom = -1.25;
    this.keyLight.shadow.camera.near = 1.0;
    this.keyLight.shadow.camera.far = 5.0;
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.normalBias = 0.0018;
    this.keyLight.shadow.radius = 2.5;
    this.lightRig.add(this.keyLight);

    this.fillRimLight = new THREE.DirectionalLight(0xffdfbd, 0.36);
    this.fillRimLight.name = "snooker-fill-rim-light";
    this.fillRimLight.position.set(-2.4, 1.35, -1.85);
    this.fillRimLight.castShadow = false;
    this.lightRig.add(this.fillRimLight);

    this.hemiLight = new THREE.HemisphereLight(0xdbe8e2, 0x16261d, 0.32);
    this.hemiLight.name = "snooker-hemi-light";
    this.lightRig.add(this.hemiLight);

    const targetSize =
      initialQuality.shadowsEnabled && initialQuality.shadowMapSize > 0
        ? initialQuality.shadowMapSize
        : 0;
    this.keyLight.castShadow = targetSize > 0;
    if (targetSize > 0) {
      this.keyLight.shadow.mapSize.set(targetSize, targetSize);
      this.keyLight.shadow.needsUpdate = true;
    }
    this.lastShadowsEnabled = targetSize > 0;
    this.lastShadowMapSize = targetSize;

    this.scene.add(this.lightRig);
  }

  public applyQuality(profile: QualityProfile): void {
    if (this.disposed) {
      return;
    }
    const targetSize =
      profile.shadowsEnabled && profile.shadowMapSize > 0
        ? profile.shadowMapSize
        : 0;
    const enableKeyShadow = targetSize > 0;
    const shadowsChanged = enableKeyShadow !== this.lastShadowsEnabled;
    const sizeChanged = targetSize !== this.lastShadowMapSize;

    this.keyLight.castShadow = enableKeyShadow;

    if (shadowsChanged || sizeChanged) {
      disposeShadowTargets(this.keyLight);
      if (targetSize > 0) {
        this.keyLight.shadow.mapSize.set(targetSize, targetSize);
      }
      this.keyLight.shadow.needsUpdate = true;
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadowsEnabled = enableKeyShadow;
      this.lastShadowMapSize = targetSize;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    disposeShadowTargets(this.keyLight);
    this.keyLight.dispose();
    this.fillRimLight.dispose();
    this.hemiLight.dispose();

    this.lightRig.clear();
    if (this.lightRig.parent) {
      this.lightRig.parent.remove(this.lightRig);
    }

    if (this.scene.environment === this.envRT.texture) {
      this.scene.environment = null;
    }
    this.envRT.dispose();
  }
}
