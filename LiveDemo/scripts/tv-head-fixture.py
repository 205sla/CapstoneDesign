"""Owned engine test only. Reads the actual companion; camera placement is not gameplay evidence."""
import json, os
from pathlib import Path
import unreal as u
directory=Path(os.environ['CAPSTONE_TV_TEST_DIR']); last_id=None
map_name=os.environ.get('CAPSTONE_TV_TEST_MAP','LV_Test1016_Observation')
def vec(v): return [v.x,v.y,v.z]
def tick(delta):
    global last_id
    try: command=json.loads((directory/'command.json').read_text(encoding='utf-8-sig'))
    except (OSError,json.JSONDecodeError): return
    if command.get('id')==last_id:return
    result={'id':command['id']}
    try:
        world=u.find_object(None,'/Game/Maps/'+map_name+'.'+map_name)
        bridges=u.GameplayStatics.get_all_actors_of_class(world,u.PuzzleLabAIBridge)
        if not bridges: return
        bridge=bridges[0];tv=bridge.get_editor_property('tv_head');voice=bridge.get_editor_property('voice');npc=bridge.get_editor_property('companion')
        if not npc:return
        pc=u.GameplayStatics.get_player_controller(world,0);player=u.GameplayStatics.get_player_pawn(world,0);step=command['step']
        if step=='start':result['accepted']=voice.start_typed_voice()
        elif step=='speak':result['accepted']=voice.send_typed_voice_text(command['text'])
        elif step=='camera':
            pc.set_ignore_move_input(True);pc.set_ignore_look_input(True)
            movement=player.get_component_by_class(u.CharacterMovementComponent);movement.gravity_scale=0;movement.stop_movement_immediately()
            p=npc.get_actor_location();forward=npc.get_actor_forward_vector();right=npc.get_actor_right_vector()
            camera=p+forward*240+right*35+u.Vector(0,0,5)
            player.set_actor_location(camera,False,True)
            # Eye position is above player origin; aim at TV centre.
            eye=pc.player_camera_manager.get_camera_location();target=p+u.Vector(0,0,80)
            pc.set_control_rotation(u.MathLibrary.find_look_at_rotation(eye,target));voice.set_panel_visible(False)
        elif step=='preview':tv.preview_expression(command['expression'],float(command.get('mouth',0)))
        elif step=='resume':tv.resume_speech()
        elif step=='disable_head':bridge.set_editor_property('bUseTVHead',False)
        elif step=='enable_head':bridge.set_editor_property('bUseTVHead',True)
        elif step=='screenshot':
            name=command.get('name','tv-head')
            if not name.replace('-','').isalnum():raise ValueError('invalid screenshot name')
            u.SystemLibrary.execute_console_command(world,'HighResShot 1280x960 filename="'+str(directory/(name+'.png')).replace('\\','/')+'"',pc)
        elif step=='walk':
            ctrl=npc.get_controller()
            result['move_request']=str(ctrl.move_to_location(npc.get_actor_location()+npc.get_actor_forward_vector()*120,5,True,True,True,False,None,True))
        elif step=='quit':u.SystemLibrary.quit_game(world,pc,u.QuitPreference.QUIT,False)
        elif step!='inspect':raise ValueError('unsupported step')
        body=npc.get_component_by_class(u.SkeletalMeshComponent)
        parts=[c for c in npc.get_components_by_class(u.StaticMeshComponent) if c.get_name().startswith('TVHead')]
        result.update({'ok':True,'expression':tv.current_expression,'expression_source':tv.current_expression_source,'status':tv.expression_status,'mouth':tv.mouth_open,
            'head_hidden':body.is_bone_hidden_by_name('head'),'npc_position':vec(npc.get_actor_location()),
            'parts':[{'name':c.get_name(),'parent':c.get_attach_parent().get_name(),'socket':str(c.get_attach_socket_name()),'position':vec(c.get_world_location()),'scale':vec(c.get_world_scale()),'collision':str(c.get_collision_enabled()),'mesh':c.static_mesh.get_path_name()} for c in parts]})
    except Exception as e:result.update({'ok':False,'error':str(e)})
    last_id=command['id'];(directory/'result.json').write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
u.register_slate_post_tick_callback(tick)
