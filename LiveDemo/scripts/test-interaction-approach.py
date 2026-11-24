"""Real Test1016 native candidate/guard/executor regression; no voice, API or asset saves.

Launch via test-interaction-approach.mjs with a fresh output directory.
The local WebSocket fixture preserves the normal command ledger and connection
guards. Setup teleports and
device inputs are reported separately from executor movement/interaction.
"""
import json, os, time, traceback, uuid
from pathlib import Path
import unreal

out=Path(os.environ['CAPSTONE_APPROACH_TEST_DIR']);out.mkdir(parents=True,exist_ok=True)
report={'actual_engine':True,'model_or_voice':False,'asset_saves':False,'checks':[],'cases':[]}
cases=[
    {'name':'recorded_blue_first','target':'BP_Lever_Blue4','position':[-555.141,4982.077,121.760],'setup':'blue_on'},
    {'name':'recorded_blue_second','target':'BP_Lever_Blue4','position':[-821.434,5051.785,123.364],'setup':'blue_off'},
    {'name':'stage2_alternate','target':'BP_Lever_Orange2','feet':[-201.731,38647.654,37.183],'setup':'open'},
    {'name':'stage4_alternate','target':'Lever_6','feet':[-185,17300,36.339],'setup':'open'},
    {'name':'stage5_alternate','target':'BP_Lever_Green2','feet':[900.506,14170.212,34.206],'setup':'open'},
    {'name':'stage7_upper_dock','target':'BP_Lever_Green4','feet':[570,-1200,679],'setup':'upper'},
    {'name':'ordinary_stage1','target':'Lever_01','stage':'Stage_01','setup':'closed'},
    {'name':'already_near','target':'Lever_01','keep_position':True},
    {'name':'player_owned','target':'BP_LabLever2','stage':'Stage_01','setup':'closed','mode':'denied'},
    {'name':'closed_crossing','target':'BP_Lever_Orange2','feet':[190,38090,40],'setup':'closed','mode':'blocked'},
    {'name':'live_hazard','target':'BP_Lever_Red3','feet':[190,38090,40],'setup':'closed','mode':'blocked'},
    {'name':'existing_stage6_pillar','target':'Lever_8','position':[-733.504,1769.571,125.392],'setup':'open','mode':'blocked'},
    {'name':'changed_device_guard','target':'Lever_01','stage':'Stage_01','setup':'closed','mode':'stale'},
    {'name':'cancel_approach','target':'BP_Lever_Blue4','position':[-555.141,4982.077,121.760],'setup':'blue_on','mode':'cancel'},
]
ctx=json.dumps({'schema_version':1,'session_id':'approach-regression','map_instance_id':'approach-owned-engine','observer_id':'companion'})
world=ai=player=bridge=None;actors={};index=0;phase=0;due=time.monotonic()+8
operation=None;started=0;next_poll=0;changes=[];callback=None;current_device=None
def send(kind,cmd):
    p=out/(kind+'-'+cmd['operation_id']+'.json');tmp=p.with_suffix('.tmp')
    tmp.write_text(json.dumps({'type':'game.action.'+kind,'command':cmd}),encoding='utf-8');tmp.replace(p)
def cancel():send('cancel',{**json.loads(ctx),'operation_id':operation})
def v(p):return [round(p.x,3),round(p.y,3),round(p.z,3)]
def V(p):return unreal.Vector(*p)
def prop(a,n):
    return a.get_editor_property({'puzzle_id':'PuzzleId','player_respawn_point':'PlayerRespawnPoint','ai_respawn_point':'AIRespawnPoint'}.get(n,n))
def check(name,ok,**data):report['checks'].append({'name':name,'passed':bool(ok),**data})
def flush():(out/'engine.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
def stop(p):
    p.get_component_by_class(unreal.CharacterMovementComponent).stop_movement_immediately()
    if isinstance(p.get_controller(),unreal.AIController):p.get_controller().stop_movement()
def place(p,location):stop(p);p.set_actor_location(location,False,True)
def observe():return json.loads(bridge.build_game_observation(ctx))
def item_for(obs,name):return next((o for o in obs.get('known_objects',[]) if o['label']==name and o['visibility']=='visible'),None)
def candidate(obs,obj):return next((a for a in obs.get('available_actions',[]) if obj and a.get('target_id')==obj['id'] and a['action']=='interact'),None)
def command(c):return json.dumps({'candidate_id':c['candidate_id'],'guard_token':c['guard_token'],'action':{k:c[k] for k in ['action','target_id','arguments']}})
def set_device(a,active,setup):
    d=a.get_component_by_class(unreal.PuzzleDeviceComponent)
    if not d or prop(d,'Mode')==unreal.PuzzleDeviceMode.HOLD or bool(prop(d,'bDeviceActive'))==active:return
    pawn=ai if 'observation.use.ai' in [str(t).lower() for t in a.tags] else player
    place(pawn,a.get_actor_location()+unreal.Vector(110,0,30));accepted=d.interact(pawn)
    setup.append({'name':a.get_actor_label(),'active':active,'accepted':accepted,'actual':bool(prop(d,'bDeviceActive')),'setup_teleport':True})
    if not accepted or bool(prop(d,'bDeviceActive'))!=active:raise RuntimeError('Device setup rejected: '+a.get_actor_label())
def setup_case(c,item):
    mode=c.get('setup');setup=item['setup']
    if mode in ['open','upper','closed']:
        for a in actors.values():
            tags=[str(t).lower() for t in a.tags]
            if any('observation.color.'+s in tags for s in ['orange','red','yellow','indigo']):set_device(a,mode!='closed',setup)
            elif 'observation.color.purple' in tags:set_device(a,mode=='upper',setup)
    elif mode in ['blue_on','blue_off']:
        states={'BP_LabLever11':False,'Lever_8':False,'BP_Lever_Blue4':False,'BP_Lever_Blue3':mode=='blue_on','BP_Lever_Green3':True,'BP_Lever_Orange10':False,'BP_Lever_Orange9':True,'BP_Lever_Red6':True,'BP_Lever_Purple3':False}
        for name,active in states.items():set_device(actors[name],active,setup)
    # Keep the player out of the route, without changing geometry or AI rights.
    room=next(a for a in actors.values() if isinstance(a,unreal.PuzzleContextVolume) and str(prop(a,'puzzle_id'))==c.get('stage','Stage_01'))
    place(player,prop(room,'player_respawn_point').get_actor_location()+unreal.Vector(0,0,100))
    if c.get('keep_position'):return
    if 'position' in c:p=V(c['position'])
    elif 'feet' in c:p=V(c['feet'])+unreal.Vector(0,0,90)
    else:p=prop(room,'ai_respawn_point').get_actor_location()+unreal.Vector(0,0,90)
    place(ai,p)
def next_case():
    global phase,index,callback,current_device
    if callback:current_device.on_state_changed.remove_callable(callback);callback=None
    index+=1;phase=0;flush()
def finish():
    report['complete']=True;report['passed']=bool(report['checks']) and all(c['passed'] for c in report['checks']) and 'error' not in report
    flush();unreal.unregister_slate_post_tick_callback(handle);unreal.SystemLibrary.execute_console_command(world,'quit')
def tick(_):
    global world,ai,player,bridge,actors,phase,due,operation,started,next_poll,changes,callback,current_device,ctx
    if time.monotonic()<due:return
    try:
        if world is None:
            if not (out/'context.json').exists():return
            ctx=(out/'context.json').read_text(encoding='utf-8')
            world=unreal.find_object(None,'/Game/Maps/LV_Test1016.LV_Test1016')
            actors={a.get_actor_label():a for a in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)}
            ai=next(a for a in actors.values() if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent))
            player=unreal.GameplayStatics.get_player_character(world,0)
            bridge=next(a.get_component_by_class(unreal.PuzzleLabAIComponent) for a in actors.values() if a.get_component_by_class(unreal.PuzzleLabAIComponent))
        if index>=len(cases):finish();return
        c=cases[index];name=c['name'];mode=c.get('mode','execute')
        if phase==0:
            item={'name':name,'spec':c,'setup':[]};report['cases'].append(item)
            setup_case(c,item);phase=1;due=time.monotonic()+(12 if c.get('setup')=='upper' else 4);return
        item=report['cases'][-1]
        if phase==1:
            obs=observe();obj=item_for(obs,c['target']);cand=candidate(obs,obj)
            item.update(before=obj,start=v(ai.get_actor_location()),candidate=bool(cand))
            if mode in ['denied','blocked']:
                check(name+'_not_executable',obj is not None and cand is None)
                if mode=='blocked':check(name+'_route_blocked',obj and obj['state'].get('approach_route')=='blocked')
                next_case();return
            check(name+'_candidate',cand is not None)
            if not cand:next_case();return
            cmd=command(cand);guard=bridge.can_execute_game_action(cmd);check(name+'_fresh_guard',guard)
            if not guard:next_case();return
            target=actors[c['target']];current_device=target.get_component_by_class(unreal.PuzzleDeviceComponent)
            if mode=='stale':
                old=bool(prop(current_device,'bDeviceActive'));set_device(target,not old,item['setup'])
                place(ai,V(item['start']));check(name+'_rejected',not bridge.can_execute_game_action(cmd));next_case();return
            changes=[]
            def on_change(active):changes.append({'active':bool(active),'at':round(time.monotonic()-started,3)})
            callback=on_change;current_device.on_state_changed.add_callable(callback)
            item['device_before']=bool(prop(current_device,'bDeviceActive'))
            operation='approach-test-'+str(uuid.uuid4());item['operation']=operation;started=time.monotonic()
            packet={**json.loads(ctx),**json.loads(cmd),'operation_id':operation,'task_id':operation,'task_epoch':index+1,'observation_revision':obs['observation_revision'],'deadline_unix_ms':int(time.time()*1000)+15000}
            send('execute',packet);phase=2;next_poll=0;return
        if phase==2:
            elapsed=time.monotonic()-started
            if mode=='cancel' and elapsed>=0.5:
                cancel();item['cancelled_at']=round(elapsed,3);phase=3;due=time.monotonic()+1;return
            if time.monotonic()<next_poll:return
            next_poll=time.monotonic()+0.25;obs=observe()
            terminal_path=out/('terminal-'+operation+'.json')
            if not terminal_path.exists() and elapsed<25:return
            terminal=json.loads(terminal_path.read_text(encoding='utf-8')) if terminal_path.exists() else None
            item.update(end=v(ai.get_actor_location()),elapsed_seconds=round(elapsed,3),device_changes=changes,after=item_for(obs,c['target']),idle=obs.get('execution_idle'),terminal=terminal)
            check(name+'_one_interaction',len(changes)==1 and bool(prop(current_device,'bDeviceActive'))!=item['device_before'] and current_device.get_last_interactor()==ai)
            check(name+'_finished',obs.get('execution_idle') and terminal and terminal['status']=='completed')
            if name=='already_near':check(name+'_no_move',sum((a-b)**2 for a,b in zip(item['start'],item['end']))<1)
            if not obs.get('execution_idle'):cancel()
            next_case();return
        if phase==3:
            obs=observe();item.update(end=v(ai.get_actor_location()),device_changes=changes,idle=obs.get('execution_idle'))
            check(name+'_no_interaction',not changes and bool(prop(current_device,'bDeviceActive'))==item['device_before'])
            terminal_path=out/('terminal-'+operation+'.json')
            terminal=json.loads(terminal_path.read_text(encoding='utf-8')) if terminal_path.exists() else None
            item['terminal']=terminal
            check(name+'_stopped',obs.get('execution_idle') and ai.get_velocity().length()<1 and terminal and terminal['status']=='cancelled')
            next_case()
    except Exception:
        report['error']=traceback.format_exc();finish()
handle=unreal.register_slate_post_tick_callback(tick)
