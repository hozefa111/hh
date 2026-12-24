(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./engine'));else root.KaliBot=factory(root.KaliRules);})(typeof globalThis!=='undefined'?globalThis:this,function(R){
'use strict';
// Input contract: publicState + ONLY this participant's remaining cards. No IO,
// randomness, canonical deal, secret-holder lookup or persistent cross-room memory.
const low=(a,b)=>R.points(a)-R.points(b)||R.strength(a)-R.strength(b)||R.SUITS.indexOf(R.card(a).suit)-R.SUITS.indexOf(R.card(b).suit);
const sum=cards=>cards.reduce((n,c)=>n+R.points(c),0);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
function observation(room,uid,cards){
 const h=room.hand,ids=h.seatMap.map(p=>p.uid),played=new Set(),voids=Object.fromEntries(ids.map(id=>[id,new Set()]));
 for(const trick of [...h.tricks,{cards:h.trick}]){
  if(!trick.cards.length)continue;const lead=R.card(trick.cards[0].card).suit;
  for(const p of trick.cards){played.add(p.card);if(R.card(p.card).suit!==lead)voids[p.uid].add(lead);}
 }
 const known=new Set([h.bidder,h.direct,...(h.revealed?(h.partners||[]):[]),...(cards.includes(h.called)?[uid]:[])].filter(Boolean));
 // A holder knows its own membership before reveal. Nobody else is told it.
 const resolved=!!h.revealed||cards.includes(h.called),onBidTeam=known.has(uid);
 const candidates=ids.filter(id=>id!==h.bidder&&id!==uid);
 const bidProbability=id=>known.has(id)?1:id===uid||resolved?0:1/Math.max(1,candidates.length);
 const teammate=id=>id===uid?1:onBidTeam?bidProbability(id):1-bidProbability(id);
 const unknown=R.deck(room.mode,h.config).filter(c=>!played.has(c)&&!cards.includes(c));
 const start=ids.indexOf(uid),later=Array.from({length:room.mode-h.trick.length-1},(_,i)=>ids[(start+i+1)%ids.length]);
 const captured=h.captured||{},taken=Object.values(captured).reduce((a,b)=>a+b,0),remaining=Math.max(0,250-taken);
 const teamCaptured=ids.reduce((n,id)=>n+(captured[id]||0)*(onBidTeam?bidProbability(id):1-bidProbability(id)),0);
 // Opponents need strictly more than 250-bid; no scoreboard formula is changed.
 const target=onBidTeam?h.bid:251-h.bid,need=Math.max(0,(target||155)-teamCaptured);
 const urgency=need===0?0.8:clamp(0.8+need/Math.max(1,remaining),0.8,1.8);
 return {h,uid,cards,ids,voids,unknown,later,teammate,urgency,remaining,need};
}
// Hypergeometric P(at least one success), sampling without replacement. Public
// voids and hand counts constrain the pool; no real unseen card is inspected.
function hasAny(pool,count,predicate){
 const n=pool.length,k=pool.filter(predicate).length,m=Math.min(n,Math.max(0,count));if(!k||!m)return 0;
 let none=1;for(let i=0;i<m;i++){if(n-k-i<=0)return 1;none*=(n-k-i)/(n-i);}return 1-none;
}
function threat(o,id,trick){
 const {h,voids}=o,lead=R.card(trick[0].card).suit,winner=R.trickWinner(trick,h.trump),winning=trick.find(p=>p.uid===winner).card;
 const pool=o.unknown.filter(c=>!voids[id].has(R.card(c).suit)&&(!h.revealed||!h.secret||id===h.secret||c!==h.called));
 const count=h.counts?.[id]??Math.max(1,Math.ceil(o.unknown.length/(o.ids.length-1)));
 const wins=c=>R.trickWinner([...trick,{uid:id,card:c}],h.trump)===id;
 const follow=hasAny(pool,count,c=>R.card(c).suit===lead&&wins(c));
 if(lead===h.trump)return follow;
 const noLead=1-hasAny(pool,count,c=>R.card(c).suit===lead);
 const off=pool.filter(c=>R.card(c).suit!==lead);
 // A ruff requires being void in the led suit, even when a high trump is held.
 const ruff=hasAny(off,count,c=>R.card(c).suit===h.trump&&wins(c));
 // The two cases are disjoint. A trump already winning cannot lose to led suit.
 return clamp((R.card(winning).suit===h.trump?0:follow)+noLead*ruff,0,1);
}
function controlCost(o,card){
 const suit=R.card(card).suit,higher=o.unknown.filter(c=>R.card(c).suit===suit&&R.strength(c)>R.strength(card)).length;
 const future=Math.max(0,o.cards.length-1)/Math.max(1,o.cards.length);
 const control=higher===0?6:higher===1?3:higher===2?1.2:0.2;
 // Small trumps also have future ruffing value. Preserve the last high trump in
 // quiet tricks, but a valuable capture or urgent contract can outweigh cost.
 return future*(control+(suit===o.h.trump?4+R.strength(card)*0.45:0));
}
function evaluate(o,card){
 const trick=[...o.h.trick,{uid:o.uid,card}],winner=R.trickWinner(trick,o.h.trump);
 let secure=o.teammate(winner);
 for(const id of o.later)secure*=1-(1-o.teammate(id))*threat(o,id,trick);
 const pot=sum(trick.map(p=>p.card));
 // Unplayed seats commonly contribute point cards. Do not value an empty lead
 // as an empty finished trick. A won trick also grants the next lead.
 const futurePoints=o.later.length*4;
 // Own points could still be captured later if saved; discount their immediate
 // donation value so an extra five points does not waste a master trump.
 const immediate=pot-R.points(card)*0.4+futurePoints;
 const score=(2*secure-1)*immediate*o.urgency+secure*4-controlCost(o,card);
 return {card,score,teamWinProbability:secure,points:pot,preservationCost:controlCost(o,card)};
}
function assess(room,uid,cards){const o=observation(room,uid,cards);return R.legal(cards,o.h.trick).map(c=>evaluate(o,c)).sort((a,b)=>b.score-a.score||low(a.card,b.card));}
// Rule-of-thumb card: the look-ahead's starting point and its fallback.
function basicCard(room,uid,cards){
 const legal=R.legal(cards,room.hand.trick);if(legal.length===1)return legal[0];
 if(!room.hand.trick.length){
  const o=observation(room,uid,cards),masters=legal.filter(c=>!o.unknown.some(x=>R.card(x).suit===R.card(c).suit&&R.strength(x)>R.strength(c)));
  const safe=masters.filter(c=>R.card(c).suit===o.h.trump||!o.ids.some(id=>id!==uid&&o.teammate(id)<1&&o.voids[id].has(R.card(c).suit)));
  if(safe.length)return safe.sort((a,b)=>R.points(b)-R.points(a)||low(a,b))[0];
  return legal.sort(low)[0];
 }
 return assess(room,uid,cards)[0].card;
}
// ---- Look-ahead ------------------------------------------------------------
// Imagine deals that fit everything this seat can see, play each one out with
// quick rules and compare the results. Cards are numbers here (suit * 11 + rank)
// and a hand is four bit masks per seat, so a decision stays near a millisecond.
// Work is bounded by counts, not by a clock: Workers freeze timers while running.
const WORK=7000,PLAN_DEALS=24,CALL_DEALS=40,MARGIN=0.03,CONFIDENT=0.5,BIDDER_TRUMP=3;
const SPAN=R.RANKS.length,CODE={},NAME=[],POINTS=[];
R.SUITS.forEach((suit,s)=>R.RANKS.forEach((rank,r)=>{const code=s*SPAN+r;CODE[rank+suit]=code;NAME[code]=rank+suit;POINTS[code]=R.points(rank+suit);}));
const suitOf=code=>code/SPAN|0,bit=code=>1<<(code%SPAN),topRank=mask=>31-Math.clz32(mask),lowRank=mask=>31-Math.clz32(mask&-mask);
const beats=(a,b,trump)=>suitOf(a)===suitOf(b)?a>b:suitOf(a)===trump;
// Same table and same cards always give the same decision, including on a retry.
function seeded(text){let x=2166136261;for(let i=0;i<text.length;i++)x=Math.imul(x^text.charCodeAt(i),16777619);x=x>>>0||1;return()=>{x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;return x/4294967296;};}
// Everything this seat may know, as numbers. No hidden hand is read anywhere.
function seatView(room,uid,cards){
 const h=room.hand,ids=h.seatMap.map(p=>p.uid),seat=Object.fromEntries(ids.map((id,i)=>[id,i])),n=ids.length,me=seat[uid],voids=new Int32Array(n),seen=new Set();
 for(const trick of [...h.tricks,{cards:h.trick}])for(const p of trick.cards){const code=CODE[p.card],lead=suitOf(CODE[trick.cards[0].card]);seen.add(code);if(suitOf(code)!==lead)voids[seat[p.uid]]|=1<<lead;}
 const mine=cards.map(c=>CODE[c]),deck=R.deck(room.mode,h.config).map(c=>CODE[c]),unseen=deck.filter(c=>!seen.has(c)&&!mine.includes(c));
 const need=new Int32Array(n).fill(cards.length);need[me]=0;for(const p of h.trick)need[seat[p.uid]]=cards.length-1;
 return {h,ids,seat,n,me,voids,mine,deck,unseen,need,tricksLeft:cards.length,trump:R.SUITS.indexOf(h.trump),bidder:seat[h.bidder],direct:h.direct?seat[h.direct]:-1,called:h.called?CODE[h.called]:-1};
}
// The bidding team when it is known here, otherwise how likely each seat is to
// hold the called card: feeding the bidder hints at a partner, beating them does not.
function teamKnowledge(v){
 const {h,me}=v;
 if(h.revealed)return {team:new Set([v.bidder,...(h.partners||[]).map(id=>v.seat[id])])};
 if(v.mine.includes(v.called))return {team:new Set([v.bidder,v.direct,me].filter(q=>q>=0))};
 const holder=new Float64Array(v.n);
 for(let q=0;q<v.n;q++)if(q!==me&&q!==v.bidder&&!(v.voids[q]>>suitOf(v.called)&1))holder[q]=v.need[q];
 for(const trick of [...h.tricks,{cards:h.trick}])for(let k=1;k<trick.cards.length;k++){
  const q=v.seat[trick.cards[k].uid];if(!holder[q]||q===v.direct)continue;
  const leader=v.seat[R.trickWinner(trick.cards.slice(0,k),h.trump)];if(leader!==v.bidder&&leader!==v.direct)continue;
  const took=R.trickWinner(trick.cards.slice(0,k+1),h.trump)===trick.cards[k].uid;
  holder[q]*=took?0.4:R.points(trick.cards[k].card)>=10?2.5:0.7;
 }
 return {holder};
}
// Returns fill(hands): one random deal of the unseen cards that respects hand
// sizes, suits a seat has shown it lacks, and the called card's possible holders.
function dealer(v,knowledge,random){
 const {n,unseen,need,voids}=v,space=new Int32Array(n+1),spare=Math.max(0,unseen.length-need.reduce((a,b)=>a+b,0)),order=unseen.map((_,i)=>i);
 const choices=unseen.map(c=>{let k=0;for(let q=0;q<n;q++)if(need[q]>0&&!(voids[q]>>suitOf(c)&1))k++;return Math.max(1,k);});
 const odds=knowledge.holder,total=odds?odds.reduce((a,b)=>a+b,0):0;
 return hands=>{
  for(let attempt=0;attempt<8;attempt++){
   const strict=attempt<6;let holder=-1,fits=true;hands.fill(0);for(const c of v.mine)hands[v.me*4+suitOf(c)]|=bit(c);
   for(let q=0;q<n;q++)space[q]=need[q];space[n]=spare;
   if(total>0){let x=random()*total;for(let q=0;q<n;q++)if(odds[q]){holder=q;x-=odds[q];if(x<0)break;}hands[holder*4+suitOf(v.called)]|=bit(v.called);space[holder]--;}
   for(let i=order.length-1;i>0;i--){const j=random()*(i+1)|0,t=order[i];order[i]=order[j];order[j]=t;}
   // Cards that fit the fewest seats go first, so late cards rarely get stuck.
   for(let level=1;level<=n&&fits;level++)for(const i of order){
    const card=unseen[i],s=suitOf(card);if(choices[i]!==level||card===v.called&&holder>=0)continue;
    const weight=q=>space[q]>0&&(!strict||!(voids[q]>>s&1))?space[q]*(q===v.bidder&&s===v.trump?BIDDER_TRUMP:1):0;
    let sum=space[n];for(let q=0;q<n;q++)sum+=weight(q);if(sum<=0){fits=false;break;}
    let x=random()*sum,to=-1;for(let q=0;q<n&&x>=0;q++){const w=weight(q);if(w){x-=w;to=q;}}if(x>=0&&space[n]>0)to=n;
    space[to]--;if(to<n)hands[to*4+s]|=bit(card);
   }
   if(fits)return {holder};
  }
  return null;
 };
}
function lowestCard(hands,seat,trump,withTrump){let best=-1,cost=Infinity;for(let s=0;s<4;s++){if(s===trump&&!withTrump)continue;for(let m=hands[seat*4+s];m;m&=m-1){const c=s*SPAN+lowRank(m),x=POINTS[c]*20+c%SPAN+(s===trump?60:0);if(x<cost){cost=x;best=c;}}}return best;}
function canBeat(hands,seat,lead,best,trump){
 const follow=hands[seat*4+lead],bestSuit=suitOf(best);if(follow)return bestSuit===lead&&topRank(follow)>best%SPAN;
 const ruff=lead===trump?0:hands[seat*4+trump];return !!ruff&&(bestSuit!==trump||topRank(ruff)>best%SPAN);
}
// Quick sensible move inside an imagined deal, where every hand is visible.
function quickMove(n,hands,team,trump,cards,seats,count,seat){
 const side=team[seat],threat=(later,card,lead)=>{for(let k=1;k<=later;k++){const q=(seat+k)%n;if(team[q]!==side&&canBeat(hands,q,lead,card,trump))return true;}return false;};
 if(!count){ // Lead a card nobody can beat, best points first; otherwise the lowest.
  let best=-1,value=-Infinity;
  for(let s=0;s<4;s++){const m=hands[seat*4+s];if(!m)continue;const r=topRank(m);let beaten=false,drawing=false;
   for(let q=0;q<n&&!beaten;q++){if(q===seat)continue;const other=hands[q*4+s];if(other>>r)beaten=true;if(team[q]!==side){if(s===trump)drawing=drawing||!!other;else if(!other&&hands[q*4+trump])beaten=true;}}
   if(beaten)continue;const c=s*SPAN+r,x=POINTS[c]+(s===trump?(drawing?6:-8):4);if(x>value){value=x;best=c;}}
  if(best<0)best=lowestCard(hands,seat,trump,false);return best<0?lowestCard(hands,seat,trump,true):best;
 }
 const lead=suitOf(cards[0]),later=n-count-1,follow=hands[seat*4+lead];let top=0,pot=POINTS[cards[0]];
 for(let i=1;i<count;i++){pot+=POINTS[cards[i]];if(beats(cards[i],cards[top],trump))top=i;}
 const best=cards[top];
 if(team[seats[top]]===side&&!threat(later,best,lead)){ // Our trick: add points, keep trumps and high cards.
  let gift=-1,value=-Infinity;for(let s=0;s<4;s++){if(follow&&s!==lead)continue;for(let m=hands[seat*4+s];m;m&=m-1){const c=s*SPAN+lowRank(m),x=POINTS[c]*4-(c%SPAN)*1.5-(s===trump&&lead!==trump?30:0)-(beats(c,best,trump)?6:0);if(x>value){value=x;gift=c;}}}return gift;
 }
 if(!follow||suitOf(best)===lead){ // Take it with the cheapest card that will hold.
  const s=follow?lead:trump;let take=-1,cost=Infinity;for(let m=hands[seat*4+s];m;m&=m-1){const c=s*SPAN+lowRank(m);if(!beats(c,best,trump)||threat(later,c,lead))continue;const x=c%SPAN-(POINTS[c]>=10?4:POINTS[c]?1:0);if(x<cost){cost=x;take=c;}}
  if(take>=0&&(follow||pot+POINTS[take]+later*4>=5))return take;
 }
 if(follow){let give=-1,cost=Infinity;for(let m=follow;m;m&=m-1){const c=lead*SPAN+lowRank(m),x=POINTS[c]*20+c%SPAN;if(x<cost){cost=x;give=c;}}return give;}
 const spare=lowestCard(hands,seat,trump,false);return spare<0?lowestCard(hands,seat,trump,true):spare;
}
// Plays an imagined deal to its end and returns the bidding team's points.
function playOut(n,hands,team,trump,cards,seats,count,turn,tricksLeft,points){
 for(;;){
  if(count===n){let top=0,pot=POINTS[cards[0]];for(let i=1;i<n;i++){pot+=POINTS[cards[i]];if(beats(cards[i],cards[top],trump))top=i;}turn=seats[top];if(team[turn])points+=pot;if(!--tricksLeft)return points;count=0;}
  const c=quickMove(n,hands,team,trump,cards,seats,count,turn);hands[turn*4+suitOf(c)]&=~bit(c);cards[count]=c;seats[count++]=turn;turn=(turn+1)%n;
 }
}
// Plays every partner expects once a trick is certain, whatever the estimate says:
// never beat your own side's sure trick, feed it points, never hand the other side
// points while holding a cheaper card, and always take a trick worth 20 or more.
function tableSense(v,knowledge,legal){
 const {h,me,n}=v,trick=h.trick;if(!trick.length)return legal;
 const onBid=q=>q===v.bidder||q===v.direct;
 const side=q=>q===me?1:knowledge.team?+(knowledge.team.has(q)===knowledge.team.has(me)):onBid(q)?+onBid(me):knowledge.holder[q]?0.5:+!onBid(me); // 1 ours, 0 theirs
 let top=trick[0];for(const p of trick)if(beats(CODE[p.card],CODE[top.card],v.trump))top=p;
 const best=CODE[top.card],winner=side(v.seat[top.uid]);if(winner===0.5)return legal;
 const takes=c=>beats(CODE[c],best,v.trump),cheapest=()=>{const low=Math.min(...legal.map(R.points));return legal.filter(c=>R.points(c)===low);};
 const after=[];for(let k=1;k<n-trick.length;k++)after.push((me+k)%n);
 if(winner){
  if(after.some(q=>side(q)!==1&&v.unseen.some(c=>!(v.voids[q]>>suitOf(c)&1)&&beats(c,best,v.trump))))return legal;
  const under=legal.filter(c=>!takes(c)),plain=under.filter(c=>suitOf(CODE[c])!==v.trump);if(!under.length)return legal;
  // Point cards that could still be lost later must be given now; a card that is
  // already the highest left in its suit may be given or kept to win its own trick.
  const loses=c=>v.unseen.some(u=>suitOf(u)===suitOf(CODE[c])&&u>CODE[c]),most=Math.max(0,...plain.filter(loses).map(R.points));
  return most?plain.filter(c=>R.points(c)>=most||R.points(c)&&!loses(c)):plain.length?plain:under;
 }
 const winning=legal.filter(takes);if(!winning.length)return after.every(q=>side(q)===0)?cheapest():legal;
 return !after.length&&trick.reduce((sum,p)=>sum+R.points(p.card),0)>=20?winning:legal;
}
function lookAhead(room,uid,cards){
 const v=seatView(room,uid,cards),{h,n,me}=v,knowledge=teamKnowledge(v),allowed=tableSense(v,knowledge,R.legal(cards,h.trick)),codes=allowed.map(c=>CODE[c]).sort((a,b)=>a-b);
 // Neighbours with equal points and nothing unseen between them are one choice.
 const outside=new Set([...v.unseen,...h.trick.map(p=>CODE[p.card])]),options=[];
 for(const c of codes){const p=options[options.length-1];let same=p!==undefined&&suitOf(p)===suitOf(c)&&POINTS[p]===POINTS[c]&&c!==v.called&&p!==v.called;for(let k=p+1;same&&k<c;k++)if(outside.has(k))same=false;if(!same)options.push(c);}
 if(options.length===1)return NAME[options[0]];
 const usual=CODE[basicCard(room,uid,cards)];let anchor=-1;options.forEach((c,k)=>{if(suitOf(c)===suitOf(usual)&&POINTS[c]===POINTS[usual]&&c<=usual&&allowed.includes(NAME[usual]))anchor=k;});
 const random=seeded([h.id,uid,h.tricks.length,...h.trick.map(p=>p.card),...cards].join()),fill=dealer(v,knowledge,random),deal=new Int32Array(n*4),hands=new Int32Array(n*4),team=new Uint8Array(n),table=new Int32Array(n),seats=new Int32Array(n);
 const value=new Float64Array(options.length),spread=new Float64Array(options.length),row=new Float64Array(options.length),held=v.ids.map(id=>h.captured?.[id]||0);let deals=0;
 // Long early decisions sample fewer deals, short late ones more: the work stays level.
 const sample=Math.max(14,Math.min(48,Math.round(WORK/(options.length*v.tricksLeft*n))));
 for(let d=0;d<sample;d++){
  const result=fill(deal);if(!result)continue;deals++;
  for(let q=0;q<n;q++)team[q]=knowledge.team?+knowledge.team.has(q):+(q===v.bidder||q===v.direct||q===result.holder);
  const start=held.reduce((sum,p,q)=>sum+(team[q]?p:0),0);
  options.forEach((c,k)=>{
   hands.set(deal);hands[me*4+suitOf(c)]&=~bit(c);h.trick.forEach((p,i)=>{table[i]=CODE[p.card];seats[i]=v.seat[p.uid];});table[h.trick.length]=c;seats[h.trick.length]=me;
   const over=playOut(n,hands,team,v.trump,table,seats,h.trick.length+1,(me+1)%n,v.tricksLeft,start)-(h.bid||155)+0.5,made=1/(1+Math.exp(-over/12))+over/1000;
   row[k]=team[me]?made:-made;
  });
  const base=anchor<0?0:row[anchor];row.forEach((x,k)=>{value[k]+=x-base;spread[k]+=(x-base)**2;});
 }
 if(!deals)throw new Error('No deal fits the table');
 let best=0;for(let k=1;k<options.length;k++)if(value[k]>value[best]+1e-9)best=k;
 if(anchor>=0&&best!==anchor){ // Leave the usual play only for a clear, repeatable gain.
  const gain=value[best]/deals,noise=Math.sqrt(Math.max(0,spread[best]/deals-gain*gain)/deals);if(!(gain>=MARGIN&&gain>=noise))best=anchor;
 }
 return NAME[options[best]];
}
function chooseCard(room,uid,cards){
 const legal=R.legal(cards,room.hand.trick);if(legal.length===1)return legal[0];
 // A bot must always move: any surprise in the look-ahead falls back to the old rule.
 try{const card=lookAhead(room,uid,cards);if(legal.includes(card))return card;}catch(e){}
 return basicCard(room,uid,cards);
}
// ---- Contract: play whole imagined hands as the bidder ----------------------
function planner(room,uid,cards,count){
 const v=seatView(room,uid,cards),{n,me}=v;v.bidder=me;v.trump=-1;v.called=-1;
 const fill=dealer(v,{},seeded([v.h.id,uid,...cards].join())),deals=[],hands=new Int32Array(n*4),team=new Uint8Array(n),table=new Int32Array(n),seats=new Int32Array(n);
 for(let d=0;d<count;d++){const deal=new Int32Array(n*4);if(fill(deal))deals.push(deal);}
 // Share of imagined hands in which this contract is made, smoothed.
 return {v,chance(trump,called,direct,bid){let sum=0;for(const deal of deals){hands.set(deal);for(let q=0;q<n;q++)team[q]=+(q===me||q===direct||!!(deal[q*4+suitOf(called)]&bit(called)));sum+=1/(1+Math.exp((bid-0.5-playOut(n,hands,team,trump,table,seats,0,me,v.tricksLeft,0))/10));}return deals.length?sum/deals.length:0;}};
}
// Six players: ask the seat that showed the most strength in the bidding.
function directSeat(v){let best=(v.me+(v.n>>1))%v.n,high=0;for(const a of v.h.auction||[]){const q=v.seat[a.uid];if(q!==v.me&&a.bid>high&&(!a.automatic||a.reason==='bot')){high=a.bid;best=q;}}return best;}
// Highest missing trump first, then the highest missing card of each other suit.
function callOptions(v,trump){
 const missing=s=>v.deck.filter(c=>suitOf(c)===s&&!v.mine.includes(c)).sort((a,b)=>b-a),length=s=>v.mine.filter(c=>suitOf(c)===s).length;
 const sides=[0,1,2,3].filter(s=>s!==trump&&missing(s).length).sort((a,b)=>missing(b)[0]%SPAN-missing(a)[0]%SPAN||length(b)-length(a)).map(s=>missing(s)[0]);
 return {trumps:missing(trump).slice(0,2),sides};
}
function wantsBid(room,uid,cards,bid){
 const plan=planner(room,uid,cards,PLAN_DEALS),trump=R.SUITS.indexOf(handStrength(room,cards)[0].suit),direct=room.mode===6?directSeat(plan.v):-1,{trumps,sides}=callOptions(plan.v,trump);
 return [trumps[0],sides[0]].some(c=>c!==undefined&&plan.chance(trump,c,direct,bid)>=CONFIDENT);
}
function choosePartners(room,uid,cards){
 const plan=planner(room,uid,cards,CALL_DEALS),trump=R.SUITS.indexOf(room.hand.trump),direct=room.mode===6?directSeat(plan.v):-1,{trumps,sides}=callOptions(plan.v,trump);let called=-1,best=-1;
 // The first call is the usual one, the highest missing trump. Another must be clearly better.
 for(const c of new Set([...trumps,...sides,...(cards.includes('3S')?[]:[CODE['3S']])])){const chance=plan.chance(trump,c,direct,room.hand.bid);if(called<0||chance>best){best=called<0?chance+MARGIN:chance;called=c;}}
 return {called:NAME[called],...(room.mode===6?{direct:plan.v.ids[direct]}:{})};
}
function handStrength(room,cards){
 return R.SUITS.map(suit=>{
  const suited=cards.filter(c=>R.card(c).suit===suit),others=R.SUITS.filter(s=>s!==suit).map(s=>cards.filter(c=>R.card(c).suit===s));
  const sequence=R.RANKS.slice().reverse().filter(rank=>R.deck(room.mode,room.hand.config).includes(rank+suit));let top=0;
  for(const rank of sequence){if(!suited.includes(rank+suit))break;top++;}
  const trumpControls=suited.reduce((n,c)=>n+(R.card(c).rank==='A'?1:R.card(c).rank==='K'?0.7:R.card(c).rank==='Q'?0.45:0.12),0);
  const outsideControls=others.reduce((n,cs)=>n+(cs.some(c=>R.card(c).rank==='A')?0.9:0)+(cs.some(c=>R.card(c).rank==='K')&&cs.some(c=>R.card(c).rank==='A')?0.45:0),0);
  const ruffs=others.reduce((n,cs)=>n+(cs.length===0?0.65:cs.length===1?0.25:0),0)*Math.min(1,suited.length/3);
  const tricks=trumpControls+outsideControls+ruffs+Math.max(0,suited.length-(room.mode===4?3:2))*0.35+top*0.25;
  const value=tricks*22+suited.length*2+sum(suited)*0.12;
  // Partners contribute, but their cards are unknown; discount that expectation
  // and do not assume the six-player called partner is a distinct third player.
  const support=room.mode===4?70:85,limit=clamp(5*Math.floor((support+value-10)/5),155,230);
  return {suit,value,limit};
 }).sort((a,b)=>b.value-a.value||R.SUITS.indexOf(a.suit)-R.SUITS.indexOf(b.suit));
}
function basicPartners(room,uid,cards){
 const h=room.hand,eligible=R.deck(room.mode,h.config).filter(c=>!cards.includes(c));
 // Prefer a missing top trump/control to connect to a useful hand, not the
 // 30-point low-strength 3 merely because its point value is highest.
 const value=c=>(R.card(c).suit===h.trump?8:0)+R.strength(c)*2+R.points(c)*0.12;
 eligible.sort((a,b)=>value(b)-value(a)||a.localeCompare(b));
 const seats=h.seatMap,idx=seats.findIndex(p=>p.uid===uid),direct=seats[(idx+Math.floor(seats.length/2))%seats.length].uid;
 return {called:eligible[0],...(room.mode===6?{direct}:{})};
}
function decide(room,uid,cards,difficulty='normal'){
 const h=room.hand,easy=difficulty==='easy';
 if(h.phase==='auction'){
  // Everyone else has passed: raising an unopposed bid only makes it harder to win.
  if(h.finalBid)return {type:'bid',keep:true};
  const next=h.bid+5;let raise=false;
  if(next<=250&&easy){
   const best=Math.max(...R.SUITS.map(s=>{const cs=cards.filter(c=>R.card(c).suit===s);return cs.length*5+cs.filter(c=>['A','K','Q'].includes(R.card(c).rank)).length*7;}));
   raise=h.bid<Math.min(170,155+5*Math.max(0,Math.floor((best-30)/5)));
  }else if(next<=250){
   try{raise=wantsBid(room,uid,cards,next);}catch(e){raise=h.bid<handStrength(room,cards)[0].limit;}
  }
  return raise?{type:'bid',bid:next}:{type:'bid',pass:true};
 }
 if(h.phase==='trump')return {type:'trump',suit:handStrength(room,cards)[0].suit};
 if(h.phase==='partners'){
  if(!easy)try{return {type:'partners',...choosePartners(room,uid,cards)};}catch(e){}
  return {type:'partners',...basicPartners(room,uid,cards)};
 }
 if(h.phase==='playing')return {type:'play',card:easy?R.legal(cards,h.trick).sort(low)[0]:chooseCard(room,uid,cards)};
 throw new Error('No bot action available');
}
// A person ran out of time: pass or keep the bid, otherwise choose for them.
function timeout(room,uid,cards){return room.hand.phase==='auction'?(room.hand.finalBid?{type:'bid',keep:true}:{type:'bid',pass:true}):decide(room,uid,cards);}
return {decide,timeout,chooseCard,assess,handStrength};
});
