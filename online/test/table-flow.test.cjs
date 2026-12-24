// One person must never be able to stop, stall or enter a table by accident.
const {test}=require('node:test'),A=require('node:assert/strict'),R=require('../shared/engine'),B=require('../shared/bot'),{GameService}=require('../../functions/online/service');
let now=1000;const cmd=(r,u,a,at=++now)=>R.command(r,u,a,at,n=>n-1);
function table(mode=4){let r=R.create({id:'flow',code:'ABCDEFGH',uid:'a',name:'Admin',playerId:'pa',mode},now);for(let s=2;s<=mode;s++){r=cmd(r,'u'+s,{type:'join',playerId:'p'+s,name:'P'+s});r=cmd(r,'u'+s,{type:'claimSeat',seat:s});}for(let s=2;s<=mode;s++)r=cmd(r,'u'+s,{type:'ready'});return cmd(r,'a',{type:'ready'});}
const away=(r,u)=>cmd(r,u,{type:'presence',connected:false}),back=(r,u)=>cmd(r,u,{type:'presence',connected:true});
test('the game plays on by itself when the missing player returns',()=>{for(const mode of [4,6]){
 let r=table(mode);const hands=JSON.stringify(r.hand.hands),turn=r.hand.turn;r=away(r,'u3');A(r.paused);r=back(r,'u3');
 A.equal(r.paused,false);A.equal(r.pauseReason,null);A.equal(r.hand.turn,turn);A.equal(JSON.stringify(r.hand.hands),hands);A(r.hand.deadline>now);
}});
test('with two players away the game waits for both',()=>{let r=table();r=away(r,'u3');r=away(r,'u4');r=back(r,'u3');A(r.paused);r=back(r,'u4');A.equal(r.paused,false);});
test('remaining time is kept, with at least ten seconds after a return',()=>{
 let r=table();const start=r.hand.deadline;r=R.command(r,'u2',{type:'presence',connected:false},start-20000,n=>0);r=R.command(r,'u2',{type:'presence',connected:true},start+5000,n=>0);A.equal(r.hand.deadline,start+5000+20000);
 r=table();const late=r.hand.deadline;r=R.command(r,'u2',{type:'presence',connected:false},late-1000,n=>0);r=R.command(r,'u2',{type:'presence',connected:true},late+5000,n=>0);A.equal(r.hand.deadline,late+5000+10000);
});
test("the admin's own pause is never lifted by a reconnect",()=>{
 let r=cmd(table(),'a',{type:'pause'});r=away(r,'u3');r=back(r,'u3');A(r.paused);A.equal(r.pauseReason,'admin');A.throws(()=>cmd(r,'u3',{type:'resume'}),/admin/);A.equal(cmd(r,'a',{type:'resume'}).paused,false);
});
test('choosing Hukum and partners has a 60 second limit, then a sensible choice is made',()=>{for(const mode of [4,6]){
 let r=table(mode);while(r.hand.phase==='auction')r=cmd(r,r.hand.turn,{type:'bid',...(r.hand.finalBid?{keep:true}:{pass:true})});
 for(const phase of ['trump','partners']){
  A.equal(r.hand.phase,phase);A.equal(r.hand.deadline,now+60000);const u=r.hand.turn,own=r.hand.hands[u],action=B.timeout(R.publicState(r),u,own);
  A.equal(action.type,phase);if(phase==='partners')A(!own.includes(action.called));now=r.hand.deadline;r=cmd(r,u,{...action,automatic:true,reason:'timeout'},now);
 }
 A.equal(r.hand.phase,'playing');
}});
async function service(){let r=R.create({id:'cf2_public',code:'V2SECRET',uid:'a',name:'Admin',playerId:'pa',mode:4},1000),n=0;const store={profile:async id=>({name:id}),lookup:async code=>code===r.code?r.id:null,transact:async(id,key,print,fn)=>{const out=fn(r);if(out.next)r=out.next;return out.result;}},game=new GameService(store,{random:k=>k-1,id:()=>'x'+(++n),code:()=>'V2SECRET',clock:()=>1000});
 const join=(uid,extra={})=>game.execute({uid},{commandId:'command_'+(++n),action:{type:'join',playerId:'p_'+uid},...extra});return {join,get room(){return r;}};}
test('a public room id does not open the table; the room code does',async()=>{
 const f=await service();
 await A.rejects(f.join('stranger',{roomId:'cf2_public'}),/room code/);
 await A.rejects(f.join('stranger',{roomId:'cf2_public',code:'V2WRONG2'}),/room code/);A.equal(f.room.members.stranger,undefined);
 await f.join('friend',{code:'v2secret'});A(f.room.members.friend.approved);
 await f.join('friend',{roomId:'cf2_public'});A(f.room.members.friend.connected,'someone already inside can return without typing the code');
});
