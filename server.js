const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const rooms = new Map();

const server = http.createServer((req,res)=>{
  let p = decodeURIComponent((req.url || "/").split("?")[0]);
  if (p === "/") p = "/index.html";
  const file = path.join(ROOT, p.replace(/^\/+/, ""));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file,(err,data)=>{
    if(err){res.writeHead(404);return res.end("Not found");}
    const ext=path.extname(file);
    const types={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json"};
    res.writeHead(200,{"Content-Type":types[ext]||"application/octet-stream"});
    res.end(data);
  });
});
const wss = new WebSocketServer({server});

function send(ws,obj){ if(ws && ws.readyState===1) ws.send(JSON.stringify(obj)); }
function broadcast(room,obj){ room.players.forEach(p=>send(p.ws,obj)); }
function code(){return Math.random().toString(36).slice(2,7).toUpperCase();}
function newRoom(mode){
  const n=mode===4?11:9;
  const starts=mode===4?[[0,5],[10,5],[5,0],[5,10]]:[[8,4],[0,4]];
  return {code:code(),mode,n,players:[],walls:[],turn:0,started:false,over:false,deadline:0,timer:null,
    positions:starts.map(([r,c])=>({r,c})),remaining:Array(mode===4?4:2).fill(mode===4?7:10),winner:null};
}
function goal(p,room){
  if(room.mode===2) return p===0?0:room.n-1;
  return Math.floor(room.n/2);
}
function hasWall(room,r1,c1,r2,c2){
  return room.walls.some(w=>{
    if(w.o==="h") return (r1===w.r && r2===w.r+1 || r2===w.r && r1===w.r+1) && (c1===w.c||c1===w.c+1) && c1===c2;
    return (c1===w.c && c2===w.c+1 || c2===w.c && c1===w.c+1) && (r1===w.r||r1===w.r+1) && r1===r2;
  });
}
function neighbors(room,pos){
  const out=[];
  for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
    const r=pos.r+dr,c=pos.c+dc;
    if(r<0||c<0||r>=room.n||c>=room.n||hasWall(room,pos.r,pos.c,r,c)) continue;
    const occupied=room.positions.findIndex((q,i)=>i!==room.turn && q && q.r===r&&q.c===c);
    if(occupied>=0){
      const rr=r+dr,cc=c+dc;
      if(rr>=0&&cc>=0&&rr<room.n&&cc<room.n&&!hasWall(room,r,c,rr,cc)&&!room.positions.some((q,i)=>i!==room.turn&&i!==occupied&&q&&q.r===rr&&q.c===cc)) out.push({r:rr,c:cc});
      else for(const [sr,sc] of [[-dc,dr],[dc,-dr]]){
        const ar=r+sr,ac=c+sc;
        if(ar>=0&&ac>=0&&ar<room.n&&ac<room.n&&!hasWall(room,r,c,ar,ac)&&!room.positions.some((q,i)=>i!==room.turn&&q&&q.r===ar&&q.c===ac)) out.push({r:ar,c:ac});
      }
    } else out.push({r,c});
  }
  return out;
}
function hasPath(room,player){
  const start=room.positions[player]; if(!start) return false;
  const seen=new Set([start.r+","+start.c]),q=[start];
  while(q.length){const p=q.shift(); if(room.mode===2?p.r===goal(player,room):p.r===goal(player,room)&&p.c===goal(player,room)) return true;
    for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){const r=p.r+dr,c=p.c+dc,k=r+","+c;
      if(r<0||c<0||r>=room.n||c>=room.n||seen.has(k)||hasWall(room,p.r,p.c,r,c))continue;
      seen.add(k);q.push({r,c});
    }
  } return false;
}
function state(room){
 return {code:room.code,mode:room.mode,n:room.n,players:room.players.map(p=>({name:p.name})),positions:room.positions,
 walls:room.walls,remaining:room.remaining,turn:room.turn,started:room.started,over:room.over,
 deadline:room.deadline,winner:room.winner};
}
function finish(room,winner){
 room.over=true;room.winner=winner;clearInterval(room.timer);room.timer=null;
 broadcast(room,{type:"state",state:state(room),message:winner===null?"Игра завершена":`${room.players[winner]?.name||"Игрок"} победил!`});
}
function nextTurn(room){
 room.turn=(room.turn+1)%room.players.length;
 room.deadline=Date.now()+30000;
 clearInterval(room.timer);
 room.timer=setInterval(()=>{
   if(!room.started||room.over)return;
   if(Date.now()>=room.deadline){const loser=room.turn;
     if(room.mode===4){room.positions[loser]=null;room.players[loser].eliminated=true;
       const alive=room.players.map((p,i)=>p&&!p.eliminated?i:-1).filter(i=>i>=0);
       if(alive.length<=1)return finish(room,alive[0]??null);
       let tries=0;do{room.turn=(room.turn+1)%room.players.length;tries++;}while(room.players[room.turn].eliminated&&tries<5);
       room.deadline=Date.now()+30000;
       broadcast(room,{type:"state",state:state(room),message:`${room.players[loser].name} не успел — выбыл`});
     } else finish(room,1-loser);
   }
 },250);
}
function action(ws,msg){
 let room=ws.room;
 if(msg.type==="create"){
   const mode=msg.mode===4?4:2;room=newRoom(mode);room.players.push({ws,name:String(msg.name||"Игрок 1").slice(0,18)});ws.room=room;ws.index=0;rooms.set(room.code,room);
   return send(ws,{type:"created",code:room.code,state:state(room)});
 }
 if(msg.type==="join"){
   room=rooms.get(String(msg.code||"").toUpperCase());
   if(!room||room.started||room.players.length>=room.mode)return send(ws,{type:"error",message:"Комната не найдена или уже заполнена"});
   const i=room.players.length;room.players.push({ws,name:String(msg.name||`Игрок ${i+1}`).slice(0,18)});ws.room=room;ws.index=i;
   if(room.players.length===room.mode){room.started=true;room.deadline=Date.now()+30000;nextTurn(room);}
   broadcast(room,{type:"state",state:state(room),message:room.started?"Игра началась!":"Игрок подключился"});
   return;
 }
 if(!room)return send(ws,{type:"error",message:"Сначала создай комнату или войди по коду"});
 if(msg.type==="move"){
   if(!room.started||room.over||room.turn!==ws.index)return;
   const p=room.positions[ws.index],to={r:+msg.r,c:+msg.c};
   if(!p||!neighbors(room,p).some(q=>q.r===to.r&&q.c===to.c))return send(ws,{type:"error",message:"Такой ход невозможен"});
   room.positions[ws.index]=to;
   if(room.mode===2&&to.r===goal(ws.index,room)||room.mode===4&&to.r===goal(ws.index,room)&&to.c===goal(ws.index,room))return finish(room,ws.index);
   nextTurn(room);broadcast(room,{type:"state",state:state(room)});
 }
 if(msg.type==="wall"){
   if(!room.started||room.over||room.turn!==ws.index||room.remaining[ws.index]<=0)return;
   const w={r:+msg.r,c:+msg.c,o:msg.o==="v"?"v":"h"};
   if(w.r<0||w.c<0||w.r>=room.n-1||w.c>=room.n-1)return;
   const overlaps=room.walls.some(x=>x.r===w.r&&x.c===w.c || (x.o===w.o&& (w.o==="h"?x.r===w.r&&Math.abs(x.c-w.c)<=1:x.c===w.c&&Math.abs(x.r-w.r)<=1)) || (x.o!==w.o&&x.r===w.r&&x.c===w.c));
   if(overlaps)return send(ws,{type:"error",message:"Здесь нельзя поставить стену"});
   room.walls.push(w);
   if(room.positions.some((p,i)=>p&&!hasPath(room,i))){room.walls.pop();return send(ws,{type:"error",message:"Нельзя полностью перекрывать путь"});}
   room.remaining[ws.index]--;nextTurn(room);broadcast(room,{type:"state",state:state(room)});
 }
 if(msg.type==="surrender")finish(room,room.players.length===2?1-ws.index:null);
}
wss.on("connection",ws=>{
 ws.on("message",raw=>{try{action(ws,JSON.parse(raw));}catch(e){send(ws,{type:"error",message:"Ошибка команды"});}});
 ws.on("close",()=>{const r=ws.room;if(r&&!r.over){r.started=false;clearInterval(r.timer);broadcast(r,{type:"state",state:state(r),message:"Игрок отключился. Создайте новую комнату."});}});
});
server.listen(PORT,()=>console.log("WallRush server on "+PORT));
