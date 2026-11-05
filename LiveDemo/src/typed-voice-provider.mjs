import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const typedVoices = ['ko-KR-SunHiNeural', 'ko-KR-InJoonNeural'];
export const MAX_TYPED_PCM = 24000 * 2 * 60;
const helper = fileURLToPath(new URL('../scripts/edge-tts-input.py', import.meta.url));
export function typedVoiceExecutables(env = process.env) {
  const conda = join(homedir(), 'miniconda3', 'python.exe');
  const python = env.TTS_PYTHON || (process.platform === 'win32' && existsSync(conda) ? conda : 'python');
  const condaFfmpeg = join(dirname(python), 'Library', 'bin', 'ffmpeg.exe');
  return { python, ffmpeg: env.TTS_FFMPEG || (existsSync(condaFfmpeg) ? condaFfmpeg : 'ffmpeg') };
}

/** Args never contain typed text or credentials. No shell, no persistent media. */
function run(command, args, input, { signal, limit, code }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('tts_cancelled'));
    const child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['pipe','pipe','pipe'] });
    const chunks = []; let bytes = 0, failure = null, stderr = '';
    const abort = () => { failure ||= 'tts_cancelled'; child.kill(); };
    signal?.addEventListener('abort', abort, { once:true });
    const timer = setTimeout(() => { failure ||= 'tts_timeout'; child.kill(); }, 45000);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > limit) { failure ||= 'tts_audio_too_long'; child.kill(); }
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => { if (stderr.length < 512) stderr += chunk.toString(); });
    child.stdin.on('error', () => {});
    child.once('error', () => { failure ||= code + '_unavailable'; });
    child.once('close', status => {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (failure || status !== 0 || !bytes) reject(new Error(failure || (stderr === 'tts_edge_missing' ? stderr : code + '_failed')));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input);
  });
}

export async function synthesizeTypedVoice(text, { voice = typedVoices[0], signal, env = process.env } = {}) {
  if (typeof text !== 'string' || !text.trim() || text.length > 300 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
    throw new Error('tts_invalid_text');
  if (!typedVoices.includes(voice)) throw new Error('tts_invalid_voice');
  const {python, ffmpeg} = typedVoiceExecutables(env);
  const mp3 = await run(python, ['-X','utf8',helper], Buffer.from(JSON.stringify({text,voice})),
    { signal, limit:4*1024*1024, code:'tts_synthesis' });
  const pcm = await run(ffmpeg, ['-hide_banner','-loglevel','error','-nostdin','-i','pipe:0','-vn','-ac','1','-ar','24000','-f','s16le','pipe:1'], mp3,
    { signal, limit:MAX_TYPED_PCM, code:'tts_conversion' });
  if (pcm.length % 2 || !pcm.some(value => value !== 0)) throw new Error('tts_invalid_audio');
  return pcm;
}
