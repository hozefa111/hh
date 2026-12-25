'use strict';
// Leaving, waiting and reading the table: behaviour players rely on, checked in a real browser.
const {chromium}=require('playwright'),A=require('node:assert/strict'),R=require('../shared/engine');
const checks=[],errors=[];let now=Date.now();
function table(mode=4){let r=R.create({id:'cf2_'+'a'.repeat(32),code:'V2ABCDEF',uid:'u1',playerId:'p1',name:'Owner',sessionName:'Family table',mode},now),n=0;const f={get room(){return r;},send(u,a){r=R.command(r,u,a,++now,k=>(n++*7+3)%k);return f;}};for(let s=2;s<=mode;s++)f.send('u'+s,{type:'join',playerId:'p'+s,name:'Player '+s}).send('u'+s,{type:'claimSeat',seat:s});return f;}
const start=f=>{for(const p of R.ordered(f.room))if(p.uid!=='u1')f.send(p.uid,{type:'ready'});return f.send('u1',{type:'ready'});};
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
 const page=await browser.newPage({viewport:{width:360,height:740}});page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{window.locks=[];Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async()=>{const lock=new EventTarget();lock.released=false;lock.release=async()=>{lock.released=true;lock.dispatchEvent(new Event('release'));};window.locks.push(lock);return lock;}}});});
 await page.goto('http://127.0.0.1:8765/online/index.html?emulator=1');await page.waitForFunction(()=>typeof renderNow==='function');
 // Firebase reports its initial signed-out state once; a later report would reset the made-up player.
 await page.evaluate(()=>new Promise(done=>{const stop=auth.onAuthStateChanged(()=>{setTimeout(()=>{stop();done();},300);});}));
 const show=(f,uid)=>page.evaluate(({pub,mine,uid})=>{window.kaliDismissDialog();clearCollection();user={uid,getIdToken:async()=>'demo'};room=pub;previous=pub;own=mine;connectionReady=true;busy=false;reduced=true;error='';selected=null;scoreOpen=false;historyOpen=false;screen='room';subscribedRoomId=pub.id;document.getElementById('notice').textContent='';renderNow();},{pub:R.publicState(f.room),mine:R.privateState(f.room,uid),uid});
 const dialog=()=>page.locator('.game-dialog').count(),back=()=>page.evaluate(()=>window.kaliBack());
 let f=table();await show(f,'u3');A.match(await page.locator('.lobby-ready p').first().textContent(),/Tap Ready when you want to play/);
 f.send('u2',{type:'ready'});await show(f,'u1');A.equal(await page.locator('.lobby-ready p').first().textContent(),'Waiting for Player 3, Player 4.');
 A.equal(await back(),false,'the lobby may be left at once');checks.push('lobby says who is missing; back leaves a lobby directly');
 f=start(table());await show(f,'u2');
 const shown=await page.locator('.hand-card').evaluateAll(cards=>cards.map(c=>c.dataset.action.slice(5))),wanted=f.room.hand.hands.u2.slice().sort((a,b)=>R.SUITS.indexOf(a.slice(-1))-R.SUITS.indexOf(b.slice(-1))||R.strength(b)-R.strength(a));
 A.deepEqual(shown,wanted);A(await page.locator('.table-seat small').evaluateAll(all=>all.every(e=>e.scrollWidth<=e.parentElement.clientWidth+1)),'seat text stays inside its plate');checks.push('own cards are grouped by suit, highest first; seat text fits');
 A.equal(await back(),true);await page.locator('.game-dialog').waitFor();A.match(await page.locator('.game-dialog').textContent(),/pauses for everyone/);A.equal(await back(),true,'a second back closes the question and stays');A.equal(await dialog(),0);
 await page.locator('[data-action=scores]').click();await page.locator('.table-drawer').waitFor();A.equal(await back(),true);await page.locator('.table-drawer').waitFor({state:'detached'});A.equal(await dialog(),0);checks.push('back closes an open panel first, then asks before leaving a running hand');
 for(const action of ['home','leave']){await page.locator(`[data-action=${action}]`).click();await page.locator('.game-dialog').waitFor();await page.locator('[data-choice=cancel]').click();A.equal(await page.evaluate(()=>room?.id),f.room.id,action+' keeps the table when the player stays');}
 await page.locator('a.brand').click();await page.locator('.game-dialog').waitFor();await page.locator('[data-choice=cancel]').click();A.match(page.url(),/online\/index\.html/);checks.push('Rooms, Leave and the logo ask first during a hand');
 A.equal(await page.evaluate(()=>window.kaliKeepAwake()),true);await page.waitForFunction(()=>window.locks.length===1&&!window.locks[0].released);
 f.send('u4',{type:'presence',connected:false});await page.evaluate(pub=>receiveRoomSnapshot(pub),R.publicState(f.room));await page.locator('.pause-banner').waitFor();A.match(await page.locator('.pause-banner').textContent(),/When everyone is back/);
 f.send('u4',{type:'presence',connected:true});await page.evaluate(pub=>receiveRoomSnapshot(pub),R.publicState(f.room));await page.locator('.pause-banner').waitFor({state:'detached'});A.match(await page.locator('#notice').textContent(),/Game on/);checks.push('a returning player restarts the game and everyone is told');
 let guard=0;while(R.active(f.room)&&guard++<120){const h=f.room.hand,u=h.turn;f.send(u,h.phase==='auction'?{type:'bid',...(h.finalBid?{keep:true}:{pass:true})}:h.phase==='trump'?{type:'trump',suit:'H'}:h.phase==='partners'?{type:'partners',called:R.deck(4).find(c=>!h.hands[u].includes(c))}:{type:'play',card:R.legal(h.hands[u],h.trick)[0]});}
 await show(f,'u2');const [result,seats]=await page.evaluate(()=>[document.querySelector('.result').getBoundingClientRect().top,document.querySelector('.lobby-seats').getBoundingClientRect().top]);A(result<seats&&result<400);checks.push('the result of a finished hand is the first thing on screen');
 await page.evaluate(()=>leaveRoomView());await page.waitForFunction(()=>window.locks[0].released);A.equal(await page.evaluate(()=>window.kaliKeepAwake()),false);checks.push('the screen stays on in a room and is released after leaving');
 await page.evaluate(()=>{notice('first');});await page.waitForTimeout(3200);await page.evaluate(()=>notice('second'));await page.waitForTimeout(3300);A.equal(await page.locator('#notice').textContent(),'second','an older message must not wipe a newer one');
 A.equal(await page.evaluate(async()=>{const real=window.fetch;window.fetch=async()=>{throw new TypeError('Failed to fetch');};try{await api({operation:'clock'});}catch(e){return e.message;}finally{window.fetch=real;}}),'No connection to the game server. Check your internet and try again.');checks.push('messages stay readable and connection errors use plain words');
 // The four suits and the share arrow come from the page's own small font, exactly 0.8 wide. A system font or
 // Android's emoji pictures have other widths. The text around them must keep its own font.
 const widths=await page.evaluate(async()=>{await document.fonts.ready;const width=text=>{const e=document.createElement('span');e.style.cssText='position:absolute;white-space:pre;font-size:100px';e.textContent=text;document.body.appendChild(e);const w=e.getBoundingClientRect().width;e.remove();return w;};
  const plain=width('Kali 10 pts');document.body.style.fontFamily='Inter,system-ui,-apple-system,sans-serif';const without=width('Kali 10 pts');document.body.style.fontFamily='';const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});c.canvas.width=c.canvas.height=200;c.font='200px KaliSuits';
  const solid=[...'\u2660\u2665\u2663\u2666\u2197'].map((sign,i)=>{c.clearRect(0,0,200,200);c.fillText(sign,0,170);for(let x=74;x<=86;x+=2)for(let y=-8;y<=8;y+=2)if(c.getImageData(i===4?x+44:x,170-(i===4?112:62)+y*(i===4?.5:1),1,1).data[3]!==255)return sign+' has a hole';return 'solid';});
  return {signs:[...'\u2660\u2665\u2663\u2666\u2197'].map(c=>Math.round(width(c))),plain,without,solid};});
 A.deepEqual(widths.signs,[80,80,80,80,80]);A.deepEqual(widths.solid,Array(5).fill('solid'));A.equal(widths.plain,widths.without);checks.push('every phone shows the same drawn suits instead of emoji pictures');
 A.deepEqual(errors,[]);console.log(JSON.stringify({checks,errors},null,1));
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
