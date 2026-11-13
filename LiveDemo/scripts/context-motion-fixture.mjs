import {mockObservation} from '../src/coordinator/mock.mjs';

// Synthetic transport stress fixture, not a production map adapter.
export function contextMotionObservation(context, revision, elapsedMs, {dynamic=true,objectCount=6}={}) {
  const o=mockObservation(context,{revision});o.map_id='transport_motion';o.available_actions=[];
  const angle=elapsedMs/1000*.3,position=[100+elapsedMs/500,80*Math.sin(angle),90];
  const open=dynamic && elapsedMs>=28000 && elapsedMs<40000;
  o.known_objects=[
    {id:'guide',label:'안내자',kind:'agent',position:[0,0,90],state:{}},
    {id:'visitor',label:'사람',kind:'character',position,state:{role:'player'}},
    {id:'door',label:'회색 문',kind:'door',position:[600,0,0],state:{open}},
    {id:'panel',label:'노란 장치',kind:'panel',position:[250,500,0],state:{active:open}},
    {id:'cargo',label:'보관함',kind:'cargo',position:[350+30*Math.cos(angle),-100,20],state:{sealed:true}},
    {id:'lamp',label:'표시등',kind:'lamp',position:[450,200,150],state:{on:false}},
  ].map(object=>({...object,visibility:'visible'}));
  for(let i=6;i<objectCount;i++)o.known_objects.push({id:`display_${i}`,label:`Display ${i}`,kind:'cargo',visibility:'visible',
    position:[(i-5)*180,300+i*40,20],state:{sealed:true}});
  o.spatial_subjects=[
    {id:'guide',role:'agent',position:[0,0,90],direction_origin:[0,0,90],forward:[1,0,0],heading_source:'pawn_forward',moving:false},
    {id:'visitor',role:'player',position,direction_origin:position.map((x,i)=>x+(i===2?60:0)),
      forward:[Math.cos(angle),Math.sin(angle),0],heading_source:'player_camera',moving:true},
  ];
  for(const object of o.known_objects) {
    const dx=(object.position[0]-position[0])/100,dy=(object.position[1]-position[1])/100;
    object.view_context={player_distance_m:Math.hypot(dx,dy,(object.position[2]-position[2])/100),
      player_right_m:-Math.sin(angle)*dx+Math.cos(angle)*dy,player_forward_m:Math.cos(angle)*dx+Math.sin(angle)*dy};
  }
  return o;
}
