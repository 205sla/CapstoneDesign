import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export const fixtureRoot=fileURLToPath(new URL('../quality/cooperative-reliability/',import.meta.url));
export const defaultConfigFile=resolve(fixtureRoot,'action-model.json');
// Test tools only. Never write or silently replace the product's local settings.
export async function readTestConfig(configFile) {
  const local=new URL('../config/action-model.local.json',import.meta.url);
  let raw;
  try {raw=await readFile(configFile??local,'utf8');}
  catch(error){if(configFile||error.code!=='ENOENT')throw error;raw=await readFile(defaultConfigFile,'utf8');}
  const config=JSON.parse(raw.replace(/^\uFEFF/,''));
  return {url:config.url,model:config.model,profile:config.profile,reasoning_effort:config.reasoning_effort,max_tokens:config.max_tokens};
}

export function loopbackEndpoint(value) {
  const url=new URL(value);
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password)
    throw Error('Test proxy upstream must be an unauthenticated loopback HTTP endpoint');
  return url.href;
}
