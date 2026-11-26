"""Persistent, offline PCM16/24kHz decoder. Model output is never post-corrected.

Install faster-whisper + soxr (or qwen-asr) in a separate Python environment.
Only explicit local model paths are loaded; this worker never downloads models.
"""
import argparse,base64,json,os,sys,time
parser=argparse.ArgumentParser()
parser.add_argument('--backend',choices=['local_whisper','local_qwen'],required=True)
parser.add_argument('--model',required=True)
parser.add_argument('--runtime')
parser.add_argument('--dll-path')
args=parser.parse_args()
if args.runtime:
    for path in reversed(args.runtime.split(os.pathsep)):sys.path.insert(0,path)
os.environ['HF_HUB_OFFLINE']='1';os.environ['TRANSFORMERS_OFFLINE']='1'
sys.stdout.reconfigure(encoding='utf8');sys.stdin.reconfigure(encoding='utf8')
import numpy as np
import soxr
if args.backend=='local_whisper':
    import pathlib
    dll_paths=[p for p in (args.dll_path or '').split(os.pathsep) if p]
    for p in sys.path:
        candidate=pathlib.Path(p)/'torch/lib'
        if candidate.is_dir():dll_paths.append(str(candidate))
    handles=[os.add_dll_directory(p) for p in dll_paths] if os.name=='nt' else []
    os.environ['PATH']=os.pathsep.join(dll_paths)+os.pathsep+os.environ['PATH']
    from faster_whisper import WhisperModel
    model=WhisperModel(args.model,device='cuda',compute_type='float16',cpu_threads=6,local_files_only=True)
    def decode(audio):
        segments,_=model.transcribe(audio,language='ko',beam_size=1,temperature=0,
            condition_on_previous_text=False,vad_filter=False)
        return ''.join(s.text for s in segments).strip()
else:
    import torch
    from qwen_asr import Qwen3ASRModel
    torch.set_num_threads(6)
    model=Qwen3ASRModel.from_pretrained(args.model,dtype=torch.bfloat16,device_map='cuda:0',
        attn_implementation='sdpa',max_inference_batch_size=1,max_new_tokens=128,local_files_only=True)
    def decode(audio):return model.transcribe(audio=(audio,16000),language='Korean')[0].text
decode(np.zeros(16000,dtype=np.float32))
print(json.dumps({'ready':True}),flush=True)
for line in sys.stdin:
    row=json.loads(line);started=time.perf_counter()
    try:
        raw=base64.b64decode(row['pcm'],validate=True)
        if len(raw)>800000 or len(raw)%2:raise ValueError('invalid_pcm')
        samples=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768
        text=decode(soxr.resample(samples,24000,16000))
        print(json.dumps({'id':row['id'],'text':text,'ms':1000*(time.perf_counter()-started)},ensure_ascii=False),flush=True)
    except Exception as error:
        print(json.dumps({'id':row['id'],'error':type(error).__name__}),flush=True)
