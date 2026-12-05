// Wymaga npm install h3-js. Ten adapter jest używany we wspólnym frontendzie.
import { latLngToCell, cellToParent, cellToChildrenSize, getResolution, isValidCell } from "h3-js";
export const h3Grid={cellToParent,cellToChildrenSize,getResolution,isValidCell};
export {latLngToCell};
