import * as THREE from "three";
import { GLTFLoader } from "../vendor/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "../vendor/addons/utils/SkeletonUtils.js";

export const STANDARD_INFANTRY_GLB =
  "/design/m9-p0/character-animation/standard_infantry_animated.glb";

export const INFANTRY_ANIMATION_SPECS = Object.freeze({
  Idle: Object.freeze({ duration: 2, loop: true }),
  Walk: Object.freeze({ duration: 1, loop: true }),
  Run: Object.freeze({ duration: 0.833333, loop: true }),
  Attack: Object.freeze({ duration: 1, loop: false }),
  Block: Object.freeze({ duration: 1, loop: true }),
  Death: Object.freeze({ duration: 1.5, loop: false })
});

export const INFANTRY_GAIT_REFERENCE = Object.freeze({
  walkMetersPerSecond: 0.468276630748402,
  runMetersPerSecond: 0.7536942064762115,
  walkPlaybackRange: Object.freeze([0.75, 2.4]),
  runPlaybackRange: Object.freeze([0.85, 2.7]),
  idleSpeed: 0.12,
  walkRunBlend: Object.freeze([2.55, 2.9])
});

const STANDARD_INFANTRY_TYPE = "sword";
const STANDARD_INFANTRY_SCALE = 0.72;
const TEAM_BODY_MATERIALS = new Set(["BlueTeam_Armor", "BlueTeam_Body"]);
const RED_TEAM_COLORS = Object.freeze({
  BlueTeam_Armor: 0x8f352c,
  BlueTeam_Body: 0x64362f
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, value) {
  const amount = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return amount * amount * (3 - 2 * amount);
}

function positiveModulo(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function materialList(material) {
  return Array.isArray(material) ? material : [material];
}

class InfantryAnimationController {
  constructor(root, clips) {
    this.root = root;
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = {};
    this.clock = {
      time: null,
      walk: 0,
      run: 0
    };
    this.activeState = "Idle";
    this.lastSample = null;

    for (const [name, spec] of Object.entries(INFANTRY_ANIMATION_SPECS)) {
      const clip = clips.get(name);
      if (!clip) throw new Error(`standard infantry clip is missing: ${name}`);
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      action.clampWhenFinished = !spec.loop;
      action.setLoop(spec.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.setEffectiveWeight(name === "Idle" ? 1 : 0);
      action.time = 0;
      action.play();
      this.actions[name] = action;
    }
    this.mixer.update(0);
  }

  apply({
    time,
    deltaSeconds = 0,
    speed = 0,
    attackStartedAt = null,
    deathStartedAt = null,
    blockActive = false,
    reposition = false
  }) {
    const sampleTime = Number.isFinite(time) ? time : 0;
    const previousTime = this.clock.time;
    const jumped = reposition ||
      previousTime === null ||
      sampleTime + 0.0001 < previousTime ||
      sampleTime - previousTime > 0.25;

    const safeSpeed = Math.max(0, Number(speed) || 0);
    const walkRate = clamp(
      safeSpeed / INFANTRY_GAIT_REFERENCE.walkMetersPerSecond,
      ...INFANTRY_GAIT_REFERENCE.walkPlaybackRange
    );
    const runRate = clamp(
      safeSpeed / INFANTRY_GAIT_REFERENCE.runMetersPerSecond,
      ...INFANTRY_GAIT_REFERENCE.runPlaybackRange
    );
    const step = Math.max(0, Number(deltaSeconds) || 0);

    if (jumped) {
      this.clock.walk = positiveModulo(
        sampleTime * walkRate,
        INFANTRY_ANIMATION_SPECS.Walk.duration
      );
      this.clock.run = positiveModulo(
        sampleTime * runRate,
        INFANTRY_ANIMATION_SPECS.Run.duration
      );
    } else {
      this.clock.walk = positiveModulo(
        this.clock.walk + step * walkRate,
        INFANTRY_ANIMATION_SPECS.Walk.duration
      );
      this.clock.run = positiveModulo(
        this.clock.run + step * runRate,
        INFANTRY_ANIMATION_SPECS.Run.duration
      );
    }

    const deathAge = Number.isFinite(deathStartedAt)
      ? Math.max(0, sampleTime - deathStartedAt)
      : Infinity;
    const deathWeight = deathAge === Infinity
      ? 0
      : smoothstep(0, 0.12, deathAge);
    const attackAge = Number.isFinite(attackStartedAt)
      ? Math.max(0, sampleTime - attackStartedAt)
      : Infinity;
    const attackActive =
      deathWeight === 0 &&
      attackAge >= 0 &&
      attackAge < INFANTRY_ANIMATION_SPECS.Attack.duration;
    const attackWeight = attackActive
      ? smoothstep(0, 0.08, attackAge) *
        (1 - smoothstep(0.86, 0.985, attackAge))
      : 0;
    const blockWeight =
      deathWeight === 0 && attackWeight === 0 && blockActive ? 1 : 0;
    const locomotionWeight = Math.max(
      0,
      1 - Math.max(deathWeight, attackWeight, blockWeight)
    );

    const idleWeight = 1 -
      smoothstep(
        INFANTRY_GAIT_REFERENCE.idleSpeed * 0.45,
        INFANTRY_GAIT_REFERENCE.idleSpeed * 5.5,
        safeSpeed
      );
    const movingWeight = 1 - idleWeight;
    const runBlend = smoothstep(
      ...INFANTRY_GAIT_REFERENCE.walkRunBlend,
      safeSpeed
    );
    const weights = {
      Idle: idleWeight * locomotionWeight,
      Walk: movingWeight * (1 - runBlend) * locomotionWeight,
      Run: movingWeight * runBlend * locomotionWeight,
      Attack: attackWeight,
      Block: blockWeight,
      Death: deathWeight
    };

    this.actions.Idle.time = positiveModulo(
      sampleTime,
      INFANTRY_ANIMATION_SPECS.Idle.duration
    );
    this.actions.Walk.time = this.clock.walk;
    this.actions.Run.time = this.clock.run;
    this.actions.Attack.time = clamp(
      attackAge,
      0,
      INFANTRY_ANIMATION_SPECS.Attack.duration
    );
    this.actions.Block.time = positiveModulo(
      sampleTime,
      INFANTRY_ANIMATION_SPECS.Block.duration
    );
    this.actions.Death.time = clamp(
      deathAge,
      0,
      INFANTRY_ANIMATION_SPECS.Death.duration
    );

    for (const [name, action] of Object.entries(this.actions)) {
      action.setEffectiveWeight(weights[name]);
    }
    this.mixer.update(0);

    this.activeState = deathWeight > 0
      ? "Death"
      : blockWeight > 0
        ? "Block"
        : attackWeight > 0
          ? "Attack"
          : safeSpeed <= INFANTRY_GAIT_REFERENCE.idleSpeed
            ? "Idle"
            : runBlend >= 0.5
              ? "Run"
              : "Walk";
    this.clock.time = sampleTime;
    this.lastSample = {
      time: sampleTime,
      speed: safeSpeed,
      state: this.activeState,
      weights: Object.fromEntries(
        Object.entries(weights).map(([name, weight]) => [
          name,
          Number(weight.toFixed(4))
        ])
      ),
      actionTimes: Object.fromEntries(
        Object.entries(this.actions).map(([name, action]) => [
          name,
          Number(action.time.toFixed(4))
        ])
      ),
      walkRate: Number(walkRate.toFixed(4)),
      runRate: Number(runRate.toFixed(4))
    };
    return this.lastSample;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
  }
}

export class InfantryModelSystem {
  constructor({
    layer,
    url = STANDARD_INFANTRY_GLB,
    scale = STANDARD_INFANTRY_SCALE
  }) {
    if (!layer) throw new Error("infantry model layer is required");
    this.layer = layer;
    this.url = url;
    this.scale = scale;
    this.status = "loading";
    this.error = null;
    this.loadCount = 0;
    this.prototype = null;
    this.clips = null;
    this.restBounds = null;
    this.materialSourceNames = [];
    this.materialVariants = new Map();
    this.boundUnits = new Map();
    this.activeInstances = new Set();
    this.loadPromise = this.load();
  }

  async load() {
    this.loadCount += 1;
    try {
      const gltf = await new GLTFLoader().loadAsync(this.url);
      const clips = new Map(
        gltf.animations.map((clip) => [clip.name, clip])
      );
      const missing = Object.keys(INFANTRY_ANIMATION_SPECS)
        .filter((name) => !clips.has(name));
      if (missing.length) {
        throw new Error(`standard infantry clips are missing: ${missing.join(", ")}`);
      }
      const bodyMeshes = [];
      gltf.scene.traverse((child) => {
        if (!child.isMesh) return;
        child.userData.snowfieldInfantryAsset = true;
        child.frustumCulled = false;
        bodyMeshes.push(...materialList(child.material));
      });
      this.materialSourceNames = [...new Set(
        bodyMeshes.map((material) => material.name).filter(Boolean)
      )].sort();
      const bounds = new THREE.Box3().setFromObject(gltf.scene);
      this.restBounds = {
        min: bounds.min.toArray(),
        max: bounds.max.toArray(),
        dimensions: bounds.getSize(new THREE.Vector3()).toArray()
      };
      this.prototype = gltf.scene;
      this.clips = clips;
      this.status = "ready";
      for (const unit of this.boundUnits.values()) this.attach(unit);
      return this;
    } catch (error) {
      this.status = "failed";
      this.error = String(error?.message || error);
      return this;
    }
  }

  bind(unit) {
    if (!unit || unit.type !== STANDARD_INFANTRY_TYPE) return false;
    this.boundUnits.set(unit.id, unit);
    if (this.status === "ready") this.attach(unit);
    return true;
  }

  teamMaterial(source, side) {
    if (!TEAM_BODY_MATERIALS.has(source.name)) return source;
    const key = `${source.uuid}:${side}`;
    if (this.materialVariants.has(key)) return this.materialVariants.get(key);
    const material = source.clone();
    material.userData.snowfieldShared = true;
    if (side === "enemy") {
      material.color.setHex(RED_TEAM_COLORS[source.name] ?? 0x8f352c);
    }
    material.needsUpdate = true;
    this.materialVariants.set(key, material);
    return material;
  }

  attach(unit) {
    if (
      this.status !== "ready" ||
      !unit ||
      unit.infantryController ||
      !this.boundUnits.has(unit.id)
    ) return false;
    const root = cloneSkeleton(this.prototype);
    root.scale.setScalar(this.scale);
    root.name = `StandardInfantry_${unit.id}`;
    root.traverse((child) => {
      if (!child.isMesh) return;
      child.userData.snowfieldInfantryAsset = true;
      child.frustumCulled = false;
      if (Array.isArray(child.material)) {
        child.material = child.material.map((material) =>
          this.teamMaterial(material, unit.side)
        );
      } else if (child.material) {
        child.material = this.teamMaterial(child.material, unit.side);
      }
    });
    unit.visual.add(root);
    unit.visual.visible = true;
    unit.body.visible = false;
    if (unit.shadow) {
      unit.shadow.scale.set(
        unit.type === STANDARD_INFANTRY_TYPE ? 0.58 : unit.shadow.scale.x,
        unit.type === STANDARD_INFANTRY_TYPE ? 0.58 : unit.shadow.scale.y,
        1
      );
    }
    if (unit.selectionRing) unit.selectionRing.scale.setScalar(0.82);
    const controller = new InfantryAnimationController(root, this.clips);
    unit.infantryController = controller;
    unit.infantryModel = root;
    unit.infantryReady = true;
    this.activeInstances.add(controller);
    controller.apply({
      time: 0,
      speed: 0,
      attackStartedAt: unit.presentation?.attackStartedAt ?? null,
      deathStartedAt: unit.presentation?.deathStartedAt ?? null
    });
    return true;
  }

  updateUnit(unit, {
    time,
    deltaSeconds,
    speed,
    reposition = false
  }) {
    if (!unit?.infantryController) return null;
    return unit.infantryController.apply({
      time,
      deltaSeconds,
      speed,
      attackStartedAt: unit.presentation?.attackStartedAt ?? null,
      deathStartedAt: unit.presentation?.deathStartedAt ?? null,
      blockActive: Boolean(unit.presentation?.blockActive),
      reposition
    });
  }

  releaseUnit(unit) {
    if (!unit) return;
    this.boundUnits.delete(unit.id);
    if (unit.infantryController) {
      unit.infantryController.dispose();
      this.activeInstances.delete(unit.infantryController);
      unit.infantryController = null;
    }
    if (unit.infantryModel) {
      const skeletons = new Set();
      unit.infantryModel.traverse((child) => {
        if (child.isSkinnedMesh && child.skeleton) {
          skeletons.add(child.skeleton);
        }
      });
      for (const skeleton of skeletons) skeleton.dispose();
      unit.infantryModel.removeFromParent();
      unit.infantryModel = null;
    }
    unit.infantryReady = false;
  }

  diagnostics() {
    return {
      status: this.status,
      error: this.error,
      loadCount: this.loadCount,
      url: this.url,
      source: "standard_infantry_animated.glb",
      scale: this.scale,
      clips: this.clips ? [...this.clips.keys()].sort() : [],
      materialNames: [...this.materialSourceNames],
      materialVariantCount: this.materialVariants.size,
      restBounds: this.restBounds,
      registeredUnits: this.boundUnits.size,
      readyUnits: [...this.boundUnits.values()]
        .filter((unit) => unit.infantryReady).length,
      activeAnimationControllers: this.activeInstances.size,
      blockConnected: false,
      gaitReference: { ...INFANTRY_GAIT_REFERENCE }
    };
  }

  dispose() {
    for (const unit of [...this.boundUnits.values()]) this.releaseUnit(unit);
    if (this.prototype) {
      const geometries = new Set();
      const skeletons = new Set();
      const materials = new Set(this.materialVariants.values());
      this.prototype.traverse((child) => {
        if (child.geometry) geometries.add(child.geometry);
        if (child.isSkinnedMesh && child.skeleton) {
          skeletons.add(child.skeleton);
        }
        for (const material of materialList(child.material || [])) {
          if (material) materials.add(material);
        }
      });
      for (const geometry of geometries) geometry.dispose();
      for (const skeleton of skeletons) skeleton.dispose();
      for (const material of materials) material.dispose();
    }
    this.prototype = null;
    this.clips = null;
    this.status = "disposed";
  }
}
