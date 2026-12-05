import type { Gps, SessionStore, Session, RoomGateway } from "./types.ts";
import type { SearchController } from "./controller.ts";

export const browserGps:Gps={
  watch(onPosition,onError){
    if(!navigator.geolocation){onError("Brak Geolocation API.");return ()=>{};}
    const id=navigator.geolocation.watchPosition(
      p=>onPosition({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp}),
      e=>onError(e.message),
      {enableHighAccuracy:true,maximumAge:0,timeout:15000});
    return ()=>navigator.geolocation.clearWatch(id);
  }
};
// Tylko sesja demonstracyjna. Ślady i alerty zapisuje trwały outbox osoby 4.
export const browserSession:SessionStore={
  async read(){const raw=localStorage.getItem("siatka.session.v1");return raw?JSON.parse(raw):null;},
  async save(s){localStorage.setItem("siatka.session.v1",JSON.stringify(s));},
  async clear(){localStorage.removeItem("siatka.session.v1");}
};
export function bindNetwork(controller:SearchController){
  const update=()=>controller.setOnlineHint(navigator.onLine);
  window.addEventListener("online",update);window.addEventListener("offline",update);
  update();
  return ()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);};
}
// Proponowany kontrakt API, do potwierdzenia z osobą 1.
export function httpRooms(baseUrl:string, verifiedOfflineJoin:(invitation:string,nickname:string)=>Promise<Session>):RoomGateway{
  async function post(path:string,body:unknown):Promise<Session>{
    const response=await fetch(baseUrl+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error("API: "+response.status);
    return response.json();
  }
  return {
    create:input=>post("/rooms",input),
    join:(code,nickname)=>post("/rooms/join",{code,nickname}),
    joinInvitation:verifiedOfflineJoin
  };
}
// Przycisk HTML: pointer + klawiatura, anulowanie po puszczeniu, wyjściu, focus loss.
export function bindSosHold(button:HTMLButtonElement,onSos:()=>Promise<unknown>,onError:(e:unknown)=>void){
  let timer:ReturnType<typeof setTimeout>|null=null;
  let held=false, fired=false;
  function cancel(){if(timer!==null)clearTimeout(timer);timer=null;held=false;}
  function start(){
    if(held)return;
    held=true;fired=false;
    timer=setTimeout(()=>{timer=null;if(held&&!fired){fired=true;void Promise.resolve().then(onSos).catch(onError);}},2000);
  }
  const down=(e:PointerEvent)=>{if(e.isPrimary&&e.button===0)start();};
  const keydown=(e:KeyboardEvent)=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();if(!e.repeat)start();}};
  const keyup=(e:KeyboardEvent)=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();cancel();}};
  button.addEventListener("pointerdown",down);
  button.addEventListener("pointerup",cancel);
  button.addEventListener("pointerleave",cancel);
  button.addEventListener("pointercancel",cancel);
  button.addEventListener("keydown",keydown);
  button.addEventListener("keyup",keyup);
  button.addEventListener("blur",cancel);
  window.addEventListener("blur",cancel);
  return ()=>{cancel();button.removeEventListener("pointerdown",down);button.removeEventListener("pointerup",cancel);button.removeEventListener("pointerleave",cancel);button.removeEventListener("pointercancel",cancel);button.removeEventListener("keydown",keydown);button.removeEventListener("keyup",keyup);button.removeEventListener("blur",cancel);window.removeEventListener("blur",cancel);};
}
