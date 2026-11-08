"""Generate fixed Inquiry requests locally, preserving raw before/after outputs."""
import argparse
import hashlib
import json
import os
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
os.environ.setdefault('HF_HOME', str(ROOT / 'Training/cache'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')
os.environ.setdefault('TOKENIZERS_PARALLELISM', 'false')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--requests', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--adapter')
    args = parser.parse_args()
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, set_seed
    set_seed(42)
    torch.set_num_threads(4)
    directory = Path(args.output)
    directory.mkdir(exist_ok=False)
    source = Path(args.requests)
    rows = [json.loads(line) for line in source.read_text(encoding='utf-8').splitlines() if line.strip()]
    model_path = ROOT / 'Training/models/Qwen3-1.7B'
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(model_path, local_files_only=True, trust_remote_code=False,
        dtype=torch.bfloat16, device_map={'': 0}, attn_implementation='sdpa')
    if args.adapter:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, args.adapter, local_files_only=True)
    model.eval()
    report = {'completed': False, 'adapter': args.adapter, 'precision': 'bf16', 'greedy': True,
        'seed': 42, 'max_new_tokens': 700, 'schema_constrained_generation': False,
        'request_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'model_revision': json.loads((model_path / 'source_revision.json').read_text()), 'rows': []}
    try:
        for row in rows:
            text = tokenizer.apply_chat_template(row['request']['messages'], tokenize=False,
                add_generation_prompt=True, enable_thinking=False)
            inputs = tokenizer(text, add_special_tokens=False, return_tensors='pt').to('cuda')
            size = inputs['input_ids'].shape[1]
            if size + 700 > 4096:
                raise ValueError('context_budget_exceeded')
            torch.cuda.reset_peak_memory_stats()
            started = time.monotonic()
            with torch.inference_mode():
                output = model.generate(**inputs, max_new_tokens=700, do_sample=False,
                    pad_token_id=tokenizer.eos_token_id)
            tokens = output[0, size:].tolist()
            result = {'id': row['id'], 'split': row['split'],
                'content': tokenizer.decode(tokens, skip_special_tokens=True),
                'finish_reason': 'stop' if tokens and tokens[-1] == tokenizer.eos_token_id else 'length',
                'prompt_tokens': size, 'completion_tokens': len(tokens),
                'seconds': time.monotonic() - started,
                'peak_allocated_bytes': torch.cuda.max_memory_allocated()}
            report['rows'].append(result)
            (directory / 'outputs.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
            print(json.dumps({key: result[key] for key in ['id', 'split', 'finish_reason', 'seconds']}), flush=True)
        report['completed'] = True
    finally:
        (directory / 'outputs.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
