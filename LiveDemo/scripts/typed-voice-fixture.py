"""Owned test game only: exercise the same native voice methods as the panel.
Never saves assets. Deliberately invalid mic index proves TTS needs no hardware.
"""
import json, os, traceback
from pathlib import Path
import unreal
directory=Path(os.environ['CAPSTONE_TYPED_VOICE_TEST_DIR'])
map_name=os.environ.get('CAPSTONE_TYPED_VOICE_MAP','LV_Test1016_Observation')
last_id=None
def point(v):return [v.x,v.y,v.z]
def tick(delta):
 global last_id
 try:command=json.loads((directory/'command.json').read_text(encoding='utf-8-sig'))
 except (FileNotFoundError,json.JSONDecodeError):return
 if command.get('id')==last_id:return
 last_id=command['id'];result={'id':last_id}
 try:
  world=unreal.find_object(None,f'/Game/Maps/{map_name}.{map_name}')
  actors=unreal.GameplayStatics.get_all_actors_of_class(world,unreal.Actor)
  voice=next(a.get_component_by_class(unreal.GPTLiveVoiceComponent) for a in actors if a.get_component_by_class(unreal.GPTLiveVoiceComponent))
  step=command['step']
  if step=='start':
   voice.set_editor_property('MicrophoneDeviceIndex',2147483647)
   result['accepted']=voice.start_typed_voice()
  elif step=='speak':result['accepted']=voice.send_typed_voice_text(command['text'])
  elif step=='speak_cancel':
   result['accepted']=voice.send_typed_voice_text(command['text']);voice.cancel_typed_voice_input()
  elif step=='quit':unreal.SystemLibrary.quit_game(world,unreal.GameplayStatics.get_player_controller(world,0),unreal.QuitPreference.QUIT,False)
  elif step!='inspect':raise ValueError('unsupported_fixture_step')
  result['mic_index']=voice.get_editor_property('MicrophoneDeviceIndex')
  result['devices']=[dict(label=a.get_actor_label(),position=point(a.get_actor_location()),active=a.get_component_by_class(unreal.PuzzleDeviceComponent).get_editor_property('bDeviceActive')) for a in actors if a.get_component_by_class(unreal.PuzzleDeviceComponent)]
  result['pawns']=[dict(label=a.get_actor_label(),position=point(a.get_actor_location())) for a in actors if isinstance(a,unreal.Pawn)]
  result['ok']=True
 except Exception:result.update(ok=False,error=traceback.format_exc())
 (directory/'result.json').write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
handle=unreal.register_slate_post_tick_callback(tick)
