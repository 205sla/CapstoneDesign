"""Explicit setup/player inputs in one owned Test1016 test process. No saves."""
import json, os, traceback
from pathlib import Path
import unreal

directory = Path(os.environ['CAPSTONE_FIX_TEST_DIR'])
seen = set()
def prop(obj, *names):
    for name in names:
        try: return obj.get_editor_property(name)
        except Exception: pass
    return None
def vector(v): return [v.x, v.y, v.z]
def tick(_delta):
    pending = [p for p in sorted(directory.glob('command-*.json')) if p.name not in seen]
    if not pending: return
    source = pending[0]
    try: command = json.loads(source.read_text(encoding='utf-8-sig'))
    except (OSError, json.JSONDecodeError): return
    seen.add(source.name)
    result = {'id':command['id'], 'step':command['step']}
    try:
        world = unreal.find_object(None, '/Game/Maps/LV_Test1016.LV_Test1016')
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
        player = unreal.GameplayStatics.get_player_character(world, 0)
        ai = next(a for a in actors if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent))
        memory = ai.get_component_by_class(unreal.PuzzleAgentMemoryComponent)
        step = command['step']
        if step == 'stage':
            room = next(a for a in actors if isinstance(a, unreal.PuzzleContextVolume) and str(prop(a,'puzzle_id')) == command['scope'])
            for pawn, marker in [(player,prop(room,'player_respawn_point','PlayerRespawnPoint')), (ai,prop(room,'ai_respawn_point','AIRespawnPoint'))]:
                movement = pawn.get_component_by_class(unreal.CharacterMovementComponent)
                movement.stop_movement_immediately()
                if isinstance(pawn.get_controller(), unreal.AIController): pawn.get_controller().stop_movement()
                height = pawn.get_component_by_class(unreal.CapsuleComponent).get_scaled_capsule_half_height()
                pawn.set_actor_location(marker.get_actor_location()+unreal.Vector(0,0,height+2),False,True)
            result['setup_teleports'] = True
        elif step == 'pair':
            ai.get_controller().stop_movement()
            for pawn, key in [(ai,'agent'),(player,'player')]:
                pawn.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
                pawn.set_actor_location(unreal.Vector(*command[key]),False,True)
            result['setup_teleports'] = True
        elif step == 'player_move':
            player.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
            player.get_component_by_class(unreal.CharacterMovementComponent).disable_movement()
            player.set_actor_location(unreal.Vector(*command['position']),False,True)
            result['explicit_player_test_input'] = True
        elif step == 'blue':
            lever = next(a for a in actors if a.get_actor_label() == command['actor'])
            if 'Observation.Use.Player' not in [str(t) for t in lever.tags]: raise ValueError('Expected player-owned test control')
            try: lever.set_editor_property('SwapAI',ai)
            except Exception: pass
            player.set_actor_location(lever.get_actor_location()+unreal.Vector(100,0,110),False,True)
            memory.refresh_observation()
            result['before'] = {'agent':vector(ai.get_actor_location()),'player':vector(player.get_actor_location())}
            result['accepted'] = lever.get_component_by_class(unreal.PuzzleDeviceComponent).interact(player)
            result['explicit_player_test_input'] = True
        elif step == 'quit':
            unreal.SystemLibrary.quit_game(world,unreal.GameplayStatics.get_player_controller(world,0),unreal.QuitPreference.QUIT,False)
        elif step != 'inspect': raise ValueError('Unknown test input')
        memory.refresh_observation()
        result['state'] = json.loads(memory.get_agent_state_json())
        result['positions'] = {'agent':vector(ai.get_actor_location()),'player':vector(player.get_actor_location())}
        result['layout'] = [{'scope':str(prop(a,'puzzle_id','PuzzleId')),'position':vector(a.get_actor_location()),'player_marker':str(prop(a,'player_respawn_point','PlayerRespawnPoint')),'ai_marker':str(prop(a,'ai_respawn_point','AIRespawnPoint'))} for a in actors if isinstance(a,unreal.PuzzleContextVolume)]
        result['ok'] = True
    except Exception: result.update(ok=False,error=traceback.format_exc())
    (directory/('result-'+command['id']+'.json')).write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')

handle = unreal.register_slate_post_tick_callback(tick)
