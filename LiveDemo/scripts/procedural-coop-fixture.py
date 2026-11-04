"""Owned test process only. Player placement/interaction, read-only probes; never moves AI or writes puzzle state."""
import json
import os
from pathlib import Path
import unreal

directory = Path(os.environ['CAPSTONE_PROCEDURAL_TEST_DIR'])
last_id = None

def point(v):
    return [v.x, v.y, v.z]

def tick(_delta):
    global last_id
    try:
        command = json.loads((directory / 'command.json').read_text(encoding='utf-8-sig'))
    except (FileNotFoundError, json.JSONDecodeError):
        return
    if command.get('id') == last_id:
        return
    last_id = command['id']
    result = {'id': last_id}
    try:
        world = unreal.find_object(None, '/Game/Maps/LV_ProceduralCoop.LV_ProceduralCoop')
        arena = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.ProceduralCoopArena)[0]
        devices = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.ProceduralCoopDevice)
        player = unreal.GameplayStatics.get_player_pawn(world, 0)
        npc = next(p for p in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Character) if p.get_class().get_name() == 'BP_AICharacter_C')
        controller = unreal.GameplayStatics.get_player_controller(world, 0)
        step = command['step']
        if step == 'place_player':
            player.set_actor_location(unreal.Vector(*command['position']), False, True)
        elif step == 'player_use':
            device = next(d for d in devices if d.get_actor_label() == command['label'])
            result['applied'] = device.try_use(player)
        elif step == 'isolate_input':
            controller.set_ignore_look_input(True)
            controller.set_ignore_move_input(True)
        elif step == 'quit':
            unreal.SystemLibrary.quit_game(world, controller, unreal.QuitPreference.QUIT, False)
        elif step == 'travel':
            seed = command['seed']
            if not isinstance(seed, int) or not 0 <= seed <= 2147483647:
                raise ValueError('invalid seed')
            unreal.GameplayStatics.open_level(world, 'LV_ProceduralCoop', True, 'Seed=' + str(seed))
        elif step == 'screenshot':
            name = command.get('name', 'preview')
            if name not in ('preview', 'overview'):
                raise ValueError('invalid screenshot name')
            if name == 'overview':
                movement = player.get_component_by_class(unreal.CharacterMovementComponent)
                movement.set_editor_property('gravity_scale', 0)
                movement.stop_movement_immediately()
                player.set_actor_location(unreal.Vector(-650, -1600, 1850), False, True)
                controller.set_control_rotation(unreal.Rotator(pitch=-30, yaw=32, roll=0))
            unreal.SystemLibrary.execute_console_command(world, 'HighResShot 1280x720 filename="' + str(directory / (name + '.png')).replace('\\', '/') + '"', controller)
        elif step != 'inspect':
            raise ValueError('unsupported fixture step')
        result['npc'] = {'position': point(npc.get_actor_location()), 'velocity': point(npc.get_velocity())}
        result['devices'] = [{'label': d.get_actor_label(), 'position': point(d.get_actor_location()),
                              'active': d.get_editor_property('device').get_editor_property('device_active'),
                              'tags': [str(t) for t in d.tags]} for d in devices]
        result['gates'] = [{'open': g.get_editor_property('door_open'), 'latched': g.get_editor_property('permanently_unlocked')}
                           for g in sorted(unreal.GameplayStatics.get_all_actors_of_class(world, unreal.ProceduralCoopGate), key=lambda a: a.get_actor_location().x)]
        result['both_finished'] = arena.get_editor_property('both_finished')
        result['seed'] = arena.get_editor_property('seed')
        result['ok'] = True
    except Exception as error:
        result.update(ok=False, error=str(error))
    (directory / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')

handle = unreal.register_slate_post_tick_callback(tick)
unreal.log('PROCEDURAL_COOP_FIXTURE_READY')
