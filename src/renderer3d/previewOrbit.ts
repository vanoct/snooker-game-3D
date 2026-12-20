import * as THREE from "three";

export interface OrbitCameraPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

export interface PreviewOrbitOptions {
  readonly camera: THREE.PerspectiveCamera;
  readonly domElement: HTMLElement;
  readonly initialPose: OrbitCameraPose;
  readonly minDistance?: number;
  readonly maxDistance?: number;
  readonly minPolarAngle?: number;
  readonly maxPolarAngle?: number;
}

/**
 * Temporary lightweight orbit controller for T1 3D visual verification.
 * Will be replaced by cameraController.ts in T2.
 */
export class PreviewOrbitController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly minDistance: number;
  private readonly maxDistance: number;
  private readonly minPolarAngle: number;
  private readonly maxPolarAngle: number;

  private readonly target = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  private readonly desiredSpherical = new THREE.Spherical();
  private readonly offset = new THREE.Vector3();

  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private transitioning = false;
  private disposed = false;

  constructor(options: PreviewOrbitOptions) {
    this.camera = options.camera;
    this.domElement = options.domElement;
    this.minDistance = options.minDistance ?? 0.35;
    this.maxDistance = options.maxDistance ?? 6.2;
    this.minPolarAngle = options.minPolarAngle ?? 0.03;
    this.maxPolarAngle = options.maxPolarAngle ?? Math.PI * 0.49;

    this.domElement.style.touchAction = "none";
    this.snapTo(options.initialPose);

    this.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.domElement.addEventListener("pointermove", this.onPointerMove);
    this.domElement.addEventListener("pointerup", this.onPointerUp);
    this.domElement.addEventListener("pointercancel", this.onPointerUp);
    this.domElement.addEventListener("wheel", this.onWheel, { passive: false });
  }

  public snapTo(pose: OrbitCameraPose): void {
    this.target.set(pose.target[0], pose.target[1], pose.target[2]);
    this.desiredTarget.copy(this.target);
    this.offset.set(
      pose.position[0] - this.target.x,
      pose.position[1] - this.target.y,
      pose.position[2] - this.target.z,
    );
    this.spherical.setFromVector3(this.offset);
    this.clampSpherical(this.spherical);
    this.desiredSpherical.copy(this.spherical);
    this.transitioning = false;
    this.applyCamera();
  }

  public setPreset(pose: OrbitCameraPose): void {
    this.desiredTarget.set(pose.target[0], pose.target[1], pose.target[2]);
    this.offset.set(
      pose.position[0] - this.desiredTarget.x,
      pose.position[1] - this.desiredTarget.y,
      pose.position[2] - this.desiredTarget.z,
    );
    this.desiredSpherical.setFromVector3(this.offset);
    this.clampSpherical(this.desiredSpherical);

    // Shortest azimuthal wrap around +/-PI
    let deltaTheta = this.desiredSpherical.theta - this.spherical.theta;
    while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
    while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;
    this.desiredSpherical.theta = this.spherical.theta + deltaTheta;
    this.transitioning = true;
  }

  public update(dtSeconds: number): void {
    if (this.disposed || !this.transitioning) {
      return;
    }
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
      return;
    }
    const alpha = 1 - Math.exp(-9 * dtSeconds);

    this.target.lerp(this.desiredTarget, alpha);
    this.spherical.radius += (this.desiredSpherical.radius - this.spherical.radius) * alpha;
    this.spherical.phi += (this.desiredSpherical.phi - this.spherical.phi) * alpha;
    this.spherical.theta += (this.desiredSpherical.theta - this.spherical.theta) * alpha;
    this.applyCamera();

    const posErr =
      Math.abs(this.desiredSpherical.radius - this.spherical.radius) +
      Math.abs(this.desiredSpherical.phi - this.spherical.phi) +
      Math.abs(this.desiredSpherical.theta - this.spherical.theta) +
      this.target.distanceTo(this.desiredTarget);
    if (posErr < 1e-4) {
      this.target.copy(this.desiredTarget);
      this.spherical.copy(this.desiredSpherical);
      this.transitioning = false;
      this.applyCamera();
    }
  }

  private clampSpherical(s: THREE.Spherical): void {
    s.radius = Math.min(this.maxDistance, Math.max(this.minDistance, s.radius));
    s.phi = Math.min(this.maxPolarAngle, Math.max(this.minPolarAngle, s.phi));
  }

  private applyCamera(): void {
    this.offset.setFromSpherical(this.spherical);
    this.camera.position.copy(this.target).add(this.offset);
    this.camera.lookAt(this.target);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.disposed || this.activePointerId !== null) {
      return;
    }
    this.activePointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.transitioning = false;
    this.desiredTarget.copy(this.target);
    this.desiredSpherical.copy(this.spherical);
    this.domElement.setPointerCapture(event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.disposed || event.pointerId !== this.activePointerId) {
      return;
    }
    const dx = event.clientX - this.lastPointerX;
    const dy = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;

    this.spherical.theta -= dx * 0.006;
    this.spherical.phi -= dy * 0.005;
    this.clampSpherical(this.spherical);
    this.desiredSpherical.copy(this.spherical);
    this.applyCamera();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) {
      return;
    }
    if (this.domElement.hasPointerCapture(event.pointerId)) {
      this.domElement.releasePointerCapture(event.pointerId);
    }
    this.activePointerId = null;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (this.disposed) {
      return;
    }
    event.preventDefault();
    this.transitioning = false;
    const scale = Math.exp(event.deltaY * 0.0012);
    this.spherical.radius *= scale;
    this.clampSpherical(this.spherical);
    this.desiredSpherical.copy(this.spherical);
    this.desiredTarget.copy(this.target);
    this.applyCamera();
  };

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.activePointerId !== null) {
      if (this.domElement.hasPointerCapture(this.activePointerId)) {
        this.domElement.releasePointerCapture(this.activePointerId);
      }
      this.activePointerId = null;
    }
    this.domElement.removeEventListener("pointerdown", this.onPointerDown);
    this.domElement.removeEventListener("pointermove", this.onPointerMove);
    this.domElement.removeEventListener("pointerup", this.onPointerUp);
    this.domElement.removeEventListener("pointercancel", this.onPointerUp);
    this.domElement.removeEventListener("wheel", this.onWheel);
  }
}
