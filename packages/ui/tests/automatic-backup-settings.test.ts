import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import AutomaticBackupSettings from '../src/components/AutomaticBackupSettings.vue';
const mocks=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request:(...args:unknown[])=>mocks.request(...args)}));
const initial={settings:{enabled:false,frequency:'daily',weekday:0,time:'02:00',timeZone:'Asia/Shanghai',retain:7,rootId:'default'},nextAt:null,directory:'/data/backups/full',roots:[{id:'default',label:'默认备份目录',path:'/data/backups/full'},{id:'docker-backups',label:'独立备份目录',path:'/backups'}],deployment:'docker',latest:null,lastSuccess:null,busy:false};
beforeEach(()=>{vi.useFakeTimers();mocks.request.mockReset();mocks.request.mockImplementation(async()=>structuredClone(initial));});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('shows full backup scope, preserves all labels and saves the selected schedule and independent mount',async()=>{
 const page=mount(AutomaticBackupSettings);await flushPromises();
 expect(page.text()).toContain('全部档案、报告原件、附件、配置和密钥');expect(page.text()).toContain('/backups');expect(page.text()).not.toContain('飞牛');
 vi.stubGlobal('matchMedia', () => ({ matches: false }));
 async function choose(field: string, label: string) {
   await page.get(`button[aria-label="${field}"]`).trigger('click');
   const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.form-select-option'))
     .find(button => button.textContent?.trim() === label);
   expect(option).toBeDefined();
   option!.click();
   await flushPromises();
 }
 await page.get('input[type=checkbox]').setValue(true);
 await choose('备份频率', '每周');
 await choose('星期', '周二');
 await page.get('input[type=time]').setValue('03:45');
 await choose('保留成功备份', '最近 14 份');
 await choose('保存位置', '独立备份目录 · /backups');
 await page.find('form').trigger('submit');await flushPromises();
 const call=mocks.request.mock.calls.find(c=>c[1]?.method==='PUT')!;
 expect(JSON.parse(call[1].body)).toMatchObject({enabled:true,frequency:'weekly',weekday:2,time:'03:45',retain:14,rootId:'docker-backups'});
 expect(page.text()).toContain('自动备份设置已保存');page.unmount();
});
it('run once queues a task and polls until completion without resubmitting, then stops polling on unmount',async()=>{
 let state:any=structuredClone(initial);
 mocks.request.mockImplementation(async(path:string)=>path.endsWith('/run')?{id:'task'}:state);
 const page=mount(AutomaticBackupSettings);await flushPromises();
 state={...state,latest:{id:'task',status:'running',phase:'copying',createdAt:Date.now(),finishedAt:null,errorCode:null,sizeBytes:null},busy:true};
 await page.findAll('button').find(b=>b.text()==='立即运行一次')!.trigger('click');await flushPromises();
 expect(page.text()).toContain('写入暂时受限');expect(page.text()).toContain('关闭页面后仍会继续执行');
 expect(page.findAll('button').find(b=>b.text()==='立即运行一次')!.attributes('disabled')).toBeDefined();
 state={...state,latest:{...state.latest,status:'succeeded',phase:'completed',finishedAt:Date.now(),sizeBytes:1024},busy:false};
 await vi.advanceTimersByTimeAsync(5000);await flushPromises();expect(page.emitted('completed')).toHaveLength(1);
 expect(mocks.request.mock.calls.filter(c=>c[0].endsWith('/run'))).toHaveLength(1);
 page.unmount();const count=mocks.request.mock.calls.length;await vi.advanceTimersByTimeAsync(10000);expect(mocks.request.mock.calls).toHaveLength(count);
});
it('shows actionable mount failure without leaking error codes and retains settings after save failure',async()=>{
 mocks.request.mockImplementation(async(_path:string,options?:{method?:string})=>{if(options?.method==='PUT')throw Error('目录不可写');return {...structuredClone(initial),deployment:'fnos',latest:{id:'failed',status:'failed',phase:'failed',errorCode:'BACKUP_DESTINATION_UNAVAILABLE',createdAt:Date.now(),finishedAt:Date.now(),sizeBytes:null}};});
 const page=mount(AutomaticBackupSettings);await flushPromises();expect(page.text()).toContain('授予应用读写权限');expect(page.text()).toContain('重新选择目录');expect(page.text()).not.toContain('BACKUP_DESTINATION_UNAVAILABLE');
 await page.find('input[type=time]').setValue('04:00');await page.find('form').trigger('submit');await flushPromises();expect(page.text()).toContain('目录不可写');expect((page.find('input[type=time]').element as HTMLInputElement).value).toBe('04:00');page.unmount();
});
