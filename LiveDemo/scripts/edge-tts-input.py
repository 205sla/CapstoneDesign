"""One bounded typed utterance: JSON stdin -> Edge MP3 stdout. No file or mic.
The Node owner handles PCM conversion, cancellation and transport pacing.
"""
import asyncio
import json
import sys

async def main():
    import edge_tts
    request = json.loads(sys.stdin.buffer.read(16384).decode('utf-8'))
    text, voice = request['text'], request['voice']
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 300:
        raise ValueError('invalid_text')
    if voice not in ('ko-KR-SunHiNeural', 'ko-KR-InJoonNeural'):
        raise ValueError('invalid_voice')
    async for chunk in edge_tts.Communicate(text, voice, rate='+0%').stream():
        if chunk['type'] == 'audio':
            sys.stdout.buffer.write(chunk['data'])
            sys.stdout.buffer.flush()

if __name__ == '__main__':
    try:
        asyncio.run(main())
    except Exception as error:
        # Never print input text, environment values, service URLs or raw errors.
        sys.stderr.write('tts_edge_missing' if isinstance(error, ImportError) else 'tts_edge_service_failed')
        sys.exit(1)
