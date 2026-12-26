import { redactAiInputText } from './ai-input-planner.service';
import type { AgentGrant } from './agent-access.service';
// A dedicated grant is required for identifying fields. Clinical values and units retain their types.
const identifying=/^(identifiers(?:Json)?|patientName|patientId|idNumber|identityNumber|phone|patientPhone|address|email)$/i;
export function protectAgentOutput(grant:AgentGrant,value:unknown):unknown {
 if(typeof value==='string')return grant.scopes.includes('identity:read')?value:redactAiInputText(value);
 if(Array.isArray(value))return value.map(item=>protectAgentOutput(grant,item));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!/^(ocrText|ocrFullText|ocrResult|ocrPages|rawOcr|rawResponseJson|sourcePath|storagePath|originalPath|previewPath|thumbnailPath|ocrPath|password_hash|password_salt|token_hash)$/i.test(key)&&(grant.scopes.includes('identity:read')||!identifying.test(key))).map(([key,item])=>[key,protectAgentOutput(grant,item)]));
 return value;
}
