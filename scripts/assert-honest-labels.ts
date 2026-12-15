import {readFileSync,readdirSync} from "node:fs";
import assert from "node:assert/strict";
import ts from "typescript";

const read=(file:string)=>readFileSync(file,"utf8");
const requireLabels=(file:string,area:string,window:RegExp,count:RegExp)=>{
  assert.match(area,window,file+" needs a history window");
  assert.match(area,count,file+" needs a sample size");
};
const replay=read("src/app/replay/Replay.tsx");
assert.match(replay,/Price\/volume replay/i);
requireLabels("replay",replay.match(/<p data-history="replay">.*?<\/p>/)?.[0]??"",/7 days/,/n=\{rows.length\}/);
const template=read("src/almanac/template.ts");
const line=(key:string)=>template.split("\n").find(l=>l.includes(key))??"";
requireLabels("comparison",template,/f\.from.*f\.at/,/f\.matched/);
requireLabels("heat",line("Last hour"),/23 prior hours/,/f\.heatN/);
requireLabels("thin pools",line("Pools under"),/24h/,/f\.thinN/);
requireLabels("districts",line("District shares"),/24h/,/f\.tailN/);
requireLabels("survival",line("Launch survival"),/f\.tracking.*f\.at/,/f\.enrolled/);
requireLabels("marks",line("f.survival.map"),/r\.mark/,/r\.n/);
for(const file of readdirSync("src",{recursive:true,encoding:"utf8"}).filter(f=>f.endsWith(".tsx"))){
  const src=ts.createSourceFile(file,read("src/"+file),ts.ScriptTarget.Latest,true);
  function visit(n:ts.Node){
    if(ts.isJsxText(n)){
      const area=n.parent.getText(src);
      if(/tracking since/i.test(n.text))requireLabels(file,area,/tracking\.since/,/tracking\.tokens/);
      if(/hourly candles/i.test(n.text))requireLabels(file,area,/hourly/,/length/);
      if(/(price\/volume replay|time.lapse|survival|liquidity history|newly ghosted|cohort|historical|past \d+ days|last \d+ days)/i.test(n.text)){
        requireLabels(file,area,/days|hours|since|\d+[hd]\b/i,/n=|\.length|\.tokens/);
      }
    }
    ts.forEachChild(n,visit);
  }
  visit(src);
}
console.log("History windows and sample sizes verified");
