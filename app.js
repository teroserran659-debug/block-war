const $=id=>document.getElementById(id);
let ws,mode=2,myIndex=-1,currentState=null,actionMode="move",lastToast="";
function toast(s){$("toast").textContent=s;$("toast").style.display="block";clearTimeout(toast.t);toast.t=setTimeout(()=>$("toast").style.display="none",2200)}
document.querySelectorAll(".mode").forEach(b=>b.onclick=()=>{document.querySelectorAll(".mode").forEach(x=>x.classList.remove("active"));b.classList.add("active");mode=+b.dataset.mode});
function connect(){if(ws&&ws.readyState===1)return;ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host);ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==="created"){myIndex=0;showGame(m.code);render(m.state)}if(m.type==="state")render(m.state,m.message);if(m.type==="error")toast(m.message)};ws.onclose=()=>toast("Соединение потеряно") }
function send(o){if(ws&&ws.readyState===1)ws.send(JSON.stringify(o));else toast("Нет соединения")}
function showGame(code){$("lobby").classList.add("hidden");$("game").classList.remove("hidden");$("code").textContent=code}
$("create").onclick=()=>{connect();const go=()=>send({type:"create",mode,name:$("name").value||"Игрок"});if(ws.readyState===1)go();else ws.addEventListener("open",go,{once:true})};
$("join").onclick=()=>{const code=$("roomcode").value.trim().toUpperCase();if(code.length!==5)return toast("Введи пятизначный код");connect();const go=()=>send({type:"join",code,name:$("name").value||"Игрок"});if(ws.readyState===1)go();else ws.addEventListener("open",go,{once:true})};
function setMode(m){actionMode=m;["moveMode","wallH","wallV"].forEach(id=>$(id).classList.remove("active"));$(m==="move"?"moveMode":m==="h"?"wallH":"wallV").classList.add("active")}
$("moveMode").onclick=()=>setMode("move");$("wallH").onclick=()=>setMode("h");$("wallV").onclick=()=>setMode("v");
function render(s,message){currentState=s;if(!s)return;showGame(s.code);$("status").textContent=message||(!s.started?`Подключено ${s.players.length} из ${s.mode}`:s.over?"Игра окончена":"Игра идёт");$("turnInfo").textContent=s.over?(s.winner===null?"Ничья":`Победитель: ${s.players[s.winner]?.name}`):s.started?(s.turn===myIndex?"Твой ход":"Ходит "+(s.players[s.turn]?.name||"игрок")):"Ожидаем остальных игроков";
$("players").innerHTML=s.players.map((p,i)=>`<div class="player ${i===s.turn&&!s.over?"current":""}"><b>${p.name}</b><br>Стены: ${s.remaining[i]??0}${s.positions[i]===null?" · выбыл":""}</div>`).join("");
const b=$("board");b.style.gridTemplateColumns=`repeat(${s.n},1fr)`;b.innerHTML="";
for(let r=0;r<s.n;r++)for(let c=0;c<s.n;c++){const cell=document.createElement("div");cell.className="cell";if(s.mode===2&&((r===0&&myIndex===0)||(r===s.n-1&&myIndex===1)))cell.classList.add("goal");if(s.mode===4&&r===Math.floor(s.n/2)&&c===Math.floor(s.n/2))cell.classList.add("goal");
const pi=s.positions.findIndex(p=>p&&p.r===r&&p.c===c);if(pi>=0){const pawn=document.createElement("div");pawn.className="pawn p"+pi;cell.append(pawn)}
s.walls.forEach(w=>{if(w.r===r&&w.c===c){const el=document.createElement("div");el.className="wall "+w.o;cell.append(el)}});
cell.onclick=()=>{if(!s.started||s.over||s.turn!==myIndex)return toast("Сейчас не твой ход");if(actionMode==="move")send({type:"move",r,c});else send({type:"wall",r,c,o:actionMode})};b.append(cell)}
}
setInterval(()=>{if(!currentState||!currentState.started||currentState.over)return;const left=Math.max(0,Math.ceil((currentState.deadline-Date.now())/1000));$("time").textContent=left},200);
$("surrender").onclick=()=>{if(confirm("Точно сдаться?"))send({type:"surrender"})};
$("copy").onclick=()=>{navigator.clipboard?.writeText($("code").textContent).then(()=>toast("Код скопирован")).catch(()=>toast("Код: "+$("code").textContent))};
$("back").onclick=()=>{if(ws)ws.close();location.reload()};
