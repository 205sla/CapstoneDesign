"""Loopback-only experimental Jev v4 decision service. No generation or execution."""
import json
import os
from pathlib import Path
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = Path(__file__).resolve().parent.parent / 'local-checks' / 'jev-style-v4'
os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['TRANSFORMERS_OFFLINE'] = '1'
sys.path.insert(0, str(HERE / 'model'))
from jev_style_decision import JevStyleDecision, verify_manifest
import torch

integrity = verify_manifest(HERE / 'model')
if not integrity['ok']:
    raise RuntimeError(integrity)
if not torch.cuda.is_available():
    raise RuntimeError('CUDA required; refusing implicit CPU fallback')
started = time.perf_counter()
model = JevStyleDecision(str(HERE / 'model'), device='cuda', dtype='bfloat16',
                         fast=False, cuda_graphs=False, max_len=8192, batch_tokens=8192)
lock = threading.Lock()
info = dict(model='Jev-Style-2B-Decision-v4', revision='d87ecdef4d0df0c98a459eed8a99e238e6d403e0',
            device=torch.cuda.get_device_name(), torch=torch.__version__, integrity=integrity,
            fast=False, cuda_graphs=False, load_ms=round((time.perf_counter()-started)*1000))

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, data):
        body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):
        self.reply(200 if self.path == '/health' else 404,
                   dict(ready=True, **info) if self.path == '/health' else {'error':'not_found'})

    def do_POST(self):
        if self.path != '/decide':
            return self.reply(404, {'error':'not_found'})
        size = int(self.headers.get('Content-Length', '0'))
        if not 0 < size <= 262144:
            return self.reply(413, {'error':'invalid_size'})
        try:
            body = json.loads(self.rfile.read(size))
            if set(body) != {'state', 'questions'} or not isinstance(body['state'], str):
                raise ValueError('expected state string and questions only')
            questions = body['questions']
            if not isinstance(questions, list) or not 1 <= len(questions) <= 24:
                raise ValueError('question count must be 1..24')
            for q in questions:
                if set(q) != {'t','ins','crit'} or q['t'] != 'choice':
                    raise ValueError('only explicit finite choice questions accepted')
                if not isinstance(q['crit'], dict) or not 2 <= len(q['crit']) <= 255:
                    raise ValueError('choice count must be 2..255')
                if not all(isinstance(k,str) and isinstance(v,str) for k,v in q['crit'].items()):
                    raise ValueError('choices must be string descriptions')
            if not lock.acquire(blocking=False):
                return self.reply(429, {'error':'model_busy'})
            try:
                start = time.perf_counter()
                results = model.decide_many(body['state'], questions)
                torch.cuda.synchronize()
                result = dict(results=results, elapsed_ms=round((time.perf_counter()-start)*1000,2), **info)
            finally:
                lock.release()
            self.reply(200, result)
        except Exception as exc:
            self.reply(422, {'error':type(exc).__name__, 'detail':str(exc)[:600]})

print(json.dumps(dict(ready=True, port=18186, **info)), flush=True)
ThreadingHTTPServer(('127.0.0.1',18186), Handler).serve_forever()
