import {describe,it,expect} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {allRoutes,GROUP_MAP} from '../web/src/app/router.tsx';
import {ALL_PERMISSION_CODES} from '../shared/permissions.ts';
describe('全菜单登记检查',()=>{
  it('每个入口路径、权限、组件和分组有效且不重复',()=>{
    const paths=allRoutes.map(r=>r.path);
    expect(paths.length).toBeGreaterThan(100);expect(new Set(paths).size).toBe(paths.length);
    for(const route of allRoutes){expect(route.component,route.path).toBeTruthy();expect(GROUP_MAP[route.group],route.path).toBeTruthy();if(route.perm)expect(ALL_PERMISSION_CODES,route.path).toContain(route.perm);}
    mkdirSync('artifacts/loop-20261129',{recursive:true});
    writeFileSync('artifacts/loop-20261129/menu-inventory.json',JSON.stringify(allRoutes.map(r=>({path:r.path,name:r.name,group:r.group,permission:r.perm})),null,2));
  });
});
