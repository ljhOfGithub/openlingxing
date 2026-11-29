import {it,expect,vi} from 'vitest';
import {adaptFileResponse} from '../web/src/demo/files.ts';
it('把图片转换为刷新后仍可渲染的本地数据URL',async()=>{
  const response=Response.json({ok:true,data:{id:4,url:'/api/files/4',filename:'x.svg'}});
  const read=vi.fn(async()=>new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}}));
  const result=await adaptFileResponse('POST','/api/files/upload?purpose=image',response,read);
  expect((await result.json() as {data:{url:string}}).data.url).toBe('data:image/svg+xml;base64,PHN2Zy8+');
  expect(read).toHaveBeenCalledWith('/api/files/4');
});
it('不改写其他接口或失败上传的响应',async()=>{
  const read=vi.fn();const normal=Response.json({ok:true,data:{url:'/api/files/4'}});const failed=Response.json({ok:false},{status:400});
  expect(await adaptFileResponse('GET','/api/catalog/products',normal,read)).toBe(normal);
  expect(await adaptFileResponse('POST','/api/files/upload',failed,read)).toBe(failed);expect(read).not.toHaveBeenCalled();
});
