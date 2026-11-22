"""Load the nine restored packages in an owned commandlet; never save assets."""
import json
from pathlib import Path
import unreal

root = Path(unreal.Paths.project_dir())
directory = root/'Docs/Reports/20261122/Fixes'
items = json.loads((directory/'asset-repair.json').read_text(encoding='utf-8-sig'))
results = []
for item in items:
    path = '/Game/'+item['path'].replace('\\','/').removeprefix('Content/').removesuffix('.uasset')
    asset = unreal.load_asset(path)
    results.append({'path':path,'loaded':asset is not None,'class':asset.get_class().get_name() if asset else None})
(directory/'asset-load.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
if not all(r['loaded'] for r in results):
    raise RuntimeError('Restored asset failed to load; see asset-load.json')
