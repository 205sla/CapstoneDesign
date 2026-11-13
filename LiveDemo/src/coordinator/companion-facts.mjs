import {randomUUID} from 'node:crypto';

// Preserve a whole fact (including scope IDs) across the adapter's 400-byte cap.
// A partial fact is never a complete replacement for an earlier agreement.
export function companionFactMessages(type,fact) {
  const text=`${type} ${JSON.stringify(fact)}`;
  if(Buffer.byteLength(text)<=390)return [text];
  const id=randomUUID(),parts=[];let part='';
  const frame=(text,index,total)=>`companion_fact_part ${JSON.stringify({id,part:index,total,text})}`;
  for(const char of text){
    if(Buffer.byteLength(frame(part+char,999,999))>390){parts.push(part);part='';}
    part+=char;
  }
  if(part)parts.push(part);
  return parts.map((text,n)=>frame(text,n+1,parts.length));
}
