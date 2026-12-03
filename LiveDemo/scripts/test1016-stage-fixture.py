"""Explicit inputs in an owned automated Test1016 process; never saves assets.
Only setup/recovery moves the companion. Those moves are reported, not clears.
"""
import json, os, traceback
from pathlib import Path
import unreal

directory = Path(os.environ['CAPSTONE_STAGE_TEST_DIR'])
seen = set()

def prop(obj, *names):
    for name in names:
        try: return obj.get_editor_property(name)
        except Exception: pass
    return None

def vec(v): return [v.x, v.y, v.z]
def label(a): return a.get_actor_label()

def tick(_delta):
    paths = sorted(directory.glob('command-*.json'))
    paths = [p for p in paths if p.name not in seen]
    if not paths: return
    try: cmd = json.loads(paths[0].read_text(encoding='utf-8-sig'))
    except (OSError, json.JSONDecodeError): return
    seen.add(paths[0].name)
    result = {'id': cmd['id'], 'step': cmd['step']}
    try:
        world = unreal.find_object(None, '/Game/Maps/LV_Test1016.LV_Test1016')
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
        player = unreal.GameplayStatics.get_player_character(world, 0)
        agents = []
        for a in actors:
            memory = a.get_component_by_class(unreal.PuzzleAgentMemoryComponent)
            if memory:
                try:
                    state = json.loads(memory.get_agent_state_json())
                    if state.get('agent_id') == cmd.get('agent_id'): agents.append(a)
                except Exception: pass
        ai = agents[0] if agents else None
        volumes = [a for a in actors if isinstance(a, unreal.PuzzleContextVolume)]
        step = cmd['step']
        if step == 'place_stage':
            if not ai: raise ValueError('Observer pawn not found')
            stage = next(v for v in volumes if str(prop(v,'puzzle_id','PuzzleId')) == cmd['scope'])
            pp = prop(stage,'player_respawn_point','PlayerRespawnPoint')
            ap = prop(stage,'ai_respawn_point','AIRespawnPoint')
            if not pp or not ap: raise ValueError('Stage has no authored respawn markers')
            for pawn, marker in [(player,pp),(ai,ap)]:
                movement = pawn.get_component_by_class(unreal.CharacterMovementComponent); movement.stop_movement_immediately()
                controller = pawn.get_controller()
                if isinstance(controller,unreal.AIController): controller.stop_movement()
                height = pawn.get_component_by_class(unreal.CapsuleComponent).get_scaled_capsule_half_height()
                pawn.set_actor_location(marker.get_actor_location()+unreal.Vector(0,0,height+2),False,True)
            result['companion_setup_teleport'] = True
        elif step == 'player_fall':
            manager = next(a for a in actors if isinstance(a,unreal.PuzzleStageRespawnManager))
            pos = player.get_actor_location()
            pos.z = manager.get_editor_property('fall_z') - 100
            player.set_actor_location(pos,False,True)
        elif step == 'setup_companion_at_device':
            actor = next(a for a in actors if label(a) == cmd['actor'])
            if not ai or not actor.get_component_by_class(unreal.PuzzleDeviceComponent): raise ValueError('Expected device and AI pawn')
            ai.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
            ai.set_actor_location(actor.get_actor_location()+unreal.Vector(*cmd.get('offset',[100,0,110])),False,True)
            result['companion_setup_teleport'] = True
        elif step == 'place_player_on_floor':
            player.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
            player.set_actor_location(unreal.Vector(*cmd['point']),False,True)
            result['player_setup_teleport']=True
        elif step == 'join_at_exit':
            zone = next(a for a in actors if isinstance(a,unreal.PuzzleClearZone))
            result['ai_position']=vec(ai.get_actor_location())
            result['zone']=vec(zone.get_actor_location())
            player.set_actor_location(zone.get_actor_location(),False,True)
            result['player_setup_teleport']=True
        elif step in ('player_interact','place_player_at_actor'):
            actor = next(a for a in actors if label(a) == cmd['actor'])
            tags = [str(t).lower() for t in actor.tags]
            if step=='player_interact' and 'observation.use.ai' in tags: raise ValueError('Fixture cannot operate an AI-only lever')
            device = actor.get_component_by_class(unreal.PuzzleDeviceComponent)
            if not device: raise ValueError('No device')
            # The helper is an explicit player test input, never AI execution proof.
            pos = actor.get_actor_location()+unreal.Vector(100,0,110)
            player.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
            player.set_actor_location(pos,False,True)
            result['player_setup_teleport'] = True
            result['accepted'] = device.interact(player) if step=='player_interact' else None
            result['active'] = prop(device,'bDeviceActive','device_active')
        elif step == 'board_platform':
            actor = next(a for a in actors if label(a) == cmd['actor'])
            mesh = prop(actor,'mechanism_mesh','MechanismMesh')
            if not mesh: raise ValueError('No platform mesh')
            origin, extent, _radius = unreal.SystemLibrary.get_component_bounds(mesh)
            h=player.get_component_by_class(unreal.CapsuleComponent).get_scaled_capsule_half_height()
            player.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
            player.set_actor_location(unreal.Vector(origin.x,origin.y,origin.z+extent.z+h+3),False,True)
            result['player_setup_teleport'] = True
        elif step == 'configure_swap':
            if not ai: raise ValueError('No observed companion')
            result['runtime_only_assignments'] = []
            for a in actors:
                if 'BP_Lever_Blue' in a.get_class().get_name():
                    try:
                        old = a.get_editor_property('SwapAI')
                        if not old:
                            a.set_editor_property('SwapAI',ai)
                            result['runtime_only_assignments'].append(label(a))
                    except Exception: pass
        elif step == 'quit':
            unreal.SystemLibrary.quit_game(world,unreal.GameplayStatics.get_player_controller(world,0),unreal.QuitPreference.QUIT,False)
        elif step != 'inspect': raise ValueError('Unsupported step')
        controller=unreal.GameplayStatics.get_player_controller(world,0)
        controller.set_ignore_move_input(True); controller.set_ignore_look_input(True)
        result['stages']=[{'scope':str(prop(v,'puzzle_id','PuzzleId')),'label':label(v),
            'player_marker':bool(prop(v,'player_respawn_point','PlayerRespawnPoint')),
            'ai_marker':bool(prop(v,'ai_respawn_point','AIRespawnPoint'))} for v in volumes]
        result['pawns']=[{'label':label(a),'position':vec(a.get_actor_location())} for a in [player,ai] if a]
        result['ok']=True
        result['clear']=any(prop(a,'cleared','bCleared') for a in actors if isinstance(a,unreal.PuzzleClearZone))
    except Exception: result.update(ok=False,error=traceback.format_exc())
    (directory/('result-'+cmd['id']+'.json')).write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')

handle=unreal.register_slate_post_tick_callback(tick)
