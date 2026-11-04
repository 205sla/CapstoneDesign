// Explicitly selected reference comparator; same production action role.
import {OpenAIActionModel} from '../src/coordinator/openai-action-model.mjs';
export async function referenceModel(options){return new OpenAIActionModel(options);}
