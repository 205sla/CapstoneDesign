// Both providers return signed little-endian 24 kHz mono PCM for the native player.
export function test1016Speech(env = {}, request = fetch) {
  const provider = env.TEST1016_TTS_PROVIDER || 'openai';
  if (provider === 'openai') return {
    provider, model:'gpt-4o-mini-tts', voice:'marin',
    stream(client, text, signal) {
      return client.audio.speech.create({model:this.model, voice:this.voice, input:text, response_format:'pcm',
        instructions:'함께 게임하는 또래 친구처럼 자연스럽고 편한 한국어 반말 억양. 주어진 말만 읽고 추임새를 덧붙이지 않는다.'}, {signal});
    }
  };
  if (provider !== 'elevenlabs') throw new Error('invalid_test1016_tts_provider');
  const key = env.ELEVENLABS_API_KEY?.trim();
  const voice = env.ELEVENLABS_VOICE_ID?.trim();
  if (!key) throw new Error('elevenlabs_api_key_missing');
  if (!voice || !/^[a-zA-Z0-9_-]+$/.test(voice)) throw new Error('elevenlabs_voice_id_invalid');
  const speed = Number(env.ELEVENLABS_SPEED || 1);
  const stability = Number(env.ELEVENLABS_STABILITY || 0.75);
  if (!(speed >= 0.7 && speed <= 1.2 && stability >= 0 && stability <= 1))
    throw new Error('elevenlabs_voice_settings_invalid');
  const model = 'eleven_flash_v2_5';
  return {provider, model, voice, async stream(_client, text, signal) {
    const response = await request('https://api.elevenlabs.io/v1/text-to-speech/' + voice + '/stream?output_format=pcm_24000', {
      method:'POST', redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      headers:{'content-type':'application/json','xi-api-key':key},
      body:JSON.stringify({text, model_id:model, language_code:'ko',
        voice_settings:{speed, stability, similarity_boost:0.8}})
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('elevenlabs_http_' + response.status);
    }
    return response;
  }};
}
