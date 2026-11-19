"""Apply public A-G labels only to the observation copy, in an owned editor.

Requires CAPSTONE_LABEL_EXPECTED_SHA256 for the existing target file. No source
map/BP save. Existing actor paths, tags, transforms and serialized wiring stay.
"""
import hashlib,json,math,os,re,traceback
from pathlib import Path
import unreal

MAP='/Game/Maps/LV_Test1016_Observation'
ROOT=Path(unreal.Paths.project_dir())
OUT=Path(os.environ.get('CAPSTONE_LABEL_OUTPUT',str(ROOT/'Saved/Test1016LeverLabels20261106')))
OUT.mkdir(parents=True,exist_ok=True)
LETTERS={'BP_LabLever_C_1':'A','BP_LabLever_C_3':'B','BP_LabLever_C_5':'C',
         'BP_LabLever_C_2':'D','BP_LabLever_C_0':'E','BP_LabLever_C_4':'F','BP_LabLever_C_6':'G'}
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def xyz(v):return [v.x,v.y,v.z]
def snap(a):
 r=a.get_actor_rotation()
 return dict(path=a.get_path_name(),name=a.get_name(),label=a.get_actor_label(),kind=a.get_class().get_name(),
  location=xyz(a.get_actor_location()),rotation=[r.pitch,r.yaw,r.roll],scale=xyz(a.get_actor_scale3d()),tags=[str(t) for t in a.tags])
def export(world,name):
 task=unreal.AssetExportTask();task.object=world;task.filename=str(OUT/name);task.exporter=unreal.LevelExporterT3D()
 task.automated=True;task.prompt=False;task.replace_identical=True
 if not unreal.Exporter.run_asset_export_task(task):raise RuntimeError('level_export_failed')
 return (OUT/name).read_text(encoding='utf-8-sig')
def blocks(text):
 return {m.group(1):m.group(0) for m in re.finditer(r'(?ms)^\s*Begin Actor [^\n]*?\bName=(\S+)[^\n]*\n.*?^\s*End Actor\s*$',text)}

report={'map':MAP,'mapping':LETTERS,'ok':False}
try:
 target=ROOT/'Content/Maps/LV_Test1016_Observation.umap'
 expected=os.environ.get('CAPSTONE_LABEL_EXPECTED_SHA256')
 if not expected or sha(target)!=expected:raise RuntimeError('target_hash_required_or_mismatched')
 report['before_sha256']=expected
 source=ROOT/'Content/Maps/LV_Test1016.umap';source_hash=sha(source)
 bp=ROOT/'Content/Kyungmin/BP/BP_LabLever.uasset';bp_hash=sha(bp)
 levels=unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
 actors_api=unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
 if not levels.load_level(MAP):raise RuntimeError('map_load_failed')
 world=unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
 # GetActorLabel lazily initializes editor helper labels. Initialize those before
 # taking the serialized baseline, so the measurement itself is not a mutation.
 for actor in unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor):actor.get_actor_label()
 actors=list(actors_api.get_all_level_actors());by_name={a.get_name():a for a in actors}
 levers=[a for a in actors if a.get_class().get_name()=='BP_LabLever_C']
 if {a.get_name() for a in levers}!=set(LETTERS):raise RuntimeError('unexpected_lever_instances')
 before={a.get_name():snap(a) for a in actors}
 before_text=export(world,'before.t3d');before_blocks=blocks(before_text)
 # T3D includes child actors but intentionally omits generated navigation data.
 missing=set(before)-set(before_blocks)
 if any(not isinstance(by_name[n],unreal.NavigationData) for n in missing):raise RuntimeError('incomplete_level_export')
 report['export_omitted_navigation']=sorted(missing)
 report['before']=before;report['labels']=[]
 for name,letter in LETTERS.items():
  lever=by_name[name];tags=[str(t).lower() for t in lever.tags]
  roles=[role for role in ['ai','player'] if 'observation.use.'+role in tags]
  if len(roles)!=1:raise RuntimeError('ambiguous_role:'+name)
  role=roles[0].upper();old_path=lever.get_path_name();lever.set_actor_label(letter)
  if lever.get_path_name()!=old_path:raise RuntimeError('actor_identity_changed:'+name)
  marker='PublicLeverLabel.'+letter
  found=[a for a in actors if marker in [str(t) for t in a.tags]]
  if len(found)>1:raise RuntimeError('duplicate_sign:'+letter)
  p=lever.get_actor_location();yaw=lever.get_actor_rotation().yaw;r=math.radians(yaw)
  position=unreal.Vector(p.x-math.sin(r)*35,p.y+math.cos(r)*35,p.z+150)
  # Unreal Python's positional constructor is roll, pitch, yaw. Name axes so
  # levers facing another direction do not lay the text flat or upside down.
  rotation=unreal.Rotator(pitch=0,yaw=yaw+90,roll=0)
  sign=found[0] if found else actors_api.spawn_actor_from_class(unreal.TextRenderActor,position,rotation)
  if not isinstance(sign,unreal.TextRenderActor):raise RuntimeError('unexpected_sign_type')
  sign.set_actor_label('Lever '+letter+' label');sign.tags=[unreal.Name(marker)]
  sign.set_folder_path('PublicLeverLabels');sign.set_actor_location(position,False,True);sign.set_actor_rotation(rotation,True)
  text=sign.get_component_by_class(unreal.TextRenderComponent)
  text.set_mobility(unreal.ComponentMobility.MOVABLE)
  text.set_text(letter+'\n'+role);text.set_world_size(32);text.set_horizontal_alignment(unreal.HorizTextAligment.EHTA_CENTER)
  text.set_text_render_color(unreal.Color(95,170,255,255));text.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
  text.set_editor_property('cast_shadow',False)
  if not sign.attach_to_actor(lever,'',unreal.AttachmentRule.KEEP_WORLD,unreal.AttachmentRule.KEEP_WORLD,unreal.AttachmentRule.KEEP_WORLD,False):
   raise RuntimeError('sign_attach_failed:'+letter)
  facing=sign.get_actor_forward_vector()
  if sign.get_actor_up_vector().z<0.999 or facing.x*(-math.sin(r))+facing.y*math.cos(r)<0.999:
   raise RuntimeError('sign_orientation_invalid:'+letter)
  report['labels'].append(dict(letter=letter,role=role,actor=name,old_label=before[name]['label'],position=xyz(p),sign=snap(sign)))
 after_actors=list(actors_api.get_all_level_actors());after={a.get_name():snap(a) for a in after_actors}
 for name,old in before.items():
  if name in LETTERS:old={**old,'label':LETTERS[name]}
  if after[name]!=old:raise RuntimeError('unexpected_existing_actor_change:'+name)
 after_blocks=blocks(export(world,'after.t3d'))
 for name,old in before_blocks.items():
  new=after_blocks[name]
  if name in LETTERS:
   old=re.sub(r'^\s*ActorLabel=.*$', '',old,flags=re.M)
   new=re.sub(r'^\s*ActorLabel=.*$', '',new,flags=re.M)
  if old!=new:raise RuntimeError('unexpected_serialized_change:'+name)
 report['serialized_existing_actors_unchanged_except_labels']=True
 report['after']=after
 if not levels.save_current_level():raise RuntimeError('save_failed')
 if sha(source)!=source_hash or sha(bp)!=bp_hash:raise RuntimeError('source_map_or_blueprint_changed')
 report.update(ok=True,after_sha256=sha(target),source_sha256=source_hash,blueprint_sha256=bp_hash)
except Exception:report['error']=traceback.format_exc()
finally:
 (OUT/'apply-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
 unreal.log('LEVER_LABEL_RESULT '+str(report['ok']));unreal.SystemLibrary.quit_editor()
