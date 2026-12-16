import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
const walk = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)]);
const files = ["server.js", ...["api","src","mcp","public","node_tools"].filter(d=>fs.existsSync(d)).flatMap(walk)].filter(f=>/\.(m?js|ts)$/.test(f));
const graph = new Map(files.map(f=>[f,new Set()]));
const errors=[];
let checkedRoutes=0;
for (const file of files) {
  const ast=ts.createSourceFile(file,fs.readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
  const visit=node=>{
    const spec=(ts.isImportDeclaration(node)||ts.isExportDeclaration(node))?node.moduleSpecifier:ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword?node.arguments[0]:undefined;
    if(spec&&ts.isStringLiteral(spec)){
      const name=spec.text;
      if(file.startsWith("public/")&&name.startsWith("node:")) errors.push(file+": browser imports Node");
      if(name.startsWith(".")){
        const dest=path.normalize(path.join(path.dirname(file),name));
        if(!fs.existsSync(dest)) errors.push(file+": missing import "+dest);
        if(graph.has(dest)) graph.get(file).add(dest);
        if(file.startsWith("src/")&&/^(server\.js|api\/|public\/|mcp\/)/.test(dest)) errors.push(file+": core depends on adapter "+dest);
        if(file.startsWith("public/")&&!dest.startsWith("public/")) errors.push(file+": browser crosses server boundary "+dest);
      }
    }
    if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==="eval")errors.push(file+": eval forbidden");
    if(file==="server.js"&&ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.expression.getText(ast)==="app"&&["get","post","put","patch","delete"].includes(node.expression.name.text)){
      const [route,...handlers]=node.arguments;
      if(route&&ts.isStringLiteral(route)&&route.text.startsWith("/api/profiles")){
        checkedRoutes++;
        if(!handlers.some(h=>ts.isIdentifier(h)&&h.text==="requireAdminForMutation")) errors.push("Unprotected profile route: "+route.text);
      }
    }
    ts.forEachChild(node,visit);
  };
  visit(ast);
}
const active=new Set(),seen=new Set();
function dfs(f){if(active.has(f)){errors.push("Dependency cycle at "+f);return;}if(seen.has(f))return;active.add(f);for(const to of graph.get(f))dfs(to);active.delete(f);seen.add(f);}
for(const f of files)dfs(f);
const edges=[...graph.values()].reduce((n,s)=>n+s.size,0);
if(!edges||!checkedRoutes)errors.push("Architecture check did not inspect real dependencies and protected routes");
if(errors.length){console.error(errors.join("\n"));process.exitCode=1;}else console.log("Architecture verified:",files.length,"modules,",edges,"edges,",checkedRoutes,"protected routes");
