
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {WebSocketServer}=require('ws');
const {Pool}=require('pg');

const PORT=process.env.PORT||3000;
const ROOT=__dirname;
const BOT_TOKEN=process.env.BOT_TOKEN;
const ADMIN_ID='7242271895';
const WEBHOOK_URL='https://block-war-e6oe.onrender.com/telegram-webhook';
const rooms=new Map(),queue=[];

const pool=process.env.DATABASE_URL?new Pool({
 connectionString:process.env.DATABASE_URL,
 ssl:process.env.DATABASE_URL.includes('localhost')?undefined:{rejectUnauthorized:false}
}):null;

let dbReady=false;
const memoryUsers=new Set(),memoryDaily=new Set();
const memoryCounters={matches:0,rooms:0};
const presence=new Map();

const todayKey=()=>new Date().toISOString().slice(0,10);

function verifyTelegram(initData){
 if(!BOT_TOKEN||!initData)return null;
 try{
  const params=new URLSearchParams(initData);
  const hash=params.get('hash');
  if(!hash)return null;
  const authDate=Number(params.get('auth_date'));
  if(!authDate||Date.now()/1000-authDate>86400||authDate>Date.now()/1000+60)return null;
  params.delete('hash');
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
  const secret=crypto.createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
  const calculated=crypto.createHmac('sha256',secret).update(check).digest('hex');
  const a=Buffer.from(calculated,'hex'),b=Buffer.from(hash,'hex');
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return null;
  const user=JSON.parse(params.get('user')||'{}');
  return user.id?String(user.id):null;
 }catch{return null}
}

async function initDatabase(){
 if(!pool)return;
 try{
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_users (
   tg_id TEXT PRIMARY KEY,
   first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_daily_visits (
   tg_id TEXT NOT NULL,
   visit_day DATE NOT NULL,
   PRIMARY KEY(tg_id,visit_day)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_counters (
   counter_key TEXT PRIMARY KEY,
   counter_value BIGINT NOT NULL DEFAULT 0
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_bot_users (
   tg_id TEXT PRIMARY KEY,
   first_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   last_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   start_count BIGINT NOT NULL DEFAULT 1
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_bot_daily_starts (
   tg_id TEXT NOT NULL,
   start_day DATE NOT NULL,
   PRIMARY KEY(tg_id,start_day)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bw_bot_updates (
   update_id BIGINT PRIMARY KEY
  )`);
  dbReady=true;
  console.log('BLOCK WARS stats database ready');
 }catch(e){
  console.error('Stats database init failed:',e.message);
 }
}

const databaseReady=initDatabase();

async function trackVisit(id){
 memoryUsers.add(id);
 memoryDaily.add(id+'|'+todayKey());
 presence.set(id,Date.now());
 if(dbReady){
  try{
   await pool.query(`INSERT INTO bw_users(tg_id) VALUES($1)
    ON CONFLICT(tg_id) DO UPDATE SET last_seen=NOW()`,[id]);
   await pool.query(`INSERT INTO bw_daily_visits(tg_id,visit_day)
    VALUES($1,CURRENT_DATE) ON CONFLICT DO NOTHING`,[id]);
  }catch(e){console.error('Track visit failed:',e.message)}
 }
}

async function recordBotStart(id,updateId){
 if(!dbReady)return;
 try{
  const saved=await pool.query(
   `INSERT INTO bw_bot_updates(update_id) VALUES($1)
    ON CONFLICT DO NOTHING RETURNING update_id`,
   [updateId]
  );
  if(!saved.rowCount)return;

  await pool.query(
   `INSERT INTO bw_bot_users(tg_id) VALUES($1)
    ON CONFLICT(tg_id) DO UPDATE SET
    last_start=NOW(),
    start_count=bw_bot_users.start_count+1`,
   [id]
  );
  await pool.query(
   `INSERT INTO bw_bot_daily_starts(tg_id,start_day)
    VALUES($1,CURRENT_DATE) ON CONFLICT DO NOTHING`,
   [id]
  );
 }catch(e){console.error('Bot start tracking failed:',e.message)}
}

async function incrementCounter(key){
 memoryCounters[key]=(memoryCounters[key]||0)+1;
 if(dbReady){
  try{
   await pool.query(`INSERT INTO bw_counters(counter_key,counter_value)
    VALUES($1,1) ON CONFLICT(counter_key)
    DO UPDATE SET counter_value=bw_counters.counter_value+1`,[key]);
  }catch(e){console.error('Counter failed:',e.message)}
 }
}

async function adminStats(){
 for(const [id,t] of presence){
  if(Date.now()-t>60000)presence.delete(id);
 }
 let total=memoryUsers.size,today=memoryDaily.size,week=today;
 let matches=memoryCounters.matches,roomsCount=memoryCounters.rooms;

 if(dbReady){
  const a=await pool.query('SELECT COUNT(*)::int AS n FROM bw_users');
  const b=await pool.query('SELECT COUNT(DISTINCT tg_id)::int AS n FROM bw_daily_visits WHERE visit_day=CURRENT_DATE');
  const c=await pool.query("SELECT COUNT(DISTINCT tg_id)::int AS n FROM bw_daily_visits WHERE visit_day>=CURRENT_DATE-INTERVAL '6 days'");
  const d=await pool.query("SELECT counter_key,counter_value::bigint AS n FROM bw_counters WHERE counter_key IN ('matches','rooms')");
  total=a.rows[0].n;
  today=b.rows[0].n;
  week=c.rows[0].n;
  for(const x of d.rows){
   if(x.counter_key==='matches')matches=Number(x.n);
   if(x.counter_key==='rooms')roomsCount=Number(x.n);
  }
 }

 return {
  totalPlayers:dbReady?total:null,
  onlinePlayers:presence.size,
  todayPlayers:dbReady?today:null,
  weekPlayers:dbReady?week:null,
  matches:dbReady?matches:null,
  rooms:dbReady?roomsCount:null,
  storageReady:dbReady
 };
}

async function sendBotMessage(chatId,message){
 if(!BOT_TOKEN)return;
 const response=await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,{
  method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify({chat_id:chatId,text:message})
 });
 if(!response.ok)console.error('Telegram sendMessage failed:',await response.text());
}

async function sendOwnerStats(chatId){
 if(!dbReady){
  return sendBotMessage(chatId,'База данных ещё не готова. Попробуй позже.');
 }

 const a=await pool.query('SELECT COUNT(*)::int AS n FROM bw_bot_users');
 const b=await pool.query('SELECT COALESCE(SUM(start_count),0)::bigint AS n FROM bw_bot_users');
 const c=await pool.query('SELECT COUNT(*)::int AS n FROM bw_bot_daily_starts WHERE start_day=CURRENT_DATE');
 const d=await pool.query("SELECT COUNT(*)::int AS n FROM bw_bot_daily_starts WHERE start_day>=CURRENT_DATE-INTERVAL '6 days'");
 const game=await adminStats();

 const msg=
  '📊 СТАТИСТИКА BLOCK WARS\n\n'+
  '🤖 Пользователи бота: '+a.rows[0].n+'\n'+
  '▶️ Всего запусков /start: '+b.rows[0].n+'\n'+
  '📅 Запустили сегодня: '+c.rows[0].n+'\n'+
  '📆 Запустили за 7 дней: '+d.rows[0].n+'\n\n'+
  '🎮 ИГРА\n'+
  '👥 Игроков: '+game.totalPlayers+'\n'+
  '🟢 Сейчас онлайн: '+game.onlinePlayers+'\n'+
  '📅 Игроков сегодня: '+game.todayPlayers+'\n'+
  '📆 Игроков за 7 дней: '+game.weekPlayers+'\n'+
  '⚔️ Матчей: '+game.matches+'\n'+
  '🏠 Создано комнат: '+game.rooms;

 await sendBotMessage(chatId,msg);
}

async function setupTelegramWebhook(){
 const secret=process.env.TELEGRAM_WEBHOOK_SECRET;
 if(!BOT_TOKEN||!secret){
  console.log('Telegram webhook not configured: missing BOT_TOKEN or TELEGRAM_WEBHOOK_SECRET');
  return;
 }
 try{
  const response=await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`,{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({
    url:WEBHOOK_URL,
    secret_token:secret,
    allowed_updates:['message']
   })
  });
  const result=await response.json();
  console.log('Telegram webhook setup:',result);
 }catch(e){
  console.error('Telegram webhook setup failed:',e.message);
 }
}

const server=http.createServer(async(req,res)=>{
 const pathname=(req.url||'/').split('?')[0];

 if(pathname==='/telegram-webhook'&&req.method==='POST'){
  if(req.headers['x-telegram-bot-api-secret-token']!==process.env.TELEGRAM_WEBHOOK_SECRET){
   res.writeHead(403);
   return res.end('Forbidden');
  }

  let body='';
  req.on('data',chunk=>body+=chunk);
  req.on('end',async()=>{
   try{
    const update=JSON.parse(body);
    const msg=update.message;

    if(msg&&msg.from){
     const id=String(msg.from.id);
     const chatId=msg.chat.id;
     const command=(msg.text||'').split(' ')[0].split('@')[0];

     if(command==='/start'){
      await recordBotStart(id,update.update_id);
     }

     if(command==='/stats'&&id===ADMIN_ID){
      await sendOwnerStats(chatId);
     }
    }
   }catch(e){
    console.error('Telegram update error:',e.message);
   }
   res.writeHead(200);
   res.end('OK');
  });
  return;
 }

 if(pathname==='/api/presence'&&req.method==='POST'){
  const id=verifyTelegram(req.headers['x-telegram-init-data']);
  if(!id){
   res.writeHead(401,{'Content-Type':'application/json'});
   return res.end(JSON.stringify({error:'Telegram authorization failed'}));
  }
  await trackVisit(id);
  res.writeHead(204);
  return res.end();
 }

 if(pathname==='/api/admin'&&req.method==='GET'){
  const id=verifyTelegram(req.headers['x-telegram-init-data']);
  if(id!==ADMIN_ID){
   res.writeHead(403,{'Content-Type':'application/json'});
   return res.end(JSON.stringify({error:'Forbidden'}));
  }
  try{
   const data=await adminStats();
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
   return res.end(JSON.stringify(data));
  }catch(e){
   res.writeHead(500,{'Content-Type':'application/json'});
   return res.end(JSON.stringify({error:'Не удалось получить статистику'}));
  }
 }

 if(pathname==='/api/match'&&req.method==='POST'){
  const id=verifyTelegram(req.headers['x-telegram-init-data']);
  if(!id){
   res.writeHead(401);
   return res.end();
  }
  await trackVisit(id);
  await incrementCounter('matches');
  res.writeHead(204);
  return res.end();
 }

 let p=decodeURIComponent(pathname);
 if(p==='/')p='/index.html';
 const file=path.join(ROOT,p.replace(/^\/+/, ''));
 if(!file.startsWith(ROOT)){
  res.writeHead(403);
  return res.end('Forbidden');
 }

 fs.readFile(file,(err,data)=>{
  if(err){
   res.writeHead(404);
   return res.end('Not found');
  }
  const ext=path.extname(file);
  const types={
   '.html':'text/html; charset=utf-8',
   '.css':'text/css; charset=utf-8',
   '.js':'text/javascript; charset=utf-8',
   '.json':'application/json',
   '.webmanifest':'application/manifest+json'
  };
  res.writeHead(200,{'Content-Type':types[ext]||'application/octet-stream'});
  res.end(data);
 });
});

const wss=new WebSocketServer({server});

function send(ws,o){
 if(ws&&ws.readyState===1)ws.send(JSON.stringify(o));
}
function broadcast(r,o){
 r.players.forEach(p=>send(p.ws,o));
}
function code(){
 let s;
 do{s=Math.random().toString(36).slice(2,7).toUpperCase()}
 while(rooms.has(s));
 return s;
}

function newRoom(mode){
 const n=mode===4?11:9;
 const starts=mode===4?[[0,5],[10,5],[5,0],[5,10]]:[[8,4],[0,4]];
 return{
  code:code(),mode,n,players:[],walls:[],turn:0,
  started:false,over:false,deadline:0,timer:null,
  positions:starts.map(([r,c])=>({r,c})),
  remaining:Array(mode===4?4:2).fill(mode===4?7:10),
  winner:null
 };
}

function goal(p,r){
 return r.mode===2?(p===0?0:r.n-1):Math.floor(r.n/2);
}

function hasWall(r,r1,c1,r2,c2){
 return r.walls.some(w=>w.o==='h'
  ?((r1===w.r&&r2===w.r+1||r2===w.r&&r1===w.r+1)&&(c1===w.c||c1===w.c+1)&&c1===c2)
  :((c1===w.c&&c2===w.c+1||c2===w.c&&c1===w.c+1)&&(r1===w.r||r1===w.r+1)&&r1===r2));
}

function neighbors(r,pos,who){
 const out=[];
 for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
  let y=pos.r+dr,x=pos.c+dc;
  if(y<0||x<0||y>=r.n||x>=r.n||hasWall(r,pos.r,pos.c,y,x))continue;
  const occ=r.positions.findIndex((q,i)=>i!==who&&q&&q.r===y&&q.c===x);
  if(occ>=0){
   let yy=y+dr,xx=x+dc;
   if(yy>=0&&xx>=0&&yy<r.n&&xx<r.n&&!hasWall(r,y,x,yy,xx)&&!r.positions.some((q,i)=>i!==who&&i!==occ&&q&&q.r===yy&&q.c===xx)){
    out.push({r:yy,c:xx});
   }else{
    for(const[sy,sx]of[[-dc,dr],[dc,-dr]]){
     yy=y+sy;xx=x+sx;
     if(yy>=0&&xx>=0&&yy<r.n&&xx<r.n&&!hasWall(r,y,x,yy,xx)&&!r.positions.some((q,i)=>i!==who&&q&&q.r===yy&&q.c===xx)){
      out.push({r:yy,c:xx});
     }
    }
   }
  }else{
   out.push({r:y,c:x});
  }
 }
 return out;
}

function hasPath(r,i){
 const start=r.positions[i];
 if(!start)return false;
 const seen=new Set([start.r+','+start.c]),q=[start];
 while(q.length){
  const p=q.shift();
  if(r.mode===2?p.r===goal(i,r):p.r===goal(i,r)&&p.c===goal(i,r))return true;
  for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
   const y=p.r+dr,x=p.c+dc,k=y+','+x;
   if(y<0||x<0||y>=r.n||x>=r.n||seen.has(k)||hasWall(r,p.r,p.c,y,x))continue;
   seen.add(k);
   q.push({r:y,c:x});
  }
 }
 return false;
}

function state(r){
 return{
  code:r.code,mode:r.mode,n:r.n,
  players:r.players.map(p=>({name:p.name})),
  positions:r.positions,walls:r.walls,remaining:r.remaining,
  turn:r.turn,started:r.started,over:r.over,
  deadline:r.deadline,winner:r.winner
 };
}

function finish(r,w){
 if(r.over)return;
 incrementCounter('matches');
 r.over=true;
 r.winner=w;
 clearInterval(r.timer);
 r.timer=null;
 broadcast(r,{
  type:'state',
  state:state(r),
  message:w===null?'Игра завершена':`${r.players[w]?.name||'Игрок'} победил!`
 });
}

function startTurnClock(r){
 r.deadline=Date.now()+30000;
 clearInterval(r.timer);
 r.timer=setInterval(()=>{
  if(!r.started||r.over)return;
  if(Date.now()>=r.deadline){
   const loser=r.turn;
   if(r.mode===4){
    r.positions[loser]=null;
    r.players[loser].eliminated=true;
    const alive=r.players.map((p,i)=>p&&!p.eliminated?i:-1).filter(i=>i>=0);
    if(alive.length<=1)return finish(r,alive[0]??null);
    nextTurn(r);
    broadcast(r,{type:'state',state:state(r),message:`${r.players[loser].name} не успел — выбыл`});
   }else{
    finish(r,1-loser);
   }
  }
 },250);
}

function nextTurn(r){
 let tries=0;
 do{
  r.turn=(r.turn+1)%r.players.length;
  tries++;
 }while(r.players[r.turn].eliminated&&tries<=r.players.length);
 startTurnClock(r);
}

function begin(r){
 r.started=true;
 r.turn=0;
 startTurnClock(r);
 broadcast(r,{type:'state',state:state(r),message:'Игра началась!'});
}

function botMove(r){
 if(r.over||r.turn!==1)return;
 const p=r.positions[1],opts=neighbors(r,p,1);
 if(!opts.length)return finish(r,0);
 const target=goal(1,r);
 opts.sort((a,b)=>Math.abs(a.r-target)-Math.abs(b.r-target));
 let pick=opts[0];

 if(r.botLevel==='easy'&&Math.random()<.42){
  pick=opts[Math.floor(Math.random()*opts.length)];
 }

 if(r.botLevel!=='easy'&&r.remaining[1]>0&&Math.random()<(r.botLevel==='expert'?.22:.1)){
  const candidates=[];
  for(let y=0;y<r.n-1;y++){
   for(let x=0;x<r.n-1;x++){
    const w={r:y,c:x,o:Math.random()<.5?'h':'v'};
    if(r.walls.some(z=>z.r===w.r&&z.c===w.c))continue;
    r.walls.push(w);
    const valid=r.positions.every((q,i)=>!q||hasPath(r,i));
    r.walls.pop();
    if(valid)candidates.push(w);
   }
  }
  if(candidates.length){
   const w=candidates[Math.floor(Math.random()*candidates.length)];
   r.walls.push(w);
   r.remaining[1]--;
   nextTurn(r);
   broadcast(r,{type:'state',state:state(r),message:'Бот установил стену'});
   return;
  }
 }

 r.positions[1]=pick;
 if(pick.r===target){
  finish(r,1);
  return;
 }
 nextTurn(r);
 broadcast(r,{type:'state',state:state(r),message:'Ход бота завершён'});
}

function action(ws,m){
 let r=ws.room;

 if(m.type==='reconnect'){
  const room=rooms.get(String(m.code||'').toUpperCase()),index=Number(m.index);
  if(!room||!Number.isInteger(index)||!room.players[index])return send(ws,{type:'error',message:'Комната уже недоступна'});
  room.players[index].ws=ws;
  ws.room=room;
  ws.index=index;
  return send(ws,{type:'reconnected',index,state:state(room)});
 }

 if(m.type==='create'){
  r=newRoom(m.mode===4?4:2);
  incrementCounter('rooms');
  r.players.push({ws,name:String(m.name||'Игрок 1').slice(0,18)});
  ws.room=r;
  ws.index=0;
  rooms.set(r.code,r);
  return send(ws,{type:'created',code:r.code,state:state(r)});
 }

 if(m.type==='createBot'){
  r=newRoom(2);
  r.botLevel=['easy','pro','expert'].includes(m.level)?m.level:'easy';
  r.players.push(
   {ws,name:String(m.name||'Игрок').slice(0,18)},
   {ws:null,name:'Бот · '+({easy:'Новичок',pro:'Профи',expert:'Эксперт'}[r.botLevel]),bot:true}
  );
  r.started=true;
  ws.room=r;
  ws.index=0;
  rooms.set(r.code,r);
  r.turn=1;
  r.deadline=Date.now()+30000;
  nextTurn(r);
  send(ws,{type:'created',code:r.code,state:state(r)});
  return;
 }

 if(m.type==='quickMatch'){
  const existing=queue.findIndex(q=>q.ws!==ws&&q.ws.readyState===1);
  if(existing>=0){
   const other=queue.splice(existing,1)[0];
   r=newRoom(2);
   incrementCounter('rooms');
   r.players=[
    {ws:other.ws,name:other.name},
    {ws,name:String(m.name||'Игрок').slice(0,18)}
   ];
   r.players[0].ws.room=r;
   r.players[0].ws.index=0;
   ws.room=r;
   ws.index=1;
   rooms.set(r.code,r);
   begin(r);
   send(other.ws,{type:'matched',code:r.code,index:0,state:state(r)});
   return send(ws,{type:'matched',code:r.code,index:1,state:state(r)});
  }
  queue.push({ws,name:String(m.name||'Игрок').slice(0,18)});
  ws.inQueue=true;
  send(ws,{type:'searching',waiting:queue.length});
  return;
 }

 if(m.type==='cancelMatch'){
  const i=queue.findIndex(q=>q.ws===ws);
  if(i>=0)queue.splice(i,1);
  ws.inQueue=false;
  return;
 }

 if(m.type==='join'){
  r=rooms.get(String(m.code||'').toUpperCase());
  if(!r||r.started||r.players.length>=r.mode)return send(ws,{type:'error',message:'Комната не найдена или уже заполнена'});
  const i=r.players.length;
  r.players.push({ws,name:String(m.name||`Игрок ${i+1}`).slice(0,18),rematch:false});
  ws.room=r;
  ws.index=i;
  send(ws,{type:'joined',code:r.code,index:i,state:state(r)});
  if(r.players.length===r.mode)begin(r);
  else broadcast(r,{type:'state',state:state(r),message:'Игрок подключился'});
  return;
 }

 if(!r)return send(ws,{type:'error',message:'Сначала создай комнату или войди по коду'});

 if(m.type==='move'){
  if(!r.started||r.over||r.turn!==ws.index)return;
  const p=r.positions[ws.index],to={r:+m.r,c:+m.c};
  if(!p||!neighbors(r,p,ws.index).some(q=>q.r===to.r&&q.c===to.c))return send(ws,{type:'error',message:'Такой ход невозможен'});
  r.positions[ws.index]=to;
  if(r.mode===2&&to.r===goal(ws.index,r)||r.mode===4&&to.r===goal(ws.index,r)&&to.c===goal(ws.index,r))return finish(r,ws.index);
  nextTurn(r);
  broadcast(r,{type:'state',state:state(r)});
  if(r.players[r.turn].bot)setTimeout(()=>botMove(r),650);
  return;
 }

 if(m.type==='wall'){
  if(!r.started||r.over||r.turn!==ws.index||r.remaining[ws.index]<=0)return;
  const w={r:+m.r,c:+m.c,o:m.o==='v'?'v':'h'};
  if(w.r<0||w.c<0||w.r>=r.n-1||w.c>=r.n-1||(w.o==='h'&&w.r===0)||(w.o==='v'&&w.c===0))return send(ws,{type:'error',message:'Стены нельзя ставить на крайнюю линию поля'});
  const overlap=r.walls.some(x=>
   x.r===w.r&&x.c===w.c||
   (x.o===w.o&&(w.o==='h'?x.r===w.r&&Math.abs(x.c-w.c)<=1:x.c===w.c&&Math.abs(x.r-w.r)<=1))||
   (x.o!==w.o&&x.r===w.r&&x.c===w.c)
  );
  if(overlap)return send(ws,{type:'error',message:'Здесь нельзя поставить стену'});
  r.walls.push(w);
  if(r.positions.some((p,i)=>p&&!hasPath(r,i))){
   r.walls.pop();
   return send(ws,{type:'error',message:'Нельзя полностью перекрывать путь'});
  }
  r.remaining[ws.index]--;
  nextTurn(r);
  broadcast(r,{type:'state',state:state(r)});
  if(r.players[r.turn].bot)setTimeout(()=>botMove(r),650);
  return;
 }

 if(m.type==='surrender')return finish(r,r.mode===2?1-ws.index:null);

 if(m.type==='rematch'){
  if(!r.over||!r.players[ws.index])return;
  r.players[ws.index].rematch=true;
  broadcast(r,{type:'rematchStatus',waiting:true,waitingIndex:ws.index,player:r.players[ws.index].name});
  if(r.players.length===r.mode&&r.players.every(p=>p.rematch)){
   clearInterval(r.timer);
   r.players.forEach(p=>{p.rematch=false;p.eliminated=false});
   r.walls=[];
   r.positions=(r.mode===4?[[0,5],[10,5],[5,0],[5,10]]:[[8,4],[0,4]]).map(([row,col])=>({r:row,c:col}));
   r.remaining=Array(r.mode===4?4:2).fill(r.mode===4?7:10);
   r.turn=0;
   r.winner=null;
   r.over=false;
   r.started=true;
   startTurnClock(r);
   broadcast(r,{type:'state',state:state(r),message:'РЕВАНШ! Новый матч начался'});
   broadcast(r,{type:'rematchStarted'});
  }
  return;
 }

 if(m.type==='declineRematch'){
  if(r.over){
   const hadWaiting=r.players.some(p=>p.rematch);
   r.players.forEach((p,i)=>{
    if(hadWaiting&&i!==ws.index&&p.ws)send(p.ws,{type:'rematchDeclined',message:'Соперник отказался от реванша'});
    p.rematch=false;
   });
  }
  return;
 }
}

wss.on('connection',ws=>{
 ws.on('message',raw=>{
  try{action(ws,JSON.parse(raw))}
  catch(e){send(ws,{type:'error',message:'Ошибка команды'})}
 });
 ws.on('close',()=>{
  const qi=queue.findIndex(q=>q.ws===ws);
  if(qi>=0)queue.splice(qi,1);
  const r=ws.room;
  if(!r)return;

  if(r.over){
   const hadWaiting=r.players.some(p=>p.rematch);
   if(hadWaiting){
    r.players.forEach((p,i)=>{
     if(i!==ws.index&&p.ws)send(p.ws,{type:'rematchDeclined',message:'Соперник отключился'});
     p.rematch=false;
    });
   }
  }else if(!r.started&&r.players.length===1){
   clearInterval(r.timer);
   rooms.delete(r.code);
  }else{
   r.started=false;
   clearInterval(r.timer);
   broadcast(r,{type:'state',state:state(r),message:'Игрок отключился. Создайте новую комнату.'});
  }
 });
});

server.listen(PORT,async()=>{
 console.log('BLOCK WAR server on '+PORT);
 await databaseReady;
 await setupTelegramWebhook();
});
