import {readFileSync, readdirSync, existsSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {PNG} from "pngjs";

const read=(file:string)=>readFileSync(file,"utf8");
function check(ok:boolean,label:string){
  if(!ok)throw new Error("Submission check failed · "+label);
  console.log("OK",label);
}
function git(...args:string[]){
  return execFileSync("git",args,{encoding:"utf8",maxBuffer:128*1024*1024,stdio:["ignore","pipe","ignore"]});
}
const readme=read("README.md");
for(const title of ["Setup","How CoinGecko API is used","How Solana is used","Screenshots","Attribution","Honest limitations","Model credits"]){
  check(readme.split("\n").some(line=>line.trim().toLowerCase()==="## "+title.toLowerCase()),title);
}
const example=read(".env.example");
const keyPattern=/CG-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9]{12,}|(?:COINGECKO|GROQ)_API_KEY[ \t]*=[ \t]*["']?[A-Za-z0-9_-]{10,}/;
check(!keyPattern.test(example)&&/^COINGECKO_API_KEY=$/m.test(example),"blank example credential");
const forbidden=(s:string)=>s.split("\n").some(p=>/(^|\/)\.env(?!\.example$)|\.sqlite($|-)/.test(p));
check(!forbidden(git("ls-files"))&&!forbidden(git("log","--all","--name-only","--pretty=format:")),"no tracked credentials or SQLite files");
const key=existsSync(".env.local")?read(".env.local").match(/^COINGECKO_API_KEY[ \t]*=[ \t]*["']?([^"'\s]+)/m)?.[1]:undefined;
for(const args of [["log","--all","-p","--no-ext-diff"],["diff","HEAD"]]){
  const contents=git(...args);
  check(!keyPattern.test(contents)&&(!key||!contents.includes(key)),"credential scan · "+args[0]);
}
const excluded=["co-authored"+"-by","generated"+" with","noreply@"+"anthropic"];
const messages=git("log","--all","--format=%B").toLowerCase();
check(excluded.every(s=>!messages.includes(s)),"commit metadata");
check(/^## main\.\.\.origin\/main\s*$/m.test(git("status","-sb"))&&git("rev-parse","HEAD")===git("rev-parse","origin/main"),"main synced to origin/main");
check(read("src/app/layout.tsx").includes("<Attribution")&&read("src/client/Attribution.tsx").includes("On-chain data provided by GeckoTerminal"),"data credit in footer");
const media=readdirSync("docs/media").filter(f=>f.endsWith(".png"));
check(media.length>=2&&media.length<=4&&media.every(file=>{
  const img=PNG.sync.read(readFileSync("docs/media/"+file));
  return img.width>=800&&img.height>=500&&readme.includes("docs/media/"+file);
}),"documented Playwright captures");
check(existsSync("docs/DEMO.md"),"demo script");
execFileSync("pnpm",["tsx","scripts/assert-honest-labels.ts"],{stdio:"inherit"});
execFileSync("pnpm",["build"],{stdio:"inherit"});
console.log("Submission verified");
