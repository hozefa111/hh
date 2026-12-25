'use strict';
// Practice against computers, in the app's own address with every network request refused.
// Whole hands are played through the real buttons; a fake clock only skips the waiting.
const {chromium}=require('playwright'),A=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..'),HOME='https://appassets.androidplatform.net/assets/kali/index.html';
// Lets the test deliver a late sign-in, exactly as the app does when the internet returns.
const HOOK=`;(()=>{const real=firebase.auth,wrapped=(...a)=>{const x=real(...a);if(!x.hooked){x.hooked=true;const on=x.onAuthStateChanged.bind(x);x.onAuthStateChanged=f=>{window.lateSignIn=f;return on(f);};}return x;};Object.assign(wrapped,real);firebase.auth=wrapped;})();`;
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']}),report=[];
 async function open(context,errors,outside){
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('websocket',s=>outside.push(s.url()));
  await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.hostname!=='appassets.androidplatform.net'){outside.push(u.hostname+' '+(route.request().postData()||''));return route.abort();}
   const file=path.join(ROOT,u.pathname.replace('/assets/kali/',''));if(!fs.existsSync(file))return route.fulfill({status:404});
   return u.pathname.endsWith('/compat.js')?route.fulfill({contentType:'text/javascript',body:fs.readFileSync(file,'utf8')+HOOK}):route.fulfill({path:file});});
  await page.clock.install();await page.goto(HOME);await page.waitForFunction(()=>typeof renderNow==='function');await page.clock.runFor(300);
  // Record what every computer is given to decide with.
  await page.evaluate(()=>{window.messages=[];const say=notice;notice=s=>{messages.push(s);say(s);};window.leaks=[];window.decisions=0;const real=KaliBot.decide;KaliBot.decide=(table,id,cards,level)=>{decisions++;const h=table.hand;if('hands' in h||'deck' in h||!h.revealed&&(h.secret||h.partners)||JSON.stringify(cards)!==JSON.stringify(solo.hand.hands[id])||level!=='normal')leaks.push(id);return real(table,id,cards,level);};});
  return page;
 }
 const state=page=>page.evaluate(()=>({me:!!solo&&R.active(solo)&&solo.hand.turn===SOLO_ME,phase:solo?.hand?.phase,final:solo?.hand?.finalBid,cards:own.cards.length,done:solo?.completed,hand:solo?.handNumber,live:liveTable()}));
 // One move for the player, made with the buttons a person would use.
 async function move(page,s,turn){
  if(s.phase==='auction'){if(s.final)await page.click('[data-action="keep-bid"]');else if(turn===0)await page.click('#bid button.gold');else await page.click('[data-action="pass"]');}
  else if(s.phase==='trump')await page.click('.suit-picker button');
  else if(s.phase==='partners')await page.click('#partners button.gold');
  else{await page.waitForFunction(()=>document.querySelector('.hand-card.legal'));await page.click('.hand-card.legal');await page.clock.runFor(50);await page.click('[data-action="confirm-card"]');}
 }
 async function playHand(page,until=()=>false){
  let turn=0;for(let i=0;i<900;i++){const s=await state(page);A.deepEqual(await page.evaluate(()=>messages),[],'a normal move needs no message');if(until(s))return s;if(!s.live&&s.phase==='complete')return s;if(s.me)await move(page,s,turn++);await page.clock.runFor(s.me?60:800);}
  throw Error('Practice hand did not finish: '+JSON.stringify(await state(page)));
 }
 await Promise.all([4,6].map(async mode=>{
  const errors=[],outside=[],context=await browser.newContext({viewport:{width:392,height:840},isMobile:true,hasTouch:true});let page=await open(context,errors,outside);
  A.equal(await page.evaluate(()=>window.KALI_NATIVE_PENDING),true,'the app is still waiting for a sign-in');
  await page.click(`[data-action="practice-${mode}"]`);await page.clock.runFor(100);
  A.equal(await page.evaluate(()=>document.body.classList.contains('practice')&&window.kaliPractice()),true);
  A.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('[data-action]')].map(b=>b.dataset.action).filter(a=>/^(share|pause|resume|reconnect|manage|leave|stop|rename-session|diagnostics)$/.test(a))),[],'no online-only buttons');
  // My turn has no clock: a long break never plays for me.
  let s=await playHand(page,x=>x.me);const before=await page.evaluate(()=>JSON.stringify(solo));await page.clock.runFor(600000);A.equal(await page.evaluate(()=>JSON.stringify(solo)),before,'nothing moves while it is my turn');
  // Close the page in the middle of a trick and open it again.
  s=await playHand(page,x=>x.phase==='playing'&&x.me&&x.cards===(mode===4?7:5));const kept=await page.evaluate(()=>({cards:own.cards,trick:room.hand.trick,bid:room.hand.bid,captured:room.hand.captured}));
  await page.close();page=await open(context,errors,outside);A.match(await page.textContent('.practice-continue'),new RegExp(`Continue · ${mode} players · hand 1`));
  await page.click('[data-action="practice-resume"]');await page.clock.runFor(200);A.deepEqual(await page.evaluate(()=>({cards:own.cards,trick:room.hand.trick,bid:room.hand.bid,captured:room.hand.captured})),kept,'the same hand continues');
  // Up to here nobody is signed in, so the game server must not have been contacted at all.
  const server=()=>outside.filter(x=>/workers\.dev|cloudfunctions/.test(x));A.deepEqual(server(),[],'practice contacts no game server');
  // The internet returns and the app signs in during the game: the table must not change.
  await page.evaluate(()=>{localStorage.setItem('kaliRoom','cf2_'+'a'.repeat(32));window.lateSignIn({uid:'someone',getIdToken:async()=>'x',getIdTokenResult:async()=>({claims:{}})});});await page.clock.runFor(500);
  A.deepEqual(await page.evaluate(()=>[uid(),room.id===solo.id,own.cards.length]),['practice_me',true,kept.cards.length]);
  s=await playHand(page);A.equal(s.done,1);
  const end=await page.evaluate(()=>({sum:Object.values(room.lastResult.captured).reduce((a,b)=>a+b,0),changes:room.lastResult.scoreChanges,rows:document.querySelectorAll('.result-grid>div').length,note:document.querySelector('.lobby-ready').innerText,leaks,decisions}));
  A.equal(end.sum,250);A.equal(end.rows,mode);A.match(end.note,/Deal next hand/);A.deepEqual(end.leaks,[],'computers see only the public table and their own cards');A.ok(end.decisions>5);
  await page.click('[data-action="history"]');await page.clock.runFor(100);A.match(await page.textContent('main'),/Hand 1 · Contract (won|lost)/);
  A.equal(await page.evaluate(()=>window.kaliKeepAwake()),false,'practice may let the phone sleep');
  await page.click('[data-action="ready"]');await page.clock.runFor(200);A.equal(await page.evaluate(()=>room.handNumber),2,'the next hand is dealt');
  // Android Back goes to the start page, and the game stays saved.
  A.equal(await page.evaluate(()=>window.kaliBack()),true);await page.clock.runFor(100);
  A.deepEqual(await page.evaluate(()=>[room,solo,uid(),document.body.classList.contains('practice'),window.kaliBack()]),[null,null,'someone',false,false]);
  A.match(await page.textContent('.practice-continue'),/hand 2/);
  // "Join" is still on its way while a practice game is opened: the real table takes over, cleanly.
  await page.click('[data-action="practice-resume"]');await page.clock.runFor(100);const waiting=await page.evaluate(()=>localStorage.getItem('kaliPractice'));
  await page.evaluate(()=>{historyOpen=true;enter('cf2_'+'b'.repeat(32)).catch(()=>{});});await page.clock.runFor(100);
  A.deepEqual(await page.evaluate(()=>[solo,soloTimer,uid(),subscribedRoomId,document.body.classList.contains('practice'),historyOpen]),[null,null,'someone','cf2_'+'b'.repeat(32),false,false]);
  await page.evaluate(()=>leaveRoomView());await page.clock.runFor(100);A.equal(await page.evaluate(()=>localStorage.getItem('kaliPractice')),waiting,'the practice game is still saved');
  // A new game asks first; ending deletes only the practice game.
  await page.click(`[data-action="practice-${mode}"]`);await page.click('[data-choice="cancel"]');await page.clock.runFor(100);A.equal(await page.evaluate(()=>room),null);
  await page.click('[data-action="practice-resume"]');await page.clock.runFor(100);await page.click('[data-action="practice-end"]');await page.click('[data-choice="confirm"]');await page.clock.runFor(100);
  A.deepEqual(await page.evaluate(()=>[room,localStorage.getItem('kaliPractice'),!!document.querySelector('.practice-continue')]),[null,null,false]);
  A.deepEqual(errors,[]);A.ok(server().length>0,'the sign-in itself does reach out, so this check can see requests');A.deepEqual(outside.filter(x=>/practice|"action"|bot_/i.test(x)),[],'no practice move or score is ever sent');report.push(`${mode} players: whole hands, reload, late sign-in, no clock, nothing sent, Back, a late join, end`);await context.close();
 }));
 // A damaged save must never block the page.
 const errors=[],context=await browser.newContext(),page=await open(context,errors,[]);await page.evaluate(()=>localStorage.setItem('kaliPractice','{"v":1,"room":{"members":{}}}'));await page.reload();await page.waitForFunction(()=>typeof renderNow==='function');await page.clock.runFor(200);
 A.equal(await page.evaluate(()=>!!document.querySelector('[data-action="practice-4"]')&&!document.querySelector('.practice-continue')),true);A.deepEqual(errors,[]);report.push('a damaged save is ignored');
 console.log(JSON.stringify(report));await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
