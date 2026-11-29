import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
// 仅从全新临时模拟库生成公开数据；不加载本地 .env，不读取已有业务库。
process.env.OLX_TEST='1'; process.env.OLX_AI_API_KEY='';
process.env.OLX_ADMIN_USERNAME='admin'; process.env.OLX_ADMIN_PASSWORD='admin123';
const { createApp }=await import('../server/src/app.ts');
const output=path.join(root,'web/public/demo'); mkdirSync(output,{recursive:true});
const filename=path.join(output,'seed.sqlite');
const temporaryFile=path.join(output,`seed-${Date.now()}.sqlite`);
// SQLite序列化输出来自全新的内存库，不覆盖、重置或导出已有库。
const h=await createApp({dbPath:':memory:',seedDemo:true});
try {
  h.db.run('DELETE FROM sessions'); h.db.run('DELETE FROM api_keys');
  h.db.run('DELETE FROM audit_logs');
  h.db.raw.exec(`VACUUM INTO '${temporaryFile.replace(/'/g,"''")}'`);
  // VACUUM INTO不能覆盖同名文件，每轮生成独立临时文件，再写入固定发布路径。
} finally { h.close(); }
writeFileSync(filename,readFileSync(temporaryFile));
unlinkSync(temporaryFile);
writeFileSync(path.join(output,'metadata.json'),JSON.stringify({version:1,today:new Date().toISOString().slice(0,10),kind:'simulation',privateData:false}));
const result=spawnSync(process.execPath,[path.join(root,'node_modules/vite/bin/vite.js'),'build','-c','web/vite.config.ts','--mode','pages'],{cwd:root,stdio:'inherit'});
if(result.status!==0) process.exit(result.status??1);
writeFileSync(path.join(root,'web/dist-pages/.nojekyll'),'');
console.log('GitHub Pages 模拟版构建完成');
