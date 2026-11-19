"""Download the exact public v4 release; never execute remote setup commands."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import urllib.request

HERE = Path(__file__).resolve().parent.parent / 'local-checks' / 'jev-style-v4'
REPO = 'chaoliangUNSW/Jev-Style-2B-Decision-v4'
REVISION = 'd87ecdef4d0df0c98a459eed8a99e238e6d403e0'
MODEL = HERE / 'model'

def get(name):
    target = MODEL / name
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        return name
    temp = target.with_name(target.name + '.part')
    url = f'https://huggingface.co/{REPO}/resolve/{REVISION}/{name}'
    with urllib.request.urlopen(url, timeout=120) as response, temp.open('wb') as out:
        while block := response.read(8 * 1024 * 1024):
            out.write(block)
    os.replace(temp, target)
    print(json.dumps({'downloaded': name, 'bytes': target.stat().st_size}), flush=True)
    return name

if __name__ == '__main__':
    with urllib.request.urlopen(f'https://huggingface.co/api/models/{REPO}/revision/{REVISION}', timeout=30) as r:
        metadata = json.load(r)
    if metadata['sha'] != REVISION:
        raise RuntimeError('revision mismatch')
    files = [x['rfilename'] for x in metadata['siblings'] if x['rfilename'] != '.gitattributes']
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(get, files))
    hashes = {}
    for name in files:
        h = hashlib.sha256()
        with (MODEL / name).open('rb') as f:
            while block := f.read(8 * 1024 * 1024):
                h.update(block)
        hashes[name] = h.hexdigest()
    (HERE / 'download-manifest.json').write_text(json.dumps({'model': REPO, 'revision': REVISION, 'sha256': hashes}, indent=2), encoding='utf-8')
    print(json.dumps({'complete': True, 'files': len(files), 'revision': REVISION}), flush=True)
