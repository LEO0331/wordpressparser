// AST-based migration of standalone named HTTP helper imports. Default: dry run.
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
const helpers=new Set(["logServerError","sendSafeError","sendApiError","readAdminKey","requireAdminForMutation","observeRequest","validateGeneration"]);
for(const dir of ["src","test","scripts","mcp"]){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile()||!/\.m?js$/.test(entry.name)||entry.name==="codemod-http.mjs")continue;
    const file=path.join(dir,entry.name),source=fs.readFileSync(file,"utf8");
    const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
    const edits=[];
    for(const node of ast.statements){
      if(!ts.isImportDeclaration(node)||!ts.isStringLiteral(node.moduleSpecifier)||node.moduleSpecifier.text!=="../server.js")continue;
      const bindings=node.importClause?.namedBindings;
      if(!bindings||!ts.isNamedImports(bindings)||node.importClause.name||!bindings.elements.length||!bindings.elements.every(e=>helpers.has((e.propertyName??e.name).text)))continue;
      edits.push([node.moduleSpecifier.getStart(ast),node.moduleSpecifier.end,JSON.stringify("../src/http.js")]);
    }
    if(edits.length){console.log(file,edits.length,"imports");if(process.argv.includes("--write")){let out=source;for(const [start,end,replacement] of edits.reverse())out=out.slice(0,start)+replacement+out.slice(end);fs.writeFileSync(file,out);}}
  }
}
