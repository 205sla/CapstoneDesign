"""Saved-map Stage 6 exit regression: native executor, floor traces and real walking.

node LiveDemo/scripts/test-interaction-approach.mjs <fresh-output> LiveDemo/scripts/test-stage6-exit.py
CAPSTONE_EXIT_EXPECT_FIXED=0 runs only the original failure reproduction.
No geometry edits, asset saves, speech or model calls.
"""
import json, os, time, traceback, uuid, math
from pathlib import Path
import unreal

out=Path(os.environ['CAPSTONE_APPROACH_TEST_DIR'])
fixed=os.environ.get('CAPSTONE_EXIT_EXPECT_FIXED','1')!='0'
report={'scope':'Saved map, native commands and physical walking; no voice/model playthrough','expected_fixed':fixed,'geometry_changes':False,'asset_saves':False,'checks':[],'cases':[]}
cases=[
    {'name':'recorded_rendezvous','ai':[-363.288,-249.217,123.363],'player':[450.765,-1111.803,175.476]},
    {'name':'unused_door_passage','ai':[50,-70,125],'player':[700,-1000,135],'target':'BP_PuzzleDoubleDoor7','direction':-1,'goal_y':-700},
    {'name':'unused_reverse','ai':[50,-1110,125],'player':[50,-70,135]},
    {'name':'unused_left','ai':[-170,-100,125],'player':[-170,-1100,135]},
    {'name':'unused_right','ai':[170,-100,125],'player':[170,-1100,135]},
    {'name':'side_seam','ai':[-700,-1000,125],'player':[700,-1000,135]},
    {'name':'player_forward','ai':[700,-1000,125],'player':[50,-70,135],'mode':'player','direction':-1,'goal_y':-1100},
    {'name':'player_reverse','ai':[700,-1000,125],'player':[50,-1100,135],'mode':'player','direction':1,'goal_y':-70},
    {'name':'closed_exit','ai':[50,-70,125],'player':[700,-1000,135],'mode':'denied'},
    {'name':'closed_player','ai':[700,-1000,125],'player':[50,-70,135],'mode':'player_blocked','direction':-1,'goal_y':-1100},
    {'name':'right_threshold_preserved','ai':[800,1600,125],'player':[800,800,135]},
]
if not fixed:cases=cases[:1]
world=ai=player=bridge=None;actors={};ctx=None;index=0;phase=0;due=time.monotonic()+8;started=0;operation=None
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
def candidate(obs,obj):return next((c for c in obs.get('available_actions',[]) if obj and c['target_id']==obj['id'] and c['action']=='move_to'),None)
def send(kind,cmd):
    p=out/(kind+'-'+cmd['operation_id']+'.json');tmp=p.with_suffix('.tmp')
    tmp.write_text(json.dumps({'type':'game.action.'+kind,'command':cmd}),encoding='utf-8');tmp.replace(p)
def set_device(name,active,setup):
    a=actors[name];d=a.get_component_by_class(unreal.PuzzleDeviceComponent)
    if bool(prop(d,'bDeviceActive'))==active:return
    pawn=ai if 'observation.use.ai' in [str(t).lower() for t in a.tags] else player
    place(pawn,v(a.get_actor_location()+unreal.Vector(110,0,30)));accepted=d.interact(pawn)
    setup.append({'name':name,'active':active,'accepted':accepted,'setup_teleport':True})
    if not accepted or bool(prop(d,'bDeviceActive'))!=active:raise RuntimeError('Setup failed: '+name)
def route(start,end):
    a,b=[unreal.NavigationSystemV1.project_point_to_navigation(world,V(p),None,None,unreal.Vector(40,40,200)) for p in [start,end]]
    if a is None or b is None:return {'valid':False,'partial':None,'points':[]}
    p=unreal.NavigationSystemV1.find_path_to_location_synchronously(world,a,b,ai)
    return {'valid':p.is_valid(),'partial':p.is_partial(),'points':[v(x) for x in p.path_points]}
def floor_samples():
    samples=[]
    for x in [-800,-180,40,50,180,800]:
        for y in [-600,-580,-570,-560,-550,-540,-500]:
            h=unreal.SystemLibrary.line_trace_single(world,V([x,y,50]),V([x,y,-600]),unreal.TraceTypeQuery.TRACE_TYPE_QUERY1,False,[ai,player],unreal.DrawDebugTrace.NONE,True)
            q=h.to_tuple() if h else None
            samples.append({'x':x,'y':y,'hit':{'point':v(q[5]),'actor':q[9].get_actor_label() if q[9] else None} if q and q[0] else None})
    return samples
def advance():
    global index,phase
    index+=1;phase=0;flush()
def finish():
    report['complete']=True;report['passed']=bool(report['checks']) and all(c['passed'] for c in report['checks']) and 'error' not in report
    flush();unreal.unregister_slate_post_tick_callback(handle);unreal.SystemLibrary.execute_console_command(world,'quit')
def tick(_):
    global world,ai,player,bridge,actors,ctx,index,phase,due,started,operation
    if phase==4 and index<len(cases):player.add_movement_input(unreal.Vector(0,cases[index]['direction'],0),1.0,True)
    if time.monotonic()<due:return
    try:
        if world is None:
            if not (out/'context.json').exists():return
            ctx=json.loads((out/'context.json').read_text());world=unreal.find_object(None,'/Game/Maps/LV_Test1016.LV_Test1016')
            actors={a.get_actor_label():a for a in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)}
            ai=next(a for a in actors.values() if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent));player=unreal.GameplayStatics.get_player_character(world,0)
            bridge=next(a.get_component_by_class(unreal.PuzzleLabAIComponent) for a in actors.values() if a.get_component_by_class(unreal.PuzzleLabAIComponent))
            report['floors']=[]
            for name in ['SM_platform_91','SM_platform_92']:
                a=actors[name];m=a.get_component_by_class(unreal.StaticMeshComponent);o,e=a.get_actor_bounds(False)
                report['floors'].append({'name':name,'location':v(a.get_actor_location()),'scale':v(a.get_actor_scale3d()),'bounds_origin':v(o),'bounds_extent':v(e),'collision':str(m.get_collision_enabled()),'mobility':str(prop(m,'mobility'))})
                check(name+'_saved_transform',abs(a.get_actor_location().y-(-1061.628558 if fixed else -1081.628558))<0.001 and abs(a.get_actor_scale3d().x-(1.04 if fixed else 1))<0.000001)
                check(name+'_collision',m.get_collision_enabled()==unreal.CollisionEnabled.QUERY_AND_PHYSICS and prop(m,'mobility')==unreal.ComponentMobility.STATIC)
            a=actors['SM_pillar_189'];check('right_threshold_preserved',v(a.get_actor_location())==[800,1190,-80] and a.get_component_by_class(unreal.StaticMeshComponent).get_collision_enabled()==unreal.CollisionEnabled.QUERY_AND_PHYSICS)
        if index>=len(cases):finish();return
        c=cases[index];name=c['name'];mode=c.get('mode','execute');target=c.get('target','player');closed=mode in ['denied','player_blocked']
        if phase==0:
            item={'name':name,'spec':c,'setup':[]};report['cases'].append(item)
            for label,active in {'BP_Lever_Green3':True,'BP_Lever_Blue3':True,'BP_Lever_Orange9':True,'BP_Lever_Red6':True,'BP_Lever_Blue4':True,'BP_LabLever11':True,'BP_Lever_Orange10':True,'Lever_8':False}.items():set_device(label,active,item['setup'])
            place(ai,c['ai']);place(player,c['player']);phase=1;due=time.monotonic()+3;return
        item=report['cases'][-1]
        if phase==1:
            item['closed_observation']=object_for(observe(),'BP_PuzzleDoubleDoor7')
            if not closed:set_device('Lever_8',True,item['setup']);place(ai,c['ai']);place(player,c['player'])
            phase=2;due=time.monotonic()+3;return
        if phase==2:
            item['start']=v(ai.get_actor_location());item['player_start']=v(player.get_actor_location());item['door_open']=bool(prop(actors['BP_PuzzleDoubleDoor7'],'bDoorOpen'))
            check(name+'_door_state',item['door_open']!=closed)
            if index==0:
                report['floor_samples']=floor_samples();hits=[s for s in report['floor_samples'] if s['hit'] and s['hit']['actor'] in ['SM_platform_88','SM_platform_89','SM_platform_91','SM_platform_92']]
                check('floor_seam_filled' if fixed else 'original_gap_reproduced',len(hits)==42 if fixed else any(s['hit'] is None for s in report['floor_samples'] if -581<s['y']<-541),supported_samples=len(hits),total=42)
                item['route']=route([50,-70,40],[50,-1110,40]);check('exit_path_complete' if fixed else 'original_partial_path',item['route']['valid'] and item['route']['partial']!=fixed)
            obs=observe();item['door']=object_for(obs,'BP_PuzzleDoubleDoor7')
            if mode=='denied':
                check(name+'_no_candidate',item['door'] is not None and candidate(obs,item['door']) is None)
                item['route']=route([50,-70,40],[50,-1110,40]);check(name+'_path_blocked',not item['route']['valid'] or item['route']['partial']);advance();return
            if mode in ['player','player_blocked']:started=time.monotonic();phase=4;return
            obj=object_for(obs,target);cand=candidate(obs,obj);item['target']=obj
            if not fixed:check('original_rendezvous_denied',obj is not None and cand is None);advance();return
            check(name+'_candidate',cand is not None)
            if not cand:advance();return
            operation='exit-'+str(uuid.uuid4());item['operation']=operation;started=time.monotonic()
            send('execute',{**ctx,'candidate_id':cand['candidate_id'],'guard_token':cand['guard_token'],'action':{k:cand[k] for k in ['action','target_id','arguments']},'operation_id':operation,'task_id':operation,'task_epoch':index+1,'observation_revision':obs['observation_revision'],'deadline_unix_ms':int(time.time()*1000)+20000})
            phase=3;due=time.monotonic()+0.2;return
        if phase==3:
            terminal_path=out/('terminal-'+operation+'.json');elapsed=time.monotonic()-started
            if not terminal_path.exists() and elapsed<18:due=time.monotonic()+0.2;return
            terminal=json.loads(terminal_path.read_text()) if terminal_path.exists() else None;p=ai.get_actor_location()
            item.update(end=v(p),elapsed_seconds=round(elapsed,3),terminal=terminal)
            check(name+'_completed',terminal and terminal['status']=='completed')
            reached=(p.y-c['goal_y'])*c['direction']>=0 if 'goal_y' in c else math.hypot(p.x-c['player'][0],p.y-c['player'][1])<180
            check(name+'_physical_arrival',reached and p.z>90)
            if not terminal:send('cancel',{**ctx,'operation_id':operation})
            advance();return
        if phase==4:
            p=player.get_actor_location();arrived=(p.y-c['goal_y'])*c['direction']>=0;elapsed=time.monotonic()-started
            if not arrived and elapsed<(3 if mode=='player_blocked' else 7):due=time.monotonic()+0.1;return
            stop(player);item.update(player_end=v(p),elapsed_seconds=round(elapsed,3))
            check(name+'_blocked' if mode=='player_blocked' else name+'_crossed',(p.y>-590 and not arrived if mode=='player_blocked' else arrived) and abs(p.x-50)<50 and p.z>90)
            advance()
    except Exception:report['error']=traceback.format_exc();finish()
handle=unreal.register_slate_post_tick_callback(tick)
