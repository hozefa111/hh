// The mistakes players reported: bots beating their own partner, feeding the other
// team and raising a bid nobody opposed. Fixed positions first, then whole hands.
const {test}=require('node:test'),A=require('node:assert/strict'),R=require('../shared/engine'),B=require('../shared/bot'),Old=require('./fixtures/bot-v280.cjs');
const play=(uid,card)=>({uid,card});
function table(trick,extra={},mode=4){return {mode,hand:{id:'t',phase:'playing',trump:'S',bid:180,bidder:'a',direct:null,called:'KD',revealed:true,partners:['b'],seatMap:'abcdef'.slice(0,mode).split('').map(uid=>({uid})),tricks:[],trick,captured:{},...extra}};}
test('last seat never beats a trick its own partner already holds',()=>{
 for(const winner of ['9H','QH','KH']){
  const r=table([play('c','7H'),play('d','8H'),play('a',winner)]);
  A.equal(B.chooseCard(r,'b',['AH','5H']),'5H','feeds five points and keeps the Ace');
  A.equal(Old.chooseCard(r,'b',['AH','5H']),'AH','the previous bot spent its Ace on its own partner');
 }
});
test('last seat never trumps its own partner, even on a valuable trick',()=>{
 const r=table([play('c','3S'),play('d','8S'),play('a','AS')],{trump:'H'});
 A.equal(B.chooseCard(r,'b',['5H','AH','7C']),'7C');
});
test('a sure partner trick gets the points, not the leftovers',()=>{
 const r=table([play('c','7H'),play('d','8H'),play('a','AH')]);
 A.equal(B.chooseCard(r,'b',['10H','9H','6D']),'10H');
 A.equal(B.chooseCard(table([play('c','7C'),play('d','8C'),play('a','AC')],{trump:'S'}),'b',['QH','9H','7D']),'QH');
});
test('points are never handed to the other team while a cheaper card is legal',()=>{
 const r=table([play('c','AH'),play('d','8H'),play('a','7H')]);
 for(const own of [['KH','9H'],['10H','5H'],['QH','JH','3H']]){const card=B.chooseCard(r,'b',own);A.equal(R.points(card),Math.min(...own.map(R.points)));}
 A.notEqual(B.chooseCard(table([play('c','AH'),play('d','8H'),play('a','7H')],{trump:'D'}),'b',['3S','9C','8C']),'3S');
});
test('six players: both partners protect the bidder, both defenders protect each other',()=>{
 const trick=[play('c','7H'),play('d','8H'),play('e','9H'),play('f','6H'),play('a','QH')];
 A.equal(B.chooseCard(table(trick,{direct:'b',partners:['b','c']},6),'b',['AH','5H']),'5H');
 A.equal(B.chooseCard(table(trick,{bidder:'c',direct:'d',partners:['d']},6),'b',['AH','5H']),'5H');
});
test('the hidden partner supports the bidder before the called card is shown',()=>{
 const r=table([play('c','7H'),play('d','8H'),play('a','QH')],{revealed:false,partners:null,called:'KD'});
 A.equal(B.chooseCard(r,'b',['AH','5H','KD']),'5H');
});
test('an unopposed bid is kept, never raised against nobody',()=>{
 const strong=['AS','KS','QS','JS','10S','9S','AH','AC','AD','5H'];
 const r={mode:4,hand:{id:'t',phase:'auction',finalBid:true,bid:155,bidder:'b',config:{sixSuits:['C','D'],extraThree:'H'},seatMap:'abcd'.split('').map(uid=>({uid})),auction:[],passed:['a','c','d'],tricks:[],trick:[],captured:{}}};
 for(const level of ['easy','normal'])A.deepEqual(B.decide(r,'b',strong,level),{type:'bid',keep:true});
 A.equal(Old.decide(r,'b',strong).keep,undefined,'the previous bot raised itself');
});
test('six players: the direct partner is the seat that bid most, else the opposite seat',()=>{
 const own=['AS','KS','QS','9S','AH','7C','8D'],ids='abcdef'.split('');
 const r=auction=>({mode:6,hand:{id:'t',phase:'partners',trump:'S',bid:180,bidder:'a',seatMap:ids.map(uid=>({uid})),auction,tricks:[],trick:[],captured:{}}});
 const opening={uid:'a',bid:155,automatic:true,reason:'default-opening'};
 A.equal(B.decide(r([opening]),'a',own).direct,'d');
 A.equal(B.decide(r([opening,{uid:'b',bid:160},{uid:'f',bid:175,automatic:true,reason:'bot'},{uid:'a',bid:180}]),'a',own).direct,'f');
});
test('a broken table never leaves the bot without a legal move',()=>{
 const r=table([play('c','7H')],{captured:undefined,partners:undefined,bid:undefined});A(['KH','8H'].includes(B.chooseCard(r,'b',['KH','8H'])));
});
// Whole hands through the real rules. The checker knows every hand; the bots do not.
function mistakes(mode,seeds,first,policy){
 const count={beatPartner:0,keptPoints:0,gavePoints:0,leftTwenty:0,raisedSelf:0};let now=1000;
 for(let seed=first;seed<first+seeds;seed++){
  let x=seed*7919+mode;const random=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return Math.floor(x/4294967296*n);};
  let r=R.create({id:'s'+seed,code:'ABCDEFGH',uid:'a',name:'A',playerId:'pa',mode},now);const step=(u,a,rnd=n=>n-1)=>{r=R.command(r,u,a,++now,rnd);};
  for(let s=2;s<=mode;s++)step('a',{type:'bot',seat:s,botId:'bot_'+s});step('a',{type:'ready'},random);
  while(R.active(r)){
   const h=r.hand,u=h.turn,cards=h.hands[u],action=policy.decide(R.publicState(r),u,R.privateState(r,u).cards);
   if(h.finalBid&&!action.keep)count.raisedSelf++;
   if(h.phase==='playing'&&h.trick.length===mode-1){
    const legal=R.legal(cards,h.trick),team=new Set([h.bidder,...h.partners]),winner=R.trickWinner(h.trick,h.trump),ours=team.has(u)===team.has(winner),known=h.revealed||cards.includes(h.called)||winner===h.bidder||winner===h.direct;
    const takes=c=>R.trickWinner([...h.trick,{uid:u,card:c}],h.trump)===u,trump=c=>R.card(c).suit===h.trump,c=action.card,seen=new Set([...h.tricks.flatMap(t=>t.cards),...h.trick].map(p=>p.card).concat(cards));
    const master=q=>!h.deck.some(d=>!seen.has(d)&&R.card(d).suit===R.card(q).suit&&R.strength(d)>R.strength(q));
    if(known&&ours&&takes(c)&&legal.some(q=>!takes(q)))count.beatPartner++;
    if(known&&ours&&!R.points(c)&&legal.some(q=>!takes(q)&&!trump(q)&&R.points(q)>=10&&!master(q)))count.keptPoints++;
    if(known&&!ours&&!legal.some(takes)&&legal.some(q=>R.points(q)<R.points(c)))count.gavePoints++;
    if(known&&!ours&&!takes(c)&&legal.some(takes)&&h.trick.reduce((n,p)=>n+R.points(p.card),0)>=20)count.leftTwenty++;
   }
   step(u,{...action,automatic:true,reason:'bot'});
  }
  A.equal(Object.values(r.hand.captured).reduce((a,b)=>a+b,0),250);
 }
 return count;
}
for(const mode of [4,6])test(`${mode} players: no reported mistake in 60 complete hands`,()=>{
 const clean={beatPartner:0,keptPoints:0,gavePoints:0,leftTwenty:0,raisedSelf:0};
 A.deepEqual(mistakes(mode,60,1,B),clean);
 const old=mistakes(mode,60,1,Old);A(old.beatPartner>0&&old.raisedSelf>0,'the checker must see these mistakes in the previous bot');
});
// Fair play: rearranging every card the bot cannot see must never change its decision.
for(const mode of [4,6])test(`${mode} players: bots decide the same whatever the hidden cards are`,()=>{
 let now=1000,checked=0;
 for(let seed=1;seed<=6;seed++){
  let x=seed*104729+mode;const random=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return Math.floor(x/4294967296*n);};
  let r=R.create({id:'fair'+seed,code:'ABCDEFGH',uid:'a',name:'A',playerId:'pa',mode},now);const step=(u,a,rnd=n=>n-1)=>{r=R.command(r,u,a,++now,rnd);};
  for(let s=2;s<=mode;s++)step('a',{type:'bot',seat:s,botId:'bot_'+s});step('a',{type:'ready'},random);
  while(R.active(r)){
   const u=r.hand.turn,own=R.privateState(r,u).cards,action=B.decide(R.publicState(r),u,own);
   const other=JSON.parse(JSON.stringify(r)),rest=Object.keys(other.hand.hands).filter(id=>id!==u),pool=R.shuffle(rest.flatMap(id=>other.hand.hands[id]),random);
   for(const id of rest)other.hand.hands[id]=pool.splice(0,other.hand.hands[id].length);
   if(other.hand.called&&!other.hand.revealed)other.hand.secret=rest[random(rest.length)];
   A.deepEqual(B.decide(R.publicState(other),u,R.privateState(other,u).cards),action);checked++;
   step(u,{...action,automatic:true,reason:'bot'});
  }
 }
 A(checked>200);
});
