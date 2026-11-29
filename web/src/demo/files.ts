import {Buffer} from 'buffer';

/** 图片保留在浏览器内，以可持久保存的数据URL供图片控件读取。 */
export async function adaptFileResponse(method:string,path:string,response:Response,readFile:(url:string)=>Response|Promise<Response>):Promise<Response>{
  if(method!=='POST'||path.split('?')[0]!=='/api/files/upload'||!response.ok)return response;
  const payload=await response.clone().json() as {data?:{url?:string}};
  const url=payload.data?.url;
  if(!url||!/^\/api\/files\/\d+$/.test(url))return response;
  const file=await readFile(url);
  if(!file.ok)throw new Error('图片读取失败，请重新上传');
  const mime=file.headers.get('Content-Type')??'application/octet-stream';
  if(!mime.startsWith('image/'))return response;
  payload.data!.url=`data:${mime};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
  return new Response(JSON.stringify(payload),{status:response.status,headers:{'Content-Type':'application/json; charset=UTF-8'}});
}
