import * as h3 from "h3-js";
export type ViewBounds={south:number;north:number;west:number;east:number};
const R=6371000, RAD=Math.PI/180;
function normalize(lng:number){return ((lng+180)%360+360)%360-180;}
// Współrzędne również przy zmianie zoomu przypisujemy do globalnej siatki H3.
// Nie tworzymy nowej siatki względem środka ekranu.
export function viewportCells(bounds:ViewBounds,res:number,maxCells=3000):{cells:string[];overflow:boolean}{
 const {south,north,west,east}=bounds;
 if(![south,north,west,east].every(Number.isFinite)||north<=south||east<=west)return {cells:[],overflow:false};
 const edge=h3.getHexagonEdgeLengthAvg(res,"m");
 // Zapas 18% widoku plus rozmiar komórki, żeby objąć także przecięte brzegi.
 const marginLat=Math.max((north-south)*.18,edge*2/R/RAD);
 const mid=Math.max(-85,Math.min(85,(north+south)/2));
 const marginLng=Math.max((east-west)*.18,edge*2/R/RAD/Math.cos(mid*RAD));
 const s=Math.max(-89.99,south-marginLat),n=Math.min(89.99,north+marginLat);
 const span=east-west+2*marginLng;
 if(span>=359.9||n<=s)return {cells:[],overflow:true};
 const area=R*R*span*RAD*Math.abs(Math.sin(n*RAD)-Math.sin(s*RAD));
 // Ostrożny szacunek; unikamy generowania masywnej siatki przy oddaleniu.
 if(area/h3.getHexagonAreaAvg(res,"m2")*1.35>maxCells)return {cells:[],overflow:true};
 const w=normalize(west-marginLng),e=w+span;
 const parts=e<=180?[[w,e]]:[[w,180],[-180,e-360]];
 const set=new Set<string>();
 for(const [left,right] of parts){
  if(right-left<1e-10)continue;
  for(const cell of h3.polygonToCells([[s,left],[s,right],[n,right],[n,left]],res))set.add(cell);
 }
 // Przy bardzo dużym zoomie dodajemy komórkę pod środkiem oraz sąsiadów.
 const center=h3.latLngToCell(mid,normalize((west+east)/2),res);
 for(const cell of h3.gridDisk(center,1))set.add(cell);
 return set.size>maxCells?{cells:[],overflow:true}:{cells:[...set].sort(),overflow:false};
}
