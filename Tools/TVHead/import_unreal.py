"""Initial mesh import and repeatable texture/material refresh in /TVHeadExpressions.
Existing stable mesh assets are reused; revised geometry requires an explicit Editor reimport.
Original character/map assets stay intact.
UnrealEditor-Cmd Project.uproject -run=pythonscript -script=Tools/TVHead/import_unreal.py
  -EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities -unattended -NullRHI
"""
from pathlib import Path
import json
import unreal as u

ROOT = Path(__file__).resolve().parents[2]
BASE = '/TVHeadExpressions'
ART = ROOT / 'SourceArt/TVHead'
assets = u.AssetToolsHelpers.get_asset_tools()
lib = u.MaterialEditingLibrary

def save(asset):
    if not u.EditorAssetLibrary.save_loaded_asset(asset, only_if_is_dirty=False):
        raise RuntimeError('Failed to save ' + asset.get_path_name())

def import_asset(filename, folder, name, options=None, factory=None):
    task = u.AssetImportTask()
    task.filename = str(filename)
    task.destination_path = folder
    task.destination_name = name
    task.automated = True
    task.replace_existing = True
    task.save = True
    if options: task.options = options
    if factory: task.factory = factory
    assets.import_asset_tasks([task])
    paths = list(task.imported_object_paths)
    if not paths: raise RuntimeError('Import failed: ' + str(filename))
    return [u.load_asset(p) for p in paths]

def material(name, color=None):
    path = BASE + '/Materials/' + name
    mat = u.load_asset(path) if u.EditorAssetLibrary.does_asset_exist(path) else assets.create_asset(name, BASE+'/Materials', u.Material, u.MaterialFactoryNew())
    lib.delete_all_material_expressions(mat)
    if color:
        rgb = expr(mat,u.MaterialExpressionConstant3Vector,constant=u.LinearColor(*color,1))
        lib.connect_material_property(rgb,'',u.MaterialProperty.MP_BASE_COLOR)
        rough = expr(mat,u.MaterialExpressionConstant,r=.48)
        lib.connect_material_property(rough,'',u.MaterialProperty.MP_ROUGHNESS)
        lib.recompile_material(mat); save(mat)
    return mat

def expr(mat, cls, **props):
    node=lib.create_material_expression(mat,cls)
    for key,value in props.items(): node.set_editor_property(key,value)
    return node

def link(a,b,pin,output=''):
    if not lib.connect_material_expressions(a,output,b,pin): raise RuntimeError('Material connection '+pin)

def op(mat,cls,a,b,oa='',ob=''):
    n=expr(mat,cls);link(a,n,'A',oa);link(b,n,'B',ob);return n

options=u.FbxImportUI()
options.import_mesh=True;options.import_as_skeletal=False
options.mesh_type_to_import=u.FBXImportType.FBXIT_STATIC_MESH
options.import_materials=False;options.import_textures=False
options.static_mesh_import_data.combine_meshes=False
options.static_mesh_import_data.generate_lightmap_u_vs=True
options.static_mesh_import_data.auto_generate_collision=False
meshes=import_asset(ART/'Exports/TVHead.fbx',BASE+'/Meshes','TVHead',options,u.FbxFactory())
shell=screen=None
for mesh in meshes:
    if not isinstance(mesh,u.StaticMesh): continue
    kind='Screen' if 'Screen' in mesh.get_name() else 'Shell' if 'Shell' in mesh.get_name() else None
    if not kind: raise RuntimeError('Unknown imported mesh '+mesh.get_name())
    target=BASE+'/Meshes/SM_TVHead_'+kind
    if mesh.get_path_name().split('.')[0]!=target:
        if u.EditorAssetLibrary.does_asset_exist(target):
            # Keep the stable mesh and its references. This path refreshes screen art;
            # it deliberately does not claim to update geometry of an existing asset.
            existing=u.load_asset(target)
            u.EditorAssetLibrary.delete_asset(mesh.get_path_name())
            mesh=existing
        else:
            if not u.EditorAssetLibrary.rename_asset(mesh.get_path_name(),target): raise RuntimeError('Mesh rename failed')
            mesh=u.load_asset(target)
    if kind=='Screen':screen=mesh
    else:shell=mesh
assert shell and screen
palette={'M_TVHead_Plastic':(.50,.445,.355),'M_TVHead_Bezel':(.017,.018,.020),'M_TVHead_Trim':(.055,.052,.049),'M_TVHead_PowerLED':(1,.45,.06)}
for index,(name,color) in enumerate(palette.items()): shell.set_material(index,material(name,color))
save(shell)

names=['neutral','happy','encouraging','curious','confused','surprised','concerned','apologetic']
textures={}
for name in names:
    for suffix,file in [('channels',ART/'Expressions/Channels'/f'{name}_channels.png'),('blink',ART/'Expressions'/f'{name}_blink.png')]:
        tex=import_asset(file,BASE+'/Expressions',f'T_{name}_{suffix}')[0]
        tex.set_editor_property('srgb',False)
        tex.set_editor_property('compression_settings',u.TextureCompressionSettings.TC_MASKS)
        tex.set_editor_property('address_x',u.TextureAddress.TA_CLAMP)
        tex.set_editor_property('address_y',u.TextureAddress.TA_CLAMP)
        save(tex);textures[(name,suffix)]=tex

mat=material('M_TVHead_Display')
mat.set_editor_property('shading_model',u.MaterialShadingModel.MSM_UNLIT)
mouth=expr(mat,u.MaterialExpressionScalarParameter,parameter_name='MouthOpen',default_value=0)
blink=expr(mat,u.MaterialExpressionScalarParameter,parameter_name='Blink',default_value=0)
transition=expr(mat,u.MaterialExpressionScalarParameter,parameter_name='Transition',default_value=1)
intensity=expr(mat,u.MaterialExpressionScalarParameter,parameter_name='Intensity',default_value=1)
zero=expr(mat,u.MaterialExpressionConstant,r=0)
def face(mask_name,blink_name):
    mask=expr(mat,u.MaterialExpressionTextureSampleParameter2D,parameter_name=mask_name,texture=textures[('neutral','channels')],sampler_type=u.MaterialSamplerType.SAMPLERTYPE_MASKS)
    bt=expr(mat,u.MaterialExpressionTextureSampleParameter2D,parameter_name=blink_name,texture=textures[('neutral','blink')],sampler_type=u.MaterialSamplerType.SAMPLERTYPE_MASKS)
    closed_eyes=op(mat,u.MaterialExpressionMax,op(mat,u.MaterialExpressionSubtract,bt,mask,'R','G'),zero)
    eyes=expr(mat,u.MaterialExpressionLinearInterpolate);link(mask,eyes,'A','R');link(closed_eyes,eyes,'B');link(blink,eyes,'Alpha')
    lips=expr(mat,u.MaterialExpressionLinearInterpolate);link(mask,lips,'A','G');link(mask,lips,'B','B');link(mouth,lips,'Alpha')
    return op(mat,u.MaterialExpressionMax,eyes,lips)
old=face('PreviousMask','PreviousBlink');new=face('ExpressionMask','BlinkMask')
mix=expr(mat,u.MaterialExpressionLinearInterpolate);link(old,mix,'A');link(new,mix,'B');link(transition,mix,'Alpha')
color=expr(mat,u.MaterialExpressionVectorParameter,parameter_name='PhosphorColor',default_value=u.LinearColor(.05,1,.7,1))
gain=expr(mat,u.MaterialExpressionScalarParameter,parameter_name='EmissionStrength',default_value=2.2)
emissive=op(mat,u.MaterialExpressionMultiply,op(mat,u.MaterialExpressionMultiply,op(mat,u.MaterialExpressionMultiply,mix,color),gain),intensity)
background=expr(mat,u.MaterialExpressionConstant3Vector,constant=u.LinearColor(.004,.012,.009,1))
lib.connect_material_property(op(mat,u.MaterialExpressionAdd,emissive,background),'',u.MaterialProperty.MP_EMISSIVE_COLOR)
lib.layout_material_expressions(mat);lib.recompile_material(mat);save(mat)
screen.set_material(0,mat);save(screen)
report={'engine':u.SystemLibrary.get_engine_version(),'meshes':{},'textures':len(textures),'material':mat.get_path_name()}
for mesh in [shell,screen]:
    box=mesh.get_bounding_box()
    report['meshes'][mesh.get_name()]={'path':mesh.get_path_name(),'min':[box.min.x,box.min.y,box.min.z],'max':[box.max.x,box.max.y,box.max.z],'materials':[str(s.material_slot_name) for s in mesh.static_materials]}
out=ROOT/'Saved/TVHeadRuntime_20261112';out.mkdir(parents=True,exist_ok=True)
(out/'unreal-import.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
u.log('TVHEAD_IMPORT_OK '+json.dumps(report))
