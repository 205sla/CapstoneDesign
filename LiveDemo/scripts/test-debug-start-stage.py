"""Run in Test1016 -game with PythonScriptPlugin, -GPTLiveNoVoice and no relay/API.

ExecCmds: py '<absolute path to this file>'
Writes CAPSTONE_DEBUG_STAGE_TEST_DIR/engine.json (default Saved/DebugStartStage);
never saves map assets.
Predeclared checks: default untouched; all seven authored stages in nonsequential
order; current observation follows AI; both pawns settle; checkpoint respawn;
unknown ID rejected without movement; device states unchanged by placement.
"""
import json
import os
import time
import traceback
from pathlib import Path
import unreal

output = Path(os.environ.get("CAPSTONE_DEBUG_STAGE_TEST_DIR", str(Path(unreal.Paths.project_saved_dir()) / "DebugStartStage"))) / "engine.json"
output.parent.mkdir(parents=True, exist_ok=True)
sequence = ["Stage_03", "Stage_07", "Stage_02", "Stage_06", "Stage_01", "Stage_05", "Stage_04"]
report = {"map": "/Game/Maps/LV_Test1016", "actual_engine": True, "voice": False, "api": False, "checks": []}
started = time.monotonic()
next_at = started + 2
step = 0
world = manager = player = ai = memory = None
rooms = {}

def vec(value):
    return [value.x, value.y, value.z]

def check(label, condition, fatal=True, **data):
    report["checks"].append({"check": label, "passed": bool(condition), **data})
    if not condition and fatal:
        raise AssertionError(label)

def snapshot():
    return {str(a.get_path_name()): bool(d.get_editor_property("bDeviceActive"))
            for a in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
            if (d := a.get_component_by_class(unreal.PuzzleDeviceComponent))}

def finish():
    report["passed"] = bool(report["checks"]) and all(c["passed"] for c in report["checks"]) and "error" not in report
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    unreal.unregister_slate_post_tick_callback(handle)
    unreal.SystemLibrary.execute_console_command(world, "quit")

def tick(_delta):
    global next_at, step, world, manager, player, ai, memory, rooms
    if time.monotonic() < next_at:
        return
    try:
        if world is None:
            world = unreal.find_object(None, "/Game/Maps/LV_Test1016.LV_Test1016")
            if not world:
                if time.monotonic() - started > 40: raise RuntimeError("Map not ready")
                return
            managers = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.PuzzleStageRespawnManager)
            player = unreal.GameplayStatics.get_player_character(world, 0)
            if not managers or not player:
                world = None
                return
            manager = managers[0]
            report["python_binding"] = manager.try_set_debug_start_stage.__doc__
            ai = manager.get_editor_property("companion")
            memory = ai.get_component_by_class(unreal.PuzzleAgentMemoryComponent)
            rooms = {str(a.get_editor_property("puzzle_id")): a for a in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.PuzzleContextVolume)}
            report["authored_volumes"] = {
                name: {"center": vec(room.get_actor_location()),
                       "box_extent": vec(room.get_editor_property("bounds").get_scaled_box_extent()),
                       "separate_observer_bounds": bool(room.get_editor_property("bUseSeparateObserverBounds")),
                       "observer_relative_location": vec(room.get_editor_property("observer_bounds").get_editor_property("relative_location")),
                       "observer_box_extent": vec(room.get_editor_property("observer_bounds").get_scaled_box_extent())}
                for name, room in rooms.items()}
            offered = [str(x) for x in manager.get_debug_start_stage_ids()]
            check("Seven authored stages offered", offered == [f"Stage_{i:02}" for i in range(1, 8)], ids=offered)
            memory.refresh_observation()
            scopes = json.loads(memory.get_agent_state_json())["active_scope_ids"]
            check("Default start remains Stage_01 before applying", scopes == ["Stage_01"], scopes=scopes)
            next_at = time.monotonic() + 0.2
            return
        if step < len(sequence) * 2:
            stage = sequence[step // 2]
            room = rooms[stage]
            if step % 2 == 0:
                before = snapshot()
                # Unreal wraps bool + output parameter as output-on-success / None-on-failure.
                message = manager.try_set_debug_start_stage(unreal.Name(stage))
                check(stage + " applies", message is not None, message=message)
                for pawn, field in [(player, "PlayerRespawnPoint"), (ai, "AIRespawnPoint")]:
                    point = room.get_editor_property(field).get_actor_location()
                    height = pawn.get_component_by_class(unreal.CapsuleComponent).get_scaled_capsule_half_height()
                    expected = point + unreal.Vector(0, 0, height + 2)
                    check(stage + " spawns at marker " + field, all(abs(a-b) < 0.1 for a, b in zip(vec(pawn.get_actor_location()), vec(expected))))
                check(stage + " preserves device states", before == snapshot())
                check(stage + " sets checkpoint", manager.get_editor_property("current_stage") == room)
            else:
                for pawn, field in [(player, "PlayerRespawnPoint"), (ai, "AIRespawnPoint")]:
                    point = room.get_editor_property(field).get_actor_location()
                    pos = pawn.get_actor_location()
                    grounded = pawn.get_component_by_class(unreal.CharacterMovementComponent).is_moving_on_ground()
                    check(stage + " settles on floor " + field, abs(pos.x-point.x) < 30 and abs(pos.y-point.y) < 30 and grounded, position=vec(pos), marker=vec(point), grounded=grounded)
                memory.refresh_observation()
                scopes = json.loads(memory.get_agent_state_json())["active_scope_ids"]
                # Keep the strict expectation and report authored overlaps as failures;
                # continue so other stages and placement/respawn checks still run.
                check(stage + " observation follows companion exclusively", scopes == [stage], fatal=False, scopes=scopes)
            step += 1
            next_at = time.monotonic() + 1.0
            return
        if step == len(sequence) * 2:
            before = (vec(player.get_actor_location()), vec(ai.get_actor_location()))
            message = manager.try_set_debug_start_stage(unreal.Name("does_not_exist"))
            check("Unknown ID refused without moving either pawn", message is None and before == (vec(player.get_actor_location()), vec(ai.get_actor_location())), message=message)
            player.set_actor_location(unreal.Vector(0, 0, manager.get_editor_property("fall_z") - 100), False, True)
            step += 1
            next_at = time.monotonic() + 1.0
            return
        room = rooms[sequence[-1]]
        for pawn, field in [(player, "PlayerRespawnPoint"), (ai, "AIRespawnPoint")]:
            point, pos = room.get_editor_property(field).get_actor_location(), pawn.get_actor_location()
            grounded = pawn.get_component_by_class(unreal.CharacterMovementComponent).is_moving_on_ground()
            check("Fall returns to selected stage " + field, abs(pos.x-point.x) < 30 and abs(pos.y-point.y) < 30 and grounded, position=vec(pos), grounded=grounded)
        finish()
    except Exception:
        report["error"] = traceback.format_exc()
        finish()

handle = unreal.register_slate_post_tick_callback(tick)
