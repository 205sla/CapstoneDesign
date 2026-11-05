// Explicitly selected reference comparator; same production action role.
import {OpenAIActionModel} from '../src/coordinator/openai-action-model.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {readTestConfig} from './cooperative-test-config.mjs';
export async function referenceModel(options){
  if(!options.local)return new OpenAIActionModel(options);
  const config=await readTestConfig(options.configFile);
  const model=new ChatActionModel({url:options.localUrl??config.url,model:options.localModel??config.model,profile:config.profile,
    reasoningEffort:options.localReasoningEffort??config.reasoning_effort,maxOutputTokens:config.max_tokens,
    ...(options.timeoutMs?{timeoutMs:options.timeoutMs}:{}),onDiagnostic:options.onDiagnostic});
  model.backend='local';return model;
}
