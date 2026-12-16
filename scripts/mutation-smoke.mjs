// Small executable mutation baseline. Mutants are isolated; source tree stays unchanged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
const tests=["test/properties.test.js","test/ai_evals.test.js"];
function run(cwd){return spawnSync(process.execPath,["--test",...tests],{cwd,encoding:"utf8",timeout:60000});}
const baseline=run(process.cwd());
if(baseline.status!==0)throw Error("Mutation baseline failed: "+baseline.stdout+baseline.stderr);
const mutants=[
  ["src/contracts.js","new Set(value.topicIndices).size === value.topicIndices.length","true","duplicate indices"],
  ["src/contracts.js","x >= 0 && x < count","x >= 0","out-of-bounds evidence"],
  ["src/ai_quota.js","if (minuteCount >= PER_MINUTE)","if (false)","minute quota"]
];
for(const [file,before,after,label] of mutants){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"wp-mutant-"));
  try{
    for(const dir of ["src","test","evals"])fs.cpSync(dir,path.join(root,dir),{recursive:true});
    fs.copyFileSync("package.json",path.join(root,"package.json"));
    fs.symlinkSync(path.resolve("node_modules"),path.join(root,"node_modules"),"dir");
    const p=path.join(root,file),source=fs.readFileSync(p,"utf8");
    if(!source.includes(before))throw Error("Mutation target drift: "+label);
    fs.writeFileSync(p,source.replace(before,after));
    const result=run(root);
    if(result.status===0)throw Error("Surviving mutant: "+label);
    if(!result.stdout.includes("ERR_ASSERTION"))throw Error("Mutant did not fail on an assertion: "+label+" "+result.stdout+result.stderr);
    console.log("Killed:",label);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
}
console.log(mutants.length+"/"+mutants.length,"targeted mutants killed");
