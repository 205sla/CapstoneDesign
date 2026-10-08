"""Test-only player inputs in the isolated LV_Kyungmin process. Never saves assets.

Loaded explicitly by test-coordinator-unreal.mjs --with-player-fixture through
the editor's Python plugin. This is not part of the game protocol or production adapter.
"""
import json
import os
from pathlib import Path
import unreal

directory = Path(os.environ["CAPSTONE_COORDINATOR_TEST_DIR"])
last_id = None
saved_player_pose = None
saved_target_position = None


def tick(_delta):
    global last_id, saved_player_pose, saved_target_position
    try:
        command = json.loads((directory / "player-command.json").read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return
    if command.get("id") == last_id:
        return
    last_id = command.get("id")
    result = {"id": last_id, "step": command.get("step")}
    try:
        world = unreal.find_object(None, "/Game/Maps/LV_Kyungmin.LV_Kyungmin")
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
        player = unreal.GameplayStatics.get_player_pawn(world, 0)
        npc = next(a for a in actors if a.get_class().get_name() == "BP_AICharacter_C")
        commands = npc.get_component_by_class(unreal.NPCCommandComponent)
        if command["step"] == "isolate_input":
            # Only this explicitly launched automated test process is affected.
            # Desktop mouse/keyboard activity must not turn its camera or move
            # its player while comparing decision and preflight observations.
            controller = unreal.GameplayStatics.get_player_controller(world, 0)
            controller.set_ignore_look_input(True)
            controller.set_ignore_move_input(True)
            result["look_input_ignored"] = controller.is_look_input_ignored()
            result["move_input_ignored"] = controller.is_move_input_ignored()
        elif command["step"] == "change_view":
            controller = unreal.GameplayStatics.get_player_controller(world, 0)
            location, rotation = player.get_actor_location(), controller.get_control_rotation()
            if saved_player_pose is None:
                saved_player_pose = (location, rotation)
            controller.set_control_rotation(unreal.Rotator(rotation.pitch, rotation.yaw + 90, rotation.roll))
            player.set_actor_location(location + unreal.Vector(0, 40, 0), False, True)
            result["player_position"] = str(player.get_actor_location())
            result["player_rotation"] = str(controller.get_control_rotation())
        elif command["step"] == "restore_view":
            if saved_player_pose is None:
                raise ValueError("No saved player pose")
            player.set_actor_location(saved_player_pose[0], False, True)
            unreal.GameplayStatics.get_player_controller(world, 0).set_control_rotation(saved_player_pose[1])
            saved_player_pose = None
        elif command["step"] in ("disable_ai_target", "enable_ai_target", "shift_ai_target", "restore_ai_target"):
            target = next(a for a in actors if a.get_actor_label() == "BP_AIPlate")
            if command["step"] in ("disable_ai_target", "enable_ai_target"):
                target.get_component_by_class(unreal.CommandTargetComponent).set_editor_property(
                    "enabled", command["step"] == "enable_ai_target")
            elif command["step"] == "shift_ai_target":
                if saved_target_position is None:
                    saved_target_position = target.get_actor_location()
                target.set_actor_location(saved_target_position + unreal.Vector(40, 0, 0), False, True)
            elif saved_target_position is not None:
                target.set_actor_location(saved_target_position, False, True)
                saved_target_position = None
            else:
                raise ValueError("No saved target position")
        elif command["step"] == "submit":
            commands.submit_command(command["text"])
        elif command["step"] == "stop":
            commands.stop_command()
        elif command["step"] == "shortcut":
            target = next(a for a in actors if a.get_actor_label() == "BP_AIPlate")
            unreal.NPCCommandComponent.move_cooperative_npc(npc, target)
        elif command["step"] == "inspect":
            result["actors"] = [{"name": a.get_name(), "label": a.get_actor_label(),
                                 "class": a.get_class().get_name(), "position": str(a.get_actor_location())}
                                for a in actors if "Trigger" in a.get_name() or "Plate" in a.get_name()]
        else:
            if command["step"] == "player_plate":
                target = next(a for a in actors if a.get_actor_label() == "BP_PlayerPlate")
                destination = target.get_actor_location() + unreal.Vector(0, 0, 100)
                moving = player
            elif command["step"] == "door_exit":
                target = next(a for a in actors if a.get_actor_label() == "Trigger_DoorExit")
                destination = target.get_actor_location()
                moving = player
            elif command["step"] == "release_ai":
                moving = next(a for a in actors if a.get_class().get_name() == "BP_AICharacter_C")
                destination = unreal.Vector(-240, -180, 110.4)
            else:
                raise ValueError("Unsupported test step")
            moving.set_actor_location(destination, False, True)
            result["position"] = str(moving.get_actor_location())
        result["npc_status"] = commands.get_editor_property("last_status")
        result["npc_decision"] = commands.get_editor_property("last_decision")
        result["direct_model_in_flight"] = commands.get_editor_property("model").is_request_in_flight()
        result["ok"] = True
    except Exception as error:
        result["ok"] = False
        result["error"] = str(error)
    (directory / "player-result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")


handle = unreal.register_slate_post_tick_callback(tick)
unreal.log("COORDINATOR_PLAYER_FIXTURE_READY")
