import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import assert from 'node:assert/strict';
import { agentToolDefinitions } from '../packages/server/services/agent-tools.service';
const root='packages/server/routes/api';
function walk(path:string):string[]{return readdirSync(path,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(path,entry.name)):[join(path,entry.name)]);}
const inventory=JSON.parse(readFileSync('docs/design/MCP_CAPABILITY_COVERAGE.json','utf8')) as {routes:Array<{route:string;kind:string;tools:string[];note:string}>;additionalActions:Record<string,string[]>};
const names=new Set([...agentToolDefinitions().map(tool=>tool.name),'get_operation','list_operations']);
const actual=walk(root).filter(path=>path.endsWith('.ts')).map(path=>relative(root,path).slice(0,-3)).sort();
assert.deepEqual(inventory.routes.map(row=>row.route).sort(),actual,'API 盘点已变化，请更新 MCP 能力映射');
for(const row of inventory.routes){assert.ok(row.tools.length||row.kind==='application_only',row.route);assert.ok(row.note,row.route);for(const tool of row.tools)assert.ok(names.has(tool),`${row.route}: ${tool} 不存在`);}
for(const [action,tools] of Object.entries(inventory.additionalActions))for(const tool of tools)assert.ok(names.has(tool),`${action}: ${tool} 不存在`);
const mapped=new Set([...inventory.routes.flatMap(row=>row.tools),...Object.values(inventory.additionalActions).flat()]);
assert.deepEqual([...names].filter(name=>!mapped.has(name)),[],'存在未登记的 MCP 工具');
assert.equal(agentToolDefinitions().length,new Set(agentToolDefinitions().map(tool=>tool.name)).size,'工具名重复');
console.log(`MCP coverage: ${actual.length} routes, ${names.size} tools; ${inventory.routes.filter(row=>row.kind==='application_only').length} documented application-only routes`);
