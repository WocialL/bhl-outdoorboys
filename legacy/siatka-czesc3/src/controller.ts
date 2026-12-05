import {createEventId} from "./id.ts";
import { CoverageIndex, LEAF_RES, MEDIUM_RES, MAX_LEAF_ACCURACY_METERS } from "./coverage.ts";
import type { Grid } from "./coverage.ts";
import type { State, Session, RoomGateway, SessionStore, Outbox, Gps, Position, Event, AlertType, ManualMode, Peer } from "./types.ts";

type Deps = {
  rooms: RoomGateway; sessions: SessionStore; outbox: Outbox; gps: Gps;
  cell: (lat:number,lng:number,resolution:number)=>string;
  grid: Grid;
  now?:()=>number; id?:()=>string; online?:boolean;
};
const SAMPLE_MS=10_000, POSITION_MS=60_000, FRESH_MS=30_000, MAX_ACCURACY=35;
const priorities = { TRACE_FOUND:1, PERSON_FOUND:2, RESCUER_SOS:3 } as const;
export class SearchController {
  private state: State;
  private deps: Deps;
  private coverage: CoverageIndex;
  private listeners = new Set<()=>void>();
  private stopWatch: (()=>void)|null=null;
  private timer: ReturnType<typeof setInterval>|null=null;
  private lastSample = -Infinity;
  private lastPublished = -Infinity;
  private lastFixTimestamp = -Infinity;
  private busy=false;
  private sampleInFlight:Promise<void>|null=null;
  private generation=0;
  private trackId:string|null=null;
  constructor(deps:Deps) {
    this.deps=deps;
    this.coverage=new CoverageIndex(deps.grid);
    this.state={session:null,tracking:false,network:deps.online===false?"OFFLINE":"ONLINE_HINT",gpsError:null,lastPosition:null,peers:{},alerts:[],localPending:[],coverageVersion:0,error:null};
  }
  getSnapshot=()=>this.state;
  subscribe=(f:()=>void)=>{this.listeners.add(f); return ()=>{this.listeners.delete(f);};};
  private patch(p:Partial<State>) {this.state={...this.state,...p};this.listeners.forEach(f=>f());}
  private now(){return this.deps.now?.()??Date.now();}
  private id(){return this.deps.id?.()??createEventId();}
  private session(){if(!this.state.session)throw new Error("Najpierw dołącz do pokoju."); return this.state.session;}
  private validate(s:Session){
    if(!s.room.id || !/^[A-Z0-9]{6}$/.test(s.room.joinCode) || !Number.isInteger(s.userId)||s.userId<0||s.userId>65535||!Number.isInteger(s.room.h3Resolution)||s.room.h3Resolution!==MEDIUM_RES) throw new Error("Nieprawidłowa sesja.");
    return s;
  }
  private async activate(get:()=>Promise<Session>) {
    if(this.busy||this.state.session)throw new Error("Najpierw zakończ bieżącą sesję.");
    this.busy=true;
    try{
      const s=this.validate(await get());
      await this.deps.sessions.save(s);
      this.patch({session:s,error:null});
      return s;
    } finally {this.busy=false;}
  }
  async restore(){
    if(this.busy||this.state.session)return this.state.session;
    this.busy=true;
    try{const s=await this.deps.sessions.read();if(s)this.patch({session:this.validate(s)});return s;}
    finally{this.busy=false;}
  }
  createRoom(name:string,nickname:string,originLat:number,originLng:number){
    if(!name.trim()||!nickname.trim()||!Number.isFinite(originLat)||Math.abs(originLat)>90||!Number.isFinite(originLng)||Math.abs(originLng)>180)throw new Error("Uzupełnij nazwę, nick i poprawne IPP.");
    return this.activate(()=>this.deps.rooms.create({name:name.trim(),nickname:nickname.trim(),originLat,originLng}));
  }
  joinRoom(code:string,nickname:string){
    const normalized=code.trim().toUpperCase();
    if(!/^[A-Z0-9]{6}$/.test(normalized)||!nickname.trim())throw new Error("Podaj kod 6 znaków i nick.");
    return this.activate(()=>this.deps.rooms.join(normalized,nickname.trim()));
  }
  joinInvitation(invitation:string,nickname:string){
    if(!invitation.trim()||!nickname.trim())throw new Error("Brak zaproszenia lub nicku.");
    return this.activate(()=>this.deps.rooms.joinInvitation(invitation,nickname.trim()));
  }
  async leaveRoom(){
    if(this.busy)throw new Error("Operacja pokojowa w toku.");
    this.busy=true;
    try{this.stopTracking();await this.deps.sessions.clear();
      this.lastSample=this.lastPublished=this.lastFixTimestamp=-Infinity;
      this.coverage=new CoverageIndex(this.deps.grid);
      this.patch({session:null,lastPosition:null,peers:{},alerts:[],localPending:[],coverageVersion:0,error:null,gpsError:null});
    }finally{this.busy=false;}
  }
  setOnlineHint(online:boolean){
    this.patch({network:online?"ONLINE_HINT":"OFFLINE"});
    if(online)this.kickSync();
  }
  private kickSync(){
    // Brak sieci nie blokuje wywołania P2P; transport ocenia dostępność.
    void this.deps.outbox.requestSync().catch(()=>{});
  }
  startTracking(){
    this.session();
    if(this.busy)throw new Error("Operacja pokojowa w toku.");
    if(this.state.tracking)return;
    const generation=++this.generation;
    this.trackId=createEventId();
    this.lastSample=-Infinity;this.lastPublished=-Infinity;
    this.patch({tracking:true,gpsError:null});
    try {
      this.stopWatch=this.deps.gps.watch(p=>{
        if(generation!==this.generation||!this.state.tracking)return;
        if(!Number.isFinite(p.lat)||Math.abs(p.lat)>90||!Number.isFinite(p.lng)||Math.abs(p.lng)>180||!Number.isFinite(p.timestamp)||!Number.isFinite(p.accuracy)||p.accuracy<0)return;
        if(p.timestamp>(this.now()+5000)||(this.state.lastPosition&&p.timestamp<this.state.lastPosition.timestamp))return;
        this.patch({lastPosition:p,gpsError:null});
        // Pierwsza świeża próbka zapisuje się od razu; kolejne max co 10 s.
        void this.sampleNow().catch(e=>this.patch({error:String(e)}));
      },message=>{if(generation===this.generation)this.patch({gpsError:message});});
      this.timer=setInterval(()=>{void this.sampleNow().catch(e=>this.patch({error:String(e)}));},SAMPLE_MS);
    } catch(e){this.stopTracking();this.patch({gpsError:String(e)});throw e;}
  }
  stopTracking(){
    ++this.generation;
    if(this.timer!==null)clearInterval(this.timer);
    this.timer=null;
    this.stopWatch?.();this.stopWatch=null;
    this.patch({tracking:false});
  }
  private base(s:Session,priority:0|1|2|3){
    return {id:this.id(),roomId:s.room.id,userId:s.userId,timestamp:this.now(),priority};
  }
  private async persist(event:Event){
    await this.deps.outbox.enqueue(event);
    if(this.state.session?.room.id===event.roomId&&this.state.session.userId===event.userId)
      this.patch({localPending:[...this.state.localPending,event.id]});
    this.kickSync();
  }
  // Wywołanie co 10 s. Nie powielamy starej próbki GPS.
  async sampleNow(){
    if(!this.state.tracking)return;
    if(this.sampleInFlight)return this.sampleInFlight;
    const s=this.session(), p=this.state.lastPosition, now=this.now();
    if(!p||now-p.timestamp>FRESH_MS||p.timestamp<=this.lastFixTimestamp||now-this.lastSample<SAMPLE_MS)return;
    const generation=this.generation;
    const publishPosition=now-this.lastPublished>=POSITION_MS;
    const leafH3=p.accuracy<=MAX_LEAF_ACCURACY_METERS?this.deps.cell(p.lat,p.lng,LEAF_RES):null;
    // Rodzica wyprowadzamy z liścia: hierarchia logiczna H3 jest spójna.
    const h3=leafH3?this.deps.grid.cellToParent(leafH3,MEDIUM_RES):this.deps.cell(p.lat,p.lng,MEDIUM_RES);
    const event:Event={...this.base(s,0),kind:"OBSERVATION",position:p,h3,leafH3,trackId:this.trackId??undefined,publishPosition};
    const work=(async()=>{await this.persist(event);
      if(leafH3)this.receiveCoverage(s.room.id,[leafH3]);
      if(generation===this.generation){this.lastSample=now;this.lastFixTimestamp=p.timestamp;if(publishPosition)this.lastPublished=now;}
    })();
    this.sampleInFlight=work;
    try{await work;this.patch({error:null});}finally{if(this.sampleInFlight===work)this.sampleInFlight=null;}
  }
  async alert(type:AlertType,note=""){
    if(this.busy)throw new Error("Operacja pokojowa w toku.");
    const s=this.session(), p=this.state.lastPosition;
    const status=!p?"UNKNOWN":this.now()-p.timestamp>FRESH_MS||p.accuracy>MAX_ACCURACY?"STALE":"FRESH";
    let h3:string|null=null;
    if(p){try{h3=this.deps.cell(p.lat,p.lng,s.room.h3Resolution);}catch{/* Alert nie może zależeć od mapowania H3. */}}
    const event:Extract<Event,{kind:"ALERT"}>={...this.base(s,priorities[type]),kind:"ALERT",alertType:type,position:p,h3,locationStatus:status,note:note.trim().slice(0,140)};
    await this.persist(event);
    this.receiveAlert(event);
    return event;
  }
  async manual(h3:string,mode:ManualMode){
    if(this.busy)throw new Error("Operacja pokojowa w toku.");
    const s=this.session();
    if(!h3.trim())throw new Error("Brak sektora.");
    const event:Event={...this.base(s,0),kind:"MANUAL",h3,mode};
    await this.persist(event);
    return event;
  }
  getSectorCoverage(sector:string){return this.coverage.get(sector);}
  getVisitedLeaves(){return this.coverage.snapshot();}
  receiveCoverage(roomId:string,leaves:Iterable<string>){
    if(roomId!==this.state.session?.room.id)return;
    if(this.coverage.merge(leaves)>0)this.patch({coverageVersion:this.state.coverageVersion+1});
  }
  receivePeer(roomId:string,peer:Peer){
    if(roomId!==this.state.session?.room.id||peer.userId===this.state.session.userId)return;
    const old=this.state.peers[peer.userId];
    if(old&&old.position.timestamp>=peer.position.timestamp)return;
    this.patch({peers:{...this.state.peers,[peer.userId]:peer}});
  }
  receiveAlert(event:Extract<Event,{kind:"ALERT"}>){
    if(event.roomId!==this.state.session?.room.id||this.state.alerts.some(a=>a.id===event.id))return;
    this.patch({alerts:[...this.state.alerts,event]});
  }
  // Tylko potwierdzenie trwałego przyjęcia przez serwer, nie samo wysłanie Bluetooth.
  acknowledge(roomId:string,ids:string[]){
    if(roomId===this.state.session?.room.id){const set=new Set(ids);this.patch({localPending:this.state.localPending.filter(id=>!set.has(id))});}
  }
  destroy(){this.stopTracking();this.listeners.clear();}
}
