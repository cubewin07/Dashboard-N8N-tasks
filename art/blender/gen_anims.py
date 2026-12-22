"""Procedural / keyframed animation library for the shared character rig (P07a-T06).

Authors the 32 clips required by art/CHARACTER-PIPELINE.md §6 using the keyframe DSL
in art/blender/lib/anim.py, samples at 30 fps, bakes 15 fps keys onto Blender
Actions + NLA tracks, and exports a skeleton-only GLB (`library`).

Usage:
  Blender -b --factory-startup --python-exit-code 1 -P art/blender/gen_anims.py -- --out art/.cache/raw
"""
import json
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import anim, rig  # noqa: E402
from lib.anim import Arm, Clip, ForeArm, Hand, Layer  # noqa: E402
from lib.export import clear_scene  # noqa: E402

# Reusable seated leg/hip base (pelvis bottom at ~0.45 m, feet flat on floor z=0)
_SIT_BASE = {
    "_hips": (0.0, 0.0, -0.42),
    "LeftUpLeg": (-90.0, 0.0, 4.0),
    "RightUpLeg": (-90.0, 0.0, -4.0),
    "LeftLeg": (90.0, 0.0, 0.0),
    "RightLeg": (90.0, 0.0, 0.0),
    "LeftFoot": (0.0, 0.0, 0.0),
    "RightFoot": (0.0, 0.0, 0.0),
    "LeftArm": Arm(fwd=16.0, out=8.0, twist=12.0),
    "RightArm": Arm(fwd=16.0, out=8.0, twist=12.0),
    "LeftForeArm": ForeArm(bend=64.0),
    "RightForeArm": ForeArm(bend=64.0),
}

# Reusable standing idle arms (P12: softer elbows, wrists turned in, fingers relaxed)
_STAND_ARMS = {
    "LeftArm": Arm(fwd=3.0, out=7.0, twist=10.0),
    "RightArm": Arm(fwd=3.0, out=7.0, twist=10.0),
    "LeftForeArm": ForeArm(bend=20.0, twist=-8.0),
    "RightForeArm": ForeArm(bend=20.0, twist=-8.0),
    "LeftHand": Hand(pitch=8.0),
    "RightHand": Hand(pitch=8.0),
}


def _weight(side, shift=0.028, drop=0.004, roll=4.0, yaw=2.5):
    """P12 contrapposto: weight on `side` ("Left"/"Right"). Hips slide over the standing
    leg and drop on the free side; the spine leans back over them so the shoulders tilt
    the other way and the head stays level. Use with `plant_feet=True`: the IK straightens
    the standing leg and bends the free knee."""
    s = 1.0 if side == "Left" else -1.0
    return {
        "_hips": (s * shift, 0.0, -drop),
        "Hips": (0.0, -s * roll, -s * yaw),
        "Spine": (0.0, s * roll * 0.65, s * yaw * 0.4),
        "Spine1": (0.0, s * roll * 0.45, s * yaw * 0.3),
        "Spine2": (0.0, s * roll * 0.35, 0.0),
        "Neck": (0.0, -s * roll * 0.25, 0.0),
        "Head": (0.0, -s * roll * 0.2, 0.0),
    }


def _merge(*poses):
    out = {}
    for p in poses:
        out.update(p)
    return out


def _breath(cycles, amp=1.0):
    """Breathing (P12): chest rises and falls, the shoulders follow a touch later."""
    return [
        Layer("Spine1", 0, -0.8 * amp, cycles=cycles),
        Layer("Spine2", 0, -1.1 * amp, cycles=cycles),
        Layer("LeftShoulder", 1, -0.9 * amp, cycles=cycles, phase=0.6),
        Layer("RightShoulder", 1, 0.9 * amp, cycles=cycles, phase=0.6),
    ]


def _walk_clip(name, carrying=False):
    """1.0 s walk cycle: 2 steps of 0.65 m = 1.3 m/s, heel-toe, hip bob, counter-twist."""
    if carrying:
        arm_base = {
            "Spine": (-4.0, 0.0, 0.0),
            "Spine1": (-2.0, 0.0, 0.0),
            "LeftArm": Arm(fwd=18.0, out=7.0, twist=16.0),
            "RightArm": Arm(fwd=18.0, out=7.0, twist=16.0),
            "LeftForeArm": ForeArm(bend=88.0),
            "RightForeArm": ForeArm(bend=88.0),
            "LeftHand": Hand(yaw=10.0),
            "RightHand": Hand(yaw=10.0),
        }
        arm_layers = [
            Layer("LeftArm", 0, 2.0, cycles=2, phase=0.0),
            Layer("RightArm", 0, 2.0, cycles=2, phase=0.0),
            Layer("LeftForeArm", 0, 3.0, cycles=2, phase=0.5),
            Layer("RightForeArm", 0, 3.0, cycles=2, phase=0.5),
        ]
    else:
        arm_base = {}
        arm_layers = []

    def pose_at(phase):
        s = 1.0 if phase == 0 else -1.0
        L = "Left" if phase == 0 else "Right"
        R = "Right" if phase == 0 else "Left"
        p = {
            "_hips": (0.0, 0.0, -0.032),
            "Hips": (0.0, -2.0 * s, 4.5 * s),
            "Spine": (4.0, 1.0 * s, -2.0 * s),
            "Spine2": (2.0, 1.0 * s, -4.5 * s),
            "Head": (-3.0, 0.0, 1.5 * s),
            f"{L}UpLeg": (-25.0, 0.0, 0.0),
            f"{L}Leg": (7.0, 0.0, 0.0),
            f"{L}Foot": (-14.0, 0.0, 0.0),
            f"{L}ToeBase": (10.0, 0.0, 0.0),
            f"{R}UpLeg": (19.0, 0.0, 0.0),
            f"{R}Leg": (18.0, 0.0, 0.0),
            f"{R}Foot": (22.0, 0.0, 0.0),
            f"{R}ToeBase": (-18.0, 0.0, 0.0),
        }
        if not carrying:
            p[f"{L}Arm"] = Arm(fwd=-18.0, out=7.0, twist=4.0)
            p[f"{L}ForeArm"] = ForeArm(bend=14.0)
            p[f"{R}Arm"] = Arm(fwd=24.0, out=7.0, twist=6.0)
            p[f"{R}ForeArm"] = ForeArm(bend=28.0)
        return p

    def mid_at(phase):
        s = 1.0 if phase == 0 else -1.0
        L = "Left" if phase == 0 else "Right"
        R = "Right" if phase == 0 else "Left"
        p = {
            "_hips": (0.0, 0.0, 0.002),
            "Hips": (0.0, 2.5 * s, 0.0),
            "Spine": (3.0, -1.5 * s, 0.0),
            "Spine2": (2.0, -1.0 * s, 0.0),
            "Head": (-2.0, 0.0, 0.0),
            f"{L}UpLeg": (-2.0, 0.0, 0.0),
            f"{L}Leg": (5.0, 0.0, 0.0),
            f"{L}Foot": (-3.0, 0.0, 0.0),
            f"{L}ToeBase": (0.0, 0.0, 0.0),
            f"{R}UpLeg": (-18.0, 0.0, 0.0),
            f"{R}Leg": (48.0, 0.0, 0.0),
            f"{R}Foot": (6.0, 0.0, 0.0),
            f"{R}ToeBase": (0.0, 0.0, 0.0),
        }
        if not carrying:
            p[f"{L}Arm"] = Arm(fwd=2.0, out=7.0, twist=4.0)
            p[f"{L}ForeArm"] = ForeArm(bend=18.0)
            p[f"{R}Arm"] = Arm(fwd=-2.0, out=7.0, twist=4.0)
            p[f"{R}ForeArm"] = ForeArm(bend=18.0)
        return p

    def load_at(phase):
        s = 1.0 if phase == 0 else -1.0
        L = "Left" if phase == 0 else "Right"
        R = "Right" if phase == 0 else "Left"
        p = {
            "_hips": (0.0, 0.0, -0.036),
            "Hips": (0.0, 0.0, 2.5 * s),
            "Spine": (4.0, 0.0, -1.0 * s),
            "Spine2": (2.0, 0.0, -2.5 * s),
            "Head": (-3.0, 0.0, 1.0 * s),
            f"{L}UpLeg": (-14.0, 0.0, 0.0),
            f"{L}Leg": (14.0, 0.0, 0.0),
            f"{L}Foot": (0.0, 0.0, 0.0),
            f"{L}ToeBase": (0.0, 0.0, 0.0),
            f"{R}UpLeg": (12.0, 0.0, 0.0),
            f"{R}Leg": (38.0, 0.0, 0.0),
            f"{R}Foot": (20.0, 0.0, 0.0),
            f"{R}ToeBase": (-12.0, 0.0, 0.0),
        }
        if not carrying:
            p[f"{L}Arm"] = Arm(fwd=-10.0, out=7.0, twist=4.0)
            p[f"{L}ForeArm"] = ForeArm(bend=15.0)
            p[f"{R}Arm"] = Arm(fwd=14.0, out=7.0, twist=5.0)
            p[f"{R}ForeArm"] = ForeArm(bend=24.0)
        return p

    def reach_at(phase):
        s = 1.0 if phase == 0 else -1.0
        L = "Left" if phase == 0 else "Right"
        R = "Right" if phase == 0 else "Left"
        p = {
            "_hips": (0.0, 0.0, -0.015),
            "Hips": (0.0, 1.5 * s, -2.5 * s),
            "Spine": (3.0, -1.0 * s, 1.5 * s),
            "Spine2": (2.0, -0.5 * s, 2.5 * s),
            "Head": (-2.0, 0.0, -1.0 * s),
            f"{L}UpLeg": (10.0, 0.0, 0.0),
            f"{L}Leg": (8.0, 0.0, 0.0),
            f"{L}Foot": (10.0, 0.0, 0.0),
            f"{L}ToeBase": (-10.0, 0.0, 0.0),
            f"{R}UpLeg": (-28.0, 0.0, 0.0),
            f"{R}Leg": (18.0, 0.0, 0.0),
            f"{R}Foot": (-10.0, 0.0, 0.0),
            f"{R}ToeBase": (8.0, 0.0, 0.0),
        }
        if not carrying:
            p[f"{L}Arm"] = Arm(fwd=14.0, out=7.0, twist=5.0)
            p[f"{L}ForeArm"] = ForeArm(bend=22.0)
            p[f"{R}Arm"] = Arm(fwd=-10.0, out=7.0, twist=4.0)
            p[f"{R}ForeArm"] = ForeArm(bend=15.0)
        return p

    return Clip(
        name=name,
        duration=1.0,
        loop=True,
        speed_mps=1.3,
        base=arm_base,
        layers=arm_layers,
        keys=[
            (0.0, pose_at(0)),
            (0.125, load_at(0)),
            (0.25, mid_at(0)),
            (0.375, reach_at(0)),
            (0.5, pose_at(1)),
            (0.625, load_at(1)),
            (0.75, mid_at(1)),
            (0.875, reach_at(1)),
            (1.0, pose_at(0)),
        ],
    )


def build_clips():
    """Return the ordered list of all 32 Clips (29 poses + 3 fidgets)."""
    clips = []

    # 1. idle (6.0 s, P12): weight on the left leg, a slow shift onto the right, back again.
    # Arms trail the hips a little (overlap), the head drifts and glances, chest breathes.
    def idle_key(side, head, arm_l=0.0, arm_r=0.0):
        w = _weight(side)
        return _merge(w, {
            "Head": (head[0], w["Head"][1], head[1]),
            "LeftArm": Arm(fwd=3.0 + arm_l, out=7.0, twist=10.0),
            "RightArm": Arm(fwd=3.0 + arm_r, out=7.0, twist=10.0),
        })

    clips.append(Clip(
        name="idle",
        duration=6.0,
        loop=True,
        plant_feet=True,
        base=_STAND_ARMS,
        keys=[
            (0.0, idle_key("Left", (0.0, 3.0))),
            (1.4, idle_key("Left", (2.0, -6.0), arm_l=1.0)),
            (2.3, idle_key("Left", (1.0, -5.0))),
            (3.2, idle_key("Right", (-1.0, -2.0), arm_l=-2.0, arm_r=2.0)),
            (4.4, idle_key("Right", (2.5, 7.0), arm_r=1.0)),
            (5.2, idle_key("Right", (0.5, 5.0))),
            (6.0, idle_key("Left", (0.0, 3.0))),
        ],
        layers=_breath(cycles=2) + [
            Layer("LeftForeArm", 0, 1.5, cycles=2, phase=1.2),
            Layer("RightForeArm", 0, 1.5, cycles=2, phase=1.6),
        ],
    ))

    # 2. walk (1.0 s, 1.3 m/s)
    clips.append(_walk_clip("walk", carrying=False))

    # 3. carry_walk (1.0 s, 1.3 m/s)
    clips.append(_walk_clip("carry_walk", carrying=True))

    # 4. sit_idle (3.0 s)
    clips.append(Clip(
        name="sit_idle",
        duration=3.0,
        loop=True,
        seated=True,
        base=_SIT_BASE,
        keys=[
            (0.0, {"Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0)}),
            (1.2, {"Spine": (4.0, 1.0, 1.5), "Head": (2.0, 0.0, 5.0)}),
            (2.2, {"Spine": (1.0, -1.0, -1.5), "Head": (-2.0, 0.0, -5.0)}),
            (3.0, {"Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("Spine1", 0, 1.2, cycles=2),
            Layer("Spine2", 0, 1.2, cycles=2),
        ],
    ))

    # 5. sit_type (1.6 s) - hands hover ~0.78 m high, 0.35-0.45 m forward above 0.74 m desk
    sit_type_base = {
        **_SIT_BASE,
        "Spine": (8.0, 0.0, 0.0),
        "Spine1": (4.0, 0.0, 0.0),
        "Neck": (4.0, 0.0, 0.0),
        "Head": (8.0, 0.0, 0.0),
        # FK-checked 2026-12-03: grips at 0.79 m high, 0.42 m forward (was 0.88 m, floating).
        "LeftArm": Arm(fwd=24.0, out=5.0, twist=10.0),
        "RightArm": Arm(fwd=24.0, out=5.0, twist=10.0),
        "LeftForeArm": ForeArm(bend=104.0),
        "RightForeArm": ForeArm(bend=104.0),
        "LeftHand": Hand(pitch=-18.0),
        "RightHand": Hand(pitch=-18.0),
    }
    clips.append(Clip(
        name="sit_type",
        duration=1.6,
        loop=True,
        seated=True,
        base=sit_type_base,
        keys=[
            (0.0, {"Head": (8.0, 0.0, 0.0)}),
            (0.8, {"Head": (10.0, 0.0, 3.0)}),
            (1.6, {"Head": (8.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("LeftForeArm", 0, 5.0, cycles=4, phase=0.0),
            Layer("RightForeArm", 0, 5.0, cycles=4, phase=3.14159),
            Layer("LeftHand", 0, 8.0, cycles=4, phase=0.4),
            Layer("RightHand", 0, 8.0, cycles=4, phase=3.54159),
            Layer("Spine2", 0, 1.0, cycles=1),
        ],
    ))

    # 6. sit_read (2.4 s) - holding paper in both hands in front of chest/above desk
    sit_read_base = {
        **_SIT_BASE,
        "Spine": (6.0, 0.0, 0.0),
        "Spine1": (4.0, 0.0, 0.0),
        "Neck": (10.0, 0.0, 0.0),
        "Head": (14.0, 0.0, 0.0),
        "LeftArm": Arm(fwd=34.0, out=7.0, twist=28.0),
        "RightArm": Arm(fwd=34.0, out=7.0, twist=28.0),
        "LeftForeArm": ForeArm(bend=96.0),
        "RightForeArm": ForeArm(bend=96.0),
        "LeftHand": Hand(pitch=10.0, roll=30.0),
        "RightHand": Hand(pitch=10.0, roll=30.0),
    }
    clips.append(Clip(
        name="sit_read",
        duration=2.4,
        loop=True,
        seated=True,
        base=sit_read_base,
        keys=[
            (0.0, {"Head": (14.0, 0.0, 4.0), "RightForeArm": ForeArm(bend=96.0)}),
            (0.9, {"Head": (16.0, 0.0, -4.0), "RightForeArm": ForeArm(bend=96.0)}),
            (1.4, {"Head": (13.0, 0.0, -2.0), "RightForeArm": ForeArm(bend=104.0, yaw=8.0)}),
            (1.8, {"Head": (14.0, 0.0, 3.0), "RightForeArm": ForeArm(bend=96.0)}),
            (2.4, {"Head": (14.0, 0.0, 4.0), "RightForeArm": ForeArm(bend=96.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.2, cycles=1)],
    ))

    # 7. sit_phone (2.0 s) - right hand holding phone in front of chest
    sit_phone_base = {
        **_SIT_BASE,
        "Spine": (5.0, 0.0, 0.0),
        "Neck": (10.0, 0.0, 0.0),
        "Head": (16.0, 0.0, -4.0),
        "RightArm": Arm(fwd=30.0, out=6.0, twist=38.0),
        "RightForeArm": ForeArm(bend=104.0),
        "RightHand": Hand(pitch=8.0, roll=35.0),
    }
    clips.append(Clip(
        name="sit_phone",
        duration=2.0,
        loop=True,
        seated=True,
        base=sit_phone_base,
        keys=[
            (0.0, {"Head": (16.0, 0.0, -4.0)}),
            (1.0, {"Head": (19.0, 0.0, -6.0)}),
            (2.0, {"Head": (16.0, 0.0, -4.0)}),
        ],
        layers=[
            Layer("RightHand", 0, 7.0, cycles=3),
            Layer("RightForeArm", 0, 2.5, cycles=3, phase=0.5),
            Layer("Spine1", 0, 1.0, cycles=1),
        ],
    ))

    # 8. stand_talk_a (2.4 s)
    clips.append(Clip(
        name="stand_talk_a",
        duration=2.4,
        loop=True,
        plant_feet=True,
        layers=_breath(cycles=1, amp=0.7),
        keys=[
            (0.0, {
                "Hips": (0.0, 0.0, 2.0), "Spine": (2.0, 0.0, -2.0), "Head": (0.0, 0.0, 4.0),
                "LeftArm": Arm(fwd=14.0, out=10.0, twist=18.0), "LeftForeArm": ForeArm(bend=62.0),
                "RightArm": Arm(fwd=24.0, out=14.0, twist=22.0), "RightForeArm": ForeArm(bend=82.0),
            }),
            (0.7, {
                "Hips": (0.0, 1.5, -2.0), "Spine": (4.0, -2.0, 4.0), "Head": (-3.0, -3.0, -5.0),
                "LeftArm": Arm(fwd=28.0, out=18.0, twist=16.0), "LeftForeArm": ForeArm(bend=88.0),
                "RightArm": Arm(fwd=12.0, out=10.0, twist=16.0), "RightForeArm": ForeArm(bend=54.0),
            }),
            (1.4, {
                "Hips": (0.0, -1.5, 3.0), "Spine": (2.0, 2.0, -4.0), "Head": (4.0, 2.0, 6.0),
                "LeftArm": Arm(fwd=20.0, out=14.0, twist=14.0), "LeftForeArm": ForeArm(bend=72.0),
                "RightArm": Arm(fwd=32.0, out=22.0, twist=12.0), "RightForeArm": ForeArm(bend=94.0),
            }),
            (2.4, {
                "Hips": (0.0, 0.0, 2.0), "Spine": (2.0, 0.0, -2.0), "Head": (0.0, 0.0, 4.0),
                "LeftArm": Arm(fwd=14.0, out=10.0, twist=18.0), "LeftForeArm": ForeArm(bend=62.0),
                "RightArm": Arm(fwd=24.0, out=14.0, twist=22.0), "RightForeArm": ForeArm(bend=82.0),
            }),
        ],
    ))

    # 9. stand_talk_b (2.4 s)
    clips.append(Clip(
        name="stand_talk_b",
        duration=2.4,
        loop=True,
        plant_feet=True,
        layers=_breath(cycles=1, amp=0.7),
        base={
            "_hips": (-0.022, 0.0, -0.008),
            "Hips": (0.0, 2.0, -5.0),
            "LeftArm": Arm(fwd=8.0, out=12.0, twist=20.0),
            "LeftForeArm": ForeArm(bend=68.0),
        },
        keys=[
            (0.0, {
                "Spine": (2.0, -2.0, 4.0), "Head": (-2.0, 3.0, -4.0),
                "RightArm": Arm(fwd=22.0, out=14.0, twist=14.0), "RightForeArm": ForeArm(bend=74.0),
            }),
            (0.8, {
                "Spine": (5.0, -3.0, 8.0), "Head": (3.0, -4.0, 5.0),
                "RightArm": Arm(fwd=38.0, out=28.0, twist=10.0), "RightForeArm": ForeArm(bend=88.0),
            }),
            (1.6, {
                "Spine": (0.0, 1.0, 2.0), "Head": (-4.0, 2.0, -6.0),
                "RightArm": Arm(fwd=28.0, out=16.0, twist=22.0), "RightForeArm": ForeArm(bend=96.0),
            }),
            (2.4, {
                "Spine": (2.0, -2.0, 4.0), "Head": (-2.0, 3.0, -4.0),
                "RightArm": Arm(fwd=22.0, out=14.0, twist=14.0), "RightForeArm": ForeArm(bend=74.0),
            }),
        ],
    ))

    # 10. wave (1.8 s, one-shot)
    clips.append(Clip(
        name="wave",
        duration=1.8,
        loop=False,
        plant_feet=True,
        base={
            "LeftArm": Arm(fwd=2.0, out=6.0, twist=4.0),
            "LeftForeArm": ForeArm(bend=16.0),
        },
        keys=[
            (0.0, {"Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0), "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0)}),
            (0.4, {"Spine": (-2.0, 3.0, 2.0), "Head": (-4.0, -5.0, -4.0), "RightArm": Arm(fwd=24.0, out=142.0, twist=8.0), "RightForeArm": ForeArm(bend=88.0, yaw=-18.0)}),
            (0.7, {"Spine": (-2.0, 4.0, 2.0), "Head": (-4.0, -6.0, -4.0), "RightArm": Arm(fwd=24.0, out=136.0, twist=8.0), "RightForeArm": ForeArm(bend=64.0, yaw=18.0)}),
            (1.0, {"Spine": (-2.0, 3.0, 2.0), "Head": (-4.0, -5.0, -4.0), "RightArm": Arm(fwd=24.0, out=144.0, twist=8.0), "RightForeArm": ForeArm(bend=90.0, yaw=-18.0)}),
            (1.3, {"Spine": (-2.0, 2.0, 1.0), "Head": (-2.0, -3.0, -2.0), "RightArm": Arm(fwd=24.0, out=134.0, twist=8.0), "RightForeArm": ForeArm(bend=66.0, yaw=14.0)}),
            (1.8, {"Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0), "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0)}),
        ],
    ))

    # 11. think (2.4 s) - right hand at chin, weight on one leg
    think_base = {
        "_hips": (-0.03, 0.0, -0.01),
        "Hips": (0.0, 3.0, -4.0),
        "LeftArm": Arm(fwd=18.0, out=10.0, twist=30.0),
        "LeftForeArm": ForeArm(bend=88.0),
        "RightArm": Arm(fwd=64.0, out=6.0, twist=36.0),
        "RightForeArm": ForeArm(bend=118.0),
    }
    clips.append(Clip(
        name="think",
        duration=2.4,
        loop=True,
        plant_feet=True,
        base=think_base,
        keys=[
            (0.0, {"Spine": (2.0, -2.0, 3.0), "Head": (6.0, -5.0, 6.0)}),
            (1.2, {"Spine": (4.0, -3.0, 4.0), "Head": (9.0, -7.0, 2.0), "RightForeArm": ForeArm(bend=122.0)}),
            (2.4, {"Spine": (2.0, -2.0, 3.0), "Head": (6.0, -5.0, 6.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.0, cycles=1)],
    ))

    # 12. drink (2.4 s) - right hand lifts cup to mouth, pauses, lowers
    drink_base = {
        **_weight("Left", shift=0.022, roll=3.0),
        "LeftArm": Arm(fwd=3.0, out=7.0, twist=10.0),
        "LeftForeArm": ForeArm(bend=20.0, twist=-8.0),
        "LeftHand": Hand(pitch=8.0),
    }
    clips.append(Clip(
        name="drink",
        duration=2.4,
        loop=True,
        plant_feet=True,
        base=drink_base,
        keys=[
            (0.0, {"Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0), "RightArm": Arm(fwd=24.0, out=10.0, twist=16.0), "RightForeArm": ForeArm(bend=76.0)}),
            (0.8, {"Spine": (-2.0, 0.0, 0.0), "Head": (-8.0, 0.0, -2.0), "RightArm": Arm(fwd=66.0, out=6.0, twist=34.0), "RightForeArm": ForeArm(bend=114.0)}),
            (1.3, {"Spine": (-3.0, 0.0, 0.0), "Head": (-12.0, 0.0, -2.0), "RightArm": Arm(fwd=68.0, out=6.0, twist=34.0), "RightForeArm": ForeArm(bend=116.0)}),
            (2.0, {"Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0), "RightArm": Arm(fwd=24.0, out=10.0, twist=16.0), "RightForeArm": ForeArm(bend=76.0)}),
            (2.4, {"Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0), "RightArm": Arm(fwd=24.0, out=10.0, twist=16.0), "RightForeArm": ForeArm(bend=76.0)}),
        ],
    ))

    # 13. sleep_desk (3.0 s, seated, eyes closed) - head resting on folded forearms atop 0.74 m desk
    # FK-checked 2026-12-03: forearms folded flat on the desk (elbows 0.75 m, wide), hands under
    # the face at 0.81 m, head resting on them (neck top 0.88 m, 0.34 m forward). Was upright, head at 1.0 m.
    sleep_desk_base = {
        **_SIT_BASE,
        "Spine": (24.0, 0.0, 0.0),
        "Spine1": (24.0, 0.0, 0.0),
        "Spine2": (19.0, 0.0, 0.0),
        "Neck": (0.0, 0.0, 0.0),
        "Head": (16.0, 0.0, 14.0),
        "LeftArm": Arm(fwd=122.0, out=60.0, twist=64.0),
        "RightArm": Arm(fwd=122.0, out=60.0, twist=64.0),
        "LeftForeArm": ForeArm(bend=142.0),
        "RightForeArm": ForeArm(bend=142.0),
    }
    clips.append(Clip(
        name="sleep_desk",
        duration=3.0,
        loop=True,
        seated=True,
        eyes="closed",
        base=sleep_desk_base,
        keys=[
            (0.0, {"Spine1": (24.0, 0.0, 0.0)}),
            (1.5, {"Spine1": (22.5, 0.0, 0.0)}),
            (3.0, {"Spine1": (24.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("Spine2", 0, -1.2, cycles=1),
            Layer("Head", 0, -1.2, cycles=1),
        ],
    ))

    # 14. sleep_bed (3.0 s, supine at 0.40 m mattress top, head toward -Z glTF / +Y Blender, face up)
    sleep_bed_base = {
        "_hips": (0.0, 0.10, -0.46),
        "Hips": (-90.0, 0.0, 0.0),
        "Neck": (4.0, 0.0, 0.0),
        "Head": (4.0, 0.0, 6.0),
        "LeftUpLeg": (-6.0, 0.0, 4.0),
        "RightUpLeg": (-5.0, 0.0, -4.0),
        "LeftLeg": (10.0, 0.0, 0.0),
        "RightLeg": (8.0, 0.0, 0.0),
        "LeftFoot": (14.0, 0.0, 0.0),
        "RightFoot": (14.0, 0.0, 0.0),
        "LeftArm": Arm(fwd=-4.0, out=12.0, twist=6.0),
        "RightArm": Arm(fwd=-4.0, out=12.0, twist=6.0),
        "LeftForeArm": ForeArm(bend=18.0),
        "RightForeArm": ForeArm(bend=18.0),
    }
    clips.append(Clip(
        name="sleep_bed",
        duration=3.0,
        loop=True,
        eyes="closed",
        base=sleep_bed_base,
        keys=[
            (0.0, {"Spine1": (0.0, 0.0, 0.0)}),
            (1.5, {"Spine1": (2.5, 0.0, 0.0)}),
            (3.0, {"Spine1": (0.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("Spine2", 0, 1.5, cycles=1),
            Layer("LeftArm", 1, 1.2, cycles=1),
            Layer("RightArm", 1, 1.2, cycles=1),
        ],
    ))

    # 15. sofa_sit (3.0 s, seated on 0.42 m sofa, leaning back relaxed)
    sofa_base = {
        "_hips": (0.0, 0.04, -0.45),
        "Hips": (-8.0, 0.0, 0.0),
        "Spine": (-6.0, 0.0, 0.0),
        "Spine1": (-4.0, 0.0, 0.0),
        "Neck": (6.0, 0.0, 0.0),
        "Head": (4.0, 0.0, 0.0),
        # Feet flat on the floor (toes were 7 cm below it).
        "LeftUpLeg": (-84.0, 0.0, 7.0),
        "RightUpLeg": (-84.0, 0.0, -7.0),
        "LeftLeg": (79.0, 0.0, 0.0),
        "RightLeg": (79.0, 0.0, 0.0),
        "LeftFoot": (12.0, 0.0, 0.0),
        "RightFoot": (12.0, 0.0, 0.0),
        "LeftArm": Arm(fwd=20.0, out=10.0, twist=22.0),
        "LeftForeArm": ForeArm(bend=68.0),
        "RightArm": Arm(fwd=8.0, out=32.0, twist=0.0),
        "RightForeArm": ForeArm(bend=56.0),
    }
    clips.append(Clip(
        name="sofa_sit",
        duration=3.0,
        loop=True,
        seated=True,
        base=sofa_base,
        keys=[
            (0.0, {"Head": (4.0, 0.0, 0.0)}),
            (1.3, {"Head": (2.0, -3.0, 6.0)}),
            (2.3, {"Head": (5.0, 2.0, -5.0)}),
            (3.0, {"Head": (4.0, 0.0, 0.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.4, cycles=2)],
    ))

    # 16. pingpong (1.6 s) - athletic side-steps + right forehand swings
    pp_base = {
        "Spine": (12.0, 0.0, 0.0),
        "LeftArm": Arm(fwd=28.0, out=18.0, twist=20.0),
        "LeftForeArm": ForeArm(bend=72.0),
    }
    clips.append(Clip(
        name="pingpong",
        duration=1.6,
        loop=True,
        base=pp_base,
        keys=[
            (0.0, {
                "_hips": (-0.04, 0.0, -0.045), "Hips": (0.0, 0.0, -10.0), "Spine2": (6.0, 0.0, -14.0), "Head": (-10.0, 0.0, 14.0),
                "LeftUpLeg": (-20.0, 0.0, 8.0), "LeftLeg": (34.0, 0.0, 0.0), "LeftFoot": (-14.0, 0.0, 0.0),
                "RightUpLeg": (-22.0, 0.0, -8.0), "RightLeg": (38.0, 0.0, 0.0), "RightFoot": (-16.0, 0.0, 0.0),
                "RightArm": Arm(fwd=-8.0, out=42.0, twist=-14.0), "RightForeArm": ForeArm(bend=58.0),
            }),
            (0.45, {
                "_hips": (0.04, 0.0, -0.035), "Hips": (0.0, 0.0, 10.0), "Spine2": (4.0, 0.0, 18.0), "Head": (-8.0, 0.0, -10.0),
                "LeftUpLeg": (-22.0, 0.0, 8.0), "LeftLeg": (38.0, 0.0, 0.0), "LeftFoot": (-16.0, 0.0, 0.0),
                "RightUpLeg": (-18.0, 0.0, -8.0), "RightLeg": (32.0, 0.0, 0.0), "RightFoot": (-14.0, 0.0, 0.0),
                "RightArm": Arm(fwd=66.0, out=24.0, twist=42.0), "RightForeArm": ForeArm(bend=88.0),
            }),
            (0.9, {
                "_hips": (0.02, 0.0, -0.05), "Hips": (0.0, 0.0, 4.0), "Spine2": (8.0, 0.0, 2.0), "Head": (-12.0, 0.0, 0.0),
                "LeftUpLeg": (-22.0, 0.0, 8.0), "LeftLeg": (38.0, 0.0, 0.0), "LeftFoot": (-16.0, 0.0, 0.0),
                "RightUpLeg": (-20.0, 0.0, -8.0), "RightLeg": (34.0, 0.0, 0.0), "RightFoot": (-14.0, 0.0, 0.0),
                "RightArm": Arm(fwd=22.0, out=30.0, twist=12.0), "RightForeArm": ForeArm(bend=72.0),
            }),
            (1.6, {
                "_hips": (-0.04, 0.0, -0.045), "Hips": (0.0, 0.0, -10.0), "Spine2": (6.0, 0.0, -14.0), "Head": (-10.0, 0.0, 14.0),
                "LeftUpLeg": (-20.0, 0.0, 8.0), "LeftLeg": (34.0, 0.0, 0.0), "LeftFoot": (-14.0, 0.0, 0.0),
                "RightUpLeg": (-22.0, 0.0, -8.0), "RightLeg": (38.0, 0.0, 0.0), "RightFoot": (-16.0, 0.0, 0.0),
                "RightArm": Arm(fwd=-8.0, out=42.0, twist=-14.0), "RightForeArm": ForeArm(bend=58.0),
            }),
        ],
    ))

    # 17. arcade (1.6 s) - hands at ~1.0 m high, 0.35 m forward, small excited bounces
    arcade_base = {
        "Spine": (6.0, 0.0, 0.0),
        "Head": (-6.0, 0.0, 0.0),
        "LeftArm": Arm(fwd=24.0, out=6.0, twist=14.0),
        "RightArm": Arm(fwd=24.0, out=6.0, twist=14.0),
        "LeftForeArm": ForeArm(bend=78.0),
        "RightForeArm": ForeArm(bend=78.0),
        "LeftHand": Hand(pitch=-8.0),
        "RightHand": Hand(pitch=-8.0),
    }
    clips.append(Clip(
        name="arcade",
        duration=1.6,
        loop=True,
        plant_feet=True,
        base=arcade_base,
        keys=[
            (0.0, {"_hips": (0.0, 0.0, -0.005), "LeftUpLeg": (-6.0, 0.0, 2.0), "LeftLeg": (12.0, 0.0, 0.0), "LeftFoot": (-6.0, 0.0, 0.0), "RightUpLeg": (-6.0, 0.0, -2.0), "RightLeg": (12.0, 0.0, 0.0), "RightFoot": (-6.0, 0.0, 0.0)}),
            (0.4, {"_hips": (0.0, 0.0, -0.024), "LeftUpLeg": (-15.0, 0.0, 2.0), "LeftLeg": (28.0, 0.0, 0.0), "LeftFoot": (-13.0, 0.0, 0.0), "RightUpLeg": (-15.0, 0.0, -2.0), "RightLeg": (28.0, 0.0, 0.0), "RightFoot": (-13.0, 0.0, 0.0)}),
            (0.8, {"_hips": (0.0, 0.0, -0.005), "LeftUpLeg": (-6.0, 0.0, 2.0), "LeftLeg": (12.0, 0.0, 0.0), "LeftFoot": (-6.0, 0.0, 0.0), "RightUpLeg": (-6.0, 0.0, -2.0), "RightLeg": (12.0, 0.0, 0.0), "RightFoot": (-6.0, 0.0, 0.0)}),
            (1.2, {"_hips": (0.0, 0.0, -0.024), "LeftUpLeg": (-15.0, 0.0, 2.0), "LeftLeg": (28.0, 0.0, 0.0), "LeftFoot": (-13.0, 0.0, 0.0), "RightUpLeg": (-15.0, 0.0, -2.0), "RightLeg": (28.0, 0.0, 0.0), "RightFoot": (-13.0, 0.0, 0.0)}),
            (1.6, {"_hips": (0.0, 0.0, -0.005), "LeftUpLeg": (-6.0, 0.0, 2.0), "LeftLeg": (12.0, 0.0, 0.0), "LeftFoot": (-6.0, 0.0, 0.0), "RightUpLeg": (-6.0, 0.0, -2.0), "RightLeg": (12.0, 0.0, 0.0), "RightFoot": (-6.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("LeftHand", 2, 12.0, cycles=4),
            Layer("RightForeArm", 0, 5.0, cycles=6),
            Layer("RightHand", 0, 10.0, cycles=6, phase=0.5),
            Layer("Spine2", 2, 3.0, cycles=2),
        ],
    ))

    # 18. karaoke (2.0 s) - right hand holds mic at mouth, swaying, left arm gestures
    clips.append(Clip(
        name="karaoke",
        duration=2.0,
        loop=True,
        plant_feet=True,
        base={
            "RightArm": Arm(fwd=62.0, out=6.0, twist=34.0),
            "RightForeArm": ForeArm(bend=116.0),
        },
        keys=[
            (0.0, {
                "_hips": (0.0, 0.0, -0.012), "Hips": (0.0, -3.0, 6.0), "Spine": (2.0, 4.0, -4.0), "Head": (-6.0, 4.0, 6.0),
                "LeftUpLeg": (-10.0, 0.0, 3.0), "LeftLeg": (18.0, 0.0, 0.0), "LeftFoot": (-8.0, 0.0, 0.0),
                "RightUpLeg": (-10.0, 0.0, -3.0), "RightLeg": (18.0, 0.0, 0.0), "RightFoot": (-8.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=24.0, out=35.0, twist=10.0), "LeftForeArm": ForeArm(bend=52.0),
            }),
            (0.5, {
                "_hips": (0.0, 0.0, -0.002), "Hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Head": (-10.0, 0.0, 0.0),
                "LeftUpLeg": (-4.0, 0.0, 3.0), "LeftLeg": (8.0, 0.0, 0.0), "LeftFoot": (-4.0, 0.0, 0.0),
                "RightUpLeg": (-4.0, 0.0, -3.0), "RightLeg": (8.0, 0.0, 0.0), "RightFoot": (-4.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=42.0, out=68.0, twist=0.0), "LeftForeArm": ForeArm(bend=36.0),
            }),
            (1.0, {
                "_hips": (0.0, 0.0, -0.012), "Hips": (0.0, 3.0, -6.0), "Spine": (2.0, -4.0, 4.0), "Head": (-6.0, -4.0, -6.0),
                "LeftUpLeg": (-10.0, 0.0, 3.0), "LeftLeg": (18.0, 0.0, 0.0), "LeftFoot": (-8.0, 0.0, 0.0),
                "RightUpLeg": (-10.0, 0.0, -3.0), "RightLeg": (18.0, 0.0, 0.0), "RightFoot": (-8.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=20.0, out=24.0, twist=15.0), "LeftForeArm": ForeArm(bend=68.0),
            }),
            (1.5, {
                "_hips": (0.0, 0.0, -0.002), "Hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Head": (-8.0, 0.0, 0.0),
                "LeftUpLeg": (-4.0, 0.0, 3.0), "LeftLeg": (8.0, 0.0, 0.0), "LeftFoot": (-4.0, 0.0, 0.0),
                "RightUpLeg": (-4.0, 0.0, -3.0), "RightLeg": (8.0, 0.0, 0.0), "RightFoot": (-4.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=36.0, out=52.0, twist=5.0), "LeftForeArm": ForeArm(bend=44.0),
            }),
            (2.0, {
                "_hips": (0.0, 0.0, -0.012), "Hips": (0.0, -3.0, 6.0), "Spine": (2.0, 4.0, -4.0), "Head": (-6.0, 4.0, 6.0),
                "LeftUpLeg": (-10.0, 0.0, 3.0), "LeftLeg": (18.0, 0.0, 0.0), "LeftFoot": (-8.0, 0.0, 0.0),
                "RightUpLeg": (-10.0, 0.0, -3.0), "RightLeg": (18.0, 0.0, 0.0), "RightFoot": (-8.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=24.0, out=35.0, twist=10.0), "LeftForeArm": ForeArm(bend=52.0),
            }),
        ],
    ))

    # 19. elevator_wait (3.0 s, P12): weight on one leg, glance up at the floor number,
    # check the watch, settle back.
    ew_rest = {"LeftArm": Arm(fwd=3.0, out=7.0, twist=10.0), "LeftForeArm": ForeArm(bend=20.0, twist=-8.0)}
    ew_watch = {"LeftArm": Arm(fwd=32.0, out=8.0, twist=44.0), "LeftForeArm": ForeArm(bend=96.0)}
    clips.append(Clip(
        name="elevator_wait",
        duration=3.0,
        loop=True,
        plant_feet=True,
        base={
            **_weight("Right", shift=0.024, roll=3.5),
            "RightArm": Arm(fwd=3.0, out=7.0, twist=10.0),
            "RightForeArm": ForeArm(bend=20.0, twist=-8.0),
            "RightHand": Hand(pitch=8.0),
        },
        keys=[
            (0.0, {"Head": (0.0, 0.7, 0.0), **ew_rest}),
            (0.7, {"Head": (-16.0, 0.7, -4.0), **ew_rest}),
            (1.4, {"Head": (15.0, 0.7, 14.0), **ew_watch}),
            (2.0, {"Head": (16.0, 0.7, 14.0), **ew_watch}),
            (3.0, {"Head": (0.0, 0.7, 0.0), **ew_rest}),
        ],
        layers=_breath(cycles=1, amp=0.8),
    ))

    # 20. celebrate (1.8 s, one-shot, eyes="happy")
    clips.append(Clip(
        name="celebrate",
        duration=1.8,
        loop=False,
        eyes="happy",
        keys=[
            (0.0, {
                "_hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                "LeftUpLeg": (0.0, 0.0, 0.0), "LeftLeg": (0.0, 0.0, 0.0), "LeftFoot": (0.0, 0.0, 0.0),
                "RightUpLeg": (0.0, 0.0, 0.0), "RightLeg": (0.0, 0.0, 0.0), "RightFoot": (0.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=2.0, out=6.0, twist=4.0), "LeftForeArm": ForeArm(bend=16.0),
                "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0),
            }),
            (0.25, {
                "_hips": (0.0, 0.0, -0.07), "Spine": (10.0, 0.0, 0.0), "Head": (4.0, 0.0, 0.0),
                "LeftUpLeg": (-26.0, 0.0, 3.0), "LeftLeg": (48.0, 0.0, 0.0), "LeftFoot": (-22.0, 0.0, 0.0),
                "RightUpLeg": (-26.0, 0.0, -3.0), "RightLeg": (48.0, 0.0, 0.0), "RightFoot": (-22.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=-10.0, out=24.0, twist=10.0), "LeftForeArm": ForeArm(bend=42.0),
                "RightArm": Arm(fwd=-10.0, out=24.0, twist=10.0), "RightForeArm": ForeArm(bend=42.0),
            }),
            (0.65, {
                "_hips": (0.0, 0.0, 0.14), "Spine": (-8.0, 0.0, 0.0), "Head": (-14.0, 0.0, 0.0),
                "LeftUpLeg": (-6.0, 0.0, 6.0), "LeftLeg": (14.0, 0.0, 0.0), "LeftFoot": (18.0, 0.0, 0.0),
                "RightUpLeg": (-6.0, 0.0, -6.0), "RightLeg": (14.0, 0.0, 0.0), "RightFoot": (18.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=20.0, out=152.0, twist=10.0), "LeftForeArm": ForeArm(bend=18.0),
                "RightArm": Arm(fwd=20.0, out=152.0, twist=10.0), "RightForeArm": ForeArm(bend=18.0),
            }),
            (1.15, {
                "_hips": (0.0, 0.0, -0.05), "Spine": (6.0, 0.0, 0.0), "Head": (-4.0, 0.0, 0.0),
                "LeftUpLeg": (-22.0, 0.0, 3.0), "LeftLeg": (40.0, 0.0, 0.0), "LeftFoot": (-18.0, 0.0, 0.0),
                "RightUpLeg": (-22.0, 0.0, -3.0), "RightLeg": (40.0, 0.0, 0.0), "RightFoot": (-18.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=16.0, out=120.0, twist=8.0), "LeftForeArm": ForeArm(bend=28.0),
                "RightArm": Arm(fwd=16.0, out=120.0, twist=8.0), "RightForeArm": ForeArm(bend=28.0),
            }),
            (1.8, {
                "_hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                "LeftUpLeg": (0.0, 0.0, 0.0), "LeftLeg": (0.0, 0.0, 0.0), "LeftFoot": (0.0, 0.0, 0.0),
                "RightUpLeg": (0.0, 0.0, 0.0), "RightLeg": (0.0, 0.0, 0.0), "RightFoot": (0.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=2.0, out=6.0, twist=4.0), "LeftForeArm": ForeArm(bend=16.0),
                "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0),
            }),
        ],
    ))

    # 21. frustrated (2.0 s, one-shot)
    clips.append(Clip(
        name="frustrated",
        duration=2.0,
        loop=False,
        plant_feet=True,
        keys=[
            (0.0, {
                "_hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Spine1": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=2.0, out=6.0, twist=4.0), "LeftForeArm": ForeArm(bend=16.0),
                "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0),
            }),
            (0.45, {
                "_hips": (0.0, 0.0, -0.01), "Spine": (12.0, 0.0, 0.0), "Spine1": (8.0, 0.0, 0.0), "Head": (12.0, 0.0, 16.0),
                "LeftArm": Arm(fwd=112.0, out=28.0, twist=24.0), "LeftForeArm": ForeArm(bend=112.0),
                "RightArm": Arm(fwd=112.0, out=28.0, twist=24.0), "RightForeArm": ForeArm(bend=112.0),
            }),
            (0.75, {
                "_hips": (0.0, 0.0, -0.015), "Spine": (14.0, 0.0, 0.0), "Spine1": (10.0, 0.0, 0.0), "Head": (14.0, 0.0, -18.0),
                "LeftArm": Arm(fwd=112.0, out=28.0, twist=24.0), "LeftForeArm": ForeArm(bend=112.0),
                "RightArm": Arm(fwd=112.0, out=28.0, twist=24.0), "RightForeArm": ForeArm(bend=112.0),
            }),
            (1.05, {
                "_hips": (0.0, 0.0, -0.015), "Spine": (14.0, 0.0, 0.0), "Spine1": (10.0, 0.0, 0.0), "Head": (12.0, 0.0, 14.0),
                "LeftArm": Arm(fwd=112.0, out=28.0, twist=24.0), "LeftForeArm": ForeArm(bend=112.0),
                "RightArm": Arm(fwd=112.0, out=28.0, twist=24.0), "RightForeArm": ForeArm(bend=112.0),
            }),
            (1.45, {
                "_hips": (0.0, 0.0, -0.01), "Spine": (10.0, 0.0, 0.0), "Spine1": (6.0, 0.0, 0.0), "Head": (8.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=14.0, out=14.0, twist=10.0), "LeftForeArm": ForeArm(bend=28.0),
                "RightArm": Arm(fwd=14.0, out=14.0, twist=10.0), "RightForeArm": ForeArm(bend=28.0),
            }),
            (2.0, {
                "_hips": (0.0, 0.0, 0.0), "Spine": (0.0, 0.0, 0.0), "Spine1": (0.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=2.0, out=6.0, twist=4.0), "LeftForeArm": ForeArm(bend=16.0),
                "RightArm": Arm(fwd=2.0, out=6.0, twist=4.0), "RightForeArm": ForeArm(bend=16.0),
            }),
        ],
    ))

    # ── Face-to-face and reactions (2026-12-03) ──────────────────────────

    # 22. sit_talk (2.4 s) - talking from the chair: one hand gestures, head follows the words
    sit_talk_base = {
        **_SIT_BASE,
        "Spine": (3.0, 0.0, 0.0),
        # Resting hand on the desk edge: 0.78 m high, 0.37 m forward.
        "LeftArm": Arm(fwd=12.0, out=8.0, twist=10.0),
        "LeftForeArm": ForeArm(bend=100.0),
    }
    clips.append(Clip(
        name="sit_talk",
        duration=2.4,
        loop=True,
        seated=True,
        base=sit_talk_base,
        keys=[
            (0.0, {"Head": (0.0, 0.0, 3.0), "Spine1": (0.0, 0.0, 0.0),
                   "RightArm": Arm(fwd=12.0, out=8.0, twist=10.0), "RightForeArm": ForeArm(bend=100.0)}),
            (0.6, {"Head": (-3.0, 2.0, -3.0), "Spine1": (2.0, 0.0, 3.0),
                   "RightArm": Arm(fwd=24.0, out=22.0, twist=10.0), "RightForeArm": ForeArm(bend=112.0, yaw=-10.0)}),
            (1.2, {"Head": (3.0, 0.0, 2.0), "Spine1": (1.0, 0.0, -1.0),
                   "RightArm": Arm(fwd=16.0, out=12.0, twist=12.0), "RightForeArm": ForeArm(bend=104.0, yaw=8.0)}),
            (1.8, {"Head": (-2.0, -2.0, 5.0), "Spine1": (2.0, 0.0, 2.0),
                   "RightArm": Arm(fwd=28.0, out=18.0, twist=8.0), "RightForeArm": ForeArm(bend=116.0, yaw=-6.0)}),
            (2.4, {"Head": (0.0, 0.0, 3.0), "Spine1": (0.0, 0.0, 0.0),
                   "RightArm": Arm(fwd=12.0, out=8.0, twist=10.0), "RightForeArm": ForeArm(bend=100.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.0, cycles=2)],
    ))

    # 23. sit_listen (3.0 s) - leaning in slightly, two small nods
    clips.append(Clip(
        name="sit_listen",
        duration=3.0,
        loop=True,
        seated=True,
        base={**_SIT_BASE, "Spine": (6.0, 0.0, 0.0), "Spine1": (3.0, 0.0, 0.0)},
        keys=[
            (0.0, {"Head": (2.0, 0.0, 0.0)}),
            (0.5, {"Head": (9.0, 0.0, 1.0)}),
            (0.9, {"Head": (2.0, 0.0, 0.0)}),
            (1.3, {"Head": (8.0, 0.0, -1.0)}),
            (1.8, {"Head": (1.0, 2.0, 3.0)}),
            (3.0, {"Head": (2.0, 0.0, 0.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.0, cycles=1)],
    ))

    # 24. listen (3.0 s) - standing, hands loosely together in front, nodding, weight shift
    clips.append(Clip(
        name="listen",
        duration=3.0,
        loop=True,
        base={
            # Hands loosely together at the belly: 0.90 m high, 0.21 m forward.
            "LeftArm": Arm(fwd=0.0, out=4.0, twist=40.0), "LeftForeArm": ForeArm(bend=56.0),
            "RightArm": Arm(fwd=0.0, out=4.0, twist=40.0), "RightForeArm": ForeArm(bend=56.0),
        },
        keys=[
            (0.0, {"Hips": (0.0, 1.5, -2.0), "Head": (2.0, 0.0, 0.0)}),
            (0.5, {"Hips": (0.0, 1.5, -2.0), "Head": (9.0, 0.0, 1.0)}),
            (0.9, {"Hips": (0.0, 1.0, -1.0), "Head": (2.0, 0.0, 0.0)}),
            (1.4, {"Hips": (0.0, -0.5, 1.0), "Head": (8.0, 0.0, -1.0)}),
            (2.1, {"Hips": (0.0, -1.5, 2.0), "Head": (0.0, 2.0, 3.0)}),
            (3.0, {"Hips": (0.0, 1.5, -2.0), "Head": (2.0, 0.0, 0.0)}),
        ],
        layers=[Layer("Spine1", 0, 1.0, cycles=1)],
    ))

    # 25. sit_pleased (1.8 s, one-shot, eyes="happy") - lean back, small two-handed fist pump
    clips.append(Clip(
        name="sit_pleased",
        duration=1.8,
        loop=False,
        seated=True,
        eyes="happy",
        base=_SIT_BASE,
        keys=[
            (0.0, {"Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=16.0, out=8.0, twist=12.0), "LeftForeArm": ForeArm(bend=64.0),
                   "RightArm": Arm(fwd=16.0, out=8.0, twist=12.0), "RightForeArm": ForeArm(bend=64.0)}),
            (0.35, {"Spine": (-6.0, 0.0, 0.0), "Head": (-10.0, 0.0, 0.0),
                    "LeftArm": Arm(fwd=30.0, out=20.0, twist=20.0), "LeftForeArm": ForeArm(bend=128.0),
                    "RightArm": Arm(fwd=30.0, out=20.0, twist=20.0), "RightForeArm": ForeArm(bend=128.0)}),
            (0.6, {"Spine": (-4.0, 0.0, 0.0), "Head": (-6.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=26.0, out=16.0, twist=20.0), "LeftForeArm": ForeArm(bend=112.0),
                   "RightArm": Arm(fwd=26.0, out=16.0, twist=20.0), "RightForeArm": ForeArm(bend=112.0)}),
            (0.85, {"Spine": (-6.0, 0.0, 0.0), "Head": (-10.0, 0.0, 0.0),
                    "LeftArm": Arm(fwd=30.0, out=20.0, twist=20.0), "LeftForeArm": ForeArm(bend=128.0),
                    "RightArm": Arm(fwd=30.0, out=20.0, twist=20.0), "RightForeArm": ForeArm(bend=128.0)}),
            (1.3, {"Spine": (0.0, 0.0, 0.0), "Head": (-3.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=18.0, out=10.0, twist=14.0), "LeftForeArm": ForeArm(bend=72.0),
                   "RightArm": Arm(fwd=18.0, out=10.0, twist=14.0), "RightForeArm": ForeArm(bend=72.0)}),
            (1.8, {"Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=16.0, out=8.0, twist=12.0), "LeftForeArm": ForeArm(bend=64.0),
                   "RightArm": Arm(fwd=16.0, out=8.0, twist=12.0), "RightForeArm": ForeArm(bend=64.0)}),
        ],
    ))

    # 26. sit_frustrated (3.0 s) - elbows forward, hands to the head, slow head shake (blocked, rejected)
    clips.append(Clip(
        name="sit_frustrated",
        duration=3.0,
        loop=True,
        seated=True,
        base={
            **_SIT_BASE,
            "Spine": (14.0, 0.0, 0.0), "Spine1": (8.0, 0.0, 0.0), "Neck": (6.0, 0.0, 0.0),
            # Hands at the temples (1.11 m, 0.20 m forward), elbows over the desk.
            "LeftArm": Arm(fwd=94.0, out=20.0, twist=14.0), "LeftForeArm": ForeArm(bend=140.0),
            "RightArm": Arm(fwd=94.0, out=20.0, twist=14.0), "RightForeArm": ForeArm(bend=140.0),
        },
        keys=[
            (0.0, {"Head": (16.0, 0.0, 0.0)}),
            (0.8, {"Head": (18.0, 0.0, 10.0)}),
            (1.6, {"Head": (18.0, 0.0, -10.0)}),
            (2.3, {"Head": (14.0, 0.0, 3.0)}),
            (3.0, {"Head": (16.0, 0.0, 0.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.5, cycles=1)],
    ))

    # 27. sit_eat (3.0 s) - lunch at the desk: the bowl in the left hand above the desk edge,
    # the right hand (chopsticks) picks from it, lifts to the mouth, then a short chew.
    # FK-checked 2026-12-03: bowl grip 0.82 m high, 0.29 m forward, 5 cm left of centre, level;
    # the right grip goes 0.93 m (over the bowl) to 1.09 m, 0.19 m forward (the mouth).
    eat_down = {"RightArm": Arm(fwd=34.0, out=14.0, twist=40.0), "RightForeArm": ForeArm(bend=132.0)}
    eat_up = {"RightArm": Arm(fwd=82.0, out=8.0, twist=40.0), "RightForeArm": ForeArm(bend=132.0)}
    clips.append(Clip(
        name="sit_eat",
        duration=3.0,
        loop=True,
        seated=True,
        base={
            **_SIT_BASE,
            "Spine": (8.0, 0.0, 0.0), "Spine1": (4.0, 0.0, 0.0), "Neck": (6.0, 0.0, 0.0),
            "LeftArm": Arm(fwd=26.0, out=32.0, twist=40.0), "LeftForeArm": ForeArm(bend=132.0),
            # Palm up: Attach_HandL +Z (the bowl's +Y) points straight up (FK sweep).
            "LeftHand": Hand(pitch=-30.0, roll=10.0, yaw=-30.0),
        },
        keys=[
            (0.0, {**eat_down, "Head": (12.0, 0.0, 0.0), "RightHand": Hand(pitch=-10.0)}),
            (0.35, {**eat_down, "Head": (13.0, 0.0, -2.0), "RightHand": Hand(pitch=-4.0)}),
            (0.6, {**eat_down, "Head": (12.0, 0.0, 0.0), "RightHand": Hand(pitch=-12.0)}),
            (1.05, {**eat_up, "Head": (2.0, 0.0, 0.0), "RightHand": Hand(pitch=6.0),
                    "LeftArm": Arm(fwd=30.0, out=32.0, twist=40.0)}),
            (1.3, {**eat_up, "Head": (0.0, 0.0, 0.0), "RightHand": Hand(pitch=6.0),
                   "LeftArm": Arm(fwd=30.0, out=32.0, twist=40.0)}),
            (1.75, {**eat_down, "Head": (4.0, 0.0, 2.0), "RightHand": Hand(pitch=-6.0)}),
            (2.05, {**eat_down, "Head": (6.0, 0.0, 2.0), "RightHand": Hand(pitch=-6.0)}),
            (2.35, {**eat_down, "Head": (4.0, 0.0, 1.0), "RightHand": Hand(pitch=-6.0)}),
            (2.65, {**eat_down, "Head": (8.0, 0.0, 0.0), "RightHand": Hand(pitch=-8.0)}),
            (3.0, {**eat_down, "Head": (12.0, 0.0, 0.0), "RightHand": Hand(pitch=-10.0)}),
        ],
        layers=[Layer("Spine2", 0, 1.0, cycles=1)],
    ))

    # 28. sit_lean_back (4.0 s) - idle at the desk: reclined, hands laced behind the head, slow breaths.
    # FK-checked 2026-12-03: hands 1.12 m high, 7 cm behind the head; elbows out 0.32 m each side.
    clips.append(Clip(
        name="sit_lean_back",
        duration=4.0,
        loop=True,
        seated=True,
        base={
            **_SIT_BASE,
            "Spine": (-8.0, 0.0, 0.0), "Spine1": (-4.0, 0.0, 0.0), "Neck": (4.0, 0.0, 0.0),
            "LeftArm": Arm(fwd=138.0, out=38.0, twist=40.0), "LeftForeArm": ForeArm(bend=138.0),
            "RightArm": Arm(fwd=138.0, out=38.0, twist=40.0), "RightForeArm": ForeArm(bend=138.0),
        },
        keys=[
            (0.0, {"Head": (-6.0, 0.0, 0.0)}),
            (1.4, {"Head": (-8.0, 0.0, 6.0)}),
            (2.6, {"Head": (-5.0, 0.0, 4.0)}),
            (4.0, {"Head": (-6.0, 0.0, 0.0)}),
        ],
        layers=[
            Layer("Spine1", 0, 1.5, cycles=1),
            Layer("Spine2", 0, 1.2, cycles=1, phase=0.6),
        ],
    ))

    # 29. sit_stretch (2.6 s, one-shot) - a long seated stretch: arms up overhead, back arched, arms down.
    rest_arms = {
        "LeftArm": Arm(fwd=16.0, out=8.0, twist=12.0), "LeftForeArm": ForeArm(bend=64.0),
        "RightArm": Arm(fwd=16.0, out=8.0, twist=12.0), "RightForeArm": ForeArm(bend=64.0),
    }
    clips.append(Clip(
        name="sit_stretch",
        duration=2.6,
        loop=False,
        seated=True,
        base=_SIT_BASE,
        keys=[
            (0.0, {**rest_arms, "Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0)}),
            (0.6, {"Spine": (-2.0, 0.0, 0.0), "Head": (-6.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=150.0, out=30.0, twist=10.0), "LeftForeArm": ForeArm(bend=40.0),
                   "RightArm": Arm(fwd=150.0, out=30.0, twist=10.0), "RightForeArm": ForeArm(bend=40.0)}),
            (1.1, {"Spine": (-7.0, 0.0, 0.0), "Spine1": (-4.0, 0.0, 0.0), "Head": (-12.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=172.0, out=16.0, twist=0.0), "LeftForeArm": ForeArm(bend=8.0),
                   "RightArm": Arm(fwd=172.0, out=16.0, twist=0.0), "RightForeArm": ForeArm(bend=8.0)}),
            (1.7, {"Spine": (-8.0, 0.0, 0.0), "Spine1": (-5.0, 0.0, 0.0), "Head": (-12.0, 0.0, 4.0),
                   "LeftArm": Arm(fwd=174.0, out=14.0, twist=0.0), "LeftForeArm": ForeArm(bend=6.0),
                   "RightArm": Arm(fwd=174.0, out=14.0, twist=0.0), "RightForeArm": ForeArm(bend=6.0)}),
            (2.2, {"Spine": (-1.0, 0.0, 0.0), "Head": (-3.0, 0.0, 0.0),
                   "LeftArm": Arm(fwd=60.0, out=40.0, twist=10.0), "LeftForeArm": ForeArm(bend=80.0),
                   "RightArm": Arm(fwd=60.0, out=40.0, twist=10.0), "RightForeArm": ForeArm(bend=80.0)}),
            (2.6, {**rest_arms, "Spine": (2.0, 0.0, 0.0), "Head": (0.0, 0.0, 0.0)}),
        ],
    ))

    # 30-32. Fidgets (P12-T11): short one-shots the renderer slips into long idles and
    # seated work now and then, so nobody loops the same breath for minutes. Each starts
    # and ends on a neutral stand or seat; the crossfade covers the joins.
    stand0 = _merge(_weight("Left", shift=0.02, roll=3.0), _STAND_ARMS)

    def stand(extra):
        return _merge(stand0, extra)

    clips.append(Clip(
        name="fidget_stretch",
        duration=3.0,
        loop=False,
        plant_feet=True,
        keys=[
            (0.0, stand({})),
            (0.7, stand({
                "_hips": (0.0, 0.0, 0.004), "Spine": (-5.0, 0.0, 0.0), "Spine1": (-4.0, 0.0, 0.0),
                "Spine2": (-3.0, 0.0, 0.0), "Head": (-12.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=150.0, out=14.0, twist=0.0), "LeftForeArm": ForeArm(bend=36.0),
                "RightArm": Arm(fwd=150.0, out=14.0, twist=0.0), "RightForeArm": ForeArm(bend=36.0),
                "LeftHand": Hand(pitch=-20.0), "RightHand": Hand(pitch=-20.0),
            })),
            (1.3, stand({
                "_hips": (0.0, 0.0, 0.006), "Spine": (-6.0, 5.0, 0.0), "Spine1": (-4.0, 4.0, 0.0),
                "Spine2": (-3.0, 3.0, 0.0), "Head": (-10.0, 3.0, 0.0),
                "LeftArm": Arm(fwd=166.0, out=12.0, twist=0.0), "LeftForeArm": ForeArm(bend=22.0),
                "RightArm": Arm(fwd=166.0, out=12.0, twist=0.0), "RightForeArm": ForeArm(bend=22.0),
                "LeftHand": Hand(pitch=-28.0), "RightHand": Hand(pitch=-28.0),
            })),
            (1.9, stand({
                "_hips": (0.0, 0.0, 0.006), "Spine": (-6.0, -5.0, 0.0), "Spine1": (-4.0, -4.0, 0.0),
                "Spine2": (-3.0, -3.0, 0.0), "Head": (-10.0, -3.0, 0.0),
                "LeftArm": Arm(fwd=166.0, out=12.0, twist=0.0), "LeftForeArm": ForeArm(bend=22.0),
                "RightArm": Arm(fwd=166.0, out=12.0, twist=0.0), "RightForeArm": ForeArm(bend=22.0),
                "LeftHand": Hand(pitch=-28.0), "RightHand": Hand(pitch=-28.0),
            })),
            (2.5, stand({
                "_hips": (0.0, 0.0, -0.006), "Spine": (2.0, 0.0, 0.0), "Head": (3.0, 0.0, 0.0),
                "LeftArm": Arm(fwd=6.0, out=24.0, twist=8.0), "LeftForeArm": ForeArm(bend=18.0),
                "RightArm": Arm(fwd=6.0, out=24.0, twist=8.0), "RightForeArm": ForeArm(bend=18.0),
            })),
            (3.0, stand({})),
        ],
    ))

    watch = {
        "Spine": (3.0, 0.0, 2.0), "Neck": (10.0, 0.0, 2.0), "Head": (22.0, 0.0, 5.0),
        "LeftArm": Arm(fwd=15.0, out=10.0, twist=45.0), "LeftForeArm": ForeArm(bend=115.0, twist=-20.0),
        "LeftHand": Hand(pitch=-10.0, roll=10.0),
    }
    clips.append(Clip(
        name="fidget_watch",
        duration=2.6,
        loop=False,
        plant_feet=True,
        keys=[
            (0.0, stand({})),
            (0.6, stand(watch)),
            (1.6, stand(_merge(watch, {"Head": (23.0, 0.0, 3.0), "LeftForeArm": ForeArm(bend=118.0, twist=-20.0)}))),
            (2.1, stand({"Head": (2.0, 0.0, 4.0), "LeftArm": Arm(fwd=8.0, out=8.0, twist=12.0), "LeftForeArm": ForeArm(bend=30.0)})),
            (2.6, stand({})),
        ],
    ))

    scratch = {
        "Spine": (2.0, 2.0, -3.0), "Neck": (6.0, 2.0, 0.0), "Head": (8.0, 4.0, -4.0),
        "RightArm": Arm(fwd=25.0, out=140.0, twist=-50.0), "RightForeArm": ForeArm(bend=130.0),
        "RightHand": Hand(pitch=-10.0),
    }
    clips.append(Clip(
        name="fidget_scratch",
        duration=2.6,
        loop=False,
        plant_feet=True,
        keys=[
            (0.0, stand({})),
            (0.6, stand(scratch)),
            (0.85, stand(_merge(scratch, {"RightForeArm": ForeArm(bend=124.0, yaw=5.0)}))),
            (1.1, stand(_merge(scratch, {"RightForeArm": ForeArm(bend=134.0, yaw=-5.0)}))),
            (1.35, stand(_merge(scratch, {"RightForeArm": ForeArm(bend=124.0, yaw=5.0)}))),
            (1.6, stand(_merge(scratch, {"RightForeArm": ForeArm(bend=132.0)}))),
            (2.1, stand({"Head": (2.0, -2.0, -2.0), "RightArm": Arm(fwd=10.0, out=14.0, twist=12.0), "RightForeArm": ForeArm(bend=28.0)})),
            (2.6, stand({})),
        ],
    ))


    return clips


def _parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".cache", "raw")
    only = None
    i = 0
    while i < len(argv):
        if argv[i] == "--out":
            out = os.path.abspath(argv[i + 1])
            i += 2
        elif argv[i] == "--only":
            only = set(argv[i + 1].split(","))
            i += 2
        else:
            i += 1
    return out, only


def main():
    out_dir, only = _parse_args()
    if os.path.basename(os.path.normpath(out_dir)) == "anim":
        anim_dir = out_dir
    else:
        anim_dir = os.path.join(out_dir, "anim")
    os.makedirs(anim_dir, exist_ok=True)
    glb_path = os.path.join(anim_dir, "library.glb")
    json_path = os.path.join(anim_dir, "library.json")

    clear_scene()
    scene = bpy.context.scene
    scene.render.fps = anim.FPS_EXPORT
    scene.render.fps_base = 1.0

    arm = rig.build_armature("library")
    clips = build_clips()
    if only:
        clips = [c for c in clips if c.name in only]

    for clip in clips:
        anim.bake_action(arm, clip)

    rig.reset_pose(arm)
    for ob in bpy.data.objects:
        ob.select_set(ob == arm)

    want = dict(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_def_bones=False,
        export_armature_object_remove=False,
        export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_armature=True,
        export_force_sampling=True,
        export_frame_step=1,
        export_anim_slide_to_zero=True,
        export_rest_position_armature=True,
        export_copyright="AI Office project (CC0-1.0)",
    )
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k in props})

    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump({"clips": [c.meta() for c in clips]}, fh, indent=2)
        fh.write("\n")

    print(f"BUILT library clips={len(clips)}")


if __name__ == "__main__":
    main()
