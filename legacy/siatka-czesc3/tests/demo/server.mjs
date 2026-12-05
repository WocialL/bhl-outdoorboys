import http from "node:http";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const html = await readFile(new URL("./index.html",import.meta.url),"utf8");
const source = await readFile(new URL("../src/coverage.ts",import.meta.url),"utf8");
const js=stripTypeScriptTypes(source);
const port=3000;
http.createServer((req,res)=>{
  if(req.url==="/"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end(html);}
  else if(req.url==="/coverage.js"){res.writeHead(200,{"Content-Type":"text/javascript; charset=utf-8"});res.end(js);}
  else {res.writeHead(404);res.end("Not found");}
}).listen(port,"127.0.0.1",()=>console.log("Demo Siatka: http://localhost:"+port));
