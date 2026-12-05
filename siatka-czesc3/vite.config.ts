import {defineConfig} from "vite";
import {createRoomApi} from "./server/room-api.mjs";
export default defineConfig({
 server:{watch:{ignored:["**/.vs/**"]}},
 plugins:[{
  name:"siatka-local-room-api",
  configureServer(server){server.middlewares.use(createRoomApi());},
  configurePreviewServer(server){server.middlewares.use(createRoomApi());}
 }]
});
