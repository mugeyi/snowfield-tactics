"""Measure the accepted Walk/Run clips without changing the Blender assets."""

import json
import math
from pathlib import Path

import bpy


ROOT = Path(r"./design\m9-p0")
GLB = ROOT / "character-animation" / "standard_infantry_animated.glb"
OUTPUT = ROOT / "game-integration" / "stride-analysis.json"


def contiguous_ranges(frames):
    ranges = []
    start = None
    previous = None
    for frame in frames:
        if start is None:
            start = previous = frame
        elif frame == previous + 1:
            previous = frame
        else:
            ranges.append([start, previous])
            start = previous = frame
    if start is not None:
        ranges.append([start, previous])
    return ranges


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB))
armature = next(obj for obj in bpy.data.objects if obj.type == "ARMATURE")
scene = bpy.context.scene
scene.render.fps = 24

result = {
    "source": str(GLB),
    "fps": 24,
    "character_forward": "-Y",
    "clips": {},
}

for action_name in ("Walk", "Run"):
    action = bpy.data.actions[action_name]
    armature.animation_data_create()
    armature.animation_data.action = action
    start, end = (round(value) for value in action.frame_range)
    samples = []
    for frame in range(start, end + 1):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        feet = {}
        for side in ("L", "R"):
            foot = armature.pose.bones[f"Foot.{side}"]
            point = armature.matrix_world @ foot.head
            feet[side] = {
                "x": float(point.x),
                "y": float(point.y),
                "z": float(point.z),
            }
        samples.append({"frame": frame, "feet": feet})

    cycle_frames = end - start
    duration = cycle_frames / 24
    support_phases = {
        "Walk": {
            "L": [[5, 16]],
            "R": [[17, 4]],
        },
        "Run": {
            "L": [[20, 2]],
            "R": [[10, 13]],
        },
    }[action_name]
    foot_data = {}
    for side in ("L", "R"):
        ranges = support_phases[side]
        contacts = []
        for first, last in ranges:
            first_sample = next(
                sample for sample in samples if sample["frame"] == first
            )
            last_sample = next(
                sample for sample in samples if sample["frame"] == last
            )
            span_frames = (last - first) % cycle_frames
            if span_frames == 0:
                span_frames = cycle_frames
            travel = (
                last_sample["feet"][side]["y"]
                - first_sample["feet"][side]["y"]
            )
            contact_duration = max(1 / 24, span_frames / 24)
            contacts.append(
                {
                    "frames": [first, last],
                    "duration_seconds": contact_duration,
                    "backward_travel_m": travel,
                    "reference_speed_mps": travel / contact_duration,
                }
            )
        y_values = [sample["feet"][side]["y"] for sample in samples]
        z_values = [sample["feet"][side]["z"] for sample in samples]
        foot_data[side] = {
            "contacts": contacts,
            "y_min_m": min(y_values),
            "y_max_m": max(y_values),
            "swing_excursion_m": max(y_values) - min(y_values),
            "z_min_m": min(z_values),
            "z_max_m": max(z_values),
        }

    contact_speeds = [
        contact["reference_speed_mps"]
        for side in foot_data.values()
        for contact in side["contacts"]
    ]
    result["clips"][action_name] = {
        "frame_range": [start, end],
        "cycle_frames": cycle_frames,
        "cycle_duration_seconds": duration,
        "cycle_hz_at_native_rate": 1 / duration,
        "feet": foot_data,
        "contact_reference_speed_mps": (
            sum(contact_speeds) / len(contact_speeds)
            if contact_speeds
            else None
        ),
        "samples": samples,
    }

    armature.animation_data.action = None

OUTPUT.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(f"WROTE {OUTPUT}")
print(json.dumps({
    name: {
        "duration": data["cycle_duration_seconds"],
        "reference_speed": data["contact_reference_speed_mps"],
    }
    for name, data in result["clips"].items()
}))
