"""Owned research process only: explicit runtime interventions, never saved assets.
The NPC uses ordinary navigation/interactions. No NPC teleports or fake occupancy.
"""
import hashlib
import json
import os
from pathlib import Path
import unreal

directory = Path(os.environ['CAPSTONE_REPLANNING_DIR'])
last_id = None
mutation = None

def point(v):
    return [v.x, v.y, v.z]

def tick(_delta):
    global last_id, mutation
    try:
        command = json.loads((directory / 'command.json').read_text(encoding='utf-8-sig'))
    except (FileNotFoundError, json.JSONDecodeError):
        return
    if command['id'] == last_id:
        return
    last_id = command['id']
    result = {'id': last_id, 'step': command['step']}
    try:
        world = unreal.find_object(None, '/Game/Maps/LV_PuzzleLab.LV_PuzzleLab')
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
        npc = next(a for a in actors if a.get_class().get_name() == 'BP_AICharacter_C')
        target = next(a for a in actors if a.get_actor_label() == 'BP_LabLever')
        player = unreal.GameplayStatics.get_player_pawn(world, 0)
        controller = unreal.GameplayStatics.get_player_controller(world, 0)
        device = target.get_component_by_class(unreal.PuzzleDeviceComponent)
        step = command['step']
        if step == 'setup':
            controller.set_ignore_look_input(True)
            controller.set_ignore_move_input(True)
            # Same fixed speed for both conditions gives a measurable event window.
            npc.get_component_by_class(unreal.CharacterMovementComponent).set_editor_property('max_walk_speed', 120.0)
        elif step == 'mutate':
            if mutation is not None:
                raise ValueError('mutation_already_applied')
            event = command['event']
            before = {'position': point(target.get_actor_location()), 'active': device.get_editor_property('device_active'), 'player_position': point(player.get_actor_location())}
            if event == 'move_target':
                target.set_actor_location(target.get_actor_location() + unreal.Vector(*command['offset_cm']), False, True)
            elif event == 'leave_scope':
                target.set_actor_location(target.get_actor_location() + unreal.Vector(20000, 0, 0), False, True)
            elif event == 'toggle_target':
                # Explicit scripted partner interaction through the gameplay API.
                # This is not a human action or an NPC interaction credit.
                if not device.interact(player):
                    raise ValueError('scripted_partner_interaction_rejected')
            elif event == 'move_irrelevant':
                # Explicit named-target request: small partner displacement does
                # not change that target. Genuine player actor, no NPC teleport.
                player.set_actor_location(player.get_actor_location() + unreal.Vector(*command['offset_cm']), False, True)
            elif event != 'none':
                raise ValueError('unsupported_research_event')
            mutation = {'event': event, 'before': before, 'after': {'position': point(target.get_actor_location()), 'active': device.get_editor_property('device_active'), 'player_position': point(player.get_actor_location())}}
        elif step == 'quit':
            unreal.SystemLibrary.quit_game(world, controller, unreal.QuitPreference.QUIT, False)
        elif step != 'inspect':
            raise ValueError('unsupported_research_command')
        result.update(ok=True, player_position=point(player.get_actor_location()), player_velocity=point(player.get_velocity()), npc={'position': point(npc.get_actor_location()), 'velocity': point(npc.get_velocity())},
            target={'id': 'entity-' + hashlib.md5(target.get_path_name().encode('utf-8')).hexdigest(),
                    'actor_path': target.get_path_name(), 'label': target.get_actor_label(), 'position': point(target.get_actor_location()), 'active': device.get_editor_property('device_active')}, mutation=mutation)
    except Exception as error:
        result.update(ok=False, error=str(error))
    # Request IDs and the reader's partial-JSON retry make direct writes safe.
    # Windows can deny replacement while the other process has the file open.
    (directory / 'result.json').write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')

handle = unreal.register_slate_post_tick_callback(tick)
unreal.log('REPLANNING_FIXTURE_READY')
