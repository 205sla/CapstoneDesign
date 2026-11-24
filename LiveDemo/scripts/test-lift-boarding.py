"""Native lift boarding/travel regression on the saved Test1016 map.

node LiveDemo/scripts/test-interaction-approach.mjs <fresh-output> LiveDemo/scripts/test-lift-boarding.py
Optional CAPSTONE_LIFT_CASES is a comma-separated subset of the declared cases.
Fixture positions and lever inputs are setup, not autonomous puzzle solving.
"""
import unreal,json,os,time,traceback,uuid,math
from pathlib import Path
out=Path(os.environ['CAPSTONE_APPROACH_TEST_DIR'])
report={'scope':'Native saved-map boarding/travel, no model or voice; fixture-operated levers','checks':[],'cases':[],'setup':[]}
cases=[
 {'name':'recorded_board','ai':[49.878,-1108.269,125.101]},
 {'name':'north_board','ai':[570,-725,125]},
 {'name':'west_diagonal','ai':[0,-1000,125]},
 {'name':'already_aboard','ai':'aboard'},
 {'name':'other_lift_unknown_upper','lift':'BP_PurpleLift4','ai':'left','unknown_stop':True},
 {'name':'upper_board','dock':'upper','ai':[570,-1503.41,742.62]},
 {'name':'cancel_board','ai':[49.878,-1108.269,125.101],'mode':'cancel'},
 {'name':'depart_during_board','ai':[49.878,-1108.269,125.101],'mode':'depart'},
 {'name':'moving_denied','ai':[49.878,-1108.269,125.101],'mode':'moving'},
 {'name':'far_denied','ai':[-700,-1100,125],'mode':'denied','reason':'lift_dock_too_far'},
 {'name':'lower_floor_denied','ai':[570,-1630,-340],'mode':'denied','reason':'lift_boarding_unsupported'},
 {'name':'power_denied','ai':[49.878,-1108.269,125.101],'mode':'power'},
 {'name':'solo_up','ai':[49.878,-1108.269,125.101],'mode':'ride','destination':'upper','party':'solo'},
 {'name':'together_up','ai':'aboard','mode':'ride','destination':'upper','party':'together'},
 {'name':'solo_down','dock':'upper','ai':[570,-1503.41,742.62],'mode':'ride','destination':'lower','party':'solo'},
]
if os.environ.get('CAPSTONE_LIFT_CASES'):cases=[c for c in cases if c['name'] in os.environ['CAPSTONE_LIFT_CASES'].split(',')]
world=ai=player=bridge=None;actors={};ctx=None;index=0;phase=-3;due=time.monotonic()+8;started=0;op=None;lift=mesh=None;sent_change=False;power=None
def V(p):return unreal.Vector(*p)
def v(p):return [round(p.x,3),round(p.y,3),round(p.z,3)]
def prop(o,n):return o.get_editor_property(n)
def check(name,ok,**data):report['checks'].append({'name':name,'passed':bool(ok),**data})
def flush():(out/'engine.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
def stop(p):
 p.character_movement.stop_movement_immediately()
 if isinstance(p.get_controller(),unreal.AIController):p.get_controller().stop_movement()
def place(p,loc):stop(p);p.set_actor_location(V(loc),False,True)
def observe():return json.loads(bridge.build_game_observation(json.dumps(ctx)))
def target(obs):return next((o for o in obs['known_objects'] if o['label']==lift.get_actor_label() and o['visibility']=='visible'),None)
def base():
 # Independent near-feet collision check; ai_boarded in the native result
 # separately requires Character's actual movement base to be this mesh.
 if prop(ai.character_movement,'movement_mode')!=unreal.MovementMode.MOVE_WALKING:return None
 feet=ai.get_actor_location()-V([0,0,ai.capsule_component.get_scaled_capsule_half_height()])
 h=unreal.SystemLibrary.line_trace_single_by_profile(world,feet+V([0,0,5]),feet-V([0,0,10]),'Pawn',False,[ai,player],unreal.DrawDebugTrace.NONE,True)
 return h.to_tuple()[10] if h and h.to_tuple()[0] else None
def device_state(a):return bool(prop(a.get_component_by_class(unreal.PuzzleDeviceComponent),'bDeviceActive'))
def set_device(a,active,setup):
 d=a.get_component_by_class(unreal.PuzzleDeviceComponent)
 if device_state(a)==active:return
 pawn=ai if 'observation.use.ai' in [str(t).lower() for t in a.tags] else player
 place(pawn,v(a.get_actor_location()+V([110,0,30])));accepted=d.interact(pawn)
 setup.append({'lever':a.get_actor_label(),'active':active,'accepted':accepted,'fixture_setup':True})
 if not accepted or device_state(a)!=active:raise RuntimeError('Device setup failed')
def dock(upper,setup):set_device(prop(lift,'ControlLever'),upper,setup)
def send(kind,cmd):
 p=out/(kind+'-'+cmd['operation_id']+'.json');tmp=p.with_suffix('.tmp');tmp.write_text(json.dumps({'type':'game.action.'+kind,'command':cmd}),encoding='utf-8');tmp.replace(p)
def floor_at(x,y,z):
 h=unreal.SystemLibrary.line_trace_single_by_profile(world,V([x,y,z]),V([x,y,z-1600]),'Pawn',False,[ai,player],unreal.DrawDebugTrace.NONE,True)
 if not h or not h.to_tuple()[0]:raise RuntimeError('No fixture floor')
 return h.to_tuple()[5]
def place_case(c):
 o,e,_=unreal.SystemLibrary.get_component_bounds(mesh)
 if c['ai']=='aboard':p=o+V([-100,0,e.z+90])
 elif c['ai']=='left':p=floor_at(o.x-e.x-150,o.y,o.z+e.z+150)+V([0,0,92])
 else:p=V(c['ai'])
 place(ai,v(p))
 if c.get('party')=='together':place(player,v(o+V([100,0,e.z+98])))
 else:place(player,[-700,-1100,135])
def finish():
 report['complete']=True;report['passed']=bool(report['checks']) and all(x['passed'] for x in report['checks']) and 'error' not in report
 flush();unreal.unregister_slate_post_tick_callback(handle);unreal.SystemLibrary.execute_console_command(world,'quit')
def advance():
 global index,phase,power
 if power is not None:lift.set_editor_property('PowerSource',power[0]);lift.refresh_mechanism();power=None
 stop(ai);index+=1;phase=0;flush()
def tick(_):
 global world,ai,player,bridge,actors,ctx,index,phase,due,started,op,lift,mesh,sent_change,power
 if time.monotonic()<due:return
 try:
  if world is None:
   if not (out/'context.json').exists():return
   ctx=json.loads((out/'context.json').read_text());world=unreal.find_object(None,'/Game/Maps/LV_Test1016.LV_Test1016')
   actors={a.get_actor_label():a for a in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)}
   ai=next(a for a in actors.values() if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent));player=unreal.GameplayStatics.get_player_character(world,0)
   bridge=next(a.get_component_by_class(unreal.PuzzleLabAIComponent) for a in actors.values() if a.get_component_by_class(unreal.PuzzleLabAIComponent))
   for name in ['BP_Lever_Green3','BP_Lever_Blue3','BP_Lever_Orange9','BP_Lever_Red6','BP_Lever_Blue4','BP_LabLever11','BP_Lever_Orange10','Lever_8']:set_device(actors[name],True,report['setup'])
   lift=actors['BP_PurpleLift3'];mesh=prop(lift,'MechanismMesh');dock(False,report['setup']);place(ai,[49.878,-1108.269,125.101]);phase=-2;due=time.monotonic()+3;return
  if phase==-2:observe();dock(True,report['setup']);place(player,[-700,-1100,135]);phase=-1;due=time.monotonic()+4;return
  if phase==-1:observe();dock(False,report['setup']);place(player,[-700,-1100,135]);phase=0;due=time.monotonic()+4;return
  if index>=len(cases):finish();return
  c=cases[index];name=c['name'];mode=c.get('mode','board');action='ride_lift' if mode=='ride' else 'move_to'
  if phase==0:
   lift=actors[c.get('lift','BP_PurpleLift3')];mesh=prop(lift,'MechanismMesh');item={'name':name,'spec':c,'setup':[]};report['cases'].append(item)
   dock(c.get('dock')=='upper',item['setup']);place_case(c);phase=1;due=time.monotonic()+4;return
  item=report['cases'][-1]
  if phase==1:
   # The setup character can settle while the cabin moves; place after it docks.
   place_case(c);phase=2;due=time.monotonic()+0.8;return
  if phase==2:
   if mode=='moving':dock(True,item['setup']);place(player,[-700,-1100,135]);phase=5;due=time.monotonic()+0.25;return
   if mode=='power':
    power=[prop(lift,'PowerSource')];source=actors['BP_IndigoPower']
    set_device(prop(source,'ControlLever'),False,item['setup']);source.refresh_mechanism()
    lift.set_editor_property('PowerSource',source);lift.refresh_mechanism();place_case(c)
    check(name+'_actual_power_off',prop(lift,'bConfigurationValid') and not prop(lift,'bPowered'))
   obs=observe();obj=target(obs);item.update(start=v(ai.get_actor_location()),before=obj,deck_start=v(mesh.get_world_location()),lever_before=device_state(prop(lift,'ControlLever')))
   available=[a for a in obs['available_actions'] if obj and a['target_id']==obj['id']];item['available']=available
   if mode in ['denied','power']:
    check(name+'_no_board',obj is not None and not any(a['action']=='move_to' for a in available))
    if c.get('reason'):check(name+'_reason',obj and obj['state'].get('route_reason')==c['reason'])
    advance();return
   if c.get('unknown_stop'):check(name+'_no_unseen_trip',not any(a['action']=='ride_lift' for a in available))
   cand=next((a for a in available if a['action']==action and (mode!='ride' or a['arguments']=={'destination':c['destination'],'party':c['party']})),None)
   check(name+'_candidate',cand is not None)
   if not cand:advance();return
   op='boarding-'+str(uuid.uuid4());item['operation']=op;started=time.monotonic();sent_change=False;item['contact_samples']=[]
   send('execute',{**ctx,'candidate_id':cand['candidate_id'],'guard_token':cand['guard_token'],'action':{k:cand[k] for k in ['action','target_id','arguments']},'operation_id':op,'task_id':op,'task_epoch':index+1,'observation_revision':obs['observation_revision'],'deadline_unix_ms':int(time.time()*1000)+30000})
   phase=3;due=time.monotonic()+0.1;return
  if phase==3:
   elapsed=time.monotonic()-started;aboard=base()==mesh
   item['contact_samples'].append({'seconds':round(elapsed,3),'ai':v(ai.get_actor_location()),'deck':v(mesh.get_world_location()),'aboard':aboard})
   if not sent_change:
    if mode=='cancel' and elapsed>.15:send('cancel',{**ctx,'operation_id':op});sent_change=True
    if mode=='depart' and elapsed>.15:dock(True,item['setup']);place(player,[-700,-1100,135]);sent_change=True
    if mode=='ride' and aboard:
     # Wait until the executor confirms central boarding (and human contact for together).
     events=[json.loads(l) for l in (out/'execution-events.jsonl').read_text().splitlines()] if (out/'execution-events.jsonl').exists() else []
     ready=any(e.get('operation_id')==op and e.get('phase')=='riding_lift' and e.get('result',{}).get('ai_boarded') for e in events)
     if ready:
      dev=prop(lift,'ControlLever').get_component_by_class(unreal.PuzzleDeviceComponent);accepted=dev.interact(player)
      item['setup'].append({'fixture_operated_trip_lever':True,'accepted':accepted});sent_change=True
   f=out/('terminal-'+op+'.json')
   if not f.exists() and elapsed<25:due=time.monotonic()+.15;return
   terminal=json.loads(f.read_text()) if f.exists() else None;item.update(terminal=terminal,end=v(ai.get_actor_location()),elapsed_seconds=round(elapsed,3),aboard=aboard,deck_end=v(mesh.get_world_location()))
   expected='cancelled' if mode=='cancel' else 'failed' if mode=='depart' else 'completed'
   check(name+'_terminal',terminal and terminal['status']==expected)
   if mode=='ride':check(name+'_trip_contact',terminal and terminal.get('result',{}).get('ai_boarded') and terminal.get('result',{}).get('ai_disembarked') and (c['party']!='together' or terminal['result'].get('pair_at_stop')))
   elif mode in ['cancel','depart']:check(name+'_stopped',ai.get_velocity().length()<1)
   else:
    check(name+'_actual_contact',aboard and terminal and terminal['result'].get('ai_boarded') and not terminal['result'].get('ai_disembarked'))
    check(name+'_no_trip',device_state(prop(lift,'ControlLever'))==item['lever_before'] and abs(mesh.get_world_location().z-item['deck_start'][2])<2)
   if not terminal:send('cancel',{**ctx,'operation_id':op})
   advance();return
  if phase==5:
   obs=observe();obj=target(obs);item['before']=obj
   check(name+'_no_board',obj is not None and not any(a['target_id']==obj['id'] and a['action']=='move_to' for a in obs['available_actions']))
   check(name+'_reason',obj and obj['state'].get('route_reason')=='lift_not_docked');advance()
 except Exception:report['error']=traceback.format_exc();finish()
handle=unreal.register_slate_post_tick_callback(tick)
