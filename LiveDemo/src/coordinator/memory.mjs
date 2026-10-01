import { randomUUID } from 'node:crypto';
import { fail } from './contracts.mjs';

export class DialogueMemory {
  constructor(config) { this.config = config; this.utterances = []; }
  add({ utterance_id = randomUUID(), speaker, text, task_id = null, source = 'confirmed_text',
    status = 'confirmed', start_ms = null, end_ms = null }) {
    if (!['user', 'assistant'].includes(speaker) || typeof text !== 'string' || !text.trim() || text.length > 4000) fail('invalid_utterance');
    const entry = { utterance_id, speaker, text, task_id, source, status, start_ms, end_ms };
    this.utterances.push(entry);
    this.utterances.splice(0, Math.max(0, this.utterances.length - this.config.maxUtterances));
    return entry;
  }
  bind(ids, taskId) { for (const u of this.utterances) if (ids.includes(u.utterance_id)) { u.task_id = taskId; u.status = 'confirmed'; } }
  related(task) {
    const tokens = task.text.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
    const recent = this.utterances.slice(-8);
    const ranked = this.utterances.map((u, i) => ({ u, i, score: u.task_id === task.task_id ? 100 :
      recent.includes(u) ? 20 : tokens.some((t) => u.text.toLowerCase().includes(t)) ? 10 : 0 }))
      .filter((e) => e.score).sort((a, b) => b.score - a.score || b.i - a.i);
    let remaining = this.config.maxContextChars;
    const selected = [];
    for (const entry of ranked) if (entry.u.text.length <= remaining) { selected.push(entry); remaining -= entry.u.text.length; }
    return structuredClone(selected.sort((a, b) => a.i - b.i).map((entry) => entry.u));
  }
  clear() { this.utterances.length = 0; }
}
