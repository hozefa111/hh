'use strict';
// Points against computers stay apart from the main points on every page of the website. Real page, made-up data, no network.
const A=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../..'),TYPES={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const seat=(playerId,kind)=>({playerId,kind,name:kind==='bot'?'Computer '+playerId.slice(-1):playerId.toUpperCase()});
const round=(id,source,minute,scoreChanges,extra={})=>({id,type:'hukum',source,timestamp:new Date(Date.UTC(2026,9,20,10,minute)).toISOString(),bid:155,hukumId:'a',hukumName:'Asha',partnerIds:['b'],partnerNames:['Bilal'],nonPartnerIds:['c'],nonPartnerNames:['Chand'],playerIds:'b' in scoreChanges?['a','b','c']:['a'],result:'win',scoreChanges,...extra});
const DATA={players:[['a','Asha'],['b','Bilal'],['c','Chand']].map(([id,name])=>({id,name,active:id!=='c'})),sessions:[],rounds:[
 round('computers','online',40,{a:1000,bot_1:500,bot_2:0},{partnerIds:['bot_1'],partnerNames:['Computer 1'],nonPartnerIds:['bot_2'],nonPartnerNames:['Computer 2'],participants:[seat('a','human'),seat('bot_1','bot'),seat('bot_2','bot')]}),
 round('friends','online',30,{a:40,b:20,c:0},{participants:[seat('a','human'),seat('b','human'),seat('c','human')]}),
 round('manual','manual',20,{a:310,b:155,c:0}),
 round('oldest',undefined,10,{a:-155,b:-78,c:155},{result:'loss'}),
 {id:'settled',type:'settlement',timestamp:new Date(Date.UTC(2026,9,19)).toISOString(),scoreChanges:{a:-100,b:100}}]};
async function site(browser,options={}){
 const page=await (await browser.newContext({viewport:{width:390,height:844},...options})).newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{if(navigator.serviceWorker)navigator.serviceWorker.register=async()=>({});});
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='site.test')return route.request().resourceType()==='script'?route.fulfill({contentType:'text/javascript',body:''}):route.abort();
  const file=path.join(ROOT,u.pathname==='/'?'index.html':decodeURIComponent(u.pathname));return file.startsWith(ROOT)&&fs.existsSync(file)?route.fulfill({contentType:TYPES[path.extname(file).slice(1)]||'text/plain',body:fs.readFileSync(file)}):route.fulfill({status:404});});
 await page.goto('https://site.test/index.html',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>typeof renderCurrentView==='function'&&typeof setScoreKind==='function');
 const load=(data,admin=false)=>page.evaluate(([d,admin])=>{automaticTracker?.stop?.();const date=v=>v?new Date(v):null;players=d.players;rounds=d.rounds.map(r=>({...r,timestamp:date(r.timestamp)}));sessions=d.sessions.map(s=>({...s,startTime:date(s.startTime),endTime:date(s.endTime)}));sortTrackerRows({players,rounds,sessions});isAdminUser=admin;firestoreReady=trackerHasCache=trackerRequested=trackerPlayersReady=trackerRoundReady=trackerSessionReady=true;trackerSyncStatus='current';renderCurrentView();},[data,admin]);
 return {page,errors,load};
}
module.exports={site,DATA};
if(require.main===module)(async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']}),checks=[];try{
  const {page,errors,load}=await site(browser);await load(DATA);
  const text=sel=>page.locator(sel).innerText(),flat=async sel=>(await text(sel)).replace(/\s+/g,' ').trim(),kind=name=>page.locator('.view.active .score-kind-bar button',{hasText:name}).click();
  const home=async()=>[await text('#stat-total-rounds'),await text('#stat-top-winner'),await text('#stat-total-money')];
  // Asha: 310 + 40 - 155 at real tables, minus 100 settled = 95. Against computers: 1000.
  A.deepEqual(await home(),['3','Bilal (+197)','292']);await kind('vs Computer');A.deepEqual(await home(),['1','Asha (+1000)','1000']);await kind('Main');A.deepEqual(await home(),['3','Bilal (+197)','292']);
  A.equal(((await text('#activity-feed')).match(/vs Computer/g)||[]).length,1);checks.push('home');
  await page.evaluate(()=>navTo('view-players'));A.match(await flat('#players-list'),/Asha Active Main \+95 vs Computer \+1000/);A.match(await flat('#players-list'),/Bilal Active \+197$/);A.match(await flat('#inactive-players-list'),/Chand Benched \+155/);checks.push('players');
  await page.evaluate(()=>navTo('view-ranks'));A.match(await flat('#ranks-table-container'),/Asha.*\+195.*Chand.*\+155.*Bilal.*\+97/);await kind('vs Computer');const bots=await flat('#ranks-table-container');A.match(bots,/Asha.*1R 1W\/0L.*\+1000/);A.doesNotMatch(bots,/Bilal|Chand/);
  await page.evaluate(()=>{setRanksFilter('custom');setCustomStart('2030-01-01');});A.match(await text('#ranks-table-container'),/No rounds against the computer in this period/);await page.evaluate(()=>setRanksFilter('all'));checks.push('ranks');
  await page.evaluate(()=>openProfile('a'));A.match(await flat('.both-scores'),/Main Score \+195 3 rounds Computer Score \+1000 1 round/);A.match(await flat('.profile-stats-grid'),/\+1000 SCORE 1 ROUNDS 1\/0/i);await kind('Main');A.match(await flat('.profile-stats-grid'),/\+195 SCORE 3 ROUNDS 2\/1/i);
  A.equal(await page.locator('.profile-round-row').count(),3);
  for(const [name,label] of [['Main','Main score'],['vs Computer','Computer score']]){await kind(name);await page.locator('.bw-card.clickable').first().click();A.match(await flat('#round-details-popup-body'),new RegExp('COUNTS IN '+label,'i'));await page.evaluate(()=>closeModal('round-details-popup-modal'));}
  await kind('Main');checks.push('profile');
  await page.evaluate(()=>navTo('view-history'));A.equal(await page.locator('.history-card').count(),4);A.equal(await page.locator('.history-card',{hasText:'Bid: 155 \u2022 vs Computer'}).count(),1);checks.push('history keeps every round and marks the computer round');
  A.deepEqual(await page.evaluate(async()=>{const seen=[];generateShareImage=async fill=>{const card=document.createElement('div');fill(card);seen.push(card.querySelector('.share-card-date').textContent.replace(/^\S+ /,'').split(' \u2022 '));};shareImageBlob=async()=>{};await shareLeaderboard();setScoreKind(true);await shareLeaderboard();setScoreKind(false);await shareRoundResult('computers');await shareRoundResult('manual');return seen.map(parts=>parts.includes('vs Computer')?'vs Computer':parts[0]==='Main'?'Main':'unmarked');}),['Main','vs Computer','vs Computer','unmarked']);checks.push('shared pictures');
  // Nothing may be lost or counted twice.
  A.deepEqual(await page.evaluate(()=>players.map(p=>getLifetimeBalance(p.id)+getLifetimeBalance(p.id,true)-rounds.reduce((n,r)=>n+(r.scoreChanges?.[p.id]||0),0))),[0,0,0]);A.equal(await page.evaluate(()=>getScoredRounds(false).length+getScoredRounds(true).length===getGameRounds().length),true);checks.push('both scores add up to the old total');
  // Rounds saved without seat details are recognised by the computers' own ids; other odd data stays in the main score.
  A.deepEqual(await page.evaluate(()=>[{source:'online',scoreChanges:{a:1,bot_9:0}},{source:'online',participantIds:['a','bot_9']},{source:'online',participants:'?',scoreChanges:{a:1}},{source:'manual',scoreChanges:{bot_9:1}},{type:'settlement'}].map(isComputerRound)),[true,true,false,false,false]);checks.push('incomplete records');
  await load({...DATA,players:DATA.players.map(p=>({...p,name:'Mohammed Zubair '+p.name}))},true);
  for(const width of [392,360,320]){await page.setViewportSize({width,height:800});await page.evaluate(()=>navTo('view-players'));A.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#view-players button,#view-players input,#view-players .name,#view-players .player-score')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.right>innerWidth-8||r.left<8);}).map(e=>e.title||e.textContent)),[],'off the screen at '+width);}checks.push('admin buttons stay on the screen');
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>typeof setScoreKind==='function');A.equal(await page.evaluate(()=>showComputerScores),false);checks.push('every visit starts with the main score');
  A.deepEqual(errors,[]);console.log(JSON.stringify(checks));
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1);});
