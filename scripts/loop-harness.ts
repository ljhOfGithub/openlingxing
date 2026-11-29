import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const round=process.argv[2]??new Date().toISOString().replace(/[:.]/g,'-');
if(!/^[a-zA-Z0-9_-]+$/.test(round))throw new Error('轮次只允许字母、数字、短横线和下划线');
const output=path.join(root,'artifacts/loop-20261129',round);mkdirSync(output,{recursive:true});
const phases=[
  ['类型检查',['npm','run','typecheck']],
  ['原生业务回归',['npm','test','--','--reporter=default','--reporter=json',`--outputFile=${path.join(output,'native-tests.json')}`]],
  ['完整版构建',['npm','run','build']],
  ['模拟数据与Pages构建',['node','scripts/build-pages.ts']],
  ['浏览器SQLite业务回归',['npx','vitest','run','--config','vitest.pages.config.ts','--reporter=default','--reporter=json',`--outputFile=${path.join(output,'browser-tests.json')}`]],
] as const;
const results:Array<{name:string;exitCode:number;ms:number;log:string}>=[];
for(const [name,[command,...args]]of phases){
  console.log(`[loop:${round}] ${name}`);const started=Date.now();
  const result=spawnSync(command,args,{cwd:root,encoding:'utf8',maxBuffer:30*1024*1024});
  const log=path.join(output,`${results.length+1}.log`);writeFileSync(log,(result.stdout??'')+(result.stderr??'')+(result.error?.message??''));
  results.push({name,exitCode:result.status??1,ms:Date.now()-started,log:path.relative(root,log)});
  writeFileSync(path.join(output,'result.json'),JSON.stringify({round,completed:results.length===phases.length,results},null,2));
  if(result.status!==0){console.error(`${name}失败，证据：${log}`);process.exit(result.status??1);}
}
console.log(`Loop ${round} 自动检查通过；实际Chrome操作和OCR另行登记，未冒充已执行。`);
