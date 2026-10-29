"""Explicit test inputs and read-only probes in an owned Puzzle Lab process.
Never saves assets or manufactures device state/occupancy.
"""
import json
import os
from pathlib import Path
import unreal

directory = Path(os.environ['CAPSTONE_PUZZLE_LAB_TEST_DIR'])
last_id = None

def point(value):
    return [value.x, value.y, value.z]

def tick(_delta):
    global last_id
    try:
        command = json.loads((directory / 'command.json').read_text(encoding='utf-8-sig'))
    except (FileNotFoundError, json.JSONDecodeError):
        return
    if command.get('id') == last_id:
        return
    last_id = command['id']
    result = {'id': last_id, 'step': command['step']}
    try:
        world = unreal.find_object(None, '/Game/Maps/LV_PuzzleLab.LV_PuzzleLab')
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
        npc = next(a for a in actors if a.get_class().get_name() == 'BP_AICharacter_C')
        commands = npc.get_component_by_class(unreal.NPCCommandComponent)
        controller = unreal.GameplayStatics.get_player_controller(world, 0)
        if command['step'] == 'isolate_input':
            controller.set_ignore_look_input(True)
            controller.set_ignore_move_input(True)
        elif command['step'] == 'submit':
            commands.submit_command(command['text'])
        elif command['step'] == 'stop':
            commands.stop_command()
        elif command['step'] == 'place_player':
            # Explicit test setup, only the player moves. NPC locomotion and
            # plate occupancy still come from real capsule overlap events.
            player = unreal.GameplayStatics.get_player_pawn(world, 0)
            player.set_actor_location(unreal.Vector(*command['position']), False, True)
        elif command['step'] == 'quit':
            unreal.SystemLibrary.quit_game(world, controller, unreal.QuitPreference.QUIT, False)
        elif command['step'] not in ('inspect', 'navigation_probe'):
            raise ValueError('unsupported fixture command')
        result['npc'] = {'position': point(npc.get_actor_location()), 'velocity': point(npc.get_velocity()),
                         'status': commands.get_editor_property('last_status'),
                         'decision': commands.get_editor_property('last_decision')}
        result['devices'] = []
        result['volumes'] = []
        result['bridges'] = []
        if command['step'] == 'navigation_probe':
            result['navigation'] = []
            start = npc.get_actor_location()
            for actor in actors:
                if not actor.get_component_by_class(unreal.PuzzleDeviceComponent):
                    continue
                goal = actor.get_actor_location()
                direction = unreal.Vector(start.x - goal.x, start.y - goal.y, 0)
                length = (direction.x ** 2 + direction.y ** 2) ** 0.5
                device = actor.get_component_by_class(unreal.PuzzleDeviceComponent)
                if length and 'HOLD' not in str(device.get_editor_property('mode')).upper():
                    goal += direction * (120.0 / length)
                path = unreal.NavigationSystemV1.find_path_to_location_synchronously(world, start, goal, npc)
                result['navigation'].append({'target': actor.get_actor_label(), 'approach': point(goal),
                    'valid': path.is_valid() if path else False, 'partial': path.is_partial() if path else None,
                    'points': [point(p) for p in path.path_points] if path else []})
            result['navigation_actors'] = []
            for actor in actors:
                if 'NavMesh' in actor.get_class().get_name():
                    item = {'name': actor.get_actor_label(), 'bounds': str(actor.get_actor_bounds(False))}
                    for key in ('runtime_generation', 'agent_radius', 'agent_height'):
                        try:
                            item[key] = str(actor.get_editor_property(key))
                        except Exception:
                            pass
                    result['navigation_actors'].append(item)
        for actor in actors:
            device = actor.get_component_by_class(unreal.PuzzleDeviceComponent)
            condition = actor.get_component_by_class(unreal.PuzzleConditionComponent)
            if device or condition:
                entry = {'label': actor.get_actor_label(), 'name': actor.get_name(), 'position': point(actor.get_actor_location())}
                if device:
                    entry['active'] = device.get_editor_property('device_active')
                    entry['mode'] = str(device.get_editor_property('mode'))
                    entry['overlapping_npc'] = actor.is_overlapping_actor(npc)
                    entry['overlapping_player'] = actor.is_overlapping_actor(unreal.GameplayStatics.get_player_pawn(world, 0))
                if condition:
                    entry['satisfied'] = condition.get_editor_property('is_satisfied')
                    entry['mesh_positions'] = {c.get_name(): point(c.get_world_location()) for c in actor.get_components_by_class(unreal.StaticMeshComponent)}
                result['devices'].append(entry)
            if isinstance(actor, unreal.PuzzleContextVolume):
                bounds = actor.get_editor_property('bounds')
                result['volumes'].append({'label': actor.get_actor_label(), 'position': point(bounds.get_world_location()),
                                          'extent': point(bounds.get_scaled_box_extent()),
                                          'automatic': actor.get_editor_property('automatic_observation')})
            if isinstance(actor, unreal.PuzzleLabAIBridge):
                result['bridges'].append({'name': actor.get_name(), 'error': actor.get_editor_property('puzzle_ai').get_editor_property('last_bridge_error')})
        result['ok'] = True
    except Exception as error:
        result['ok'] = False
        result['error'] = str(error)
    (directory / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')

handle = unreal.register_slate_post_tick_callback(tick)
unreal.log('PUZZLE_LAB_FIXTURE_READY')
