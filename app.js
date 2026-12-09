const $=id=>document.getElementById(id);let ws=null,mode=2,myIndex=-1,currentState=null,actionMode='move',searchTimer=null,searchStarted=0,searching=false,gameKind='friend',localBot=false;
const screens=['home','friend','mode','bot','searching','roomWait','game','adminScreen'];function show(id){screens.forEach(x=>$(x).classList.toggle('hidden',x!==id));$('nameGate').classList.add('hidden');document.body.classList.toggle('menu-active',id==='home');window.scrollTo(0,0)}function toast(s){$('toast').textContent=s;$('toast').style.display='block';clearTimeout(toast.t);toast.t=setTimeout(()=>$('toast').style.display='none',2300)}
function sound(type='tap'){try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;const c=sound.ctx||(sound.ctx=new C());const o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);const now=c.currentTime;const notes={tap:[520,.045,'sine'],move:[360,.09,'triangle'],wall:[210,.13,'square'],win:[660,.22,'sine'],lose:[150,.25,'triangle'],join:[480,.12,'sine']};const [f,d,w]=notes[type]||notes.tap;o.type=w;o.frequency.setValueAtTime(f,now);if(type==='win')o.frequency.exponentialRampToValueAtTime(990,now+d);g.gain.setValueAtTime(.0001,now);g.gain.exponentialRampToValueAtTime(.055,now+.012);g.gain.exponentialRampToValueAtTime(.0001,now+d);o.start(now);o.stop(now+d+.02)}catch(e){}}
document.addEventListener('click',e=>{if(e.target.closest('button'))sound('tap')});
function playerName(){return (localStorage.getItem('bw_player_name')||'').trim()||'Игрок'}
function stats(){const s=JSON.parse(localStorage.getItem('bw_stats')||'{"wins":0,"losses":0,"streak":0}');$('wins').textContent=s.wins;$('losses').textContent=s.losses;$('games').textContent=s.wins+s.losses;$('streak').textContent=s.streak}stats();
const telegramInitData=()=>window.Telegram?.WebApp?.initData||'';
async function api(path,method='GET'){const initData=telegramInitData();return fetch(path,{method,headers:{'X-Telegram-Init-Data':initData,'Content-Type':'application/json'},cache:'no-store'})}
async function refreshAdmin(){try{const response=await api('/api/admin');if(!response.ok)throw new Error('Доступ запрещён или сервер ещё обновляется');const s=await response.json();$('adminTotal').textContent=s.totalPlayers??'—';$('adminOnline').textContent=s.onlinePlayers??'—';$('adminToday').textContent=s.todayPlayers??'—';$('adminWeek').textContent=s.weekPlayers??'—';$('adminMatches').textContent=s.matches??'—';$('adminRooms').textContent=s.rooms??'—';$('adminStorageNote').textContent=s.storageReady?'Статистика сохраняется в базе данных.':'База данных не подключена. Исторические счётчики скрыты, чтобы не показывать временные и неточные цифры. Подключи PostgreSQL в Render.';return true}catch(e){$('adminStorageNote').textContent=e.message;return false}}
async function initAdmin(){try{const response=await api('/api/admin');if(response.ok){$('adminBtn').style.display='flex';const s=await response.json();$('adminTotal').textContent=s.totalPlayers??'—';$('adminOnline').textContent=s.onlinePlayers??'—';$('adminToday').textContent=s.todayPlayers??'—';$('adminWeek').textContent=s.weekPlayers??'—';$('adminMatches').textContent=s.matches??'—';$('adminRooms').textContent=s.rooms??'—';$('adminStorageNote').textContent=s.storageReady?'Статистика сохраняется в базе данных.':'База данных не подключена. Исторические счётчики скрыты, чтобы не показывать временные и неточные цифры. Подключи PostgreSQL в Render.'}}catch(e){}}
function heartbeat(){if(telegramInitData())api('/api/presence','POST').catch(()=>{})}
if(window.Telegram?.WebApp){window.Telegram.WebApp.ready();window.Telegram.WebApp.expand()}
heartbeat();setInterval(heartbeat,20000);initAdmin();
$('adminBtn').onclick=async()=>{show('adminScreen');await refreshAdmin()};$('adminBack').onclick=()=>show('home');$('adminRefresh').onclick=refreshAdmin;
function record(result){const s=JSON.parse(localStorage.getItem('bw_stats')||'{"wins":0,"losses":0,"streak":0}');if(result==='win'){s.wins++;s.streak++}else if(result==='loss'){s.losses++;s.streak=0}localStorage.setItem('bw_stats',JSON.stringify(s));stats()}
$('friendBtn').onclick=()=>show('friend');$('botBtn').onclick=()=>show('bot');$('onlineBtn').onclick=startSearch;document.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>show(b.dataset.back));$('createBtn').onclick=()=>{gameKind='friend';show('mode')};document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=+b.dataset.mode;createRoom()});document.querySelectorAll('[data-difficulty]').forEach(b=>b.onclick=()=>startBot(b.dataset.difficulty));
function connect(){
  if(ws&&ws.readyState===1)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host);
    ws.onopen=resolve;ws.onerror=reject;
    ws.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.type==='reconnected'){myIndex=m.index;currentState=m.state;if(pendingAfterReconnect){const command=pendingAfterReconnect;pendingAfterReconnect=null;send({type:command})}else if(m.state.over){render(m.state);showResult(m.state.winner===myIndex)}else if(m.state.started){render(m.state)}return}
      if(m.type==='created'){
        myIndex=0;$('code').textContent=m.code;$('waitCode').textContent=m.code;
        $('waitStatus').textContent='Ждём соперника…';show('roomWait');
      }
      if(m.type==='joined'){
        myIndex=m.index;$('code').textContent=m.code;gameKind='friend';
        if(m.state.started)render(m.state);
        else{$('waitStatus').textContent='Подключаемся к комнате…';show('roomWait')}
      }
      if(m.type==='matched'){
        myIndex=m.index;$('code').textContent=m.code;show('game');
        render(m.state,'Соперник найден! Игра началась');sound('join');
      }
      if(m.type==='state'){
        const old=currentState;
        if(!m.state.started&&!m.state.over&&gameKind==='friend'){
          $('waitStatus').textContent=`Ждём соперника… ${m.state.players.length} из ${m.state.mode}`;
          show('roomWait');currentState=m.state;return;
        }
        render(m.state,m.message);
        if(old&&m.state.turn!==old.turn){if(m.state.walls.length>old.walls.length)sound('wall');else sound('move')}
        if(m.state.over&&old&&!old.over){
          const won=m.state.winner===myIndex;record(won?'win':'loss');sound(won?'win':'lose');
          showResult(won,won?'Ты перехитрил соперника!':'В следующий раз получится!');
        }
      }
      if(m.type==='rematchStatus'){
        if(m.waitingIndex===myIndex){
          $('resultSubtitle').textContent='Ты выбрал реванш. Ждём решения соперника…';
          $('rematchBtn').disabled=true;$('rematchBtn').textContent='ОЖИДАЕМ СОПЕРНИКА…';
        }else{
          $('resultSubtitle').textContent=`${m.player} предлагает реванш. Нажми «Реванш», чтобы согласиться.`;
          $('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ ПРИНЯТЬ РЕВАНШ';
        }
      }
      if(m.type==='rematchDeclined'){
        $('resultSubtitle').textContent='Соперник отказался от реванша';
        $('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ РЕВАНШ';toast('Соперник отказался от реванша');
      }
      if(m.type==='rematchStarted'){
        $('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ РЕВАНШ';hideResult();sound('join');
      }
      if(m.type==='error')toast(m.message);
      if(m.type==='searching')$('searchText').textContent='Ищем игрока… В очереди: '+m.waiting;
    };
  });
}
function send(o){if(ws&&ws.readyState===1)ws.send(JSON.stringify(o));else toast('Нет соединения')}
async function sendRoomCommand(type){if(ws&&ws.readyState===1){send({type});return}const code=currentState?.code,index=myIndex;if(!code||index<0)return toast('Комната уже недоступна. Создай новую игру.');pendingAfterReconnect=type;try{await connect();send({type:'reconnect',code,index})}catch(e){pendingAfterReconnect=null;toast('Не удалось восстановить связь с комнатой')}}
async function createRoom(){localBot=false;try{await connect();send({type:'create',mode,name:playerName()})}catch(e){toast('Не удалось подключиться к серверу')}}$('waitCopy').onclick=async()=>{const code=$('waitCode').textContent;try{if(!navigator.clipboard?.writeText)throw new Error('clipboard unavailable');await navigator.clipboard.writeText(code);toast('Код скопирован')}catch(e){toast('Код комнаты: '+code)}};$('cancelRoom').onclick=()=>{if(ws){send({type:'cancelRoom'});ws.close();ws=null}currentState=null;myIndex=-1;show('home')};$('joinBtn').onclick=async()=>{const code=$('roomcode').value.trim().toUpperCase();if(code.length!==5)return toast('Введи пятизначный код');try{await connect();send({type:'join',code,name:playerName()})}catch(e){toast('Нет соединения')}};
function startSearch(){gameKind='online';show('searching');searching=true;searchStarted=Date.now();$('searchText').textContent='Подбираем соперника…';connect().then(()=>send({type:'quickMatch',name:playerName()})).catch(()=>toast('Не удалось подключиться'));clearInterval(searchTimer);searchTimer=setInterval(()=>{if(searching)$('searchText').textContent='Ищем соперника'+'.'.repeat(1+Math.floor(Date.now()/500)%3)},500)}function cancelSearch(){searching=false;clearInterval(searchTimer);if(ws)send({type:'cancelMatch'});show('home')}$('cancelSearch').onclick=cancelSearch;$('leaveGame').onclick=()=>{if(confirm('Вернуться в меню?')){if(ws)ws.close();ws=null;localBot=false;currentState=null;show('home')}};
function startBot(level){
  // Bot mode is fully local: it does not depend on Render or an internet connection.
  localBot=true;gameKind='bot';myIndex=0;ws?.close();ws=null;currentState={code:'ТРЕНИРОВКА',mode:2,n:9,players:[{name:playerName()},{name:'Бот · '+({easy:'Новичок',pro:'Профи',expert:'Эксперт'}[level]||'Новичок')}],positions:[{r:8,c:4},{r:0,c:4}],walls:[],remaining:[10,10],turn:0,started:true,over:false,deadline:Date.now()+30000,winner:null,botLevel:level};show('game');render(currentState,'Тренировка началась! Твой ход');
}
// A wall occupies the two passages immediately AFTER its anchor cell: horizontal walls block vertical movement; vertical walls block horizontal movement. The same function is used by player moves, bot moves and pathfinding.
function localBlocked(a,b,walls=currentState.walls){
  if(Math.abs(a.r-b.r)+Math.abs(a.c-b.c)!==1)return true;
  return walls.some(w=>{
    if(w.o==='h') return a.c===b.c && a.c>=w.c && a.c<=w.c+1 && Math.min(a.r,b.r)===w.r;
    return a.r===b.r && a.r>=w.r && a.r<=w.r+1 && Math.min(a.c,b.c)===w.c;
  });
}
function localNeighbors(pos,who){const out=[];for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){const q={r:pos.r+dr,c:pos.c+dc};if(q.r<0||q.c<0||q.r>=currentState.n||q.c>=currentState.n||localBlocked(pos,q))continue;const other=currentState.positions[1-who];if(other&&other.r===q.r&&other.c===q.c){const jump={r:q.r+dr,c:q.c+dc};if(jump.r>=0&&jump.c>=0&&jump.r<currentState.n&&jump.c<currentState.n&&!localBlocked(q,jump))out.push(jump);else for(const[sr,sc]of[[-dc,dr],[dc,-dr]]){const side={r:q.r+sr,c:q.c+sc};if(side.r>=0&&side.c>=0&&side.r<currentState.n&&side.c<currentState.n&&!localBlocked(q,side))out.push(side)}}else out.push(q)}return out}
function pathDistance(start,goalRow,walls=currentState.walls){const n=currentState.n,q=[{...start,d:0}],seen=new Set([start.r+','+start.c]);while(q.length){const p=q.shift();if(p.r===goalRow)return p.d;for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){const next={r:p.r+dr,c:p.c+dc},k=next.r+','+next.c;if(next.r<0||next.c<0||next.r>=n||next.c>=n||seen.has(k)||localBlocked(p,next,walls))continue;seen.add(k);q.push({...next,d:p.d+1})}}return Infinity}
function wallShapeValid(w,walls=currentState.walls){if(w.r<0||w.c<0||w.r>7||w.c>7)return false;if((w.o==='h'&&w.r===0)||(w.o==='v'&&w.c===0))return false;for(const x of walls){if(x.r===w.r&&x.c===w.c)return false;if(x.o===w.o&&(w.o==='h'?x.r===w.r&&Math.abs(x.c-w.c)<=1:x.c===w.c&&Math.abs(x.r-w.r)<=1))return false;if(x.o!==w.o&&x.r===w.r&&x.c===w.c)return false}const all=[...walls,w];return currentState.positions.every((pos,i)=>!pos||Number.isFinite(pathDistance(pos,i===0?0:8,all)))}
function showResult(won, subtitle=''){$('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ РЕВАНШ';$('resultHomeBtn').disabled=false;$('resultScreen').classList.remove('hidden');$('resultScreen').classList.toggle('defeat',!won);$('resultArt').textContent=won?'🏆':'🛡️';$('resultEyebrow').textContent=won?'ПОБЕДА В БИТВЕ':'МАТЧ ЗАВЕРШЁН';$('resultTitle').textContent=won?'ВЫ ВЫИГРАЛИ!':'ВЫ ПРОИГРАЛИ';$('resultSubtitle').textContent=subtitle||(won?'Отличная стратегия!':'Попробуй ещё раз — реванш ждёт!')}
function hideResult(){$('resultScreen').classList.add('hidden')}
function localFinish(winner){if(currentState.over)return;api('/api/match','POST').catch(()=>{});currentState.over=true;currentState.winner=winner;render(currentState,winner===0?'Ты победил!':winner===1?'Бот победил!':'Игра завершена');record(winner===0?'win':'loss');sound(winner===0?'win':'lose');showResult(winner===0,winner===0?'Ты перехитрил соперника!':'Бот оказался сильнее. Попробуй реванш!')}
function placeLocalWall(r,c,o,who=0){const s=currentState,w={r,c,o};if(s.remaining[who]<=0)return false;if(!wallShapeValid(w))return false;s.walls.push(w);s.remaining[who]--;return true}
function localPlayerAction(r,c){const s=currentState;if(!localBot||s.turn!==0||s.over)return;if(!localNeighbors(s.positions[0],0).some(q=>q.r===r&&q.c===c))return toast('Такой ход невозможен');s.positions[0]={r,c};sound('move');if(r===0)return localFinish(0);s.turn=1;s.deadline=Date.now()+30000;render(s,'Ход бота…');setTimeout(localBotTurn,450)}
function chooseBotMove(){
 const s=currentState,bot=s.positions[1],opts=localNeighbors(bot,1);
 if(!opts.length)return null;
 const scored=opts.map(p=>({p,d:pathDistance(p,8),progress:bot.r-p.r,center:Math.abs(p.c-4)})).filter(x=>Number.isFinite(x.d));
 if(!scored.length)return opts[0];
 scored.sort((a,b)=>a.d-b.d||b.progress-a.progress||a.center-b.center);
 if(s.botLevel==='easy'&&scored.length>1&&Math.random()<.28)return scored[Math.min(1,scored.length-1)].p;
 return scored[0].p;
}
function chooseBotWall(){
 const s=currentState,level=s.botLevel;
 if(s.remaining[1]<=0)return null;
 const own=pathDistance(s.positions[1],8),opp=pathDistance(s.positions[0],0);
 let best=null,bestScore=-Infinity;
 const threshold=level==='expert'?.5:1;
 for(let r=0;r<8;r++)for(let c=0;c<8;c++)for(const o of ['h','v']){
  const w={r,c,o};
  if(!wallShapeValid(w))continue;
  const walls=[...s.walls,w],botAfter=pathDistance(s.positions[1],8,walls),playerAfter=pathDistance(s.positions[0],0,walls);
  if(!Number.isFinite(botAfter)||!Number.isFinite(playerAfter))continue;
  const ownCost=botAfter-own,delay=playerAfter-opp,gain=delay-ownCost;
  if(gain<threshold||ownCost>1)continue;
  const near=Math.abs(s.positions[0].r-r)+Math.abs(s.positions[0].c-c);
  const score=gain*10+delay*2-ownCost*4+(near<=2?3:0)+(level==='expert'&&delay>=2?2:0);
  if(score>bestScore){bestScore=score;best=w}
 }
 return best;
}
function localBotTurn(){
 const s=currentState;
 if(!localBot||!s||s.over||s.turn!==1)return;
 if(s.positions[1].r===8)return localFinish(1);
 const next=chooseBotMove();
 if(!next)return localFinish(0);
 const wall=chooseBotWall();
 const wallChance=s.botLevel==='easy'?.45:s.botLevel==='pro'?.70:.88;
 if(wall&&Math.random()<wallChance){
  s.walls.push(wall);s.remaining[1]--;sound('wall');
 }else{
  s.positions[1]=next;sound('move');
 }
 s.turn=0;s.deadline=Date.now()+30000;
 if(s.positions[1].r===8)return localFinish(1);
 render(s,'Твой ход');
}
function setMode(m){actionMode='move';$('moveMode').classList.add('active')} $('moveMode').onclick=()=>setMode('move');
let wallDrag=null,suppressBoardClick=false,pendingAfterReconnect=null;
function boardCellFromPoint(x,y,previewOffset=44){const b=$('board'),rect=b.getBoundingClientRect();const n=currentState?.n||9,cellW=rect.width/n,cellH=rect.height/n;/* Preview is kept above the finger so it remains visible on a phone. */const px=Math.max(rect.left+1,Math.min(rect.right-1,x)),py=Math.max(rect.top+1,Math.min(rect.bottom-1,y-previewOffset));let r=Math.max(0,Math.min(n-1,Math.floor((py-rect.top)/cellH))),c=Math.max(0,Math.min(n-1,Math.floor((px-rect.left)/cellW)));if(myIndex===1&&sGameTwoPlayer())return {r:n-1-r,c:n-1-c};return {r,c}}function sGameTwoPlayer(){return currentState?.mode===2}
function showWallPreview(){document.querySelectorAll('.wall-preview').forEach(e=>e.remove());if(!wallDrag||wallDrag.r==null)return;const cell=$('board').children[wallDrag.r*currentState.n+wallDrag.c];if(!cell)return;const el=document.createElement('div');el.className='wall '+wallDrag.o+' wall-preview';cell.append(el)}
function beginWallDrag(e,o){if(!currentState||currentState.over||(localBot?currentState.turn!==0:currentState.turn!==myIndex))return;e.preventDefault();wallDrag={o,r:null,c:null,pointerId:e.pointerId};document.body.classList.add('wall-dragging');}
$('wallH').addEventListener('pointerdown',e=>beginWallDrag(e,'h'));$('wallV').addEventListener('pointerdown',e=>beginWallDrag(e,'v'));
document.addEventListener('pointermove',e=>{if(!wallDrag)return;e.preventDefault();const p=boardCellFromPoint(e.clientX,e.clientY,44);if(!p)return;wallDrag.r=Math.min(currentState.n-2,p.r);wallDrag.c=Math.min(currentState.n-2,p.c);showWallPreview()},{passive:false});
document.addEventListener('pointerup',e=>{if(!wallDrag)return;const boardRect=$('board').getBoundingClientRect();if(e.clientX>=boardRect.left&&e.clientX<=boardRect.right&&e.clientY-44>=boardRect.top&&e.clientY-44<=boardRect.bottom){const finalPoint=boardCellFromPoint(e.clientX,e.clientY,44);if(finalPoint){wallDrag.r=Math.min(currentState.n-2,finalPoint.r);wallDrag.c=Math.min(currentState.n-2,finalPoint.c)}}const d=wallDrag;wallDrag=null;suppressBoardClick=d.r!=null&&d.c!=null;document.body.classList.remove('wall-dragging');document.querySelectorAll('.wall-preview').forEach(x=>x.remove());if(d.r==null||d.c==null)return;if(localBot){if(currentState.turn!==0)return;if(!placeLocalWall(d.r,d.c,d.o,0))return toast('Здесь нельзя поставить стену: проверь пересечения и путь');sound('wall');currentState.turn=1;currentState.deadline=Date.now()+30000;render(currentState,'Ход бота…');setTimeout(localBotTurn,450)}else{if(!currentState||currentState.turn!==myIndex||currentState.over)return;send({type:'wall',r:d.r,c:d.c,o:d.o})}});
function render(s,message){currentState=s;if(!s)return;show('game');if(!s.over)hideResult();$('status').textContent=message||(!s.started?`Подключено ${s.players.length} из ${s.mode}`:s.over?'Игра окончена':'Игра идёт');$('turnInfo').textContent=s.over?(s.winner===null?'Игра завершена':`Победитель: ${s.players[s.winner]?.name}`):s.started?(s.turn===myIndex?'Твой ход':'Ходит '+(s.players[s.turn]?.name||'игрок')):'Ожидаем остальных игроков';$('players').innerHTML=s.players.map((p,i)=>`<div class="player player-card pcard-${i} ${i===s.turn&&!s.over?'current':''}"><span class="player-pawn p${i}"></span><div class="player-details"><b>${escapeHtml(p.name)}</b><small>🧱 ${s.remaining[i]??0} стен${s.positions[i]===null?' · выбыл':''}</small></div></div>`).join('');const b=$('board');b.classList.toggle('orient-flipped',!localBot&&myIndex===1&&s.mode===2);b.style.gridTemplateColumns=`repeat(${s.n},1fr)`;b.innerHTML='';const available=(!s.over&&s.started&&s.turn===myIndex&&s.mode===2&&s.positions[myIndex])?localNeighbors(s.positions[myIndex],myIndex):[];for(let r=0;r<s.n;r++)for(let c=0;c<s.n;c++){const cell=document.createElement('div');cell.className='cell';if(s.mode===2&&(r===0||r===s.n-1)){cell.classList.add('goal');cell.classList.add(r===0?'goal-red':'goal-blue');}if(s.mode===4&&r===Math.floor(s.n/2)&&c===Math.floor(s.n/2))cell.classList.add('goal');if(available.some(p=>p.r===r&&p.c===c))cell.classList.add('move-hint');const pi=s.positions.findIndex(p=>p&&p.r===r&&p.c===c);if(pi>=0){const pawn=document.createElement('div');pawn.className='pawn p'+pi;cell.append(pawn)}s.walls.forEach(w=>{if(w.r===r&&w.c===c){const el=document.createElement('div');el.className='wall '+w.o;cell.append(el)}});cell.onclick=()=>{if(suppressBoardClick){suppressBoardClick=false;return}if(!s.started||s.over||s.turn!==myIndex)return toast('Сейчас не твой ход');if(actionMode==='move'){if(localBot)localPlayerAction(r,c);else send({type:'move',r,c})}};b.append(cell)}}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
setInterval(()=>{if(!currentState||!currentState.started||currentState.over)return;$('time').textContent=Math.max(0,Math.ceil((currentState.deadline-Date.now())/1000))},200);$('surrender').onclick=()=>{if(confirm('Точно сдаться?')){if(localBot)localFinish(1);else send({type:'surrender'})}};$('copy').onclick=()=>{navigator.clipboard?.writeText($('code').textContent).then(()=>toast('Код скопирован')).catch(()=>toast('Код: '+$('code').textContent))};

// First launch: require a real nickname. Old fallback 'Игрок' is treated as unset.
(function initNameGate(){let saved=(localStorage.getItem('bw_player_name')||'').trim();if(saved.length>=2&&saved!=='Игрок'){show('home')}else{localStorage.removeItem('bw_player_name');$('nameGate').classList.remove('hidden');document.body.classList.remove('menu-active');$('firstName').value='';setTimeout(()=>$('firstName').focus(),100)}$('confirmName').onclick=()=>{const value=$('firstName').value.trim().replace(/\s+/g,' ');if(value.length<2)return toast('Имя должно содержать хотя бы 2 символа');localStorage.setItem('bw_player_name',value.slice(0,18));show('home')};$('firstName').addEventListener('keydown',e=>{if(e.key==='Enter')$('confirmName').click()})})();

// Result actions: explicit handlers, reset on every result, and stop bubbling.
$('resultHomeBtn').type='button';$('rematchBtn').type='button';
function resultGoHome(e){
 if(e){e.preventDefault();e.stopPropagation()}
 if(!localBot)sendRoomCommand('declineRematch');
 hideResult();localBot=false;currentState=null;myIndex=-1;
 $('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ РЕВАНШ';
 show('home');
}
function resultRematch(e){
 if(e){e.preventDefault();e.stopPropagation()}
 const level=currentState?.botLevel;
 if(localBot&&level){$('rematchBtn').disabled=false;$('rematchBtn').textContent='⚔️ РЕВАНШ';hideResult();startBot(level);return}
 $('resultSubtitle').textContent='Ты выбрал реванш. Ждём решения соперника…';
 $('rematchBtn').disabled=true;$('rematchBtn').textContent='ОЖИДАЕМ СОПЕРНИКА…';
 sendRoomCommand('rematch');
}
// Reliable result actions: handle taps at the document level in capture phase.
// This also prevents stale handlers from swallowing taps after a match.
$('resultHomeBtn').onclick=null;
$('rematchBtn').onclick=null;
function forceResultHome(){
  if(!localBot && ws && ws.readyState===1){
    try{ws.send(JSON.stringify({type:'declineRematch'}));}catch(e){}
    ws.close();
  }
  ws=null; pendingAfterReconnect=null; searching=false; clearInterval(searchTimer);
  hideResult(); localBot=false; currentState=null; myIndex=-1;
  $('rematchBtn').disabled=false; $('rematchBtn').textContent='⚔️ РЕВАНШ';
  show('home');
}
function forceResultRematch(){
  const level=currentState && currentState.botLevel;
  if(localBot && level){
    $('rematchBtn').disabled=false; $('rematchBtn').textContent='⚔️ РЕВАНШ';
    hideResult(); startBot(level); return;
  }
  $('resultSubtitle').textContent='Ты выбрал реванш. Ждём решения соперника…';
  $('rematchBtn').disabled=true; $('rematchBtn').textContent='ОЖИДАЕМ СОПЕРНИКА…';
  sendRoomCommand('rematch');
}
document.addEventListener('click',function(e){
  const home=e.target.closest('#resultHomeBtn');
  const rematch=e.target.closest('#rematchBtn');
  if(!home && !rematch)return;
  e.preventDefault(); e.stopPropagation();
  if(typeof e.stopImmediatePropagation==='function')e.stopImmediatePropagation();
  if(home)forceResultHome(); else forceResultRematch();
},true);
