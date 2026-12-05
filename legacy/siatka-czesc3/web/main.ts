import {createEventId} from "../src/id.ts";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./style.css";
import * as h3 from "h3-js";
import {SearchController} from "../src/controller.ts";
import {browserGps,bindNetwork,bindSosHold} from "../src/browser.ts";
import {displayCoverage,MAX_LEAF_ACCURACY_METERS} from "../src/coverage.ts";
import {viewportCells} from "./viewport-grid.ts";
import {sampleTestPath,distanceMeters} from "./test-path.ts";
import type {GeoPoint} from "./test-path.ts";
import type {Event,Position,Session,ManualMode,AlertType} from "../src/types.ts";
import {getEvents} from "./storage.ts";
import {createRoomClient} from "./room-sync.ts";
import type {Member} from "./room-sync.ts";
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const demo=new URLSearchParams(location.search).get("mode")==="demo";
let ROOM="";
const origin:[number,number]=[52.31842,20.78511];
let session:Session|null=null;
let roomOrigin:[number,number]=origin;
let members:Member[]=[];
let syncStatus="Oczekiwanie na synchronizację";
let eventsSeen=new Set<string>();
let manualVersions=new Map<string,{timestamp:number;id:string}>();
let events:Event[]=[];
let manual=new Map<string,ManualMode>();
let selected:string|null=null, fixedLevel:number|null=null, drillParent:string|null=null, firstFix=true;
let rendering=false, ready=false;
let drawing=false,savingPath=false,waypoints:GeoPoint[]=[];
let lastGridKey="",manualRevision=0;
const error=(e:unknown)=>{$("gps-status").textContent="Błąd: "+(e instanceof Error?e.message:String(e));};
function applyEvent(e:Event){
 if(e.roomId!==ROOM||eventsSeen.has(e.id))return;
 eventsSeen.add(e.id);events.push(e);
 if(e.kind==="OBSERVATION"&&e.leafH3)controller.receiveCoverage(ROOM,[e.leafH3]);
 if(e.kind==="ALERT")controller.receiveAlert(e);
 if(e.kind==="MANUAL"){
  const old=manualVersions.get(e.h3);
  if(!old||e.timestamp>old.timestamp||(e.timestamp===old.timestamp&&e.id>old.id)){manual.set(e.h3,e.mode);manualVersions.set(e.h3,{timestamp:e.timestamp,id:e.id});manualRevision++;}
 }
}
const client=createRoomClient(demo,e=>{applyEvent(e);scheduleRender();},reply=>{
 if(!session)return;
 for(const e of reply.events)applyEvent(e);
 members=reply.users;
 for(const m of members)if(m.position)controller.receivePeer(ROOM,{userId:m.userId,nickname:m.nickname,position:m.position,via:"SERVER"});
 controller.acknowledge(ROOM,reply.acknowledged);scheduleRender();
},status=>{syncStatus=status;scheduleRender();});
const controller=new SearchController({
 rooms:client.rooms,sessions:client.sessions,outbox:client.outbox,
 gps:browserGps,cell:h3.latLngToCell,grid:h3,online:navigator.onLine
});
const map=L.map("map",{preferCanvas:true,minZoom:4,maxZoom:20}).setView(origin,16);
const tiles=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:20,maxNativeZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
let tileWarning=false;
tiles.on("tileerror",()=>{if(!tileWarning){tileWarning=true;$("banner").textContent="Podkład mapy niedostępny. Heksagony oraz lokalne zapisane dane nadal działają."; }});
const cellsLayer=L.layerGroup().addTo(map), outlines=L.layerGroup().addTo(map), routeLayer=L.layerGroup().addTo(map), markerLayer=L.layerGroup().addTo(map), alertsLayer=L.layerGroup().addTo(map), sketchLayer=L.layerGroup().addTo(map);
const pathEvents=()=>events.filter((e):e is Extract<Event,{kind:"OBSERVATION"}>=>e.kind==="OBSERVATION"&&e.userId===session?.userId).sort((a,b)=>a.timestamp-b.timestamp);
const effectiveLevel=()=>fixedLevel??(map.getZoom()>=18?12:map.getZoom()>=16?11:10);
const label=(r:number)=>({10:"duży",11:"średni",12:"mały"}[r]??"");
function scheduleRender(){if(!ready||rendering)return;rendering=true;requestAnimationFrame(()=>{rendering=false;render();});}
function renderGrid(){
 const res=effectiveLevel(), bounds=map.getBounds();
 const key=[res,bounds.toBBoxString(),selected,drillParent,drawing,controller.getSnapshot().coverageVersion,manualRevision].join("|");
 if(key===lastGridKey)return;
 lastGridKey=key;cellsLayer.clearLayers();outlines.clearLayers();
 const result=viewportCells({south:bounds.getSouth(),north:bounds.getNorth(),west:bounds.getWest(),east:bounds.getEast()},res);
 const visible=new Set(result.cells);
 // Odwiedzone sektory pozostają widoczne również na dużym oddaleniu.
 for(const leaf of controller.getVisitedLeaves()){
  const id=res===12?leaf:h3.cellToParent(leaf,res);
  if(bounds.pad(.15).contains(h3.cellToLatLng(id)))visible.add(id);
 }
 const parents=new Set<string>();
 for(const id of visible){
  const auto=controller.getSectorCoverage(id), d=displayCoverage(auto,manual.get(id));
  const polygon=L.polygon(h3.cellToBoundary(id) as L.LatLngTuple[],{color:selected===id?"#246fe2":"#37644b",weight:selected===id?2:0.7,interactive:!drawing,fillColor:d.color,fillOpacity:d.displayPercent===100?.92:.20+(d.displayPercent??0)/170,dashArray:d.mode==="RECHECK"?"4 3":undefined});
  polygon.bindTooltip(`H3 ${res} • ${d.displayPercent===null?"Niedostępny":d.displayPercent.toFixed(1)+"%"} • ${auto.visited}/${auto.total}`,{sticky:true});
  polygon.on("click",()=>{if(!drawing){selected=id;scheduleRender();}});polygon.addTo(cellsLayer);
  if(res>10)parents.add(h3.cellToParent(id,10));
  if(res>11)parents.add(h3.cellToParent(id,11));
 }
 for(const parent of parents){
  const r=h3.getResolution(parent);
  L.polygon(h3.cellToBoundary(parent) as L.LatLngTuple[],{fill:false,interactive:false,color:r===10?"#23382d":"#5a7762",weight:r===10?2.3:1.4,dashArray:r===10?undefined:"4 3"}).addTo(outlines);
 }
 if(drillParent)L.polygon(h3.cellToBoundary(drillParent) as L.LatLngTuple[],{color:"#1865d1",weight:2.8,fill:false,interactive:false}).addTo(outlines);
 $("level-text").textContent=result.overflow?`H3 ${res} · odwiedzone sektory (przybliż, aby zobaczyć pełną siatkę)`:`H3 ${res} · sektor ${label(res)} · pełny widoczny obszar`;
 document.querySelectorAll<HTMLButtonElement>("[data-level]").forEach(b=>b.classList.toggle("active",b.dataset.level===(fixedLevel===null?"auto":String(fixedLevel))));
}
function render(){
 if(!session)return;
 renderGrid();routeLayer.clearLayers();markerLayer.clearLayers();alertsLayer.clearLayers();
 const pts=pathEvents();
 // Oddzielne ścieżki uczestników i sesji nagrywania, bez łączenia ich punktów.
 const groups=new Map<string,Extract<Event,{kind:"OBSERVATION"}>[]>();
 for(const e of events)if(e.kind==="OBSERVATION"){const key=e.userId+":"+(e.trackId??"old");
  const list=groups.get(key)??[];list.push(e);groups.set(key,list);}
 for(const group of groups.values()){
  group.sort((a,b)=>a.position.timestamp-b.position.timestamp);
  const mine=group[0].userId===session.userId,color=mine?"#246fea":"#7653bd";
  let segment:L.LatLngTuple[]=[],prev:Position|null=null;
  for(const e of group){const p=e.position,q:L.LatLngTuple=[p.lat,p.lng];
   if(prev&&(p.timestamp-prev.timestamp>60000||L.latLng(q).distanceTo(L.latLng(prev.lat,prev.lng))>1000)){if(segment.length>1)L.polyline(segment,{color,weight:mine?4:3,interactive:false}).addTo(routeLayer);segment=[];}
   segment.push(q);if(mine)L.circleMarker(q,{radius:3,weight:1,color:"#1757ad",fillColor:"#4f9cff",fillOpacity:.9,interactive:false}).addTo(routeLayer);prev=p;
  }
  if(segment.length>1)L.polyline(segment,{color,weight:mine?4:3,interactive:false}).addTo(routeLayer);
 }
 const live=controller.getSnapshot().lastPosition??pts.at(-1)?.position;
 if(live){L.circleMarker([live.lat,live.lng],{radius:8,color:"white",weight:2,fillColor:"#1d6fe3",fillOpacity:1}).addTo(markerLayer);L.circle([live.lat,live.lng],{radius:Math.min(live.accuracy,10000),color:"#3582e8",weight:1,fillOpacity:.06}).addTo(markerLayer);}
 const list=$("members");list.replaceChildren();
 for(const m of members){
  const mine=m.userId===session.userId, stale=Date.now()-m.lastSeenAt>20000;
  const row=document.createElement("div");row.className="member";
  const dot=document.createElement("span");dot.className="member-dot"+(stale?" stale":"");row.append(dot);
  const info=document.createElement("div"),name=document.createElement("strong"),desc=document.createElement("small");name.textContent=m.nickname+(mine?" (Ty)":"");
  desc.textContent=(stale?"Brak kontaktu":"Kontakt z serwerem")+" · "+(m.position?"GPS: "+new Date(m.position.timestamp).toLocaleTimeString():"brak pozycji");
  info.append(name,desc);row.append(info);
  if(m.position){const button=document.createElement("button");button.className="secondary";button.textContent="Pokaż";button.onclick=()=>{($<HTMLInputElement>("follow")).checked=false;map.setView([m.position!.lat,m.position!.lng],18);};row.append(button);}
  list.append(row);
  if(!mine&&m.position){const tip=document.createElement("span");tip.textContent=m.nickname+" · "+new Date(m.position.timestamp).toLocaleTimeString();
   L.circleMarker([m.position.lat,m.position.lng],{radius:8,color:"white",weight:2,fillColor:stale?"#808a83":"#7653bd",fillOpacity:1}).bindTooltip(tip,{permanent:true,direction:"top"}).addTo(markerLayer);}
 }
 $("member-count").textContent=String(members.length);
 for(const e of events){if(e.kind==="ALERT"&&e.position){L.circleMarker([e.position.lat,e.position.lng],{radius:8,color:"white",weight:2,fillColor:e.alertType==="TRACE_FOUND"?"#f0ae23":"#c32f36",fillOpacity:1}).bindTooltip(e.alertType).addTo(alertsLayer);}}
 $("count").textContent=String(pts.length);$("cells").textContent=String(controller.getVisitedLeaves().length);
 $("accuracy").textContent=live?`Dokładność: ${Math.round(live.accuracy)} m · ${new Date(live.timestamp).toLocaleTimeString()} `:"Dokładność GPS: —";
 sketchLayer.eachLayer(layer=>{if(layer instanceof L.Path)layer.bringToFront();});
 const gpsCell=$("gps-cell-status");
 if(live){
  const leaf=h3.latLngToCell(live.lat,live.lng,12),coverage=controller.getSectorCoverage(leaf);
  const own=pts.some(e=>e.leafH3===leaf&&e.position.timestamp===live.timestamp);
  const saved=pts.some(e=>e.position.timestamp===live.timestamp);
  const poor=live.accuracy>MAX_LEAF_ACCURACY_METERS;
  gpsCell.className="gps-cell-status "+(poor?"warn":own?"good":"");
  gpsCell.textContent=poor?`Dokładność ${Math.round(live.accuracy)} m przekracza próg ${MAX_LEAF_ACCURACY_METERS} m. ${saved?"Punkt zapisany":"Oczekiwanie na zapis"}; komórka niezaliczona przez ten pomiar.`:own?"Najmniejsza komórka zaliczona przez Twój pomiar (100%).":saved?"Punkt zapisany. Komórka nie została zaliczona przez ten pomiar.":"GPS otrzymany — oczekiwanie na zapis próbki.";
  if(coverage.visited)gpsCell.textContent+=" Wspólny stan tej komórki: 100%.";
  $<HTMLButtonElement>("show-gps-cell").disabled=false;
 }else{gpsCell.className="gps-cell-status";gpsCell.textContent="Brak pomiaru. Uruchom GPS lub zapisz trasę testową.";$<HTMLButtonElement>("show-gps-cell").disabled=true;}
 const body=$("points");body.replaceChildren();
 for(const e of pts.slice(-20).reverse()){const tr=document.createElement("tr");for(const value of [new Date(e.position.timestamp).toLocaleString(),e.position.lat.toFixed(6),e.position.lng.toFixed(6),Math.round(e.position.accuracy)+" m",e.leafH3??"— (za mała dokładność)"]){const td=document.createElement("td");td.textContent=value;tr.append(td);}body.append(tr);}
 const snapshot=controller.getSnapshot();$<HTMLButtonElement>("start").disabled=demo||snapshot.tracking;$<HTMLButtonElement>("stop").disabled=demo||!snapshot.tracking;
 $("gps-status").textContent=demo?"Tryb symulacji — nie pobiera GPS":snapshot.gpsError?"GPS: "+snapshot.gpsError:snapshot.error?"Błąd zapisu: "+snapshot.error:snapshot.tracking?live?"GPS aktywny. Pierwszy pomiar natychmiast, następne co ok. 10 s.":"GPS aktywny — czekam na lokalizację…":"GPS nieaktywny";
 $("storage-status").textContent=`Zapis lokalny: ${events.length} zdarzeń (IndexedDB). ${syncStatus}`;
 if(selected){const auto=controller.getSectorCoverage(selected),d=displayCoverage(auto,manual.get(selected));$("selection").textContent=`H3 ${h3.getResolution(selected)} · ${selected} · ${auto.visited}/${auto.total} · ${d.displayPercent===null?"niedostępny":d.displayPercent.toFixed(2)+"%"}`;$<HTMLButtonElement>("drill").disabled=h3.getResolution(selected)>=12;$<HTMLButtonElement>("up").disabled=h3.getResolution(selected)<=10;$<HTMLSelectElement>("manual").disabled=false;$<HTMLSelectElement>("manual").value=manual.get(selected)??"AUTO";}
 else{$("selection").textContent="Kliknij heksagon na mapie.";$<HTMLButtonElement>("drill").disabled=true;$<HTMLButtonElement>("up").disabled=true;$<HTMLSelectElement>("manual").disabled=true;}
}
function fitCell(id:string){const bounds=L.latLngBounds(h3.cellToBoundary(id) as L.LatLngTuple[]);map.fitBounds(bounds.pad(.2),{maxZoom:20});}
map.on("moveend zoomend resize",scheduleRender);
function renderSketch(){
 sketchLayer.clearLayers();$("map").classList.toggle("drawing",drawing);
 if(waypoints.length>1)L.polyline(waypoints,{color:"#d946ef",weight:4,dashArray:"7 6",interactive:false}).addTo(sketchLayer);
 for(const p of waypoints)L.circleMarker(p,{radius:5,color:"#a21caf",fillColor:"#f5d0fe",fillOpacity:1,interactive:false}).addTo(sketchLayer);
 const distance=waypoints.slice(1).reduce((sum,p,i)=>sum+distanceMeters(waypoints[i],p),0);
 $("draw-count").textContent=`${waypoints.length} punktów · ${Math.round(distance)} m`;
 $("draw-hint").textContent=savingPath?"Zapisywanie trasy…":drawing?"Klikaj kolejne miejsca na mapie. Kliknij Zapisz i przejdź trasę, aby ją zasymulować.":"Włącz rysowanie, aby wskazać ścieżkę ratownika.";
 for(const [id,disabled] of [["draw-start",drawing||savingPath],["draw-undo",!drawing||!waypoints.length||savingPath],["draw-cancel",!drawing||savingPath],["draw-save",!drawing||waypoints.length<2||savingPath],["simulate",drawing||savingPath]] as [string,boolean][]){$<HTMLButtonElement>(id).disabled=disabled;}
}
map.on("click",(e:L.LeafletMouseEvent)=>{if(demo&&drawing&&!savingPath){
 const p=e.latlng.wrap();if(waypoints.length>=200){$("draw-hint").textContent="Limit 200 punktów kontrolnych.";return;}
 waypoints.push([p.lat,p.lng]);renderSketch();
}});
$<HTMLButtonElement>("draw-start").onclick=()=>{if(!demo)return;drawing=true;waypoints=[];$<HTMLInputElement>("follow").checked=false;renderSketch();scheduleRender();};
$<HTMLButtonElement>("draw-undo").onclick=()=>{waypoints.pop();renderSketch();};
$<HTMLButtonElement>("draw-cancel").onclick=()=>{drawing=false;waypoints=[];renderSketch();scheduleRender();};
async function saveSimulatedPath(points:GeoPoint[]){
 if(!session||!demo)throw new Error("Trasy testowe tylko w pokoju testowym.");
 const trackId=createEventId(),start=Date.now()-(points.length-1)*1000;
 for(let i=0;i<points.length;i++){const [lat,lng]=points[i],leaf=h3.latLngToCell(lat,lng,12),p={lat,lng,accuracy:5,timestamp:start+i*1000};
 const e:Event={id:createEventId(),roomId:ROOM,userId:session.userId,timestamp:p.timestamp,priority:0,kind:"OBSERVATION",position:p,h3:h3.cellToParent(leaf,11),leafH3:leaf,trackId,publishPosition:true};
 await client.outbox.enqueue(e);}
 await client.sync();scheduleRender();
}
$<HTMLButtonElement>("draw-save").onclick=async()=>{
 if(!demo||savingPath)return;
 savingPath=true;renderSketch();
 try{const points=sampleTestPath(waypoints);await saveSimulatedPath(points);drawing=false;waypoints=[];$("banner").textContent=`Zapisano ${points.length} symulowanych próbek. Pokrycie zespołu zachowuje wszystkie unikalne komórki.`;}
 catch(e){$("banner").textContent=e instanceof Error?e.message:String(e);}
 finally{savingPath=false;renderSketch();scheduleRender();}
};
$<HTMLButtonElement>("show-gps-cell").onclick=()=>{const p=controller.getSnapshot().lastPosition??pathEvents().at(-1)?.position;if(!p)return;fixedLevel=12;selected=h3.latLngToCell(p.lat,p.lng,12);drillParent=null;fitCell(selected);scheduleRender();};

controller.subscribe(()=>{const p=controller.getSnapshot().lastPosition;if(p&&(firstFix||$<HTMLInputElement>("follow").checked)){if(firstFix){map.setView([p.lat,p.lng],18);firstFix=false;}else if(map.getCenter().distanceTo([p.lat,p.lng])>15)map.panTo([p.lat,p.lng]);}scheduleRender();});
for(const b of document.querySelectorAll<HTMLButtonElement>("[data-level]"))b.onclick=()=>{fixedLevel=b.dataset.level==="auto"?null:Number(b.dataset.level);drillParent=null;scheduleRender();};
$<HTMLButtonElement>("drill").onclick=()=>{if(!selected)return;const res=h3.getResolution(selected);if(res>=12)return;drillParent=selected;fixedLevel=res+1;fitCell(selected);selected=null;scheduleRender();};
$<HTMLButtonElement>("up").onclick=()=>{if(!selected)return;const res=h3.getResolution(selected);if(res<=10)return;selected=h3.cellToParent(selected,res-1);fixedLevel=res-1;drillParent=null;fitCell(selected);scheduleRender();};
$<HTMLButtonElement>("center").onclick=()=>{const p=controller.getSnapshot().lastPosition??pathEvents().at(-1)?.position;if(p)map.setView([p.lat,p.lng],18);else $("gps-status").textContent="Nie ma zapisanej lokalizacji. Uruchom GPS.";};
$<HTMLButtonElement>("start").onclick=()=>{try{controller.startTracking();}catch(e){error(e);}};
$<HTMLButtonElement>("stop").onclick=()=>controller.stopTracking();
$<HTMLSelectElement>("manual").onchange=async e=>{if(selected)try{await controller.manual(selected,(e.target as HTMLSelectElement).value as ManualMode);}catch(err){error(err);}};
async function report(type:AlertType){const e=await controller.alert(type);$("banner").textContent=`Alert ${e.alertType} zapisany lokalnie; oczekuje na potwierdzenie serwera. Nie wzywa służb.`;}
$<HTMLButtonElement>("trace-alert").onclick=()=>void report("TRACE_FOUND").catch(error);
$<HTMLButtonElement>("person-alert").onclick=()=>void report("PERSON_FOUND").catch(error);
bindSosHold($<HTMLButtonElement>("sos"),()=>report("RESCUER_SOS"),error);
$<HTMLButtonElement>("export").onclick=()=>{const blob=new Blob([JSON.stringify({mode:demo?"SIMULATION":"GPS",events},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=demo?"siatka-symulacja.json":"siatka-gps.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$<HTMLButtonElement>("simulate").onclick=async()=>{
 if(!session||!demo||savingPath)return;savingPath=true;renderSketch();
 try{const root=h3.latLngToCell(session.room.originLat,session.room.originLng,10);
 const all=h3.cellToChildren(root,12),offset=((session.userId-1)*10)%Math.max(1,all.length-13);
 await saveSimulatedPath(all.slice(offset,offset+14).map(leaf=>h3.cellToLatLng(leaf)));
 map.setView([session.room.originLat,session.room.originLng],17);scheduleRender();
 }catch(e){error(e);}finally{savingPath=false;renderSketch();}
};
$<HTMLButtonElement>("show-team").onclick=()=>{
 $<HTMLInputElement>("follow").checked=false;fixedLevel=null;drillParent=null;
 const points:L.LatLngTuple[]=members.flatMap(m=>m.position?[[m.position.lat,m.position.lng] as L.LatLngTuple]:[]);
 for(const leaf of controller.getVisitedLeaves())points.push(h3.cellToLatLng(leaf));
 if(points.length)map.fitBounds(L.latLngBounds(points).pad(.15),{maxZoom:17});else map.setView(roomOrigin,16);
};
let poll:ReturnType<typeof setInterval>|null=null;
async function enterRoom(s:Session){
 session=s;ROOM=s.room.id;roomOrigin=[s.room.originLat,s.room.originLng];
 events=[];eventsSeen.clear();manual.clear();manualVersions.clear();members=[{userId:s.userId,nickname:s.nickname,position:null,lastSeenAt:Date.now()}];
 for(const e of await getEvents(ROOM))applyEvent(e);
 $("lobby").hidden=true;$("room-header").hidden=false;$("room-content").hidden=false;
 $("room-title").textContent=s.room.name;$("my-name").textContent=s.nickname;$("room-code").textContent=s.room.joinCode;
 const last=pathEvents().at(-1)?.position;map.invalidateSize();map.setView(last?[last.lat,last.lng]:roomOrigin,last?18:16);firstFix=!last;
 ready=true;render();bindNetwork(controller);poll=setInterval(()=>void client.sync(),3000);void client.sync();
}
function nick(){const n=$<HTMLInputElement>("nickname").value.trim();if(!n)throw new Error("Wpisz swój nick.");return n;}
async function handleLobby(form:HTMLFormElement,fn:()=>Promise<Session>){
 const buttons=[...document.querySelectorAll<HTMLButtonElement>("#lobby button")];buttons.forEach(b=>b.disabled=true);
 try{const s=await fn();await enterRoom(s);}catch(e){$("lobby-error").textContent=e instanceof Error?e.message:String(e);}finally{buttons.forEach(b=>b.disabled=false);}
}
$<HTMLFormElement>("create-form").onsubmit=e=>{e.preventDefault();void handleLobby(e.currentTarget as HTMLFormElement,()=>controller.createRoom($<HTMLInputElement>("room-name").value,nick(),roomOrigin[0],roomOrigin[1]));};
$<HTMLFormElement>("join-form").onsubmit=e=>{e.preventDefault();void handleLobby(e.currentTarget as HTMLFormElement,()=>controller.joinRoom($<HTMLInputElement>("join-code").value,nick()));};
$<HTMLButtonElement>("pick-origin").onclick=()=>{if(!navigator.geolocation){$("lobby-error").textContent="GPS jest niedostępny";return;}navigator.geolocation.getCurrentPosition(p=>{roomOrigin=[p.coords.latitude,p.coords.longitude];$("origin-label").textContent="IPP: "+roomOrigin.map(x=>x.toFixed(5)).join(", ");},e=>$("lobby-error").textContent=e.message,{enableHighAccuracy:true,timeout:10000});};
$<HTMLButtonElement>("copy-code").onclick=async()=>{if(session)try{await navigator.clipboard.writeText(session.room.joinCode);$("copy-code").textContent="Skopiowano";}catch{$("copy-code").textContent="Skopiuj kod ręcznie";}};
$<HTMLButtonElement>("leave").onclick=async()=>{if(controller.getSnapshot().localPending.length&&!confirm("Są zdarzenia bez potwierdzenia serwera. Po opuszczeniu pokoju pozostaną lokalnie. Kontynuować?"))return;if(poll)clearInterval(poll);ready=false;await controller.leaveRoom();location.reload();};
async function init(){
 const switcher=$<HTMLAnchorElement>("switch-mode");switcher.href=demo?"?mode=gps":"?mode=demo";switcher.textContent=demo?"Wróć do pokojów GPS":"Tryb testowy (osobne pokoje)";
 $("banner").textContent=demo?"SYMULACJA: stwórz lub dołącz do pokoju testowego. Dane nie są pomiarami GPS.":"Tryb GPS · utwórz pokój lub dołącz do akcji. Prototyp lokalny.";
 $("drawing-panel").hidden=!demo;renderSketch();
 const s=await controller.restore();if(s)await enterRoom(s);
}
init().catch(e=>{$("lobby-error").textContent=String(e);error(e);});
