import * as h3 from "h3-js";
export type GeoPoint=[number,number];
const RAD=Math.PI/180;
export function distanceMeters(a:GeoPoint,b:GeoPoint){
 const dLat=(b[0]-a[0])*RAD,dLng=(b[1]-a[1])*RAD;
 const k=Math.sin(dLat/2)**2+Math.cos(a[0]*RAD)*Math.cos(b[0]*RAD)*Math.sin(dLng/2)**2;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(k)));
}
// Uzupełnia linię rysowaną przez użytkownika próbkami co najwyżej ~6m.
// To wyłącznie dane symulacyjne, nigdy nie zastępują faktycznego GPS.
export function sampleTestPath(waypoints:GeoPoint[],stepMeters=6,maxPoints=1000):GeoPoint[]{
 if(waypoints.length<2)throw new Error("Dodaj co najmniej dwa punkty.");
 if(!Number.isFinite(stepMeters)||stepMeters<=0)throw new Error("Nieprawidłowy odstęp próbek.");
 for(const p of waypoints)if(!p.every(Number.isFinite)||Math.abs(p[0])>85||Math.abs(p[1])>180)throw new Error("Pozycja poza mapą.");
 const points:GeoPoint[]=[waypoints[0]];
 for(let i=1;i<waypoints.length;i++){
  const a=waypoints[i-1],b=waypoints[i];
  const lngDelta=((b[1]-a[1]+540)%360)-180;
  const count=Math.max(1,Math.ceil(distanceMeters(a,b)/stepMeters));
  if(points.length+count>maxPoints)throw new Error("Trasa jest za długa: narysuj krótki odcinek do około 6 km.");
  for(let j=1;j<=count;j++){const f=j/count;points.push([a[0]+(b[0]-a[0])*f,((a[1]+lngDelta*f+540)%360)-180]);}
 }
 return points;
}
export function cellsOnTestPath(waypoints:GeoPoint[]){
 return new Set(sampleTestPath(waypoints).map(p=>h3.latLngToCell(p[0],p[1],12)));
}
