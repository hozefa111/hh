// =============================================
// 3 PATTI PRO — Firebase Edition (Full Feature)
// Complete app with all features
// =============================================

// === FIREBASE REFERENCES (from firebase-config.js) ===
// db = firebase.firestore()
// auth = firebase.auth()

// === APP STATE (populated by Firestore listeners) ===
let players = [];
let rounds = [];
const onlineParticipantNames = new Map();
let currentUser = null;
let isAdminUser = false;

let firestoreReady = false;

let sessions = [];
let sessionState = { isActive: false, startTime: null, customName: null, activeSessionId: null };

// === UI STATE ===
let activeViewId = 'view-home';
let ranksDateFilter = 'all';
let customRangeStart = null;
let customRangeEnd = null;
let profilePlayerId = null;
let roundFormState = { bid: 155, hukum: null, partners: [], result: null, playingIds: null };
let editingPlayerId = null;
let historyTab = 'rounds';

let lastSavedRound = null;

// === BID CONSTANTS ===
const BID_MIN = 155;
const BID_MAX = 250;
const BID_STEP = 5;

// =============================================
// AUTH MANAGEMENT
// =============================================

auth.onAuthStateChanged(async user => {
    currentUser = user;
    isAdminUser = false;
    if (user && !user.isAnonymous) {
        try {
            const [token, role] = await Promise.all([user.getIdTokenResult(), db.collection('admins').doc(user.uid).get()]);
            if (auth.currentUser && auth.currentUser.uid === user.uid) isAdminUser = token.claims.admin === true || role.exists;
        } catch (_) { isAdminUser = false; }
    }
    updateAuthUI();
    renderCurrentView();
    checkMigration();
});

function updateAuthUI() {
    const badge = document.getElementById('admin-badge');
    const authBtn = document.getElementById('btn-auth');
    const fabBtn = document.querySelector('.center-fab');

    if (isAdminUser) {
        badge.style.display = 'inline-flex';
        authBtn.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i>';
        authBtn.title = 'Logout';
        if (fabBtn) fabBtn.style.display = '';
    } else {
        badge.style.display = 'none';
        authBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i>';
        authBtn.title = 'Login as Admin';
        if (fabBtn) fabBtn.style.display = 'none';

        if (activeViewId === 'view-round') {
            navTo('view-home');
        }
    }

    // Show/hide admin-only elements
    document.querySelectorAll('.admin-only').forEach(el => {
        el.style.display = isAdminUser&&trackerRequested&&trackerRoundReady&&trackerSessionReady&&trackerPlayersReady ? '' : 'none';
    });
}

// Login form handler
document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error');
    const submitBtn = document.getElementById('login-submit-btn');

    errEl.style.display = 'none';
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Logging in...';

    try {
        await auth.signInWithEmailAndPassword(email, password);
        document.getElementById('login-modal').classList.remove('active');
        document.getElementById('login-form').reset();
        showToast('Signed in successfully 🔓');
    } catch (err) {
        errEl.textContent = getAuthErrorMessage(err.code);
        errEl.style.display = 'block';
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Login';
    }
});

function getAuthErrorMessage(code) {
    const messages = {
        'auth/user-not-found': 'No account found with this email.',
        'auth/wrong-password': 'Incorrect password.',
        'auth/invalid-email': 'Invalid email address.',
        'auth/too-many-requests': 'Too many attempts. Try again later.',
        'auth/invalid-credential': 'Invalid email or password.',
    };
    return messages[code] || 'Login failed. Please try again.';
}

// Auth button click
document.getElementById('btn-auth').addEventListener('click', () => {
    if (isAdminUser) {
        showConfirm('Logout from admin?', 'Logout', async () => {
            await auth.signOut();
            showToast('Logged out');
        });
    } else {
        document.getElementById('login-modal').classList.add('active');
    }
});

// Close modals
document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
    });
});

// =============================================
// FIRESTORE REAL-TIME LISTENERS
// =============================================

// Safe helper to convert any timestamp format to a JS Date object
function safeToDate(val) {
    if (!val) return null;
    if (val instanceof Date) return val;
    if (typeof val.toDate === 'function') return val.toDate();
    if (val.seconds !== undefined) return new Date(val.seconds * 1000 + (val.nanoseconds || 0) / 1000000);
    return new Date(val);
}

// Complete ledger reads must also include legacy rows without optional dates.
function sortTrackerRows(data){
 const time=v=>+safeToDate(v)||0;
 data.players.sort((a,b)=>time(a.createdAt)-time(b.createdAt)||String(a.id).localeCompare(String(b.id)));
 data.rounds.sort((a,b)=>time(b.timestamp)-time(a.timestamp)||String(a.id).localeCompare(String(b.id)));
 data.sessions.sort((a,b)=>(!a.endTime&&!b.endTime?time(b.startTime)-time(a.startTime):!a.endTime?-1:!b.endTime?1:time(b.endTime)-time(a.endTime))||String(a.id).localeCompare(String(b.id)));
}
let legacyPlayerUnsub=null;
const legacyTrackerRows=new Map();
function rememberLegacyRows(name,snap){for(const path of legacyTrackerRows.keys())if(path.startsWith(name+'/'))legacyTrackerRows.delete(path);for(const doc of snap.docs)legacyTrackerRows.set(name+'/'+doc.id,doc.data());}
function startLegacyPlayers() {
    if(legacyPlayerUnsub)return;
    // Players collection
    legacyPlayerUnsub=trackerCollection('players').orderBy(firebase.firestore.FieldPath.documentId()).onSnapshot({includeMetadataChanges:true},snap => {
        rememberLegacyRows('players',snap);
        players = snap.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));
        firestoreReady = true;trackerPlayersReady=!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites;saveTrackerSnapshot();
        renderCurrentView();
    }, err => {
        console.error('Players listener error:', err);
    });

    restoreTrackerSnapshot();
}
let trackerRequested=false,trackerRoundReady=false,trackerSessionReady=false,trackerHasCache=false,trackerPlayersReady=false,trackerUnsubs=[],trackerPreview=null,trackerPause=null,trackerGeneration=0,trackerDraftRounds=[],trackerDraftSessions=[];
const trackerCacheDb=new Promise(resolve=>{const q=indexedDB.open('patti-public-tracker',1);q.onupgradeneeded=()=>q.result.createObjectStore('snapshots');q.onsuccess=()=>resolve(q.result);q.onerror=()=>resolve(null);});
async function restoreTrackerSnapshot(){try{const cache=await trackerCacheDb;if(!cache)return;const q=cache.transaction('snapshots').objectStore('snapshots').get('complete');q.onsuccess=()=>{if(trackerRequested||!q.result)return;const v=q.result;if(v.journal)return;trackerLastSyncedAt=v.savedAt||0;if(!trackerPlayersReady&&!players.length&&Array.isArray(v.players))players=v.players;rounds=v.rounds.map(r=>({...r,timestamp:safeToDate(r.timestamp)}));sessions=v.sessions.map(r=>({...r,startTime:safeToDate(r.startTime),endTime:r.endTime?safeToDate(r.endTime):null}));trackerHasCache=true;renderCurrentView();};}catch{}}
function saveTrackerSnapshot(){if(automaticTracker?.mode==='incremental')return;if(!trackerRoundReady||!trackerSessionReady||!trackerPlayersReady)return;trackerHasCache=true;trackerCompleteLedger=true;rounds=trackerDraftRounds;sessions=trackerDraftSessions;sortTrackerRows({players,rounds,sessions});onlineParticipantNames.clear();for(const r of rounds)for(const p of r.participants||[])if(!onlineParticipantNames.has(p.playerId))onlineParticipantNames.set(p.playerId,p.name);const current=sessions.find(s=>!s.endTime&&s.source!=='online');sessionState=current?{isActive:true,startTime:current.startTime||null,customName:current.sessionName||null,activeSessionId:current.id}:{isActive:false,startTime:null,customName:null,activeSessionId:null};const value={players,rounds,sessions,savedAt:Date.now()};trackerLastSyncedAt=value.savedAt;trackerCacheDb.then(cache=>{if(cache)cache.transaction('snapshots','readwrite').objectStore('snapshots').put(value,'complete');}).catch(()=>{});}
function attachTrackerPreview(){if(trackerPreview||trackerRequested||document.hidden)return;trackerPreview=trackerCollection('rounds').orderBy('timestamp','desc').limit(25).onSnapshot(()=>{if(!trackerRequested)renderCurrentView();},()=>{});}
function stopTrackerHistory(){trackerGeneration++;trackerUnsubs.forEach(f=>f());trackerUnsubs=[];trackerRequested=false;trackerRoundReady=false;trackerSessionReady=false;if(trackerPreview){trackerPreview();trackerPreview=null;}renderCurrentView();}
function loadLegacyTrackerHistory(){if(trackerRequested)return;trackerRequested=true;const generation=++trackerGeneration;if(trackerPreview){trackerPreview();trackerPreview=null;}
    // Rounds collection
    trackerUnsubs.push(trackerCollection('rounds').orderBy(firebase.firestore.FieldPath.documentId()).onSnapshot({includeMetadataChanges:true},snap => {
        if(!trackerRequested||generation!==trackerGeneration)return;trackerRoundReady=!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites;
        rememberLegacyRows('rounds',snap);
        trackerDraftRounds = snap.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                ...data,
                timestamp: data.timestamp ? safeToDate(data.timestamp) : new Date(0)
            };
        });
        onlineParticipantNames.clear();
        for (const r of rounds) for (const p of Array.isArray(r.participants) ? r.participants : []) if (!onlineParticipantNames.has(p.playerId)) onlineParticipantNames.set(p.playerId, p.name);
        saveTrackerSnapshot();renderCurrentView();
    }, err => {
        trackerRoundReady=false;console.error('Rounds listener error:', err);renderCurrentView();
    }));

    // Session state - derived from sessions collection (no meta/session dependency)
    // Active session = most recent session where endTime is null
    // This is compatible with both web app and Flutter app

    // Sessions collection - also derives active session state
    trackerUnsubs.push(trackerCollection('sessions').onSnapshot({includeMetadataChanges:true},snap => {
        if(!trackerRequested||generation!==trackerGeneration)return;trackerSessionReady=!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites;
        rememberLegacyRows('sessions',snap);
        trackerDraftSessions = snap.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                ...data,
                startTime: data.startTime ? safeToDate(data.startTime) : new Date(0),
                endTime: data.endTime ? safeToDate(data.endTime) : null
            };
        });
        saveTrackerSnapshot();renderCurrentView();
    }, err => {
        trackerSessionReady=false;console.error('Sessions listener error:', err);renderCurrentView();
    }));

renderCurrentView();};
document.addEventListener('visibilitychange',()=>{clearTimeout(trackerPause);if(document.hidden)trackerPause=setTimeout(()=>{stopTrackerHistory();legacyPlayerUnsub?.();legacyPlayerUnsub=null;automaticTracker?.stop();},60000);else{automaticTracker?.start();if(automaticTracker?.mode!=='incremental'){startLegacyPlayers();loadLegacyTrackerHistory();}}});
function trackerGate(view){let stamp=view.querySelector('.tracker-sync-time');if(!stamp){stamp=document.createElement('p');stamp.className='tracker-sync-time';stamp.style.cssText='font-size:12px;color:var(--text-muted,#999)';view.prepend(stamp);}stamp.textContent=(trackerSyncStatus==='syncing'?'Syncing changes… · ':'')+(trackerLastSyncedAt?'Last synced '+new Date(trackerLastSyncedAt).toLocaleString('en-IN'):'Synchronizing automatically');const complete=trackerRequested&&trackerRoundReady&&trackerSessionReady&&trackerPlayersReady;let banner=view.querySelector('.tracker-history-status');if(complete){banner?.remove();for(const child of view.children)if(child.dataset.trackerHidden){child.hidden=false;delete child.dataset.trackerHidden;}return false;}
 if(!banner){banner=document.createElement('section');banner.className='card tracker-history-status';view.prepend(banner);}
 banner.innerHTML='<h3>'+ (trackerHasCache?'Saved scores · synchronizing':'Synchronizing your scores…')+'</h3><p>'+ (trackerSyncStatus==='quota'?'Firebase limit reached. Saved scores remain available; retry is automatic.':'Automatic background verification. Play Online remains independent.')+'</p><button class="btn" onclick="loadTrackerHistory()">Refresh</button>';
 if(!trackerHasCache||view.id==='view-round'){for(const child of view.children)if(child!==banner&&!child.classList.contains('online-launch')){child.hidden=true;child.dataset.trackerHidden='true';}return true;}
 return false;
}

let automaticTracker=null,trackerSyncStatus='syncing',trackerTransportMode=null,trackerLastSyncedAt=0,trackerCompleteLedger=false;
async function trackerCommit(ops,options){
 const wasIncremental=automaticTracker?.mode==='incremental';
 const intentRows=new Map(wasIncremental?automaticTracker.rows:legacyTrackerRows),intentRevision=automaticTracker?.revision;
 if(wasIncremental)await automaticTracker.refresh();
 if(!trackerRequested||!trackerPlayersReady||!trackerRoundReady||!trackerSessionReady||wasIncremental&&trackerSyncStatus!=='current'||wasIncremental!==(automaticTracker?.mode==='incremental'))throw Error('Wait for complete verified synchronization before saving.');
 const independentRound=ops.every(o=>o.type==='set'&&o.ref.path.startsWith('rounds/')&&!intentRows.has(o.ref.path));
 if(options?.owner&&currentUser?.uid!==options.owner)throw Error("Your account changed. Retry with the original account.");
 return TrackerSync.commit(db,ops,intentRows,wasIncremental&&!independentRound?intentRevision:undefined,options);
}
function trackerDoc(ref){return new Proxy(ref,{get(target,key){if(['set','update','delete'].includes(key))return (data,options)=>trackerCommit([{type:key,ref:target,data,options}]);const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});}
function trackerCollection(name){const ref=db.collection(name);return new Proxy(ref,{get(target,key){if(key==='doc')return id=>trackerDoc(id?target.doc(id):target.doc());if(key==='add')return async data=>{const doc=target.doc();await trackerCommit([{type:'set',ref:doc,data}],name==='sessions'&&ManualSessionGuard.active(doc.id,data)?{manualStart:true}:undefined);return doc;};const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});}
function trackerBatch(){const ops=[],batch={};for(const type of ['set','update','delete'])batch[type]=(ref,data,options)=>{ops.push({type,ref:db.doc(ref.path),data,options});return batch;};batch.commit=()=>trackerCommit(ops);return batch;}
function refreshTrackerStatusOnly(){const view=document.getElementById(activeViewId);if(view)trackerGate(view);}
function initFirestoreListeners(){
 const cache={
  async load(){const c=await trackerCacheDb;if(!c)return null;return new Promise(resolve=>{const q=c.transaction('snapshots').objectStore('snapshots').get('complete');q.onsuccess=()=>{const v=q.result;resolve(v?.journal?{...v.journal,rows:v.journal.rows.map(([p,d])=>[p,TrackerSync.unpack(d,db)])}:null);};q.onerror=()=>resolve(null);});},
  async save(snapshot){const c=await trackerCacheDb;if(!c)throw Error('Local tracker cache unavailable');const data={...snapshot,rows:snapshot.rows.map(([p,d])=>[p,TrackerSync.pack(d)])},legacy={players:[],rounds:[],sessions:[],savedAt:snapshot.savedAt};for(const [path,value]of snapshot.rows){const [col,id]=path.split('/'),row={id,...value};if(col==='rounds')row.timestamp=safeToDate(row.timestamp)||new Date(0);if(col==='sessions'){row.startTime=safeToDate(row.startTime)||new Date(0);row.endTime=safeToDate(row.endTime);}legacy[col].push(row);}return new Promise((resolve,reject)=>{const tx=c.transaction('snapshots','readwrite');tx.objectStore('snapshots').put({...legacy,journal:data},'complete');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
 };
 automaticTracker=new TrackerSync.Client(db,cache,{
  onMode(mode){const previous=trackerTransportMode;trackerTransportMode=mode;if(previous==='incremental'&&mode!=='incremental')stopTrackerHistory();if(mode==='incremental'){if(trackerUnsubs.length)stopTrackerHistory();legacyPlayerUnsub?.();legacyPlayerUnsub=null;}else{startLegacyPlayers();loadLegacyTrackerHistory();}},
  onStatus(status){trackerSyncStatus=status;if(status!=='current'&&status!=='syncing'){trackerRoundReady=false;trackerSessionReady=false;}if((status==='current'||status==='syncing')&&trackerPlayersReady&&trackerRoundReady&&trackerSessionReady)refreshTrackerStatusOnly();else renderCurrentView();},
  onVerified(snapshot){const ready=trackerPlayersReady&&trackerRoundReady&&trackerSessionReady;trackerLastSyncedAt=snapshot.savedAt;trackerHasCache=trackerRequested=trackerPlayersReady=trackerRoundReady=trackerSessionReady=firestoreReady=true;if(ready)refreshTrackerStatusOnly();else renderCurrentView();},
  onData(snapshot,verified){trackerCompleteLedger=verified||!!snapshot.integrity;trackerLastSyncedAt=snapshot.savedAt||0;const groups={players:[],rounds:[],sessions:[]};for(const [path,data]of snapshot.rows){const [col,id]=path.split('/');const row={id,...data};if(col==='rounds')row.timestamp=safeToDate(row.timestamp)||new Date(0);if(col==='sessions'){row.startTime=safeToDate(row.startTime)||new Date(0);row.endTime=safeToDate(row.endTime);}groups[col].push(row);}sortTrackerRows(groups);players=groups.players;rounds=groups.rounds;sessions=groups.sessions;trackerHasCache=true;trackerRequested=true;trackerPlayersReady=verified;trackerRoundReady=verified;trackerSessionReady=verified;firestoreReady=true;onlineParticipantNames.clear();for(const r of rounds)for(const p of r.participants||[])onlineParticipantNames.set(p.playerId,p.name);const active=sessions.find(s=>!s.endTime&&s.source!=='online');sessionState=active?{isActive:true,startTime:active.startTime,customName:active.sessionName,activeSessionId:active.id}:{isActive:false,startTime:null,customName:null,activeSessionId:null};renderCurrentView();}
 });
 restoreTrackerSnapshot();automaticTracker.init();
}
window.loadTrackerHistory=()=>automaticTracker?.refresh().catch(()=>{});
window.addEventListener('online',()=>{if(automaticTracker?.retryAt<=Date.now()){automaticTracker.start();automaticTracker.refresh().catch(()=>{});}});

// =============================================
// NAVIGATION
// =============================================

function navTo(viewId) {
    // Admin gate for round form
    if (viewId === 'view-round' && !isAdminUser) {
        showToast('Login as Admin to add rounds 🚫');
        return;
    }

    activeViewId = viewId;

    document.querySelectorAll('.view').forEach(v => {
        v.classList.toggle('active', v.id === viewId);
    });
    document.querySelectorAll('.nav-item').forEach(n => {
        n.classList.toggle('active', n.dataset.target === viewId);
    });

    // Scroll to top
    document.getElementById('app-content').scrollTop = 0;

    renderCurrentView();
}
window.navTo = navTo;

function renderCurrentView() {
    const viewEl = document.querySelector('.view.active');
    if (!viewEl) return;

    if(trackerGate(viewEl)){updateAuthUI();return;}
    switch (viewEl.id) {
        case 'view-home': renderDashboard(); break;
        case 'view-players': renderPlayers(); break;
        case 'view-round': renderRoundForm(); break;
        case 'view-ranks': renderRanks(); break;
        case 'view-profile': renderPlayerProfile(); break;
        case 'view-history': renderHistory(); break;

    }

    updateAuthUI();
}

// Nav item clicks
document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
        const t = e.currentTarget.dataset.target;
        if (t) navTo(t);
    });
});

window.closeModal = function(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
};

document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const modal = e.target.closest('.modal-overlay');
        if (modal) modal.classList.remove('active');
    });
});

// =============================================
// HELPERS
// =============================================

function getInitials(name) {
    if (!name) return '?';
    return name.trim().charAt(0).toUpperCase();
}

function getAvatarColor(name) {
    if (!name) return 'hsl(0, 65%, 50%)';
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 60%, 45%)`;
}

function avatarHTML(name, size) {
    const cls = size === 'sm' ? 'player-avatar sm' : (size === 'lg' ? 'player-avatar lg' : 'player-avatar');
    return `<div class="${cls}" style="background:${getAvatarColor(name)}">${getInitials(name)}</div>`;
}

function sanitizeHTML(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function formatDateTime(date) {
    if (!date) return '';
    const d = date instanceof Date ? date : new Date(date);
    const day = d.getDate();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[d.getMonth()];
    const hours = d.getHours();
    const mins = d.getMinutes().toString().padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const h12 = hours % 12 || 12;
    return `${day} ${month} \u2022 ${h12}:${mins} ${ampm}`;
}

function formatDate(date) {
    if (!date) return '';
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]} ${d.getFullYear()}`;
}

function formatDuration(ms) {
    if (!ms || ms < 0) return '0m';
    const mins = Math.floor(ms / 60000);
    const hrs = Math.floor(mins / 60);
    const remainMins = mins % 60;
    if (hrs > 0) return `${hrs}h ${remainMins}m`;
    return `${remainMins}m`;
}

function getPlayerName(playerId) {
    const p = players.find(x => x.id === playerId);
    return p ? p.name : (onlineParticipantNames.get(playerId) || 'Unknown');
}

function getActivePlayers() {
    return players.filter(p => p.active !== false);
}

function getGameRounds() {
    return rounds.filter(r => r.type !== 'settlement');
}

// =============================================
// MAIN SCORE / COMPUTER SCORE
// =============================================

// A round belongs to the computer score when a computer held at least one seat of an online table. Same rule as
// in the Android app (ScoreKind.java). Display only: saved rounds never change, both scores add up to the old total.
let showComputerScores = false;
const computerRounds = new WeakMap();

function isComputerRound(round) {
    if (!computerRounds.has(round)) {
        const bot = id => String(id || '').startsWith('bot_');
        const list = value => Array.isArray(value) ? value : [];
        computerRounds.set(round, round.source === 'online' && (
            list(round.participants).some(p => p && (p.kind === 'bot' || bot(p.playerId))) ||
            list(round.participantIds).some(bot) || Object.keys(round.scoreChanges || {}).some(bot)));
    }
    return computerRounds.get(round);
}

function getScoredRounds(computer = showComputerScores) {
    return getGameRounds().filter(r => isComputerRound(r) === computer);
}

function scoreKindName(computer) {
    return computer ? 'vs Computer' : 'Main';
}

function scoreKindTag(round) {
    return isComputerRound(round) ? ' \u2022 vs Computer' : '';
}

function scoreKindBarHTML() {
    return `<div class="tab-bar score-kind-bar" role="group" aria-label="Main or computer score">${[false, true].map(computer =>
        `<button class="tab-pill ${computer === showComputerScores ? 'active' : ''}" aria-pressed="${computer === showComputerScores}" onclick="setScoreKind(${computer})">${scoreKindName(computer)}</button>`).join('')}</div>`;
}

window.setScoreKind = function(computer) {
    showComputerScores = computer;
    renderCurrentView();
};

// =============================================
// SCORE CALCULATION
// =============================================

function calculateScoreChanges(playerIds, bid, hukumId, partnerIds, result) {
    if (typeof KaliRules !== 'undefined') return KaliRules.score(playerIds, bid, hukumId, partnerIds, result);
    const changes = {};
    const nonPartnerIds = playerIds.filter(id => id !== hukumId && !partnerIds.includes(id));

    if (result === 'win') {
        // Hukum Jita
        changes[hukumId] = bid * 2;
        partnerIds.forEach(id => { changes[id] = bid; });
        nonPartnerIds.forEach(id => { changes[id] = 0; });
    } else {
        // Hukum Hara
        changes[hukumId] = -bid;
        partnerIds.forEach(id => { changes[id] = -Math.round(bid / 2); });
        nonPartnerIds.forEach(id => { changes[id] = bid; });
    }
    return changes;
}

// =============================================
// DATE FILTERING
// =============================================

function filterByDate(roundsList, filterType, startDate, endDate) {
    if (filterType === 'all') return roundsList;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return roundsList.filter(r => {
        const d = r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp);

        switch (filterType) {
            case 'today':
                return d >= todayStart;
            case 'yesterday': {
                const yStart = new Date(todayStart);
                yStart.setDate(yStart.getDate() - 1);
                return d >= yStart && d < todayStart;
            }
            case 'week': {
                const weekStart = new Date(todayStart);
                weekStart.setDate(weekStart.getDate() - weekStart.getDay());
                return d >= weekStart;
            }
            case 'month':
                return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
            case 'year':
                return d.getFullYear() === now.getFullYear();
            case 'custom': {
                if (startDate && endDate) {
                    const s = new Date(startDate);
                    const e = new Date(endDate);
                    e.setDate(e.getDate() + 1);
                    return d >= s && d < e;
                }
                if (startDate) {
                    return d >= new Date(startDate);
                }
                return true;
            }
            default:
                return true;
        }
    });
}

function getFilteredGameRounds(computer = showComputerScores) {
    return filterByDate(getScoredRounds(computer), ranksDateFilter, customRangeStart, customRangeEnd);
}

// =============================================
// PLAYER STATS COMPUTATION
// =============================================

function computeAllPlayerStats(filteredRounds,roster=players) {
    const stats = {};
    roster.forEach(p => {
        stats[p.id] = {
            name: p.name,
            totalScore: 0,
            roundsPlayed: 0,
            wins: 0,
            losses: 0,
            asHukum: 0, hukumWins: 0, hukumLosses: 0,
            asPartner: 0, partnerWins: 0, partnerLosses: 0,
            asNonPartner: 0, nonPartnerWins: 0, nonPartnerLosses: 0,
        };
    });

    filteredRounds.forEach(round => {
        if (round.type === 'settlement') return;

        const hukumId = round.hukumId;
        const partnerIds = round.partnerIds || [];
        const nonPartnerIds = round.nonPartnerIds || [];
        const allIds = round.playerIds || [hukumId, ...partnerIds, ...nonPartnerIds];
        const isWin = round.result === 'win';

        allIds.forEach(pid => {
            if (!stats[pid]) return;
            stats[pid].roundsPlayed++;

            if (round.scoreChanges && round.scoreChanges[pid] !== undefined) {
                stats[pid].totalScore += round.scoreChanges[pid];
            }

            if (pid === hukumId) {
                stats[pid].asHukum++;
                if (isWin) { stats[pid].wins++; stats[pid].hukumWins++; }
                else { stats[pid].losses++; stats[pid].hukumLosses++; }
            } else if (partnerIds.includes(pid)) {
                stats[pid].asPartner++;
                if (isWin) { stats[pid].wins++; stats[pid].partnerWins++; }
                else { stats[pid].losses++; stats[pid].partnerLosses++; }
            } else if (nonPartnerIds.includes(pid)) {
                stats[pid].asNonPartner++;
                if (isWin) { stats[pid].losses++; stats[pid].nonPartnerLosses++; }
                else { stats[pid].wins++; stats[pid].nonPartnerWins++; }
            }
        });
    });

    return stats;
}

function getLifetimeBalance(playerId, computer = false) {
    // The main balance keeps including settlements; those are never computer rounds.
    let balance = 0;
    rounds.forEach(r => {
        if (isComputerRound(r) !== computer) return;
        if (r.scoreChanges && r.scoreChanges[playerId] !== undefined) {
            balance += r.scoreChanges[playerId];
        }
    });
    return balance;
}

function getRankedPlayers(filteredRounds) {
    const stats = computeAllPlayerStats(filteredRounds);
    return players
        .map(p => ({ player: p, stats: stats[p.id] || {} }))
        .filter(x => x.stats.roundsPlayed > 0 || x.stats.totalScore !== 0)
        .sort((a, b) => (b.stats.totalScore || 0) - (a.stats.totalScore || 0));
}

// =============================================
// WINNING STREAK
// =============================================

function getWinningStreak(playerId, roundsList) {
    // Get this player's rounds, sorted newest first
    const playerRounds = roundsList
        .filter(r => r.type !== 'settlement' && r.playerIds && r.playerIds.includes(playerId))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    let streak = 0;
    for (const round of playerRounds) {
        const isHukum = round.hukumId === playerId;
        const isPartner = (round.partnerIds || []).includes(playerId);
        let playerWon;
        if (isHukum || isPartner) {
            playerWon = round.result === 'win';
        } else {
            playerWon = round.result === 'loss'; // non-partner wins when hukum hara
        }

        if (playerWon) {
            streak++;
        } else {
            break;
        }
    }
    return streak;
}

function streakBadgeHTML(streak, lg) {
    if (streak < 2) return '';
    const cls = lg ? 'streak-badge streak-badge-lg' : 'streak-badge';
    return `<span class="${cls}">\uD83D\uDD25 ${streak}</span>`;
}

// =============================================
// HEAD-TO-HEAD
// =============================================

function computeHeadToHead(playerId, filteredRounds) {
    const results = {};

    filteredRounds.forEach(round => {
        if (round.type === 'settlement') return;
        if (!round.playerIds || !round.playerIds.includes(playerId)) return;

        const isHukumOrPartner = round.hukumId === playerId || (round.partnerIds || []).includes(playerId);

        round.playerIds.forEach(otherId => {
            if (otherId === playerId) return;

            if (!results[otherId]) {
                results[otherId] = { together: 0, against: 0, wins: 0, losses: 0, totalRounds: 0 };
            }

            results[otherId].totalRounds++;

            const otherIsHukumOrPartner = round.hukumId === otherId || (round.partnerIds || []).includes(otherId);
            const sameSide = (isHukumOrPartner && otherIsHukumOrPartner) || (!isHukumOrPartner && !otherIsHukumOrPartner);

            if (sameSide) {
                results[otherId].together++;
            } else {
                results[otherId].against++;
                let playerWon;
                if (isHukumOrPartner) {
                    playerWon = round.result === 'win';
                } else {
                    playerWon = round.result === 'loss';
                }
                if (playerWon) results[otherId].wins++;
                else results[otherId].losses++;
            }
        });
    });

    return results;
}

// =============================================
// BEST / WORST ROUND
// =============================================

function getBestWorstRound(playerId, filteredRounds) {
    let best = null, worst = null;
    let bestScore = -Infinity, worstScore = Infinity;

    filteredRounds.forEach(round => {
        if (round.type === 'settlement') return;
        if (!round.scoreChanges || round.scoreChanges[playerId] === undefined) return;
        const change = round.scoreChanges[playerId];
        if (change > bestScore) { bestScore = change; best = round; }
        if (change < worstScore && change < 0) { worstScore = change; worst = round; }
    });

    return {
        best, worst,
        bestScore: bestScore === -Infinity ? 0 : bestScore,
        worstScore: worstScore === Infinity ? null : worstScore
    };
}

// =============================================
// TOAST NOTIFICATIONS
// =============================================

function showToast(msg) {
    let toast = document.getElementById('global-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'global-toast';
        toast.className = 'toast';
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { toast.classList.remove('show'); }, 2200);
}
window.showToast = showToast;

// =============================================
// CONFIRM MODAL
// =============================================

function showConfirm(msg, btnText, onConfirm) {
    const modal = document.getElementById('confirm-modal');
    document.getElementById('confirm-modal-msg').textContent = msg;
    document.getElementById('confirm-modal-ok').textContent = btnText || 'Delete';
    modal.classList.add('active');

    const okBtn = document.getElementById('confirm-modal-ok');
    const cancelBtn = document.getElementById('confirm-modal-cancel');

    const newOk = okBtn.cloneNode(true);
    okBtn.parentNode.replaceChild(newOk, okBtn);
    const newCancel = cancelBtn.cloneNode(true);
    cancelBtn.parentNode.replaceChild(newCancel, cancelBtn);

    newOk.addEventListener('click', () => {
        modal.classList.remove('active');
        onConfirm();
    });
    newCancel.addEventListener('click', () => {
        modal.classList.remove('active');
    });
}

// =============================================
// FILTER BAR RENDERER
// =============================================

function renderFilterBar(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const filters = [
        { key: 'all', label: 'All Time' },
        { key: 'today', label: 'Today' },
        { key: 'yesterday', label: 'Yesterday' },
        { key: 'week', label: 'This Week' },
        { key: 'month', label: 'This Month' },
        { key: 'year', label: 'This Year' },
    ];

    let html = '<div class="filter-pills">';
    filters.forEach(f => {
        const isActive = ranksDateFilter === f.key;
        html += `<button class="filter-pill ${isActive ? 'active' : ''}" onclick="setRanksFilter('${f.key}')">${f.label}</button>`;
    });

    const isCustom = ranksDateFilter === 'custom';
    html += `<button class="filter-pill ${isCustom ? 'active' : ''}" onclick="showCustomRange()">\uD83D\uDCC5 Custom</button>`;
    html += '</div>';

    if (isCustom) {
        html += `<div style="display:flex; gap:0.5rem; margin-top:0.5rem; align-items:center;">
            <input type="date" class="filter-date-input ${customRangeStart ? 'active' : ''}" value="${customRangeStart || ''}" onchange="setCustomStart(this.value)" style="flex:1">
            <span style="color:var(--text-muted); font-size:0.8rem;">to</span>
            <input type="date" class="filter-date-input ${customRangeEnd ? 'active' : ''}" value="${customRangeEnd || ''}" onchange="setCustomEnd(this.value)" style="flex:1">
        </div>`;
    }

    container.innerHTML = html;
}

window.setRanksFilter = function(filter) {
    ranksDateFilter = filter;
    if (filter !== 'custom') {
        customRangeStart = null;
        customRangeEnd = null;
    }
    renderCurrentView();
};

window.showCustomRange = function() {
    ranksDateFilter = 'custom';
    renderCurrentView();
};

window.setCustomStart = function(val) {
    customRangeStart = val;
    renderCurrentView();
};

window.setCustomEnd = function(val) {
    customRangeEnd = val;
    renderCurrentView();
};

// =============================================
// RENDER: DASHBOARD (HOME)
// =============================================

function renderDashboard() {
    const active = getActivePlayers();
    const gameRounds = getGameRounds();

    let kindBar = document.getElementById('home-score-kind');
    if (!kindBar) {
        kindBar = document.createElement('div');
        kindBar.id = 'home-score-kind';
        document.querySelector('#view-home .stats-grid').before(kindBar);
    }
    kindBar.innerHTML = scoreKindBarHTML();

    document.getElementById('stat-active-players').textContent = active.length;
    document.getElementById('stat-total-rounds').textContent = getScoredRounds().length;

    let totalMoney = 0;
    let topWinner = null;
    let topBal = 0;

    active.forEach(p => {
        const bal = getLifetimeBalance(p.id, showComputerScores);
        if (bal > 0) totalMoney += bal;
        if (bal > topBal) { topBal = bal; topWinner = p; }
    });

    document.getElementById('stat-total-money').textContent = totalMoney;
    const twEl = document.getElementById('stat-top-winner');
    twEl.textContent = topWinner ? `${topWinner.name} (+${topBal})` : '\u2014';

    // Session controls (admin only)
    renderSessionControls();

    // Recent activity
    const feed = document.getElementById('activity-feed');
    if (gameRounds.length === 0) {
        feed.innerHTML = '<p class="empty-state"><i class="fa-solid fa-cards" style="font-size:2rem; display:block; margin-bottom:0.5rem;"></i>No rounds yet. Add players and start playing!</p>';
        return;
    }

    const recent = gameRounds.slice(0, 8);
    let html = '';

    recent.forEach((round, i) => {
        const hName = round.hukumName || getPlayerName(round.hukumId);
        const resultText = round.result === 'win'
            ? '<span class="text-success">Hukum Win</span>'
            : '<span class="text-danger">Hukum Lose</span>';
        html += `<div class="activity-item" style="animation: slideIn 0.3s ease ${i * 0.05}s both">
            <div>
                <div class="activity-desc">Bid ${round.bid} \u2022 ${resultText}</div>
                <div class="activity-time">Hukum: ${hName} \u2022 ${formatDateTime(round.timestamp)}${scoreKindTag(round)}</div>
            </div>
        </div>`;
    });

    feed.innerHTML = html;
}

// =============================================
// SESSION CONTROLS
// =============================================

function renderSessionControls() {
    const container = document.getElementById('session-controls');
    if (!container) return;
    if (!isAdminUser) { container.innerHTML = ''; return; }

    if (sessionState.isActive && sessionState.startTime) {
        const elapsed = Date.now() - sessionState.startTime.getTime();
        const nameDisplay = sessionState.customName ? `\u2014 <b>${sanitizeHTML(sessionState.customName)}</b>` : '';
        container.innerHTML = `<div class="session-controls-bar">
            <div class="session-info">
                <div class="session-status"><span class="session-active-dot"></span> Session Active</div>
                <div class="session-timer">Started ${formatDateTime(sessionState.startTime)} \u2022 ${formatDuration(elapsed)} ${nameDisplay}</div>
            </div>
            <button class="btn btn-danger btn-session" onclick="endSession()">
                <i class="fa-solid fa-flag-checkered"></i> End
            </button>
        </div>
        <!-- Clear Data Button -->
        <button class="btn btn-danger full-width" onclick="initiateClearAllData()" style="margin-top:1rem; background:transparent; border:1px solid var(--danger); padding:0.6rem;">
            <i class="fa-solid fa-triangle-exclamation"></i> Clear All Data
        </button>`;
    } else {
        container.innerHTML = `<div style="margin-bottom:1.5rem;">
            <button class="btn btn-gold full-width btn-session" onclick="startSession()">
                <i class="fa-solid fa-play"></i> Start Session
            </button>
        </div>
        <!-- Clear Data Button -->
        <button class="btn btn-danger full-width" onclick="initiateClearAllData()" style="background:transparent; border:1px solid var(--danger); padding:0.6rem;">
            <i class="fa-solid fa-triangle-exclamation"></i> Clear All Data
        </button>`;
    }
}

window.startSession = async function() {
    document.getElementById('start-session-name-input').value = '';
    document.getElementById('start-session-modal').classList.add('active');
    setTimeout(() => document.getElementById('start-session-name-input').focus(), 100);
};

window.executeStartSession = async function(saveCustomName) {
    const input = document.getElementById('start-session-name-input');
    const customName = saveCustomName && input.value.trim() ? input.value.trim() : null;
    closeModal('start-session-modal');

    // Prevent double-start
    if (sessionState.isActive) {
        showToast('A session is already active!');
        return;
    }

    const mos = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const now = new Date();
    const defaultName = 'Session ' + now.getDate() + ' ' + mos[now.getMonth()] + ' ' + now.getFullYear();

    try {
        await trackerCollection('sessions').add({
            sessionName: customName || defaultName,
            startTime: firebase.firestore.FieldValue.serverTimestamp(),
            endTime: null,
            totalRounds: 0,
            leaderboard: [],
            mvp: null,
            bestHukum: null,
            biggestWin: { name: '-', score: 0 },
            biggestLoss: { name: '-', score: 0 },
            streaks: [],
            badges: {}
        });
        showToast('Session started! \uD83C\uDFB2');
    } catch (err) {
        console.error('Start session error:', err);
        showToast('Failed to start session: ' + err.message);
    }
};

function computeManualSessionSummary(sessionStart,sessionEnd,customName,sessionRounds,roster=players){
    const summaryName=id=>roster.find(p=>p.id===id)?.name||getPlayerName(id);
    // Compute session stats
    const stats = computeAllPlayerStats(sessionRounds,roster);
    const leaderboard = roster
        .map(p => ({ id: p.id, name: p.name, score: (stats[p.id] || {}).totalScore || 0, roundsPlayed: (stats[p.id] || {}).roundsPlayed || 0 }))
        .filter(x => x.roundsPlayed > 0)
        .sort((a, b) => b.score - a.score)
        .map((item, idx) => ({ ...item, rank: idx + 1 }));

    const mvp = leaderboard.length > 0 ? leaderboard[0] : null;

    // Best Hukum
    let bestHukum = null;
    let bestHukumRate = -1;
    roster.forEach(p => {
        const s = stats[p.id];
        if (s && s.asHukum > 0) {
            const rate = s.hukumWins / s.asHukum;
            if (rate > bestHukumRate || (rate === bestHukumRate && s.asHukum > (bestHukum ? bestHukum.total : 0))) {
                bestHukumRate = rate;
                bestHukum = { name: p.name, winRate: Math.round(rate * 100), wins: s.hukumWins, total: s.asHukum };
            }
        }
    });

    // Biggest win/loss
    let biggestWin = { name: '-', score: 0 };
    let biggestLoss = { name: '-', score: 0 };
    sessionRounds.forEach(round => {
        if (!round.scoreChanges) return;
        Object.entries(round.scoreChanges).forEach(([pid, change]) => {
            const name = summaryName(pid);
            if (change > biggestWin.score) { biggestWin = { name, score: change }; }
            if (change < biggestLoss.score) { biggestLoss = { name, score: change }; }
        });
    });

    // Streaks
    const streaks = [];
    roster.forEach(p => {
        const streak = getWinningStreak(p.id, sessionRounds);
        if (streak >= 2) streaks.push({ name: p.name, streak });
    });
    streaks.sort((a, b) => b.streak - a.streak);

    // Badges Compute
    const tempBadges = {
        hukumKing: [], hotStreak: [], unlucky: [], sharpPartner: [], mvp: [], riskTaker: []
    };

    if (leaderboard.length > 0) {
        const mvpScore = leaderboard[0].score;
        tempBadges.mvp = leaderboard.filter(p => p.score === mvpScore).map(p => p.id);
    }

    let maxHukum = -1;
    let maxLosses = -1;
    roster.forEach(p => {
        const s = stats[p.id];
        if (!s) return;
        if (s.asHukum > maxHukum) maxHukum = s.asHukum;
        if (s.losses > maxLosses) maxLosses = s.losses;
    });
    if (maxHukum > 0) tempBadges.hukumKing = roster.filter(p => stats[p.id] && stats[p.id].asHukum === maxHukum).map(p => p.id);
    if (maxLosses > 0) tempBadges.unlucky = roster.filter(p => stats[p.id] && stats[p.id].losses === maxLosses).map(p => p.id);

    roster.forEach(p => {
        const s = stats[p.id];
        if (s && s.asPartner >= 3 && (s.partnerWins / s.asPartner) >= 0.8) {
            tempBadges.sharpPartner.push(p.id);
        }
    });

    let maxBid = -1;
    sessionRounds.forEach(r => {
        if (r.type !== 'settlement' && r.bid > maxBid) maxBid = r.bid;
    });
    if (maxBid > 0) {
        sessionRounds.forEach(r => {
            if (r.type !== 'settlement' && r.bid === maxBid && !tempBadges.riskTaker.includes(r.hukumId)) {
                tempBadges.riskTaker.push(r.hukumId);
            }
        });
    }

    roster.forEach(p => {
        let maxWins = 0;
        let currentWins = 0;
        sessionRounds.slice().reverse().forEach(r => {
            if (r.type === 'settlement' || !r.scoreChanges || r.scoreChanges[p.id] === undefined) return;
            const change = r.scoreChanges[p.id];
            if (change > 0) {
                currentWins++;
                if (currentWins > maxWins) maxWins = currentWins;
            } else if (change < 0) {
                currentWins = 0;
            }
        });
        if (maxWins >= 3) {
            tempBadges.hotStreak.push(p.id);
        }
    });

    const mos = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const defName = `Session [${sessionStart.getDate()} ${mos[sessionStart.getMonth()]} ${sessionStart.getFullYear()}]`;
    const finalSessionName = customName ? customName : defName;

    const sessionData = {
        sessionName: finalSessionName,
        startTime: sessionStart,
        endTime: sessionEnd,
        duration: sessionEnd.getTime() - sessionStart.getTime(),
        totalRounds: sessionRounds.length,
        leaderboard,
        mvp: mvp ? { name: mvp.name, score: mvp.score } : null,
        bestHukum,
        biggestWin,
        biggestLoss,
        streaks,
        badges: tempBadges
    };

    return sessionData;
}
let correctedSummarySource=null,correctedSummaryCache=new Map();
function correctedManualSession(session){
 if(!session.id||!trackerCompleteLedger||!session.endTime||session.source==='online'||String(session.id).startsWith('cf2_'))return session;
 if(!correctedSummarySource||correctedSummarySource.players!==players||correctedSummarySource.rounds!==rounds||correctedSummarySource.sessions!==sessions){correctedSummarySource={players,rounds,sessions,groups:PattiSession.groupRounds(rounds,sessions)};correctedSummaryCache.clear();}
 if(correctedSummaryCache.has(session.id))return correctedSummaryCache.get(session.id);
 const selected=correctedSummarySource.groups.get(session.id)||[],roster=new Map(players.map(p=>[p.id,p]));
 for(const p of session.leaderboard||[]){const id=p.id||p.playerId;if(id&&!roster.has(id))roster.set(id,{id,name:p.name});}
 for(const r of selected){if(r.hukumId&&!roster.has(r.hukumId))roster.set(r.hukumId,{id:r.hukumId,name:r.hukumName||r.hukumId});for(const role of ['partner','nonPartner'])for(const [i,id]of (r[role+'Ids']||[]).entries())if(!roster.has(id))roster.set(id,{id,name:r[role+'Names']?.[i]||id});for(const id of Object.keys(r.scoreChanges||{}))if(!roster.has(id))roster.set(id,{id,name:id});}
 const result={...session,...computeManualSessionSummary(safeToDate(session.startTime),safeToDate(session.endTime),session.sessionName,selected,[...roster.values()])};correctedSummaryCache.set(session.id,result);return result;
}

window.endSession = async function() {
    if (!sessionState.isActive || !sessionState.startTime) {
        showToast('No active session');
        return;
    }

    const sessionStart = sessionState.startTime;
    const sessionEnd = new Date();

    // Get rounds in this session
    const sessionRounds = getGameRounds().filter(r => {
        const d = r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp);
        return PattiSession.includes(r, {id: sessionState.activeSessionId, startTime: sessionStart, endTime: sessionEnd, source: 'manual'});
    });

    if (sessionRounds.length === 0) {
        showConfirm('No rounds played this session. End anyway?', 'End Session', async () => {
            try {
                await trackerCollection('sessions').doc(sessionState.activeSessionId).update({
                    endTime: firebase.firestore.FieldValue.serverTimestamp()
                });
                showToast('Session ended');
            } catch (err) {
                console.error('End session error:', err);
                showToast('Failed to end session: ' + err.message);
            }
        });
        return;
    }

    const sessionData=computeManualSessionSummary(sessionStart,sessionEnd,sessionState.customName,sessionRounds);

    // Save to Firestore - update existing session doc instead of creating new one
    try {
        await trackerCollection('sessions').doc(sessionState.activeSessionId).update({
            ...sessionData,
            startTime: firebase.firestore.Timestamp.fromDate(sessionStart),
            endTime: firebase.firestore.FieldValue.serverTimestamp()
        });
        showSessionSummaryModal(sessionData);
    } catch (err) {
        console.error('End session error:', err);
        showToast('Failed to end session: ' + err.message);
    }
};

window.initiateClearAllData = function() {
    showConfirm(
        "Are you sure you want to clear all data? This will delete all rounds, player scores and session history.",
        "Clear All Data",
        () => {
            // Step 1 confirmed, open Step 2 modal
            document.getElementById('clear-data-input').value = '';
            document.getElementById('clear-data-error').style.display = 'none';
            document.getElementById('clear-data-modal').classList.add('active');
            setTimeout(() => document.getElementById('clear-data-input').focus(), 100);
        }
    );
};

window.executeClearAllData = async function() {
    if (!isAdminUser) {
        showToast('Admin login required 🚫');
        return;
    }

    const input = document.getElementById('clear-data-input');
    const err = document.getElementById('clear-data-error');
    if (input.value.trim() !== 'CONFIRM') {
        err.style.display = 'block';
        return;
    }
    err.style.display = 'none';
    
    const btn = document.getElementById('clear-data-confirm-btn');
    const originalBtnHTML = btn.innerHTML;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Deleting...';
    btn.disabled = true;

    try {
        console.log("Starting data wipe protocol...");
        
        // 1. Delete all rounds
        console.log("Fetching rounds...");
        const allRounds = await trackerCollection('rounds').get();
        console.log(`Found ${allRounds.size} rounds to delete.`);
        for (const doc of allRounds.docs) {
            if (doc.data().source === 'online') continue;
            await trackerCommit([{type:'delete',ref:doc.ref}]);
        }
        console.log("Finished deleting rounds.");

        // 2. Delete all sessions
        console.log("Fetching sessions...");
        const allSessions = await trackerCollection('sessions').get();
        console.log(`Found ${allSessions.size} sessions to delete.`);
        for (const doc of allSessions.docs) {
            if (doc.data().source === 'online') continue;
            await trackerCommit([{type:'delete',ref:doc.ref}]);
        }
        console.log("Finished deleting sessions.");

        // 3. Session meta no longer needed (sessions collection manages state)
        console.log("Session cleanup complete via sessions collection deletion above.");

        console.log("Data wipe complete. Player score fields are auto-reset due to history wipe.");
        
        closeModal('clear-data-modal');
        showToast('Manual history cleared; online records preserved. \uD83D\uDDD1\uFE0F');
        renderCurrentView();

    } catch (error) {
        console.error('Error clearing data:', error);
        alert(`Deletion error: ${error.message}`);
    } finally {
        btn.innerHTML = originalBtnHTML;
        btn.disabled = false;
    }
};

function sessionParticipantName(data, id) { return (data.leaderboard || []).find(p => p.id === id || p.playerId === id)?.name || getPlayerName(id); }
function showSessionSummaryModal(data) {
    data=correctedManualSession(data);
    const body = document.getElementById('session-summary-body');
    let html = '';

    // Title
    html += `<div style="text-align:center; font-size:1.1rem; font-weight:700; color:var(--gold-primary); margin-bottom:1rem;">${sanitizeHTML(data.sessionName)}</div>`;

    // Overview
    html += '<div class="session-summary-card">';
    html += '<div class="session-summary-title">\uD83D\uDCCA Overview</div>';
    html += `<div class="session-summary-stat"><span class="label">\uD83D\uDCC5 Date</span><span class="value">${formatDate(data.startTime)}</span></div>`;
    html += `<div class="session-summary-stat"><span class="label">\u23F1 Duration</span><span class="value">${formatDuration(data.duration)}</span></div>`;
    html += `<div class="session-summary-stat"><span class="label">\uD83C\uDCCF Rounds</span><span class="value">${data.totalRounds}</span></div>`;
    html += '</div>';

    // MVP & Awards
    html += '<div class="session-summary-card">';
    html += '<div class="session-summary-title">\uD83C\uDFC6 Awards</div>';
    if (data.mvp) {
        html += `<div class="session-summary-stat"><span class="label">\uD83C\uDFC5 MVP</span><span class="value text-success">${sanitizeHTML(data.mvp.name)} (+${data.mvp.score})</span></div>`;
    }
    if (data.bestHukum) {
        html += `<div class="session-summary-stat"><span class="label">\uD83D\uDC51 Best Hukum</span><span class="value">${sanitizeHTML(data.bestHukum.name)} (${data.bestHukum.winRate}%)</span></div>`;
    }
    html += `<div class="session-summary-stat"><span class="label">\uD83D\uDCC8 Biggest Win</span><span class="value text-success">${sanitizeHTML(data.biggestWin.name)} (+${data.biggestWin.score})</span></div>`;
    html += `<div class="session-summary-stat"><span class="label">\uD83D\uDCC9 Biggest Loss</span><span class="value text-danger">${sanitizeHTML(data.biggestLoss.name)} (${data.biggestLoss.score})</span></div>`;

    if (data.badges) {
        const bdgList = [
            { id: 'hukumKing', icon: '\uD83D\uDC51 Hukum King' },
            { id: 'hotStreak', icon: '\uD83D\uDD25 Hot Streak' },
            { id: 'unlucky', icon: '\uD83D\uDC80 Unlucky' },
            { id: 'sharpPartner', icon: '\uD83C\uDFAF Sharp Partner' },
            { id: 'mvp', icon: '\uD83C\uDFC6 Session MVP' },
            { id: 'riskTaker', icon: '\uD83D\uDCB0 Risk Taker' }
        ];
        bdgList.forEach(b => {
            const arr = data.badges[b.id];
            if (arr && arr.length > 0) {
                const names = arr.map(id => sanitizeHTML(sessionParticipantName(data, id))).join(', ');
                html += `<div class="session-summary-stat"><span class="label">${b.icon}</span><span class="value">${names}</span></div>`;
            }
        });
    }
    html += '</div>';

    // Leaderboard
    if (data.leaderboard.length > 0) {
        html += '<div class="session-summary-card">';
        html += '<div class="session-summary-title">\uD83C\uDFC6 Leaderboard</div>';
        html += '<div class="session-mini-leaderboard">';
        data.leaderboard.forEach(item => {
            const medal = item.rank <= 3 ? ['\uD83E\uDD47', '\uD83E\uDD48', '\uD83E\uDD49'][item.rank - 1] : `#${item.rank}`;
            const clr = item.score > 0 ? 'text-success' : (item.score < 0 ? 'text-danger' : '');
            html += `<div class="session-mini-row">
                <div style="display:flex; align-items:center; gap:0.5rem;">
                    <span class="session-mini-rank">${medal}</span>
                    <span>${sanitizeHTML(item.name)}</span>
                </div>
                <span class="${clr}" style="font-weight:700;">${item.score >= 0 ? '+' : ''}${item.score}</span>
            </div>`;
        });
        html += '</div></div>';
    }

    // Share button
    html += `<button class="btn btn-gold full-width" onclick="shareSessionSummary()" style="margin-top:0.5rem;">
        <i class="fa-solid fa-share-nodes"></i> Share Summary
    </button>`;

    body.innerHTML = html;
    document.getElementById('session-modal').classList.add('active');
}

// =============================================
// RENDER: PLAYERS
// =============================================

function playerScoreHTML(playerId) {
    const score = (value, size) => `<span class="player-score ${size} ${value > 0 ? 'text-success' : (value < 0 ? 'text-danger' : '')}">${value >= 0 ? '+' : ''}${value}</span>`;
    const main = getLifetimeBalance(playerId);
    if (!getScoredRounds(true).some(r => (r.playerIds || []).includes(playerId))) return score(main, '');
    return `<div class="player-scores"><small>Main</small>${score(main, 'md')}<small>vs Computer</small>${score(getLifetimeBalance(playerId, true), 'sm')}</div>`;
}

function renderPlayers() {
    const pl = document.getElementById('players-list');
    const inaPl = document.getElementById('inactive-players-list');
    const inaTitle = document.getElementById('inactive-title');

    const active = players.filter(p => p.active !== false);
    const inactive = players.filter(p => p.active === false);

    if (active.length === 0) {
        pl.innerHTML = '<p class="empty-state"><i class="fa-solid fa-user-plus" style="font-size:2rem; display:block; margin-bottom:0.5rem;"></i>Add players above to start!</p>';
    } else {
        pl.innerHTML = active.map(p => {
            // Inline edit mode
            if (editingPlayerId === p.id && isAdminUser) {
                return `<div class="player-list-item" style="animation: slideIn 0.3s ease">
                    <div style="display:flex; align-items:center; gap:0.6rem; flex:1; min-width:0;">
                        ${avatarHTML(p.name)}
                        <input type="text" id="edit-name-${p.id}" value="${sanitizeHTML(p.name)}" maxlength="20"
                            class="edit-player-input" autocomplete="off">
                    </div>
                    <div style="display:flex; align-items:center; gap:0.4rem;">
                        <button class="icon-btn" onclick="savePlayerName('${p.id}')" title="Save"><i class="fa-solid fa-check" style="color:var(--success);font-size:1rem"></i></button>
                        <button class="icon-btn" onclick="cancelEditPlayer()" title="Cancel"><i class="fa-solid fa-xmark" style="color:var(--danger);font-size:1rem"></i></button>
                    </div>
                </div>`;
            }

            return `<div class="player-list-item" style="animation: slideIn 0.3s ease">
                <div class="player-main" style="display:flex; align-items:center; gap:1rem;">
                    ${avatarHTML(p.name)}
                    <div class="player-info">
                        <span class="name">${sanitizeHTML(p.name)}</span>
                        <span class="stats">Active</span>
                    </div>
                </div>
                <div class="player-side" style="display:flex; align-items:center; gap:0.5rem;">
                    ${playerScoreHTML(p.id)}
                    ${isAdminUser ? `<div class="player-tools" style="display:flex; gap:0.5rem;">
                        <button class="icon-btn" onclick="editPlayer('${p.id}')" title="Edit name"><i class="fa-solid fa-pen" style="color:var(--gold-primary);font-size:0.8rem"></i></button>
                        <button class="icon-btn" onclick="benchPlayer('${p.id}')" title="Bench"><i class="fa-solid fa-moon" style="color:var(--text-muted);font-size:0.9rem"></i></button>
                        <button class="icon-btn" onclick="removePlayer('${p.id}')" title="Remove"><i class="fa-solid fa-trash-can" style="color:var(--danger);font-size:0.85rem"></i></button>
                    </div>` : ''}
                </div>
            </div>`;
        }).join('');
    }

    if (inactive.length > 0) {
        inaTitle.style.display = 'block';
        inaPl.innerHTML = inactive.map(p => {
            return `<div class="player-list-item" style="opacity:0.6">
                <div class="player-main" style="display:flex; align-items:center; gap:1rem;">
                    ${avatarHTML(p.name)}
                    <div class="player-info">
                        <span class="name">${sanitizeHTML(p.name)}</span>
                        <span class="stats text-muted">Benched</span>
                    </div>
                </div>
                <div class="player-side" style="display:flex; align-items:center; gap:0.5rem;">
                    ${playerScoreHTML(p.id)}
                    ${isAdminUser ? `<div class="player-tools" style="display:flex; gap:0.5rem;">
                        <button class="icon-btn text-success" onclick="restorePlayer('${p.id}')" title="Restore"><i class="fa-solid fa-rotate-left"></i></button>
                        <button class="icon-btn" onclick="removePlayer('${p.id}')" title="Remove"><i class="fa-solid fa-trash-can" style="color:var(--danger);font-size:0.85rem"></i></button>
                    </div>` : ''}
                </div>
            </div>`;
        }).join('');
    } else {
        inaTitle.style.display = 'none';
        inaPl.innerHTML = '';
    }
}

// =============================================
// RENDER: HUKUM ROUND FORM
// =============================================

function renderRoundForm() {
    const container = document.getElementById('round-form-container');
    const saveBtn = document.getElementById('save-round-btn');
    const preview = document.getElementById('round-preview');
    let pending;try{pending=pendingWebRound();}catch(e){container.textContent=e.message;saveBtn.disabled=true;return;}
    if(pending)roundFormState=JSON.parse(JSON.stringify(pending.form));
    const allActive = getActivePlayers();

    // Initialize playingIds if not set (all active by default)
    if (!roundFormState.playingIds) {
        roundFormState.playingIds = allActive.map(p => p.id);
    }
    // Clean up playingIds to only include players that still exist and are active
    const activeIds = allActive.map(p => p.id);
    roundFormState.playingIds = roundFormState.playingIds.filter(id => activeIds.includes(id));

    const playing = allActive.filter(p => roundFormState.playingIds.includes(p.id));

    if (allActive.length < 3 && !pending) {
        container.innerHTML = '<p class="empty-state"><i class="fa-solid fa-exclamation-triangle" style="font-size:2rem; display:block; margin-bottom:0.5rem; color:var(--gold-primary);"></i>Need at least 3 active players!<br><small>Go to Players tab to add more.</small></p>';
        saveBtn.disabled = true;
        preview.style.display = 'none';
        return;
    }

    if (!roundFormState.hukum) {
        roundFormState = { bid: 155, hukum: null, partners: [], result: null, playingIds: roundFormState.playingIds };
    }

    let html = '';

    // Step 0: Who's Playing This Round?
    html += `<div class="form-section">
        <div class="form-section-title"><i class="fa-solid fa-users"></i> Who's Playing This Round?</div>
        <div class="playing-toggle-grid">`;
    allActive.forEach(p => {
        const isPlaying = roundFormState.playingIds.includes(p.id);
        html += `<button class="playing-toggle-btn ${isPlaying ? 'active' : ''}" onclick="toggleRoundPlayer('${p.id}')">
            ${avatarHTML(p.name, 'sm')}
            <span>${sanitizeHTML(p.name)}</span>
            <i class="fa-solid ${isPlaying ? 'fa-circle-check' : 'fa-circle-xmark'}"></i>
        </button>`;
    });
    html += `</div>
        <div style="font-size:0.75rem; color:var(--text-muted); margin-top:0.4rem;">${playing.length} of ${allActive.length} players selected</div>
    </div>`;

    if (playing.length < 3) {
        html += '<p class="empty-state" style="font-size:0.85rem;">Select at least 3 players to continue.</p>';
        container.innerHTML = html;
        saveBtn.disabled = true;
        preview.style.display = 'none';
        return;
    }

    // Step 1: Bid Amount (Dropdown)
    let bidOptions = '';
    for (let v = BID_MIN; v <= BID_MAX; v += BID_STEP) {
        bidOptions += `<option value="${v}" ${v === roundFormState.bid ? 'selected' : ''}>${v}</option>`;
    }
    html += `<div class="form-section">
        <div class="form-section-title"><i class="fa-solid fa-gavel"></i> Bid Amount</div>
        <select class="bid-select" id="bid-input" onchange="onBidChange(this.value)">
            ${bidOptions}
        </select>
    </div>`;

    // Step 2: Select Hukum
    html += `<div class="form-section">
        <div class="form-section-title"><i class="fa-solid fa-crown"></i> Select Hukum</div>
        <div id="hukum-options">`;
    playing.forEach(p => {
        const isSelected = roundFormState.hukum === p.id;
        html += `<div class="player-select-row" onclick="onHukumSelect('${p.id}')">
            <div class="left">
                ${avatarHTML(p.name, 'sm')}
                <span style="font-weight:600">${sanitizeHTML(p.name)}</span>
            </div>
            <div class="check ${isSelected ? 'selected' : ''}" id="hukum-check-${p.id}">
                ${isSelected ? '<i class="fa-solid fa-crown" style="color:var(--gold-primary)"></i>' : '\u25CB'}
            </div>
        </div>`;
    });
    html += '</div></div>';

    // Step 3: Select Partners
    html += `<div class="form-section">
        <div class="form-section-title"><i class="fa-solid fa-handshake"></i> Select Partner(s)</div>
        <div id="partner-options">`;
    if (!roundFormState.hukum) {
        html += '<p class="empty-state" style="padding:0.5rem; font-size:0.85rem;">Select Hukum first</p>';
    } else {
        const eligible = playing.filter(p => p.id !== roundFormState.hukum);
        eligible.forEach(p => {
            const isSelected = roundFormState.partners.includes(p.id);
            html += `<div class="player-select-row" onclick="onPartnerToggle('${p.id}')">
                <div class="left">
                    ${avatarHTML(p.name, 'sm')}
                    <span style="font-weight:600">${sanitizeHTML(p.name)}</span>
                </div>
                <div class="check ${isSelected ? 'selected' : ''}" id="partner-check-${p.id}">
                    ${isSelected ? '<i class="fa-solid fa-circle-check" style="color:var(--success)"></i>' : '\u2610'}
                </div>
            </div>`;
        });
        const nonPartners = eligible.filter(p => !roundFormState.partners.includes(p.id));
        if (nonPartners.length > 0 && roundFormState.partners.length > 0) {
            html += `<div style="margin-top:0.5rem; padding-top:0.5rem; border-top:1px solid rgba(255,255,255,0.05);">
                <span style="font-size:0.75rem; color:var(--text-muted); font-weight:600;">NON-PARTNERS:</span>
                <span style="font-size:0.8rem; color:var(--text-muted);">${nonPartners.map(p => p.name).join(', ')}</span>
            </div>`;
        }
    }
    html += '</div></div>';

    // Step 4: Result
    html += `<div class="form-section">
        <div class="form-section-title"><i class="fa-solid fa-flag-checkered"></i> Round Result</div>
        <div class="result-toggle">
            <button class="result-btn ${roundFormState.result === 'win' ? 'win-active' : ''}" onclick="onResultSelect('win')">
                <i class="fa-solid fa-trophy"></i> Hukum Win
            </button>
            <button class="result-btn ${roundFormState.result === 'loss' ? 'lose-active' : ''}" onclick="onResultSelect('loss')">
                <i class="fa-solid fa-skull-crossbones"></i> Hukum Lose
            </button>
        </div>
    </div>`;

    container.innerHTML = html;
    updateRoundPreview();
    if(pending||webRoundSaving)container.querySelectorAll('button,input,select').forEach(control=>control.disabled=true);
}

window.onBidChange = function(val) {
    if(webRoundLocked())return;
    let v = parseInt(val);
    if (isNaN(v)) v = BID_MIN;
    v = Math.max(BID_MIN, Math.min(BID_MAX, v));
    v = Math.round((v - BID_MIN) / BID_STEP) * BID_STEP + BID_MIN;
    roundFormState.bid = v;
    updateRoundPreview();
};

window.onHukumSelect = function(pid) {
    if(webRoundLocked())return;
    roundFormState.hukum = pid;
    roundFormState.partners = roundFormState.partners.filter(id => id !== pid);
    renderRoundForm();
};

window.toggleRoundPlayer = function(pid) {
    if(webRoundLocked())return;
    const idx = roundFormState.playingIds.indexOf(pid);
    if (idx >= 0) {
        roundFormState.playingIds.splice(idx, 1);
        // Remove from hukum/partners if toggled off
        if (roundFormState.hukum === pid) roundFormState.hukum = null;
        roundFormState.partners = roundFormState.partners.filter(id => id !== pid);
    } else {
        roundFormState.playingIds.push(pid);
    }
    renderRoundForm();
};

window.onPartnerToggle = function(pid) {
    if(webRoundLocked())return;
    const idx = roundFormState.partners.indexOf(pid);
    if (idx >= 0) {
        roundFormState.partners.splice(idx, 1);
    } else {
        roundFormState.partners.push(pid);
    }
    renderRoundForm();
};

window.onResultSelect = function(result) {
    if(webRoundLocked())return;
    roundFormState.result = result;
    document.querySelectorAll('.result-btn').forEach(btn => {
        btn.classList.remove('win-active', 'lose-active');
    });
    if (result === 'win') {
        document.querySelector('.result-btn:first-child').classList.add('win-active');
    } else {
        document.querySelector('.result-btn:last-child').classList.add('lose-active');
    }
    updateRoundPreview();
};

function updateRoundPreview() {
    const preview = document.getElementById('round-preview');
    const saveBtn = document.getElementById('save-round-btn');
    let pending;try{pending=pendingWebRound();}catch(e){preview.textContent=e.message;preview.style.display='block';saveBtn.disabled=true;return;}
    if(pending){preview.textContent='Unconfirmed save: original selections and round ID are preserved. Retry to verify or save that same round.';preview.style.display='block';saveBtn.disabled=webRoundSaving;saveBtn.textContent=webRoundSaving?'Saving…':'Retry unconfirmed round';saveBtn.onclick=saveRoundData;return;}
    const playing = getActivePlayers().filter(p => roundFormState.playingIds && roundFormState.playingIds.includes(p.id));
    const { bid, hukum, partners, result } = roundFormState;

    const isReady = bid && hukum && partners.length > 0 && result;

    if (!isReady) {
        preview.style.display = 'none';
        saveBtn.disabled = true;
        return;
    }

    const activeIds = playing.map(p => p.id);
    const nonPartners = activeIds.filter(id => id !== hukum && !partners.includes(id));
    if (nonPartners.length < 1) {
        preview.style.display = 'none';
        saveBtn.disabled = true;
        return;
    }

    const scoreChanges = calculateScoreChanges(activeIds, bid, hukum, partners, result);

    let html = `<div class="preview-title"><i class="fa-solid fa-calculator"></i> Score Preview</div>`;
    activeIds.forEach(pid => {
        const name = getPlayerName(pid);
        const change = scoreChanges[pid] || 0;
        let role = pid === hukum ? '\uD83D\uDC51 Hukum' : (partners.includes(pid) ? '\uD83E\uDD1D Partner' : '\uD83C\uDFAF Non-Partner');
        const clr = change > 0 ? 'text-success' : (change < 0 ? 'text-danger' : 'text-muted');
        html += `<div class="preview-row">
            <span>${role} \u2014 ${sanitizeHTML(name)}</span>
            <span class="score-change ${clr}">${change >= 0 ? '+' : ''}${change}</span>
        </div>`;
    });

    preview.innerHTML = html;
    preview.style.display = 'block';
    saveBtn.disabled = false;
    saveBtn.onclick = saveRoundData;
}

// =============================================
// SAVE ROUND TO FIRESTORE
// =============================================

let webRoundPending=null,webRoundSaving=false;
function pendingWebRound(){
 const owner=currentUser?.uid;if(!owner)return null;if(webRoundPending?.owner===owner)return webRoundPending;
 const raw=sessionStorage.getItem('3patti-unconfirmed-round:'+owner);if(!raw)return null;
 try{const intent=JSON.parse(raw);if(intent.owner!==owner||!/^[-a-zA-Z0-9_]{1,240}$/.test(intent.id)||intent.eventId!=='web2_round_'+intent.id||intent.data?.type!=='hukum'||!intent.form||!Number.isFinite(+new Date(intent.data.timestamp)))throw Error('Invalid unconfirmed round');return webRoundPending=intent;}catch{throw Error('Unconfirmed round could not be read. Verify History before clearing browser data.');}
}
function webRoundLocked(){try{return webRoundSaving||!!pendingWebRound();}catch{return true;}}
async function saveRoundData() {
 if(webRoundSaving)return;
 const saveBtn=document.getElementById('save-round-btn');let intent;
 try{
  if(!currentUser||!isAdminUser)throw Error('Please sign in as an administrator.');
  if(!navigator.onLine)throw Error('Offline. Reconnect before saving.');
  intent=pendingWebRound();
  if(!intent){
    if(!trackerRequested||!trackerPlayersReady||!trackerRoundReady||!trackerSessionReady||automaticTracker?.mode==='incremental'&&trackerSyncStatus!=='current')throw Error('Wait for verified synchronization before saving.');
    const {bid,hukum,partners,result}=roundFormState;
    if(!bid||!hukum||!partners.length||!result)throw Error('Complete all fields first');
    const playing=getActivePlayers().filter(p=>roundFormState.playingIds?.includes(p.id));
    const activeIds=playing.map(p=>p.id),nonPartnerIds=activeIds.filter(id=>id!==hukum&&!partners.includes(id));
    if(!activeIds.includes(hukum)||partners.some(id=>!activeIds.includes(id)||id===hukum)||!nonPartnerIds.length)throw Error('Review the participating players.');
    const scoreChanges=calculateScoreChanges(activeIds,bid,hukum,partners,result);
    const data = {
        type: 'hukum',
        source: 'manual',
        sessionId: sessionState.activeSessionId || null,
        timestamp: new Date().toISOString(),
        bid: bid,
        hukumId: hukum,
        hukumName: getPlayerName(hukum),
        partnerIds: partners,
        partnerNames: partners.map(id => getPlayerName(id)),
        nonPartnerIds: nonPartnerIds,
        nonPartnerNames: nonPartnerIds.map(id => getPlayerName(id)),
        playerIds: activeIds,
        result: result,
        scoreChanges: scoreChanges
    };

    const id=db.collection('rounds').doc().id;
    intent={owner:currentUser.uid,id,eventId:'web2_round_'+id,data,form:JSON.parse(JSON.stringify(roundFormState))};
    // One unconfirmed attempt, created only after verified online readiness.
    // No background execution or offline save queue; retry is an explicit user action.
    sessionStorage.setItem('3patti-unconfirmed-round:'+intent.owner,JSON.stringify(intent));webRoundPending=intent;
  }
  webRoundSaving=true;saveBtn.disabled=true;saveBtn.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
  const roundDoc={...intent.data,timestamp:firebase.firestore.FieldValue.serverTimestamp()};
  await trackerCommit([{type:'set',ref:db.doc('rounds/'+intent.id),data:roundDoc}],{eventId:intent.eventId,owner:intent.owner,manualRound:true});
  sessionStorage.removeItem('3patti-unconfirmed-round:'+intent.owner);webRoundPending=null;
  if(currentUser?.uid===intent.owner){
   lastSavedRound={...roundDoc,id:intent.id,timestamp:safeToDate(automaticTracker?.rows?.get('rounds/'+intent.id)?.timestamp)||new Date()};
   roundFormState={bid:155,hukum:null,partners:[],result:null,playingIds:intent.form.playingIds?.slice()||null};
   showToast('Round saved successfully');showRoundSharePrompt(lastSavedRound);
  }
 }catch(err){console.error('Save round error:',err);showToast((intent?'Unconfirmed round kept. Retry uses the same ID. ':'')+err.message);}
 finally{webRoundSaving=false;if(activeViewId==='view-round')renderRoundForm();else{saveBtn.disabled=false;saveBtn.innerHTML='<i class="fa-solid fa-check-circle"></i> Save Round';}}
}

function showRoundSharePrompt(round) {
    const body = document.getElementById('round-share-body');
    const resultText = round.result === 'win' ? '<span class="text-success">Hukum Win</span>' : '<span class="text-danger">Hukum Lose</span>';

    let html = `<div style="margin-bottom:1rem;">
        <div style="font-size:0.85rem; margin-bottom:0.5rem;">
            <strong>\uD83D\uDC51 Hukum:</strong> ${sanitizeHTML(round.hukumName)} \u2022 ${resultText}<br>
            <strong>\uD83D\uDCB0 Bid:</strong> ${round.bid} points
        </div>
        <div style="font-size:0.82rem;">`;

    Object.entries(round.scoreChanges || {}).forEach(([pid, change]) => {
        const name = getPlayerName(pid);
        const clr = change > 0 ? 'text-success' : (change < 0 ? 'text-danger' : 'text-muted');
        const display = change === 0 ? 'No change' : `${change >= 0 ? '+' : ''}${change}`;
        html += `<div style="display:flex; justify-content:space-between; padding:0.2rem 0;">
            <span>${sanitizeHTML(name)}</span>
            <span class="${clr}" style="font-weight:${change === 0 ? '400' : '700'};">${display}</span>
        </div>`;
    });

    html += `</div></div>
        <div style="display:flex; gap:0.5rem;">
            <button class="btn btn-gold full-width" onclick="shareLastRound()">
                <i class="fa-solid fa-share-nodes"></i> Share
            </button>
            <button class="btn full-width" onclick="document.getElementById('round-share-modal').classList.remove('active'); navTo('view-home');" style="background:var(--bg-nav); color:var(--text-primary); border:1px solid rgba(255,255,255,0.1);">
                Done
            </button>
        </div>`;

    body.innerHTML = html;
    document.getElementById('round-share-modal').classList.add('active');
}

// =============================================
// RENDER: RANKS
// =============================================

function renderRanks() {
    renderFilterBar('ranks-filter-bar');
    document.getElementById('ranks-filter-bar').insertAdjacentHTML('afterbegin', scoreKindBarHTML());

    const container = document.getElementById('ranks-table-container');
    const filteredRounds = getFilteredGameRounds();
    const ranked = getRankedPlayers(filteredRounds);

    if (players.length === 0) {
        container.innerHTML = '<p class="empty-state">No players yet. Add some on the Players tab!</p>';
        return;
    }

    if (filteredRounds.length === 0) {
        container.innerHTML = `<p class="empty-state"><i class="fa-solid fa-calendar-xmark" style="font-size:2rem; display:block; margin-bottom:0.5rem;"></i>${showComputerScores ? 'No rounds against the computer in this period.' : 'No rounds in this period.'}</p>`;
        return;
    }

    if (ranked.length === 0) {
        container.innerHTML = '<p class="empty-state">No players with data in this period.</p>';
        return;
    }

    let html = '<div class="ranks-table">';
    ranked.forEach((item, idx) => {
        const { player, stats } = item;
        const rank = idx + 1;
        const topClass = rank === 1 ? 'top-1' : (rank === 2 ? 'top-2' : (rank === 3 ? 'top-3' : ''));
        const scoreClr = stats.totalScore > 0 ? 'text-success' : (stats.totalScore < 0 ? 'text-danger' : '');
        const streak = getWinningStreak(player.id, filteredRounds);

        html += `<div class="rank-row ${topClass}" onclick="openProfile('${player.id}')">
            <span class="rank-number">${rank <= 3 ? ['\uD83E\uDD47','\uD83E\uDD48','\uD83E\uDD49'][rank-1] : '#' + rank}</span>
            ${avatarHTML(player.name, 'sm')}
            <div class="rank-details">
                <div class="rank-name">${sanitizeHTML(player.name)} ${streakBadgeHTML(streak)}</div>
                <div class="rank-meta">
                    <span>${stats.roundsPlayed}R</span>
                    <span>${stats.wins}W/${stats.losses}L</span>
                    <span>\uD83D\uDC51${stats.asHukum}</span>
                    <span>\uD83E\uDD1D${stats.asPartner}</span>
                </div>
            </div>
            <span class="rank-score ${scoreClr}">${stats.totalScore >= 0 ? '+' : ''}${stats.totalScore}</span>
        </div>`;
    });
    html += '</div>';

    container.innerHTML = html;
}

// =============================================
// RENDER: PLAYER PROFILE
// =============================================

window.openProfile = function(playerId) {
    profilePlayerId = playerId;
    navTo('view-profile');
};

function renderPlayerProfile() {
    const container = document.getElementById('profile-content');
    const player = players.find(p => p.id === profilePlayerId);

    if (!player) {
        container.innerHTML = '<p class="empty-state">Player not found</p>';
        return;
    }

    const filteredRounds = getFilteredGameRounds();
    const allStats = computeAllPlayerStats(filteredRounds);
    const stats = allStats[player.id] || {};
    const ranked = getRankedPlayers(filteredRounds);
    const rankIdx = ranked.findIndex(r => r.player.id === player.id);
    const rank = rankIdx >= 0 ? rankIdx + 1 : '-';
    const scoreClr = (stats.totalScore || 0) > 0 ? 'text-success' : ((stats.totalScore || 0) < 0 ? 'text-danger' : '');

    const streak = getWinningStreak(player.id, filteredRounds);
    const filterLabel = ranksDateFilter === 'all' ? 'All Time' : ranksDateFilter.charAt(0).toUpperCase() + ranksDateFilter.slice(1);

    let html = '';

    // Back button + header
    html += `<div class="profile-header">
        <button class="profile-back-btn" onclick="navTo('view-ranks')"><i class="fa-solid fa-arrow-left"></i></button>
        ${avatarHTML(player.name, 'lg')}
        <div class="profile-info">
            <div class="profile-name">${sanitizeHTML(player.name)} ${streakBadgeHTML(streak, true)}</div>
            <div class="profile-rank">Rank #${rank} \u2022 ${filterLabel}</div>
        </div>
    </div>`;

    // Filter bar
    html += '<div id="profile-filter-bar" class="filter-bar"></div>';

    // Both scores of the chosen period, whatever the switch shows
    html += `<div class="both-scores">${[false, true].map(computer => {
        const own = computeAllPlayerStats(getFilteredGameRounds(computer))[player.id] || {};
        const points = own.totalScore || 0, played = own.roundsPlayed || 0;
        return `<div><span>${computer ? 'Computer Score' : 'Main Score'}</span><strong class="${points > 0 ? 'text-success' : (points < 0 ? 'text-danger' : '')}">${points >= 0 ? '+' : ''}${points}</strong><small>${played} ${played === 1 ? 'round' : 'rounds'}</small></div>`;
    }).join('')}</div>` + scoreKindBarHTML();

    // Stats cards
    html += `<div class="profile-stats-grid">
        <div class="profile-stat-card">
            <div class="profile-stat-value ${scoreClr}">${(stats.totalScore || 0) >= 0 ? '+' : ''}${stats.totalScore || 0}</div>
            <div class="profile-stat-label">Score</div>
        </div>
        <div class="profile-stat-card">
            <div class="profile-stat-value">${stats.roundsPlayed || 0}</div>
            <div class="profile-stat-label">Rounds</div>
        </div>
        <div class="profile-stat-card">
            <div class="profile-stat-value"><span class="text-success">${stats.wins || 0}</span>/<span class="text-danger">${stats.losses || 0}</span></div>
            <div class="profile-stat-label">W / L</div>
        </div>
    </div>`;

    // Role stats
    html += `<div class="role-stats-grid">
        <div class="role-stat-card" onclick="openRolePopup('${player.id}', 'hukum')">
            <div class="role-stat-title">\uD83D\uDC51 Hukum</div>
            <div class="role-stat-count">${stats.asHukum || 0}</div>
            <div class="role-stat-wl">${stats.hukumWins || 0}W / ${stats.hukumLosses || 0}L</div>
        </div>
        <div class="role-stat-card" onclick="openRolePopup('${player.id}', 'partner')">
            <div class="role-stat-title">\uD83E\uDD1D Partner</div>
            <div class="role-stat-count">${stats.asPartner || 0}</div>
            <div class="role-stat-wl">${stats.partnerWins || 0}W / ${stats.partnerLosses || 0}L</div>
        </div>
        <div class="role-stat-card" onclick="openRolePopup('${player.id}', 'non-partner')">
            <div class="role-stat-title">\uD83C\uDFAF Non-Partner</div>
            <div class="role-stat-count">${stats.asNonPartner || 0}</div>
            <div class="role-stat-wl">${stats.nonPartnerWins || 0}W / ${stats.nonPartnerLosses || 0}L</div>
        </div>
    </div>`;

    // Best / Worst Round
    const bw = getBestWorstRound(player.id, filteredRounds);
    html += `<div class="best-worst-grid">
        <div class="bw-card ${bw.best ? 'clickable' : ''}" ${bw.best ? `onclick="openRoundDetailsPopup('${bw.best.id}', '${player.id}', 'best')"` : ''}>
            <div class="bw-label">\uD83D\uDCC8 Best Round</div>
            <div class="bw-value text-success">${bw.bestScore >= 0 ? '+' : ''}${bw.bestScore}</div>
            ${bw.best ? `<div class="bw-detail">Bid ${bw.best.bid} \u2022 ${formatDateTime(bw.best.timestamp)}</div>` : ''}
        </div>
        <div class="bw-card ${bw.worst ? 'clickable' : ''}" ${bw.worst ? `onclick="openRoundDetailsPopup('${bw.worst.id}', '${player.id}', 'worst')"` : ''}>
            <div class="bw-label">\uD83D\uDCC9 Worst Round</div>
            <div class="bw-value ${bw.worst ? 'text-danger' : 'text-muted'}">${bw.worst ? bw.worstScore : '\u2014'}</div>
            ${bw.worst ? `<div class="bw-detail">Bid ${bw.worst.bid} \u2022 ${formatDateTime(bw.worst.timestamp)}</div>` : '<div class="bw-detail">No losses yet</div>'}
        </div>
    </div>`;

    // Head-to-Head
    const h2h = computeHeadToHead(player.id, filteredRounds);
    const h2hEntries = Object.entries(h2h).filter(([_, v]) => v.totalRounds > 0);

    if (h2hEntries.length > 0) {
        html += '<div class="h2h-section-title"><i class="fa-solid fa-people-arrows" style="color:var(--gold-primary)"></i> Head-to-Head</div>';
        html += '<div class="h2h-grid">';
        h2hEntries.sort((a, b) => b[1].against - a[1].against);
        h2hEntries.forEach(([opponentId, record]) => {
            const opName = getPlayerName(opponentId);
            html += `<div class="h2h-card">
                <div class="h2h-left">
                    ${avatarHTML(opName, 'sm')}
                    <div>
                        <div class="h2h-name">vs ${sanitizeHTML(opName)}</div>
                        <div class="h2h-detail">${record.together} together \u2022 ${record.against} against</div>
                    </div>
                </div>
                <div class="h2h-record">
                    <div class="h2h-wl"><span class="text-success">${record.wins}W</span> / <span class="text-danger">${record.losses}L</span></div>
                    <div class="h2h-rounds">${record.totalRounds} rounds</div>
                </div>
            </div>`;
        });
        html += '</div>';
    }

    // Round history for this player
    const playerRounds = filteredRounds
        .filter(r => r.playerIds && r.playerIds.includes(player.id))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    html += '<div class="profile-rounds-title">Round History</div>';

    if (playerRounds.length === 0) {
        html += `<p class="empty-state">${showComputerScores ? 'No rounds against the computer in this period.' : 'No rounds in this period.'}</p>`;
    } else {
        playerRounds.forEach(round => {
            const isHukum = round.hukumId === player.id;
            const isPartner = (round.partnerIds || []).includes(player.id);
            const roleLabel = isHukum ? '\uD83D\uDC51 Hukum' : (isPartner ? '\uD83E\uDD1D Partner' : '\uD83C\uDFAF Non-Partner');

            let playerWon;
            if (isHukum || isPartner) {
                playerWon = round.result === 'win';
            } else {
                playerWon = round.result === 'loss';
            }

            const scoreChange = round.scoreChanges ? (round.scoreChanges[player.id] || 0) : 0;
            const changeClr = scoreChange > 0 ? 'text-success' : (scoreChange < 0 ? 'text-danger' : 'text-muted');
            const resultBadge = playerWon
                ? '<span class="text-success" style="font-size:0.75rem; font-weight:700;">WIN</span>'
                : '<span class="text-danger" style="font-size:0.75rem; font-weight:700;">LOSS</span>';

            const hukumInfo = !isHukum ? ` \u2022 Hukum: ${round.hukumName || getPlayerName(round.hukumId)}` : '';

            html += `<div class="profile-round-row">
                <div class="profile-round-left">
                    <div class="profile-round-role">${roleLabel} \u2022 ${resultBadge}</div>
                    <div class="profile-round-meta">Bid ${round.bid}${hukumInfo} \u2022 ${formatDateTime(round.timestamp)}</div>
                </div>
                <span class="profile-round-score ${changeClr}">${scoreChange >= 0 ? '+' : ''}${scoreChange}</span>
            </div>`;
        });
    }

    container.innerHTML = html;
    renderFilterBar('profile-filter-bar');
}

window.openRolePopup = function(playerId, role) {
    const player = players.find(p => p.id === playerId);
    if (!player) return;

    const filteredRounds = getFilteredGameRounds();
    let matchingRounds = [];
    let titleHtml = '';

    if (role === 'hukum') {
        titleHtml = `<i class="fa-solid fa-crown gold-text"></i> ${sanitizeHTML(player.name)} as Hukum`;
        matchingRounds = filteredRounds.filter(r => r.hukumId === playerId);
    } else if (role === 'partner') {
        titleHtml = `<i class="fa-solid fa-handshake" style="color:var(--info);"></i> ${sanitizeHTML(player.name)} as Partner`;
        matchingRounds = filteredRounds.filter(r => r.partnerIds && r.partnerIds.includes(playerId));
    } else {
        titleHtml = `<i class="fa-solid fa-bullseye text-danger"></i> ${sanitizeHTML(player.name)} as Non-Partner`;
        matchingRounds = filteredRounds.filter(r => r.nonPartnerIds && r.nonPartnerIds.includes(playerId));
    }

    document.getElementById('role-popup-title').innerHTML = titleHtml;

    const body = document.getElementById('role-popup-body');
    if (matchingRounds.length === 0) {
        body.innerHTML = '<p class="empty-state">No rounds found</p>';
    } else {
        let listHtml = '';
        matchingRounds.forEach(round => {
            const isWin = round.result === 'win';
            // Compute player specific result
            let playerWon = false;
            if (role === 'hukum' || role === 'partner') {
                playerWon = isWin;
            } else {
                playerWon = !isWin;
            }

            const resClass = playerWon ? 'text-success' : 'text-danger';
            const resLabel = playerWon ? 'Won' : 'Lost';
            const scoreChange = round.scoreChanges ? (round.scoreChanges[playerId] || 0) : 0;
            const scoreStr = scoreChange === 0 ? '0' : (scoreChange > 0 ? `+${scoreChange}` : scoreChange);

            let subtext = '';
            if (role === 'hukum') {
                const parts = round.partnerNames ? round.partnerNames.join(', ') : 'None';
                const nons = round.nonPartnerNames ? round.nonPartnerNames.join(', ') : 'None';
                subtext = `Partners: ${parts}<br>Non-Partners: ${nons}`;
            } else if (role === 'partner') {
                const otherParts = (round.partnerNames || []).filter(n => n !== player.name).join(', ');
                const nonParts = (round.nonPartnerNames || []).join(', ');
                subtext = `Hukum: ${round.hukumName || 'Unknown'}${otherParts ? '<br>Other Partners: ' + otherParts : ''}${nonParts ? '<br>Non-Partners: ' + nonParts : ''}`;
            } else {
                const parts = round.partnerNames ? round.partnerNames.join(', ') : 'None';
                const otherNonParts = (round.nonPartnerNames || []).filter(n => n !== player.name).join(', ');
                subtext = `Hukum: ${round.hukumName || 'Unknown'}<br>Partners: ${parts}${otherNonParts ? '<br>Other Non-Partners: ' + otherNonParts : ''}`;
            }

            listHtml += `<div style="background:var(--bg-nav); border:1px solid rgba(255,255,255,0.05); padding:0.8rem; border-radius:var(--radius-sm); margin-bottom:0.5rem;">
                <div style="display:flex; justify-content:space-between; margin-bottom:0.4rem; align-items:center;">
                    <span style="font-size:0.8rem; color:var(--text-muted);">${formatDateTime(round.timestamp)}</span>
                    <span style="font-size:0.85rem; font-weight:bold;">Bid: ${round.bid}</span>
                </div>
                <div style="display:flex; justify-content:space-between; margin-bottom:0.4rem; align-items:center;">
                    <span class="${resClass}" style="font-weight:bold;">${resLabel}</span>
                    <span class="${scoreChange > 0 ? 'text-success' : (scoreChange < 0 ? 'text-danger' : 'text-muted')}" style="font-weight:900; font-size:1.1rem;">${scoreStr}</span>
                </div>
                <div style="font-size:0.75rem; color:rgba(255,255,255,0.6); line-height:1.4;">
                    ${subtext}
                </div>
            </div>`;
        });
        body.innerHTML = listHtml;
    }

    document.getElementById('role-popup-modal').classList.add('active');
};

window.openRoundDetailsPopup = function(roundId, playerId, type) {
    const player = players.find(p => p.id === playerId);
    if (!player) return;

    const filteredRounds = getFilteredGameRounds();
    const round = filteredRounds.find(r => r.id === roundId);
    if (!round) return;

    let titleHtml = type === 'best' ? 'Best Round 📈' : 'Worst Round 📉';
    document.getElementById('round-details-popup-title').innerHTML = titleHtml;

    const isHukum = round.hukumId === playerId;
    const isPartner = (round.partnerIds || []).includes(playerId);
    const roleLabel = isHukum ? '\uD83D\uDC51 Hukum' : (isPartner ? '\uD83E\uDD1D Partner' : '\uD83C\uDFAF Non-Partner');
    
    const isWin = round.result === 'win';
    const playerWon = (isHukum || isPartner) ? isWin : !isWin;

    const resClass = playerWon ? 'text-success' : 'text-danger';
    const resLabel = playerWon ? 'Win' : 'Loss';
    
    const scoreChange = round.scoreChanges ? (round.scoreChanges[playerId] || 0) : 0;
    const scoreStr = scoreChange === 0 ? '0' : (scoreChange > 0 ? `+${scoreChange}` : scoreChange);

    const hukumName = round.hukumName || getPlayerName(round.hukumId) || 'Unknown';
    
    // Filter out current player from partners
    let otherPartnersList = [];
    if (round.partnerNames) {
        otherPartnersList = round.partnerNames.filter(n => n !== player.name);
    }
    const hasOtherPartners = otherPartnersList.length > 0;
    const partnerNamesStr = otherPartnersList.join(', ');
    const partnerLabel = isPartner ? "Other Partners" : "Partners";

    // Filter out current player from non-partners
    let otherNonPartnersList = [];
    if (round.nonPartnerNames) {
        otherNonPartnersList = round.nonPartnerNames.filter(n => n !== player.name);
    }
    const hasOtherNonPartners = otherNonPartnersList.length > 0;
    const nonPartnerNamesStr = otherNonPartnersList.join(', ');
    const nonPartnerLabel = (!isHukum && !isPartner) ? "Other Non-Partners" : "Non-Partners";

    let html = `
        <div style="background:var(--bg-nav); border:1px solid rgba(255,255,255,0.05); padding:1.2rem; border-radius:var(--radius-md);">
            <div style="display:flex; justify-content:space-between; margin-bottom:1rem; align-items:center; border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:0.8rem;">
                <span style="font-size:0.9rem; color:var(--text-muted);">${formatDateTime(round.timestamp)}</span>
                <span style="font-size:1rem; font-weight:bold;">Bid: ${round.bid}</span>
            </div>
            
            <div style="display:flex; justify-content:space-between; margin-bottom:1.2rem; align-items:center;">
                <div style="display:flex; flex-direction:column; gap:0.2rem;">
                    <span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Result</span>
                    <span class="${resClass}" style="font-weight:bold; font-size:1.1rem;">${resLabel}</span>
                </div>
                <div style="display:flex; flex-direction:column; gap:0.2rem; text-align:right;">
                    <span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Score Change</span>
                    <span class="${scoreChange > 0 ? 'text-success' : (scoreChange < 0 ? 'text-danger' : 'text-muted')}" style="font-weight:900; font-size:1.4rem;">${scoreStr}</span>
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; margin-bottom:1.2rem;">
                <div>
                    <span style="display:block; font-size:0.8rem; color:var(--text-muted); margin-bottom:0.4rem; text-transform:uppercase; letter-spacing:0.5px;">Role</span>
                    <span style="font-size:1rem; font-weight:600;">${roleLabel}</span>
                </div>
                <div style="text-align:right;">
                    <span style="display:block; font-size:0.8rem; color:var(--text-muted); margin-bottom:0.4rem; text-transform:uppercase; letter-spacing:0.5px;">Counts in</span>
                    <span style="font-size:1rem; font-weight:600;">${isComputerRound(round) ? 'Computer score' : 'Main score'}</span>
                </div>
            </div>

            ${!isHukum ? `
            <div style="margin-bottom:0.8rem;">
                <span style="display:block; font-size:0.8rem; color:var(--text-muted); margin-bottom:0.2rem;">Hukum</span>
                <span style="font-size:0.95rem;">${hukumName}</span>
            </div>` : ''}

            ${hasOtherPartners ? `
            <div style="margin-bottom:0.8rem;">
                <span style="display:block; font-size:0.8rem; color:var(--text-muted); margin-bottom:0.2rem;">${partnerLabel}</span>
                <span style="font-size:0.95rem;">${partnerNamesStr}</span>
            </div>` : ''}

            ${hasOtherNonPartners ? `
            <div>
                <span style="display:block; font-size:0.8rem; color:var(--text-muted); margin-bottom:0.2rem;">${nonPartnerLabel}</span>
                <span style="font-size:0.95rem;">${nonPartnerNamesStr}</span>
            </div>` : ''}
        </div>
    `;

    document.getElementById('round-details-popup-body').innerHTML = html;
    document.getElementById('round-details-popup-modal').classList.add('active');
};

// =============================================
// RENDER: ROUND HISTORY
// =============================================

window.switchHistoryTab = function(tab) {
    historyTab = tab;
    document.querySelectorAll('#history-tab-bar .tab-pill').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tab);
    });
    document.getElementById('history-rounds-content').style.display = tab === 'rounds' ? 'block' : 'none';
    document.getElementById('history-sessions-content').style.display = tab === 'sessions' ? 'block' : 'none';
    renderHistory();
};

function renderHistory() {
    if (historyTab === 'sessions') {
        renderPastSessions();
        return;
    }

    const container = document.getElementById('history-rounds-content');
    const gameRounds = getGameRounds();

    if (gameRounds.length === 0) {
        container.innerHTML = '<p class="empty-state"><i class="fa-solid fa-clock-rotate-left" style="font-size:2rem; display:block; margin-bottom:0.5rem;"></i>No rounds played yet.</p>';
        return;
    }

    let html = '';
    gameRounds.forEach(round => {
        const hName = round.hukumName || getPlayerName(round.hukumId);
        const partnerNames = (round.partnerNames || (round.partnerIds || []).map(id => getPlayerName(id))).join(', ');
        const nonPartnerNames = (round.nonPartnerNames || (round.nonPartnerIds || []).map(id => getPlayerName(id))).join(', ');
        const resultLabel = round.result === 'win' ? 'Hukum Win' : 'Hukum Lose';
        const resultClass = round.result === 'win' ? 'win' : 'loss';

        html += `<div class="history-card">
            <div class="history-card-header">
                <span class="history-card-time">${formatDateTime(round.timestamp)}</span>
                <span class="history-card-result ${resultClass}">${resultLabel}</span>
                <div class="history-card-actions">
                    <button class="history-share-btn" onclick="shareRoundResult('${round.id}')" title="Share"><i class="fa-solid fa-share-nodes"></i></button>
                    ${isAdminUser && round.source !== 'online' ? `<button class="history-delete-btn admin-only" onclick="deleteRound('${round.id}')" title="Delete round"><i class="fa-solid fa-trash-can"></i></button>` : ''}
                </div>
            </div>
            <div class="history-card-body">
                <div><span class="label">Hukum:</span> <strong>${sanitizeHTML(hName)}</strong> \u2022 <span class="label">Bid:</span> <strong>${round.bid}</strong><span class="label" style="white-space:nowrap">${scoreKindTag(round)}</span></div>
                <div><span class="label">Partners:</span> ${sanitizeHTML(partnerNames)}</div>
                <div><span class="label">Non-Partners:</span> ${sanitizeHTML(nonPartnerNames)}</div>
            </div>
            <div class="history-card-scores">
                ${Object.entries(round.scoreChanges || {}).map(([pid, change]) => {
                    const name = sanitizeHTML((round.participants || []).find(p => p.playerId === pid)?.name || getPlayerName(pid));
                    if (change === 0) {
                        return `<span class="history-score-tag zero-change"><span style="color:var(--text-muted)">${name}</span> <span style="color:var(--text-muted);font-weight:400;">—</span></span>`;
                    }
                    const clr = change > 0 ? 'text-success' : 'text-danger';
                    return `<span class="history-score-tag"><span style="color:var(--text-muted)">${name}</span> <span class="${clr}" style="font-weight:700;">${change >= 0 ? '+' : ''}${change}</span></span>`;
                }).join('')}
            </div>
        </div>`;
    });

    container.innerHTML = html;
}

let editingSessionId = null;

function renderPastSessions() {
    const container = document.getElementById('history-sessions-content');

    if (sessions.length === 0) {
        container.innerHTML = '<p class="empty-state"><i class="fa-solid fa-flag-checkered" style="font-size:2rem; display:block; margin-bottom:0.5rem;"></i>No past sessions.</p>';
        return;
    }

    let html = '';
    sessions.forEach(rawSession => {
        const session=correctedManualSession(rawSession);
        const duration = session.duration ? formatDuration(session.duration) : formatDuration(session.endTime - session.startTime);
        const nameFallback = session.sessionName || formatDate(session.startTime);

        let headerHTML = '';
        if (editingSessionId === session.id) {
            headerHTML = `<div style="display:flex; gap:0.5rem; width:100%; margin-bottom:0.5rem;" onclick="event.stopPropagation()">
                <input type="text" id="edit-session-name-${session.id}" value="${nameFallback.replace(/"/g, '&quot;')}" class="player-edit-input" style="flex:1;">
                <button class="icon-btn" style="color:var(--success);" onclick="saveSessionName('${session.id}')"><i class="fa-solid fa-check"></i></button>
                <button class="icon-btn" style="color:var(--danger);" onclick="cancelEditSession()"><i class="fa-solid fa-xmark"></i></button>
            </div>`;
        } else {
            headerHTML = `<div class="session-history-header" style="justify-content:space-between; align-items:flex-start; margin-bottom:0.5rem;">
                <div style="font-weight:700; color:var(--gold-primary); font-size:1.05rem;">${sanitizeHTML(nameFallback)}</div>
                ${isAdminUser ? `<div style="display:flex; gap:0.5rem;">
                    <button class="icon-btn admin-only text-muted" onclick="event.stopPropagation(); editSessionName('${session.id}')" title="Edit Session Name"><i class="fa-solid fa-pencil"></i></button>
                    <button class="icon-btn admin-only" onclick="event.stopPropagation(); deleteSession('${session.id}')" style="color:var(--danger);" title="Delete Session"><i class="fa-solid fa-trash-can"></i></button>
                </div>` : ''}
            </div>
            <div class="session-history-header" style="margin-bottom:0.5rem;">
                <span class="session-history-date">${formatDate(session.startTime)}</span>
                <span class="session-history-duration">${duration}</span>
            </div>`;
        }

        // Stats summary
        let statsHTML = `<div class="session-history-stats" style="margin-top:0.5rem;">
            <span>\uD83C\uDCCF ${session.totalRounds || 0} rounds</span>
            <span>\uD83D\uDC65 ${(session.leaderboard || []).length} players</span>
        </div>`;

        // Biggest Win / Loss / MVP display (if explicitly asked to expand, but for now append what we have)
        const mvpText = session.mvp ? `\uD83C\uDFC5 MVP: ${session.mvp.name} (+${session.mvp.score})` : '';
        const bigWinText = session.biggestWin && session.biggestWin.name !== '-' ? `<span class="text-success">\uD83D\uDCC8 +${session.biggestWin.score} ${session.biggestWin.name}</span>` : '';
        const bigLossText = session.biggestLoss && session.biggestLoss.name !== '-' ? `<span class="text-danger">\uD83D\uDCC9 ${session.biggestLoss.score} ${session.biggestLoss.name}</span>` : '';
        
        let extraStatsHTML = '';
        if (mvpText || bigWinText || bigLossText) {
            extraStatsHTML = `<div style="margin-top:0.5rem; font-size:0.8rem; line-height:1.4;">
                ${mvpText ? `<div>${mvpText}</div>` : ''}
                ${bigWinText ? `<div>${bigWinText}</div>` : ''}
                ${bigLossText ? `<div>${bigLossText}</div>` : ''}
            </div>`;
        }

        html += `<div class="session-history-card" onclick="viewSessionSummary('${session.id}')">
            ${headerHTML}
            ${statsHTML}
            ${extraStatsHTML}
        </div>`;
    });

    container.innerHTML = html;
}

window.editSessionName = function(id) {
    editingSessionId = id;
    renderPastSessions();
    const input = document.getElementById(`edit-session-name-${id}`);
    if (input) {
        input.focus();
        input.selectionStart = input.value.length;
    }
};

window.cancelEditSession = function() {
    editingSessionId = null;
    renderPastSessions();
};

async function onlineSessionHistory(session,action,name,extra={}) {
    const endpoint=trackerEmulator?'http://'+location.hostname+':5001/demo-three-patti/asia-south1/':window.KALI_API_BASE;
    if(!endpoint||!auth.currentUser)throw new Error('Sign in and reconnect before changing this session');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    try {
        const token=await auth.currentUser.getIdToken();
        const response=await fetch(endpoint+'kaliApi',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({clientProtocol:2,operation:'sessionHistory',sessionId:session.id,action,name,expectedName:session.sessionName??null,commandId:crypto.randomUUID(),...extra}),signal:controller.signal});
        const result=await response.json();if(!response.ok)throw new Error(result.error||'Session update failed');return result;
    } finally {clearTimeout(timer);}
}
window.saveSessionName = async function(id) {
    const input = document.getElementById(`edit-session-name-${id}`);
    if (!input) return;
    const newName = input.value.trim();
    if (!newName || newName.length>80) {
        showToast('Session name must be 1–80 characters');
        return;
    }
    try {
        const session=sessions.find(s=>s.id===id);
        if(session?.source==='online')await onlineSessionHistory(session,'rename',newName);
        else await trackerCollection('sessions').doc(id).update({ sessionName: newName });
        editingSessionId = null;
        renderPastSessions();
        showToast('Session name updated');
        // renderPastSessions() is called via onSnapshot automatically
    } catch (err) {
        console.error('Error updating session name:', err);
        showToast(err.message||'Failed to update name');
    }
};

window.deleteSession = async function(id) {
    const session=sessions.find(s=>s.id===id);if(!session||!isAdminUser)return;
    try {
        const preview=await onlineSessionHistory(session,'previewDelete');
        const impacts=preview.impacts.map(p=>p.name+': '+(p.lifetimeChange>0?'+':'')+p.lifetimeChange).join(' · ');
        showConfirm('Delete "'+preview.sessionName+'" and ALL '+preview.roundCount+' rounds? These rounds and their points will be removed. Lifetime changes: '+(impacts||'0 points')+'. Other sessions stay unchanged.', 'Delete session & rounds', async()=>{
            try{
                let result;do{result=await onlineSessionHistory(session,'delete',null,{deleteRounds:true,previewToken:preview.previewToken});if(result.pending)await new Promise(resolve=>setTimeout(resolve,1000));}while(result.pending);
                showToast('Session, '+result.deletedRounds+' rounds and their points deleted');
            }catch(err){showToast(err.message||'Deletion interrupted. It will resume on the server; refresh to check.');}
        });
    } catch(err){showToast(err.message||'Could not preview session deletion');}
};

window.viewSessionSummary = function(sessionId) {
    const session = sessions.find(s => s.id === sessionId);
    if (!session) return;
    showSessionSummaryModal(session);
};



// =============================================
// WHATSAPP SHARE (html2canvas)
// =============================================

async function generateShareImage(populateFn) {
    if (typeof html2canvas === 'undefined') {
        showToast('Share feature unavailable');
        return null;
    }

    const card = document.getElementById('share-card');
    populateFn(card);

    // Wait for render
    await new Promise(r => setTimeout(r, 150));

    try {
        const canvas = await html2canvas(card, {
            backgroundColor: '#0a0a0c',
            scale: 2,
            useCORS: true,
            logging: false
        });

        return new Promise(resolve => {
            canvas.toBlob(blob => resolve(blob), 'image/png');
        });
    } catch (err) {
        console.error('html2canvas error:', err);
        showToast('Failed to generate image');
        return null;
    }
}

async function shareImageBlob(blob, title) {
    if (!blob) return;

    if (window.FlutterShare) {
        // We are inside the Flutter APK
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        reader.onloadend = function() {
            const base64data = reader.result;
            window.FlutterShare.postMessage(base64data);
            showToast('Opening share options...');
        }
        return;
    }

    const file = new File([blob], '3patti-pro.png', { type: 'image/png' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ files: [file], title: title || '3 Patti PRO' });
        } catch (e) {
            if (e.name !== 'AbortError') {
                downloadImageBlob(blob);
            }
        }
    } else {
        downloadImageBlob(blob);
    }
}

function downloadImageBlob(blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '3patti-pro.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Image downloaded! \uD83D\uDCF8');
}

window.shareLastRound = async function() {
    if (!lastSavedRound) return;
    const round = lastSavedRound;
    await shareRoundData(round);
    document.getElementById('round-share-modal').classList.remove('active');
    navTo('view-home');
};

window.shareRoundResult = async function(roundId) {
    const round = rounds.find(r => r.id === roundId);
    if (!round) return;
    await shareRoundData(round);
};

async function shareRoundData(round) {
    showToast('Generating image...');

    const blob = await generateShareImage(card => {
        const resultText = round.result === 'win' ? 'Hukum Win \u2705' : 'Hukum Lose \u274C';
        const hName = round.hukumName || getPlayerName(round.hukumId);

        let scoresHTML = '';
        Object.entries(round.scoreChanges || {}).forEach(([pid, change]) => {
            const name = getPlayerName(pid);
            const clr = change > 0 ? '#4caf50' : (change < 0 ? '#f44336' : '#888888');
            const display = change === 0 ? '—' : `${change >= 0 ? '+' : ''}${change}`;
            
            let roleIcon = '\uD83C\uDFAF'; 
            if (pid === round.hukumId) roleIcon = '\uD83D\uDC51';
            else if (round.partnerIds && round.partnerIds.includes(pid)) roleIcon = '\uD83E\uDD1D';

            scoresHTML += `<div class="share-card-row">
                <div style="color:#ffffff;">${roleIcon} ${name}</div>
                <span style="color:${clr};font-weight:${change === 0 ? '400' : '700'};">${display}</span>
            </div>`;
        });

        card.innerHTML = `
            <div class="share-card-header">
                <div class="share-card-brand">\uD83C\uDCB4 3 Patti PRO</div>
                <div class="share-card-subtitle">Round Result</div>
                <div class="share-card-date">\uD83D\uDCC5 ${formatDateTime(round.timestamp)}${scoreKindTag(round)}</div>
            </div>
            <div class="share-card-divider"></div>
            <div class="share-card-section">
                <div style="font-size:14px;color:#888888;margin-bottom:8px;font-weight:700;">ROUND DETAILS</div>
                <div class="share-card-row">
                    <span style="color:#ffffff;">\uD83D\uDC51 Hukum: ${hName}</span>
                    <span style="font-weight:700; color:${round.result === 'win' ? '#4caf50' : '#f44336'}">${resultText}</span>
                </div>
                <div class="share-card-row">
                    <span style="color:#ffffff;">\uD83D\uDCB0 Bid</span>
                    <span style="color:#ffffff;">${round.bid} points</span>
                </div>
            </div>
            <div class="share-card-section">
                <div style="font-size:14px;color:#888888;margin-bottom:8px;font-weight:700;">SCORE CHANGES</div>
                ${scoresHTML}
            </div>
            <div class="share-card-footer">3 Patti PRO \u2022 Score Tracker</div>
        `;
    });

    await shareImageBlob(blob, '3 Patti PRO - Round Result');
}

window.shareLeaderboard = async function() {
    const filteredRounds = getFilteredGameRounds();
    const ranked = getRankedPlayers(filteredRounds);

    if (ranked.length === 0) {
        showToast('No data to share');
        return;
    }

    showToast('Generating image...');

    const filterLabel = ranksDateFilter === 'all' ? 'All Time' : ranksDateFilter.charAt(0).toUpperCase() + ranksDateFilter.slice(1);

    const blob = await generateShareImage(card => {
        let rowsHTML = '';
        ranked.forEach((item, idx) => {
            const rank = idx + 1;
            const medal = rank <= 3 ? ['\uD83E\uDD47', '\uD83E\uDD48', '\uD83E\uDD49'][rank - 1] : `#${rank}`;
            const clr = item.stats.totalScore > 0 ? '#4caf50' : (item.stats.totalScore < 0 ? '#f44336' : '#888888');
            const pStats = item.stats;

            rowsHTML += `
            <div style="border-bottom: 1px solid rgba(255,255,255,0.05); padding: 8px 0;">
                <div class="share-card-row" style="padding: 0 0 2px 0;">
                    <div style="color:#ffffff; font-size:15px; font-weight:700;">${medal} ${item.player.name}</div>
                    <span style="color:${clr};font-weight:700;font-size:15px;">${pStats.totalScore >= 0 ? '+' : ''}${pStats.totalScore}</span>
                </div>
                <div style="font-size:12px; color:#888888; display:flex; gap:12px;">
                    <span>${pStats.roundsPlayed}R</span>
                    <span>${pStats.wins}W/${pStats.losses}L</span>
                    <span>\uD83D\uDC51${pStats.asHukum}</span>
                    <span>\uD83E\uDD1D${pStats.asPartner}</span>
                </div>
            </div>`;
        });

        card.innerHTML = `
            <div class="share-card-header">
                <div class="share-card-brand">\uD83C\uDCB4 3 Patti PRO</div>
                <div class="share-card-subtitle">Rankings</div>
                <div class="share-card-date">\uD83D\uDCC5 ${scoreKindName(showComputerScores)} \u2022 ${filterLabel} \u2022 ${formatDate(new Date())}</div>
            </div>
            <div class="share-card-divider"></div>
            <div class="share-card-section" style="padding-top:4px;">
                ${rowsHTML}
            </div>
            <div class="share-card-footer">3 Patti PRO \u2022 Score Tracker</div>
        `;
    });

    await shareImageBlob(blob, '3 Patti PRO - Rankings');
};

window.shareSessionSummary = async function() {
    const lastSession = sessions.length > 0 ? sessions[0] : null;
    if (!lastSession) return;

    showToast('Generating image...');

    const blob = await generateShareImage(card => {
        let lbHTML = '';
        (lastSession.leaderboard || []).forEach(item => {
            const medal = item.rank <= 3 ? ['\uD83E\uDD47', '\uD83E\uDD48', '\uD83E\uDD49'][item.rank - 1] : `#${item.rank}`;
            const clr = item.score > 0 ? '#4caf50' : (item.score < 0 ? '#f44336' : '#888888');
            lbHTML += `<div class="share-card-row">
                <div style="display:flex; align-items:center; space-between; gap:6px;">
                    <span>${medal}</span>
                    <span>${sanitizeHTML(item.name)}</span>
                </div>
                <span style="color:${clr};font-weight:700;">${item.score >= 0 ? '+' : ''}${item.score}</span>
            </div>`;
        });

        const dur = lastSession.duration ? formatDuration(lastSession.duration) :
            formatDuration(lastSession.endTime - lastSession.startTime);

        let awardsHTML = '';
        if (lastSession.mvp) {
            awardsHTML += `<div class="share-card-row"><span>\uD83C\uDFC5 MVP</span><strong style="color:#4caf50;">${lastSession.mvp.name} (+${lastSession.mvp.score})</strong></div>`;
        }
        if (lastSession.bestHukum) {
            awardsHTML += `<div class="share-card-row"><span>\uD83D\uDC51 Best Hukum</span><strong>${lastSession.bestHukum.name} (${lastSession.bestHukum.winRate}%)</strong></div>`;
        }
        if (lastSession.biggestWin) {
            awardsHTML += `<div class="share-card-row"><span>\uD83D\uDCC8 Big Win</span><strong style="color:#4caf50;">${lastSession.biggestWin.name} (+${lastSession.biggestWin.score})</strong></div>`;
        }
        if (lastSession.biggestLoss) {
            awardsHTML += `<div class="share-card-row"><span>\uD83D\uDCC9 Big Loss</span><strong style="color:#f44336;">${lastSession.biggestLoss.name} (${lastSession.biggestLoss.score})</strong></div>`;
        }

        if (lastSession.badges) {
            const bdgList = [
                { id: 'hukumKing', icon: '\uD83D\uDC51 Hukum King' },
                { id: 'hotStreak', icon: '\uD83D\uDD25 Hot Streak' },
                { id: 'unlucky', icon: '\uD83D\uDC80 Unlucky' },
                { id: 'sharpPartner', icon: '\uD83C\uDFAF Sharp Partner' },
                { id: 'mvp', icon: '\uD83C\uDFC6 Session MVP' },
                { id: 'riskTaker', icon: '\uD83D\uDCB0 Risk Taker' }
            ];
            bdgList.forEach(b => {
                const arr = lastSession.badges[b.id];
                if (arr && arr.length > 0) {
                    const names = arr.map(id => sanitizeHTML(sessionParticipantName(lastSession, id))).join(', ');
                    awardsHTML += `<div class="share-card-row"><span>${b.icon}</span><strong style="text-align:right;">${names}</strong></div>`;
                }
            });
        }

        card.innerHTML = `
            <div class="share-card-header">
                <div class="share-card-brand">\uD83C\uDCB4 3 Patti PRO</div>
                <div class="share-card-subtitle">Session Summary</div>
                <div class="share-card-date">\uD83D\uDCC5 ${formatDate(lastSession.startTime)} \u2022 \u23F1 ${dur} \u2022 \uD83C\uDCCF ${lastSession.totalRounds} rounds</div>
            </div>
            <div class="share-card-divider"></div>
            ${awardsHTML ? `
            <div class="share-card-section">
                <div style="font-size:14px;color:#888888;margin-bottom:8px;font-weight:700;">\uD83C\uDFC6 Awards</div>
                ${awardsHTML}
            </div>` : ''}
            <div class="share-card-section">
                <div style="font-size:14px;color:#888888;margin-bottom:8px;font-weight:700;">\uD83C\uDFC6 Leaderboard</div>
                ${lbHTML}
            </div>
            <div class="share-card-footer">3 Patti PRO \u2022 Score Tracker</div>
        `;
    });

    await shareImageBlob(blob, '3 Patti PRO - Session Summary');
};

// =============================================
// FIRESTORE CRUD OPERATIONS
// =============================================

// Add Player
document.getElementById('add-player-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = document.getElementById('player-name');
    const name = inp.value.trim();
    if (!name) return;

    // Duplicate check (case-insensitive)
    const existing = players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
        showToast('Player name already exists! \u26A0\uFE0F');
        return;
    }

    try {
        await trackerCollection('players').add({
            name: sanitizeHTML(name),
            active: true,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        inp.value = '';
        showToast(`${name} added! \uD83C\uDCCF`);
    } catch (err) {
        console.error('Add player error:', err);
        showToast('Failed to add player');
    }
});

// Edit Player Name
window.editPlayer = function(pid) {
    editingPlayerId = pid;
    renderPlayers();
    // Focus the input after render
    setTimeout(() => {
        const inp = document.getElementById(`edit-name-${pid}`);
        if (inp) { inp.focus(); inp.select(); }
    }, 50);
};

window.cancelEditPlayer = function() {
    editingPlayerId = null;
    renderPlayers();
};

window.savePlayerName = async function(pid) {
    const inp = document.getElementById(`edit-name-${pid}`);
    if (!inp) return;
    const newName = inp.value.trim();
    if (!newName || newName.length>80) {
        showToast('Session name must be 1–80 characters');
        return;
    }

    const player = players.find(p => p.id === pid);
    if (!player) return;

    // Skip if name unchanged
    if (newName === player.name) {
        editingPlayerId = null;
        renderPlayers();
        return;
    }

    // Duplicate check (case-insensitive, excluding current player)
    const duplicate = players.find(p => p.id !== pid && p.name.toLowerCase() === newName.toLowerCase());
    if (duplicate) {
        showToast('Player name already exists! \u26A0\uFE0F');
        return;
    }

    try {
        // Update player document
        await trackerCollection('players').doc(pid).update({ name: sanitizeHTML(newName) });

        // Update name in all past rounds where this player appears
        const roundsWithPlayer = rounds.filter(r =>
            r.source !== 'online' && r.playerIds && r.playerIds.includes(pid)
        );

        const batch = trackerBatch();
        roundsWithPlayer.forEach(r => {
            const ref = trackerCollection('rounds').doc(r.id);
            const updates = {};
            if (r.hukumId === pid) updates.hukumName = sanitizeHTML(newName);
            if (r.partnerIds && r.partnerIds.includes(pid)) {
                updates.partnerNames = (r.partnerIds || []).map(id =>
                    id === pid ? sanitizeHTML(newName) : getPlayerName(id)
                );
            }
            if (r.nonPartnerIds && r.nonPartnerIds.includes(pid)) {
                updates.nonPartnerNames = (r.nonPartnerIds || []).map(id =>
                    id === pid ? sanitizeHTML(newName) : getPlayerName(id)
                );
            }
            if (Object.keys(updates).length > 0) {
                batch.update(ref, updates);
            }
        });
        await batch.commit();

        editingPlayerId = null;
        showToast(`Renamed to ${newName} \u2705`);
    } catch (err) {
        console.error('Edit player error:', err);
        showToast('Failed to rename player');
    }
};

// Bench Player
window.benchPlayer = async function(pid) {
    try {
        await trackerCollection('players').doc(pid).update({ active: false });
        showToast('Player benched \uD83C\uDF19');
    } catch (err) {
        console.error('Bench player error:', err);
        showToast('Failed to bench player');
    }
};

// Restore Player
window.restorePlayer = async function(pid) {
    try {
        await trackerCollection('players').doc(pid).update({ active: true });
        showToast('Player restored! \u2705');
    } catch (err) {
        console.error('Restore player error:', err);
        showToast('Failed to restore player');
    }
};

// Remove Player
window.removePlayer = function(pid) {
    const p = players.find(x => x.id === pid);
    if (!p) return;
    showConfirm(`Remove "${p.name}" from the game?`, 'Remove', async () => {
        try {
            await trackerCollection('players').doc(pid).delete();
            showToast(`${p.name} removed! \uD83D\uDDD1\uFE0F`);
        } catch (err) {
            console.error('Remove player error:', err);
            showToast('Failed to remove player');
        }
    });
};

// Delete Round
window.deleteRound = function(roundId) {
    if (rounds.find(r => r.id === roundId)?.source === 'online') { showToast('Completed online hands are immutable.'); return; }
    showConfirm('Delete this round? Score changes will be reversed.', 'Delete', async () => {
        try {
            await trackerCollection('rounds').doc(roundId).delete();
            showToast('Round deleted! \u21A9\uFE0F');
        } catch (err) {
            console.error('Delete round error:', err);
            showToast('Failed to delete round');
        }
    });
};



// =============================================
// DATA MIGRATION (localStorage -> Firestore)
// =============================================

async function checkMigration() {
    if (!isAdminUser) return;

    const oldData = localStorage.getItem('3PattiProState');
    if (!oldData) return;

    try {
        const parsed = JSON.parse(oldData);
        if (!parsed.totalPlayers || parsed.totalPlayers.length === 0) return;

        const playersSnap = await trackerCollection('players').limit(1).get();
        if (!playersSnap.empty) return;

        showMigrationBanner(parsed);
    } catch (e) {
        console.error('Migration check failed:', e);
    }
}

function showMigrationBanner(data) {
    const feed = document.getElementById('activity-feed');
    const banner = document.createElement('div');
    banner.className = 'migration-banner';
    banner.innerHTML = `
        <p><i class="fa-solid fa-database" style="color:var(--blue-primary)"></i> Found ${data.totalPlayers.length} players and ${data.history ? data.history.length : 0} rounds in local storage.</p>
        <button class="btn btn-gold" onclick="migrateToFirestore()" style="margin:0 auto;">
            <i class="fa-solid fa-cloud-arrow-up"></i> Migrate to Firebase
        </button>
    `;
    feed.prepend(banner);
}

window.migrateToFirestore = async function() {
    const oldData = JSON.parse(localStorage.getItem('3PattiProState'));
    if (!oldData) return;

    showToast('Migrating data...');

    try {
        const batch = trackerBatch();
        const playerIdMap = {};

        for (const p of oldData.totalPlayers) {
            const ref = trackerCollection('players').doc();
            playerIdMap[String(p.id)] = ref.id;
            batch.set(ref, {
                name: p.name,
                active: oldData.activePlayers ? oldData.activePlayers.includes(String(p.id)) : true,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }

        await batch.commit();

        if (oldData.history && oldData.history.length > 0) {
            const roundBatches = [];
            let currentBatch = trackerBatch();
            let count = 0;

            for (const round of oldData.history) {
                if (count >= 490) {
                    roundBatches.push(currentBatch);
                    currentBatch = trackerBatch();
                    count = 0;
                }

                const ref = trackerCollection('rounds').doc();
                const roundDoc = {
                    type: 'hukum',
                    timestamp: round.date ? new Date(round.date) : (round.ts ? new Date(round.ts) : new Date()),
                    bid: round.bid || 0,
                    result: round.result === 'win' || round.result === true ? 'win' : 'loss',
                };

                const oldHukumId = String(round.hukum);
                roundDoc.hukumId = playerIdMap[oldHukumId] || oldHukumId;
                roundDoc.hukumName = oldData.totalPlayers.find(p => String(p.id) === oldHukumId)?.name || 'Unknown';

                if (round.partners) {
                    roundDoc.partnerIds = round.partners.map(id => playerIdMap[String(id)] || String(id));
                    roundDoc.partnerNames = round.partners.map(id => oldData.totalPlayers.find(p => String(p.id) === String(id))?.name || 'Unknown');
                } else {
                    roundDoc.partnerIds = [];
                    roundDoc.partnerNames = [];
                }

                if (round.players) {
                    roundDoc.playerIds = round.players.map(id => playerIdMap[String(id)] || String(id));
                } else {
                    roundDoc.playerIds = [];
                }

                roundDoc.nonPartnerIds = roundDoc.playerIds.filter(id => id !== roundDoc.hukumId && !roundDoc.partnerIds.includes(id));
                roundDoc.nonPartnerNames = roundDoc.nonPartnerIds.map(id => {
                    const newP = players.find(p => p.id === id);
                    if (newP) return newP.name;
                    const oldId = Object.entries(playerIdMap).find(([_, v]) => v === id)?.[0];
                    return oldData.totalPlayers.find(p => String(p.id) === oldId)?.name || 'Unknown';
                });

                if (round.deltas) {
                    roundDoc.scoreChanges = {};
                    for (const [oldId, change] of Object.entries(round.deltas)) {
                        const newId = playerIdMap[String(oldId)] || String(oldId);
                        roundDoc.scoreChanges[newId] = change;
                    }
                } else {
                    roundDoc.scoreChanges = {};
                }

                currentBatch.set(ref, roundDoc);
                count++;
            }
            roundBatches.push(currentBatch);

            for (const b of roundBatches) {
                await b.commit();
            }
        }

        localStorage.setItem('3PattiProMigrated', 'true');
        showToast(`Migration complete! ${oldData.totalPlayers.length} players, ${oldData.history ? oldData.history.length : 0} rounds migrated \uD83C\uDF89`);

    } catch (err) {
        console.error('Migration error:', err);
        showToast('Migration failed: ' + err.message);
    }
};

// =============================================
// INIT
// =============================================

initFirestoreListeners();

// =============================================
// ANDROID WEBVIEW BACK GESTURE HANDLER
// =============================================
window.handleAndroidBack = function() {
    // 1. Check if any modal is open
    const openModals = document.querySelectorAll('.modal-overlay.active');
    if (openModals.length > 0) {
        // Close the top-most modal
        openModals[openModals.length - 1].classList.remove('active');
        return true; // handled
    }
    
    // 2. Check if we are in profile view
    if (activeViewId === 'view-profile') {
        navTo('view-ranks');
        return true;
    }
    
    // 3. Check if not on home screen
    if (activeViewId !== 'view-home') {
        navTo('view-home');
        return true; // handled
    }
    
    // 4. Exit app
    return false;
};
