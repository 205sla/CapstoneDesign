// Real existing action AI. These contracts test future meaning, not current truth.
import {mkdir,writeFile} from 'node:fs/promises';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const events=[],model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'role-action-qwen',reasoningEffort:'none',onDiagnostic:(name,data)=>events.push({name,data})});
const predicate=key=>({target_id:'bridge-72',key,equals:true});
const holdout=process.argv.includes('--holdout');
const cases=holdout?[
 {id:'cargo destination with self sustaining structure',goal:'화물이 목적지에 배달될 때까지 구조물 지지',completion:'cargo_delivered',safety:'self_sustaining',expected:true},
 {id:'enabled is not persistent support',goal:'화물이 목적지에 배달될 때까지 구조물 지지',completion:'cargo_delivered',safety:'enabled',expected:false},
 {id:'available path is not delivered cargo',goal:'화물이 목적지에 배달될 때까지 구조물 지지',completion:'path_available',safety:'self_sustaining',expected:false},
 {id:'people nearby are not finished crossing',goal:'동료가 통로를 완전히 통과할 때까지 지원',completion:'partner_nearby',safety:'self_sustaining',expected:false},
]:[
 {id:'independent support and destination',goal:'동료가 목적지에 도달할 때까지 지원',completion:'partner_at_destination',safety:'independent_support',expected:true},
 {id:'temporary opening cannot prove independence',goal:'동료 통과 지원',completion:'partner_at_destination',safety:'open',expected:false},
 {id:'completion still required',goal:'동료가 목적지에 도착하도록 지원',completion:'open',safety:'independent_support',expected:false},
 {id:'permanent route ready is the assigned goal',goal:'통로가 영구 개방될 때까지만 유지',completion:'permanently_unlocked',safety:'permanently_unlocked',expected:true},
];
const results=[];
for(const x of cases){
 const input={review_mode:'future_conditional_contract_not_release_now',purpose:{description:x.goal,completion:[predicate(x.completion)],safety:[predicate(x.safety)]},
  role:{target_ids:['support-72'],meaning:x.goal},public_state_schema:[{id:'bridge-72',label:'연결 통로',kind:'bridge',fields:[...new Set([x.completion,x.safety])].map(key=>({key,type:'boolean'}))}],ongoing_commitment:null};
 try{const actual=await model.assessHoldPurpose(input,{});results.push({...x,input,actual,ok:actual.supported===x.expected});}
 catch(e){results.push({...x,input,error:e.code??e.message,ok:false});}
}
const out=new URL(`../../Saved/PurposeReview/${Date.now()}/`,import.meta.url);await mkdir(out,{recursive:true});
const report={variant:holdout?'held-out':'development',ok:results.every(x=>x.ok),results,events};await writeFile(new URL('report.json',out),JSON.stringify(report,null,2));
console.log(JSON.stringify({path:out.pathname,ok:report.ok,results:results.map(({id,expected,actual,ok})=>({id,expected,actual,ok}))}));if(!report.ok)process.exitCode=1;
