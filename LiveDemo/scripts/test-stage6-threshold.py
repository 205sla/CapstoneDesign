"""Validate the saved Stage_06 threshold with native commands and character movement.

Run from the project directory:
node LiveDemo/scripts/test-interaction-approach.mjs <fresh-output> LiveDemo/scripts/test-stage6-threshold.py
No geometry edits, asset saves, speech or model calls occur in this fixture.
"""
import json, os, time, traceback, uuid
from pathlib import Path
import unreal

out=Path(os.environ['CAPSTONE_APPROACH_TEST_DIR'])
report={'scope':'Fresh saved map; native executor and physical character movement, not a voice playthrough','geometry_changes':False,'asset_saves':False,'checks':[],'cases':[]}
cases=[
    {'name':'recorded_yellow_first','ai':[545.458,4923.397,121.593]},
    {'name':'recorded_yellow_retry1','ai':[568.515,1318.965,120.8]},
    {'name':'recorded_yellow_retry2','ai':[569.944,1318.559,120.8]},
    {'name':'recorded_yellow_last','ai':[361.970,4368.249,124.579]},
    {'name':'unused_centre_approach','ai':[800,1550,125]},
    {'name':'unused_reverse_crossing','ai':[800,800,125],'player':[800,1600,133],'action':'move_to','target':'player'},
    {'name':'unused_forward_crossing','ai':[800,1600,125],'player':[800,800,133],'action':'move_to','target':'player'},
    {'name':'recorded_rendezvous_first','ai':[568.515,1318.965,120.8],'player':[1711.675,476.111,129.735],'action':'move_to','target':'player'},
    {'name':'recorded_rendezvous_second','ai':[1611.88,550.216,121.523],'player':[324.476,4482.468,133.237],'action':'move_to','target':'player'},
    {'name':'recorded_blue','ai':[-555.510,4966.535,121.366],'target':'BP_Lever_Blue4','blue_setup':True},
    {'name':'player_forward','ai':[1600,600,125],'player':[800,1550,133],'mode':'player','direction':-1,'goal_y':850},
    {'name':'player_reverse','ai':[1600,600,125],'player':[800,850,133],'mode':'player','direction':1,'goal_y':1550},
    {'name':'player_owned_refused','ai':[100,0,125],'target':'BP_LabLever11','mode':'denied'},
    {'name':'separate_left_pillar','ai':[-733.504,1769.571,125.392],'mode':'blocked'},
    {'name':'closed_exit','ai':[50,-70,125],'target':'BP_PuzzleDoubleDoor7','action':'move_to','mode':'denied'},
]
world=ai=player=bridge=None;actors={};ctx=None;index=0;phase=0;due=time.monotonic()+8
started=0;operation=None;device=None;callback=None;changes=[]
def V(p):return unreal.Vector(*p)
def v(p):return [round(p.x,3),round(p.y,3),round(p.z,3)]
def prop(o,n):return o.get_editor_property(n)
def check(name,ok,**data):report['checks'].append({'name':name,'passed':bool(ok),**data})
def flush():(out/'engine.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
def stop(p):
    p.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
    if isinstance(p.get_controller(),unreal.AIController):p.get_controller().stop_movement()
def place(p,loc):stop(p);p.set_actor_location(V(loc),False,True)
def observe():return json.loads(bridge.build_game_observation(json.dumps(ctx)))
def object_for(obs,name):
    label=player.get_actor_label() if name=='player' else name
    return next((o for o in obs.get('known_objects',[]) if o['label']==label and o['visibility']=='visible'),None)
def candidate(obs,obj,action):return next((c for c in obs.get('available_actions',[]) if obj and c['target_id']==obj['id'] and c['action']==action),None)
def send(kind,cmd):
    p=out/(kind+'-'+cmd['operation_id']+'.json');tmp=p.with_suffix('.tmp')
    tmp.write_text(json.dumps({'type':'game.action.'+kind,'command':cmd}),encoding='utf-8');tmp.replace(p)
def set_device(name,active,setup):
    a=actors[name];d=a.get_component_by_class(unreal.PuzzleDeviceComponent)
    if bool(prop(d,'bDeviceActive'))==active:return
    pawn=ai if 'observation.use.ai' in [str(t).lower() for t in a.tags] else player
    place(pawn,v(a.get_actor_location()+unreal.Vector(110,0,30)));accepted=d.interact(pawn)
    setup.append({'name':name,'active':active,'accepted':accepted,'setup_teleport':True})
    if not accepted or bool(prop(d,'bDeviceActive'))!=active:raise RuntimeError('Device setup failed: '+name)
def advance():
    global index,phase,callback
    if callback:device.on_state_changed.remove_callable(callback);callback=None
    index+=1;phase=0;flush()
def finish():
    report['complete']=True;report['passed']=bool(report['checks']) and all(c['passed'] for c in report['checks']) and 'error' not in report
    flush();unreal.unregister_slate_post_tick_callback(handle);unreal.SystemLibrary.execute_console_command(world,'quit')
def tick(_):
    global world,ai,player,bridge,actors,ctx,index,phase,due,started,operation,device,callback,changes
    if phase==3 and index<len(cases):player.add_movement_input(unreal.Vector(0,cases[index]['direction'],0),1.0,True)
    if time.monotonic()<due:return
    try:
        if world is None:
            if not (out/'context.json').exists():return
            ctx=json.loads((out/'context.json').read_text())
            world=unreal.find_object(None,'/Game/Maps/LV_Test1016.LV_Test1016')
            actors={a.get_actor_label():a for a in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)}
            ai=next(a for a in actors.values() if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent))
            player=unreal.GameplayStatics.get_player_character(world,0)
            bridge=next(a.get_component_by_class(unreal.PuzzleLabAIComponent) for a in actors.values() if a.get_component_by_class(unreal.PuzzleLabAIComponent))
            threshold=actors['SM_pillar_189'];mesh=threshold.get_component_by_class(unreal.StaticMeshComponent)
            report['loaded_threshold']={'location':v(threshold.get_actor_location()),'collision':str(mesh.get_collision_enabled()),'mobility':str(prop(mesh,'mobility'))}
            check('saved_threshold_position',report['loaded_threshold']['location']==[800.0,1190.0,-80.0])
            check('threshold_collision_kept',mesh.get_collision_enabled()==unreal.CollisionEnabled.QUERY_AND_PHYSICS)
        if index>=len(cases):finish();return
        c=cases[index];name=c['name'];mode=c.get('mode','execute');target=c.get('target','Lever_8');action=c.get('action','interact')
        if phase==0:
            item={'name':name,'spec':c,'setup':[]};report['cases'].append(item)
            states={'BP_Lever_Green3':True,'BP_Lever_Blue3':True,'BP_Lever_Orange9':True,'BP_Lever_Red6':True,'BP_Lever_Blue4':True,'BP_LabLever11':True,'BP_Lever_Orange10':True,'Lever_8':False}
            if c.get('blue_setup'):states.update(BP_Lever_Blue4=False,BP_Lever_Orange10=False,BP_LabLever11=False)
            if name=='closed_exit':states['BP_LabLever11']=False
            for label,active in states.items():set_device(label,active,item['setup'])
            place(ai,c['ai']);place(player,c.get('player',[-19.792,64.525,131.974]));phase=1;due=time.monotonic()+3;return
        item=report['cases'][-1]
        if phase==1:
            item['start']=v(ai.get_actor_location());item['player_start']=v(player.get_actor_location())
            if mode=='player':started=time.monotonic();phase=3;return
            obs=observe();obj=object_for(obs,target);cand=candidate(obs,obj,action);item['before']=obj
            if mode in ['denied','blocked']:
                check(name+'_no_command',obj is not None and cand is None)
                if mode=='blocked':check(name+'_still_blocked',obj and obj['state'].get('approach_route')=='blocked')
                advance();return
            check(name+'_candidate',cand is not None)
            if not cand:advance();return
            changes=[];device=actors[target].get_component_by_class(unreal.PuzzleDeviceComponent) if target!='player' else None
            if device:
                item['device_before']=bool(prop(device,'bDeviceActive'))
                def on_change(active):changes.append({'active':bool(active),'at':round(time.monotonic()-started,3)})
                callback=on_change;device.on_state_changed.add_callable(callback)
            operation='threshold-'+str(uuid.uuid4());item['operation']=operation;started=time.monotonic()
            send('execute',{**ctx,'candidate_id':cand['candidate_id'],'guard_token':cand['guard_token'],'action':{k:cand[k] for k in ['action','target_id','arguments']},'operation_id':operation,'task_id':operation,'task_epoch':index+1,'observation_revision':obs['observation_revision'],'deadline_unix_ms':int(time.time()*1000)+30000})
            phase=2;due=time.monotonic()+0.2;return
        if phase==2:
            terminal_path=out/('terminal-'+operation+'.json');elapsed=time.monotonic()-started
            if not terminal_path.exists() and elapsed<25:due=time.monotonic()+0.25;return
            terminal=json.loads(terminal_path.read_text()) if terminal_path.exists() else None
            item.update(end=v(ai.get_actor_location()),elapsed_seconds=round(elapsed,3),terminal=terminal,device_changes=changes)
            check(name+'_completed',terminal and terminal['status']=='completed')
            if device:check(name+'_one_interaction',len(changes)==1 and bool(prop(device,'bDeviceActive'))!=item['device_before'] and device.get_last_interactor()==ai)
            if not terminal:send('cancel',{**ctx,'operation_id':operation})
            advance();return
        if phase==3:
            p=player.get_actor_location();arrived=(p.y-c['goal_y'])*c['direction']>=0
            if not arrived and time.monotonic()-started<6:due=time.monotonic()+0.1;return
            stop(player);item.update(player_end=v(p),elapsed_seconds=round(time.monotonic()-started,3))
            check(name+'_crossed',arrived and abs(p.x-800)<50 and p.z>90)
            advance()
    except Exception:
        report['error']=traceback.format_exc();finish()
handle=unreal.register_slate_post_tick_callback(tick)
