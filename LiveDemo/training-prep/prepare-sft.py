"""Adapt reviewed messages to the existing local trainer; measure without truncating."""
import argparse
import hashlib
import json
from pathlib import Path

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--tokenizer', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--max-length', type=int, default=4096)
    args = parser.parse_args()
    from transformers import AutoTokenizer
    tokenizer = AutoTokenizer.from_pretrained(args.tokenizer, local_files_only=True, trust_remote_code=False)
    result, lengths, groups, hashes = {}, {}, {}, {}
    for split in ['train', 'validation', 'eval']:
        source = Path(args.dataset) / (split + '.jsonl')
        hashes[split] = hashlib.sha256(source.read_bytes()).hexdigest()
        rows = [json.loads(line) for line in source.read_text(encoding='utf-8').splitlines() if line.strip()]
        result[split], lengths[split], groups[split] = [], [], set()
        for row in rows:
            metadata, messages = row['metadata'], row['messages']
            if metadata['review']['status'] != 'approved' or messages[-1]['role'] != 'assistant':
                raise ValueError('unreviewed_or_missing_completion')
            prompt = tokenizer.apply_chat_template(messages[:-1], tokenize=False,
                                                  add_generation_prompt=True, enable_thinking=False)
            count = len(tokenizer.encode(prompt, add_special_tokens=False)) + len(
                tokenizer.encode(messages[-1]['content'] + tokenizer.eos_token, add_special_tokens=False))
            if count > args.max_length:
                raise ValueError(f"sample_too_long:{metadata['id']}:{count}; no truncation")
            lengths[split].append(count)
            groups[split].add(metadata['group_id'])
            result[split].append({'id': metadata['id'], 'split_group': metadata['group_id'],
                                  'prompt': messages[:-1], 'completion': [messages[-1]], 'metadata': metadata})
    for a, b in [('train', 'validation'), ('train', 'eval'), ('validation', 'eval')]:
        if groups[a] & groups[b]:
            raise ValueError('split_group_leakage')
    output = Path(args.output)
    output.mkdir(parents=False, exist_ok=False)
    for split, rows in result.items():
        (output / f'sft-{split}.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows), encoding='utf-8')
    report = {'tokenizer': str(Path(args.tokenizer).resolve()), 'source_sha256': hashes,
              'max_length': args.max_length, 'training_executed': False,
              'counts': {k: len(v) for k, v in result.items()},
              'lengths': {k: {'min': min(v), 'max': max(v)} if v else None for k, v in lengths.items()}}
    (output / 'token-report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))

if __name__ == '__main__':
    main()
