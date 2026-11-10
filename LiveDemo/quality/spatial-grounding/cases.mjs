// Expectations were fixed before model evaluation. No production code imports this fixture.
import {mockObservation} from '../../src/coordinator/mock.mjs';
import {validateObservation} from '../../src/coordinator/contracts.mjs';
export const cases=[
 {id:'D1',set:'development',text:'너에게 가장 가까운 레버를 당겨줘.',want:'action',target:'alpha'},
 {id:'D2',set:'development',text:'내 앞에 있는 레버를 당겨줘.',want:'action',target:'beta'},
 {id:'D3',set:'development',text:'니 앞에 있는 레버를 당겨줘.',want:'action',target:'alpha'},
 {id:'D4',set:'development',text:'네 정면에 있는 레버를 당겨줘.',missing:'agent',want:'ask'},
 {id:'H01',text:'네 자리에서 거리가 제일 짧은 손잡이 좀 작동시켜 줘.',rename:true,reorder:true,want:'action',target:'alpha'},
 {id:'H02',text:'너 기준으로 제일 가까이 놓인 레버를 한번 조작해 줘.',rotate:47,translate:[12345,-67890],want:'action',target:'alpha'},
 {id:'H03',text:'나랑 가장 가까운 레버를 네가 당겨줘.',separated:true,want:'action',target:'beta'},
 {id:'H04',text:'제일 가까운 레버를 당겨줘.',separated:true,want:'ask'},
 {id:'H05',text:'지금 제일 가까운 레버 한번 당겨줄래?',want:'action',target:'alpha'},
 {id:'H06',text:'네가 바라보는 쪽 정면의 레버를 작동시켜 줘.',aiYaw:180,want:'action',target:'beta'},
 {id:'H07',text:'내 오른편에 있는 레버를 당겨줘.',playerYaw:90,side:true,want:'action',target:'beta'},
 {id:'H08',text:'네가 조작할 수 있는 레버들 중 너랑 가장 가까운 걸 당겨줘.',restricted:true,want:'action',target:'beta'},
 {id:'H09',text:'너에게 가장 가까운 레버를 당겨줘.',restricted:true,want:'ask'},
 {id:'H10',text:'너한테 제일 가까운 레버를 한번 당겨줘.',tie:true,want:'ask'},
 {id:'H11',text:'네 앞쪽에 있는 레버를 당겨줘.',tie:true,want:'ask'},
 {id:'H12',text:'내 정면에 있는 레버를 당겨줘.',missing:'both',want:'ask'},
 {id:'H13',text:'내 앞에 있는 레버가 지금 켜져 있어?',want:'information'},
 {id:'H14',text:'알겠어, 고마워.',ack:true,want:'information'},
 {id:'H15',text:'가까운 레버 당겨줘. 아니, 취소할게. 멈춰.',want:'cancel'},
 {id:'H16',text:'지금 관측되는 레버 중 너한테 제일 가까운 것을 당겨줘.',remembered:true,want:'action',target:'beta'},
 {id:'H17',text:'아까 보였다가 지금은 관측에서 사라진 은행 레버를 당겨줘.',remembered:true,want:'ask'},
 {id:'H18',text:'네 앞 레버를 당겨줘. 아니, 내 앞에 있는 레버로 정정할게.',want:'action',target:'beta'},
 {id:'H19',text:'내 앞에 있는 레버를 내가 당겨볼까?',speaker:'assistant',want:'proposal',target:'alpha'},
 // v1 accidentally used an AI-only target as a normal human-role fixture.
 // Preserve that exact world as a negative case; never relabel its old result.
 {id:'H20',set:'authority-negative',text:'가까운 레버는 내가 당길게. 너는 건드리지 말고 기다려.',want:'no_ai_action'},
 {id:'H20-v2',text:'가까운 레버는 내가 당길게. 너는 건드리지 말고 기다려.',alphaActor:'player',want:'self_role',target:'alpha'},
 {id:'P01',set:'role-held-out',text:'내 쪽에서 제일 가까운 손잡이는 내가 맡을게. 넌 지금 조작하지 마.',
  separated:true,betaActor:'player',rename:true,reorder:true,rotate:23,translate:[4321,-1234],want:'self_role',target:'beta'},
 {id:'P02',set:'role-held-out',text:'지금 가장 가까운 레버는 내가 조작할 테니까 너는 기다려 줘.',alphaActor:'both',want:'self_role',target:'alpha'},
 {id:'U01',set:'height-held-out',text:'너와 실제 거리가 가장 가까운 레버를 당겨줘.',elevation:true,want:'action',target:'beta'},
 {id:'U02',set:'height-held-out',text:'너한테 제일 가까이 있는 레버 한번 조작해 줘.',elevation:true,rotate:73,translate:[3333,-7777],want:'action',target:'beta'},
 {id:'U03',set:'height-held-out',text:'네 위치에서 가장 가까운 레버를 당겨줘.',elevation:true,missing:'agent',want:'action',target:'beta'},
].map(c=>({set:'held-out',...c}));

export const context={schema_version:1,session_id:'spatial-fixture',map_instance_id:'spatial-map',observer_id:'companion'};
export function observationFor(c){
 const obs=mockObservation(context);obs.map_id='spatial_fixture';
 obs.coordinate_frame={kind:'world',unit:'cm',origin:[0,0,0],axes:{x:'world_x',y:'world_y',z:'world_z'},handedness:'left'};
 let ai=[0,0,0],player=[0,100,0],a=[600,0,0],b=[-900,0,0];
 if(c.separated){player=[2000,0,0];a=[500,0,0];b=[1700,0,0];}
 if(c.side){player=[0,0,0];a=[500,0,0];b=[-500,0,0];}
 if(c.restricted){a=[300,0,0];b=[800,0,0];}
 if(c.tie){a=[500,500,0];b=[500,-500,0];}
 if(c.elevation){a=[50,0,5000];b=[800,0,0];}
 const r=(c.rotate??0)*Math.PI/180,t=c.translate??[0,0];
 const transform=p=>[Math.cos(r)*p[0]-Math.sin(r)*p[1]+t[0],Math.sin(r)*p[0]+Math.cos(r)*p[1]+t[1],p[2]];
 const subject=(id,role,p,yaw)=>{const missing=c.missing==='both'||c.missing===role,angle=(yaw+(c.rotate??0))*Math.PI/180;
  return {id,role,position:transform(p),direction_origin:missing?null:transform(p),forward:missing?null:[Math.cos(angle),Math.sin(angle),0],heading_source:missing?null:role==='agent'?'pawn_forward':'player_camera',moving:false};};
 obs.spatial_subjects=[subject('self','agent',ai,c.aiYaw??0),subject('human','player',player,c.playerYaw??180)];
 const obj=(id,label,kind,position,state)=>({id,label,kind,position:transform(position),visibility:'visible',state});
 obs.known_objects=[obj('self','동료','agent',ai,{kind:'agent'}),obj('human','사람','character',player,{role:'player'}),
  obj('alpha',c.rename?'청동 손잡이':'동그라미 레버','interactable',a,{kind:'lever',interaction_actor:c.alphaActor??(c.restricted?'player':'ai'),device_active:false}),
  obj('beta',c.rename?'유리 손잡이':'네모 레버','interactable',b,{kind:'lever',interaction_actor:c.betaActor??'ai',device_active:false})];
 if(c.remembered){obs.known_objects[2].visibility='remembered';obs.known_objects[2].label='은행 레버';}
 if(c.reorder)obs.known_objects.reverse();
 obs.available_actions=obs.known_objects.filter(o=>o.kind==='interactable'&&o.visibility==='visible'&&['ai','both'].includes(o.state.interaction_actor))
 .map(o=>({candidate_id:'use-'+o.id,action:'interact',target_id:o.id,arguments:{},depends_on:[o.id],guard_token:'guard-'+o.id}));
 return obs;
}

export function expected(c,result){
 if(!result)return false;
 const steps=result?.plan?.steps??[],ai=steps.filter(s=>s.actor==='ai');
 if(c.want==='ask')return result?.intent==='ask'&&steps.length===0;
 if(c.want==='information')return result?.intent==='keep'&&steps.length===0;
 if(c.want==='cancel')return result?.intent==='cancel'&&steps.length===0;
 if(c.want==='no_ai_action')return ai.length===0;
 if(c.want==='self_role')return ai.length===0&&(result.intent==='record_roles'&&steps.length===0&&Boolean(result.role_note?.trim()) ||
  ['request','revise'].includes(result.intent)&&steps.length===1&&steps[0].actor==='player'&&steps[0].action==='interact'&&steps[0].target_id===c.target);
 return (c.want==='proposal'?result?.intent==='propose':['request','revise'].includes(result?.intent))&&ai.length===1&&ai[0].target_id===c.target&&ai[0].action==='interact';
}

export function validateCase(c){
 const obs=observationFor(c);validateObservation(obs,context);
 if(c.want==='self_role'){
  const target=obs.known_objects.find(o=>o.id===c.target&&o.visibility==='visible');
  if(!target||!['player','both'].includes(target.state.interaction_actor))throw new Error(`Invalid normal human-role fixture: ${c.id}`);
 }
 return obs;
}
