// Pokrycie jest szacunkiem wizyt w komórkach, nie dowodem przeszukania.
export const LARGE_RES=10, MEDIUM_RES=11, LEAF_RES=12;
export const MAX_LEAF_ACCURACY_METERS=12;
export type Grid = {
  getResolution(cell:string):number;
  cellToParent(cell:string,resolution:number):string;
  cellToChildrenSize(cell:string,resolution:number):number;
  isValidCell(cell:string):boolean;
};
export type Coverage = { sector:string; visited:number; total:number; percent:number; color:string };
const stops: [number,number[]][] = [
  [0,[117,245,32]], [25,[25,105,53]], [60,[245,158,11]], [100,[0,0,0]]
];
export function coverageColor(percent:number):string {
  if(!Number.isFinite(percent))throw new Error("Nieprawidłowe pokrycie");
  const p=Math.max(0,Math.min(100,percent));
  const i=stops.findIndex(([position])=>position>=p);
  const [b,bc]=stops[Math.max(1,i)], [a,ac]=stops[Math.max(1,i)-1];
  const fraction=(p-a)/(b-a);
  return "#"+ac.map((v,j)=>Math.round(v+(bc[j]-v)*fraction).toString(16).padStart(2,"0")).join("");
}
export class CoverageIndex {
  private leaves=new Set<string>();
  private counts=new Map<string,number>();
  private grid:Grid;
  constructor(grid:Grid) {this.grid=grid;}
  visit(cell:string):boolean {
    if(!this.grid.isValidCell(cell)||this.grid.getResolution(cell)!==LEAF_RES||this.leaves.has(cell))return false;
    const parents=[cell,this.grid.cellToParent(cell,MEDIUM_RES),this.grid.cellToParent(cell,LARGE_RES)];
    this.leaves.add(cell);
    for(const parent of parents)this.counts.set(parent,(this.counts.get(parent)??0)+1);
    return true;
  }
  merge(leaves:Iterable<string>):number {
    let added=0;
    for(const leaf of leaves)if(this.visit(leaf))added++;
    return added;
  }
  snapshot():string[]{return [...this.leaves].sort();}
  get(sector:string):Coverage {
    if(!this.grid.isValidCell(sector))throw new Error("Nieprawidłowy sektor H3");
    const res=this.grid.getResolution(sector);
    if(res<LARGE_RES||res>LEAF_RES)throw new Error("Obsługiwane poziomy H3: 10–12");
    const total=res===LEAF_RES?1:this.grid.cellToChildrenSize(sector,LEAF_RES);
    const visited=this.counts.get(sector)??0;
    const percent=100*visited/total;
    return {sector,visited,total,percent,color:coverageColor(percent)};
  }
}
// Korekta manualna dotyczy tylko sektora, na którym ją ustawiono.
// Sama korekta nie dodaje automatycznych wizyt w dzieciach.
export function displayCoverage(auto:Coverage,mode:"CONFIRMED"|"RECHECK"|"INACCESSIBLE"|"AUTO"="AUTO"){
  if(mode==="INACCESSIBLE")return {...auto,displayPercent:null,color:"#808080",mode};
  const percent=mode==="CONFIRMED"?100:mode==="RECHECK"?Math.min(99,auto.percent):auto.percent;
  return {...auto,displayPercent:percent,color:coverageColor(percent),mode};
}
