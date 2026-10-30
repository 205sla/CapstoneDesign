"""Persistent offline Korean microphone transcription. JSON-lines IPC, no files/network."""
import argparse, base64, json, sys, time
import numpy as np
import av
from faster_whisper import WhisperModel, BatchedInferencePipeline

def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--model-directory',required=True)
    p.add_argument('--model',default='turbo',choices=['turbo','large-v3'])
    args=p.parse_args()
    try:
        model=WhisperModel(args.model,device='cpu',compute_type='int8',cpu_threads=4,
                           download_root=args.model_directory,local_files_only=True)
        pipeline=BatchedInferencePipeline(model=model)
    except Exception:
        emit({'type':'error','code':'model_load_failed'});return 1
    emit({'type':'ready','model':args.model,'device':'cpu','language':'ko'})
    for line in sys.stdin:
        identity=None
        try:
            if len(line)>1100000:raise ValueError('capacity')
            request=json.loads(line);identity=request['id']
            raw=base64.b64decode(request['audio'],validate=True)
            if not raw or len(raw)%2 or len(raw)>24_000*2*16:raise ValueError('pcm')
            frame=av.AudioFrame.from_ndarray(np.frombuffer(raw,dtype='<i2').reshape(1,-1),format='s16',layout='mono')
            frame.sample_rate=24000
            resampler=av.AudioResampler(format='fltp',layout='mono',rate=16000)
            converted=resampler.resample(frame)+resampler.resample(None)
            samples=np.concatenate([part.to_ndarray().ravel() for part in converted]).astype(np.float32)
            started=time.perf_counter()
            segments,_=pipeline.transcribe(samples,language='ko',task='transcribe',batch_size=1,beam_size=5,
                vad_filter=True,condition_on_previous_text=False,temperature=0.0,
                hotwords='레버, 버튼, 발판',
                vad_parameters={'min_silence_duration_ms':500,'speech_pad_ms':200})
            # Empty/noise input is not permission to manufacture a command.
            text=' '.join(s.text.strip() for s in segments if s.no_speech_prob<0.6 and s.avg_logprob>-1.2).strip()
            emit({'type':'transcript','id':identity,'text':text,'duration_ms':round((time.perf_counter()-started)*1000)})
        except Exception:
            emit({'type':'error','id':identity,'code':'transcription_failed'})
    return 0

if __name__=='__main__':
    raise SystemExit(main())
