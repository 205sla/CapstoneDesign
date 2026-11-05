"""Run inside Unreal Editor Python; create a separate observation-tuned Test1016.

Never overwrites an existing target or saves the source map. Only the two context
volumes in the copy are edited. See Docs/Test1016ObservationCopy_20261106.md.
"""
import hashlib
import json
import os
from pathlib import Path
import traceback
import unreal

SOURCE = '/Game/Maps/LV_Test1016'
TARGET = '/Game/Maps/LV_Test1016_Observation'
OUTPUT = Path(os.environ.get('CAPSTONE_OBSERVATION_COPY_DIR',
    str(Path(unreal.Paths.project_saved_dir()) / 'Test1016ObservationCopy20261106')))
OUTPUT.mkdir(parents=True, exist_ok=True)
CONFIG = {
    'Stage_01': dict(public_min=[-3200, -3600, -500], public_max=[3200, 3400, 1000],
                     observer_min=[-3200, -3300, -500], observer_max=[3200, 3400, 1000]),
    'Stage_02': dict(public_min=[-3200, -13650, -500], public_max=[3200, -2300, 1000],
                     observer_min=[-3200, -13850, -500], observer_max=[3200, -2500, 1000]),
}

def xyz(v): return [v.x, v.y, v.z]

def snapshot(actors):
    result = []
    for a in actors:
        item = dict(name=a.get_name(), label=a.get_actor_label(), actor_class=a.get_class().get_name(),
                    position=xyz(a.get_actor_location()), rotation=[a.get_actor_rotation().pitch,a.get_actor_rotation().yaw,a.get_actor_rotation().roll],
                    scale=xyz(a.get_actor_scale3d()), tags=[str(t) for t in a.tags])
        if isinstance(a, unreal.PuzzleContextVolume):
            item.update(puzzle_id=str(a.get_editor_property('puzzle_id')),
                        separate_observer_bounds=a.get_editor_property('use_separate_observer_bounds'),
                        expected=[v.get_path_name() if v else None for v in a.get_editor_property('expected_observed_actors')])
            for key in ['bounds', 'observer_bounds']:
                b=a.get_editor_property(key)
                item[key]=dict(center=xyz(b.get_world_location()), extent=xyz(b.get_scaled_box_extent()))
            item['issues']=list(a.get_observation_setup_issues())
        result.append(item)
    return sorted(result, key=lambda a:a['name'])

def set_box(box, low, high):
    center=[(a+b)/2 for a,b in zip(low,high)]
    extent=[(b-a)/2 for a,b in zip(low,high)]
    box.set_world_scale3d(unreal.Vector(1,1,1))
    box.set_world_rotation(unreal.Rotator(0,0,0),False,True)
    box.set_world_location(unreal.Vector(*center),False,True)
    box.set_box_extent(unreal.Vector(*extent),False)

report=dict(source=SOURCE,target=TARGET,configuration=CONFIG,ok=False)
try:
    source_file=Path(unreal.Paths.project_content_dir())/'Maps/LV_Test1016.umap'
    report['source_sha256_before']=hashlib.sha256(source_file.read_bytes()).hexdigest()
    target_exists=unreal.EditorAssetLibrary.does_asset_exist(TARGET)
    if target_exists:
        target_file=Path(unreal.Paths.project_content_dir())/'Maps/LV_Test1016_Observation.umap'
        expected=os.environ.get('CAPSTONE_OBSERVATION_COPY_RESUME_SHA256')
        if not expected or hashlib.sha256(target_file.read_bytes()).hexdigest()!=expected:
            raise RuntimeError('Target exists; refuse overwrite without matching explicit resume hash: '+TARGET)
        report['resumed_owned_copy_sha256']=expected
    levels=unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actor_system=unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    if not levels.load_level(SOURCE): raise RuntimeError('source_load_failed')
    report['source_actors']=snapshot(actor_system.get_all_level_actors())
    # Use the level API: loading an unsaved duplicate UWorld leaves standalone
    # world references and fails the editor's map-change GC check in UE 5.8.
    if target_exists:
        if not levels.load_level(TARGET): raise RuntimeError('resume_copy_load_failed')
    elif not levels.new_level_from_template(TARGET,SOURCE): raise RuntimeError('copy_from_template_failed')
    actors=actor_system.get_all_level_actors()
    report['copy_before']=snapshot(actors)
    volumes={str(a.get_editor_property('puzzle_id')):a for a in actors if isinstance(a,unreal.PuzzleContextVolume)}
    if set(volumes)!=set(CONFIG): raise RuntimeError('unexpected_volume_ids')
    for scope, settings in CONFIG.items():
        volume=volumes[scope]
        set_box(volume.get_editor_property('bounds'),settings['public_min'],settings['public_max'])
        set_box(volume.get_editor_property('observer_bounds'),settings['observer_min'],settings['observer_max'])
        volume.set_editor_property('use_separate_observer_bounds',True)
        if list(volume.get_observation_setup_issues()): raise RuntimeError(scope+': invalid observation setup')
    report['copy_after']=snapshot(actors)
    for before, after in zip(report['copy_before'],report['copy_after']):
        if before['actor_class']!='PuzzleContextVolume' and before!=after:
            raise RuntimeError('Unexpected non-volume mutation: '+before['name'])
    if not levels.save_current_level(): raise RuntimeError('save_copy_failed')
    report['source_sha256_after']=hashlib.sha256(source_file.read_bytes()).hexdigest()
    if report['source_sha256_before']!=report['source_sha256_after']: raise RuntimeError('source_changed')
    report['ok']=True
except Exception:
    report['error']=traceback.format_exc()
finally:
    (OUTPUT/'creation-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    unreal.log('OBSERVATION_COPY_RESULT '+str(report['ok']))
    unreal.SystemLibrary.quit_editor()
