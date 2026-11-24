"""Native saved-map stair regression; fixture placement/lever input, no model or voice.

node LiveDemo/scripts/test-interaction-approach.mjs <fresh-output> LiveDemo/scripts/test-stage7-stairs.py
CAPSTONE_STAIR_CASES optionally selects declared cases, separated by commas.
"""
import unreal,json,time,os,traceback,uuid
from pathlib import Path
out=Path(os.environ['CAPSTONE_APPROACH_TEST_DIR'])
report={'scope':'Saved Stage 7 stair collision, real native actions and character walks; fixture setup, not autonomous puzzle solving','checks':[],'cases':[],'setup':[]}
cases=[
 {'name':'recorded_purple_interact','ai':[427.997,-995.366,767.476],'target':'BP_Lever_Purple4','action':'interact'},
 {'name':'recorded_retry','ai':[-51.313,-2303.922,815.313],'target':'BP_Lever_Purple4','action':'move_to'},
 {'name':'ai_centre_forward','ai':[120,-2050,750],'mode':'walk','direction':-1,'goal':-4850},
 {'name':'ai_right_forward','ai':[260,-2050,750],'mode':'walk','direction':-1,'goal':-4850},
 {'name':'ai_reverse','ai':[120,-4900,750],'mode':'walk','direction':1,'goal':-2050},
 {'name':'player_forward','ai':[900,-1800,750],'player':[120,-2050,750],'mode':'player','direction':-1,'goal':-4850},
 {'name':'player_reverse','ai':[900,-1800,750],'player':[120,-4900,750],'mode':'player','direction':1,'goal':-2050},
 {'name':'cancel_approach','ai':[427.997,-995.366,767.476],'target':'BP_Lever_Purple4','action':'move_to','mode':'cancel'},
 {'name':'player_lever_refused','ai':[-320,-5000,750],'target':'BP_LabLever12','mode':'denied'},
 {'name':'closed_door_refused','ai':[-320,-5000,750],'target':'BP_PuzzleDoubleDoor8','mode':'door'},
 {'name':'holdout_ai_left','ai':[-20,-2050,750],'mode':'walk','direction':-1,'goal':-4850},
 {'name':'holdout_ai_right_reverse','ai':[250,-4900,750],'mode':'walk','direction':1,'goal':-2050},
 {'name':'holdout_player_left','ai':[900,-1800,750],'player':[20,-2050,750],'mode':'player','direction':-1,'goal':-4850},
]
if os.environ.get('CAPSTONE_STAIR_CASES'):cases=[c for c in cases if c['name'] in os.environ['CAPSTONE_STAIR_CASES'].split(',')]
world=ai=player=bridge=None;actors={};phase=0;index=0;due=time.monotonic()+8;started=0;op=None;ctx=None;sent=False
def V(p):return unreal.Vector(*p)
def v(p):return [round(p.x,3),round(p.y,3),round(p.z,3)]
def prop(o,n):return o.get_editor_property(n)
def check(n,ok,**data):report['checks'].append({'name':n,'passed':bool(ok),**data})
def flush():(out/'engine.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
def stop(p):
 p.consume_movement_input_vector();p.character_movement.stop_movement_immediately()
 if isinstance(p.get_controller(),unreal.AIController):p.get_controller().stop_movement()
def place(p,loc):stop(p);p.set_actor_location(V(loc),False,True)
def obs():return json.loads(bridge.build_game_observation(json.dumps(ctx)))
def send(kind,cmd):
 p=out/(kind+'-'+cmd['operation_id']+'.json');q=p.with_suffix('.tmp');q.write_text(json.dumps({'type':'game.action.'+kind,'command':cmd}));q.replace(p)
def advance():
 global index,phase,due
 stop(ai);stop(player);index+=1;phase=1;due=time.monotonic()+.2;flush()
def finish():
 report['complete']=True;report['passed']=bool(report['checks']) and all(c['passed'] for c in report['checks']) and 'error' not in report
 flush();unreal.unregister_slate_post_tick_callback(handle);unreal.SystemLibrary.execute_console_command(world,'quit')
def tick(_):
 global world,ai,player,bridge,actors,phase,index,due,started,op,ctx,sent
 if time.monotonic()<due:return
 try:
  if phase==0:
   if not (out/'context.json').exists():return
   ctx=json.loads((out/'context.json').read_text());world=unreal.find_object(None,'/Game/Maps/LV_Test1016.LV_Test1016')
   actors={a.get_actor_label():a for a in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)}
   ai=next(a for a in actors.values() if a.get_component_by_class(unreal.PuzzleAgentMemoryComponent));player=unreal.GameplayStatics.get_player_character(world,0)
   bridge=next(a.get_component_by_class(unreal.PuzzleLabAIComponent) for a in actors.values() if a.get_component_by_class(unreal.PuzzleLabAIComponent))
   stair=actors['SM_stairs_002'];m=stair.static_mesh_component;report['stair']={'asset':m.static_mesh.get_path_name(),'location':v(stair.get_actor_location()),'scale':v(stair.get_actor_scale3d()),'collision':str(m.get_collision_enabled()),'mobility':str(prop(m,'mobility'))}
   check('dedicated_collision_loaded',m.static_mesh.get_path_name()=='/Game/Maps/Collision/SM_Stage07Stairs_Walkable.SM_Stage07Stairs_Walkable')
   h=unreal.SystemLibrary.capsule_trace_single_by_profile(world,V([120,-2200,0]),V([120,-4750,0]),34,88,'Pawn',False,[a for a in actors.values() if a!=stair],unreal.DrawDebugTrace.NONE,True)
   check('under_stair_clearance',h is None or not h.to_tuple()[0])
   lever=actors['BP_Lever_Purple3'];dev=lever.get_component_by_class(unreal.PuzzleDeviceComponent)
   if not prop(dev,'bDeviceActive'):
    place(player,v(lever.get_actor_location()+V([110,0,30])));accepted=dev.interact(player);report['setup'].append({'fixture_raise_lift':accepted})
   place(player,[900,-1800,750]);phase=1;due=time.monotonic()+5;return
  if index>=len(cases):finish();return
  c=cases[index];name=c['name'];mode=c.get('mode','native')
  if phase==1:
   place(ai,c['ai']);place(player,c.get('player',[900,-1800,750]));report['cases'].append({'name':name,'spec':c});phase=2;due=time.monotonic()+1;return
  item=report['cases'][-1]
  if phase==2:
   item['start']=v(ai.get_actor_location());item['player_start']=v(player.get_actor_location())
   if mode in ['walk','player']:
    item['samples']=[];started=time.monotonic();phase=4;return
   o=obs();target=next((a for a in o['known_objects'] if a['label']==c['target']),None);item['target']=target
   available=[a for a in o['available_actions'] if target and a['target_id']==target['id']]
   if mode in ['denied','door']:
    forbidden='interact' if mode=='denied' else 'move_to';check(name,target is not None and not any(a['action']==forbidden for a in available));advance();return
   cand=next((a for a in available if a['action']==c['action']),None);check(name+'_candidate',cand is not None)
   if not cand:advance();return
   op='stairs-'+str(uuid.uuid4());item['operation']=op;started=time.monotonic();sent=False
   send('execute',{**ctx,'candidate_id':cand['candidate_id'],'guard_token':cand['guard_token'],'action':{k:cand[k] for k in ['action','target_id','arguments']},'operation_id':op,'task_id':op,'task_epoch':index+1,'observation_revision':o['observation_revision'],'deadline_unix_ms':int(time.time()*1000)+45000})
   phase=3;due=time.monotonic()+.1;return
  if phase==3:
   elapsed=time.monotonic()-started
   if mode=='cancel' and elapsed>.5 and not sent:send('cancel',{**ctx,'operation_id':op});sent=True
   p=out/('terminal-'+op+'.json')
   if not p.exists() and elapsed<35:due=time.monotonic()+.1;return
   terminal=json.loads(p.read_text()) if p.exists() else None;item.update(terminal=terminal,end=v(ai.get_actor_location()),elapsed_seconds=round(elapsed,3))
   check(name+'_terminal',terminal and terminal['status']==('cancelled' if mode=='cancel' else 'completed'))
   if mode=='cancel':check(name+'_stopped',ai.get_velocity().length()<1)
   else:check(name+'_arrival',terminal and terminal['result'].get('arrived') and (c['action']!='interact' or terminal['result'].get('interaction_applied')))
   if not terminal:send('cancel',{**ctx,'operation_id':op})
   advance();return
  if phase==4:
   pawn=player if mode=='player' else ai;pawn.add_movement_input(V([0,c['direction'],0]),1,True);elapsed=time.monotonic()-started
   if not item['samples'] or elapsed-item['samples'][-1]['seconds']>.25:item['samples'].append({'seconds':round(elapsed,3),'position':v(pawn.get_actor_location())})
   y=pawn.get_actor_location().y;arrived=y<=c['goal'] if c['direction']<0 else y>=c['goal']
   if not arrived and elapsed<12:return
   stop(pawn);item.update(end=v(pawn.get_actor_location()),elapsed_seconds=round(elapsed,3))
   check(name+'_crossed',arrived);check(name+'_no_fall',all(s['position'][2]>650 for s in item['samples']));advance()
 except Exception:report['error']=traceback.format_exc();finish()
handle=unreal.register_slate_post_tick_callback(tick)
