import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {flushPromises,mount} from '@vue/test-utils';
import Card from '../src/components/MemberProfileCard.vue';
import type {HealthMember} from '../src/types/api';

const member:HealthMember={id:'synthetic',displayName:'合成成员',relationship:'parent',birthDate:'1990-06-16',sex:'female',bloodTypeAbo:'A',bloodTypeRh:'negative',bloodTypeSourceReportId:null,avatarPath:null,permission:'manager',isSelf:false,hidden:false,canManageSharing:false,careAllergies:'合成过敏物\n反应待确认',careHistory:'合成病史',careMedications:'合成长用药',notes:'合成备注\n第二行'};
const Link={name:'RouterLink',props:['to'],template:'<a href="/me/members"><slot/></a>'};
const wrappers:ReturnType<typeof mount>[]=[];
function render(value=member){const wrapper=mount(Card,{props:{member:{...value}},attachTo:document.body,global:{stubs:{RouterLink:Link}}});wrappers.push(wrapper);return wrapper;}
const dialog=()=>document.querySelector<HTMLElement>('[role="dialog"][aria-label="成员资料"]')!;
function values(){return Object.fromEntries([...dialog().querySelectorAll('dl > div')].map(row=>[row.querySelector('dt')!.textContent,row.querySelector('dd')!.textContent]));}
async function open(wrapper:ReturnType<typeof render>){await wrapper.get('[aria-label="查看成员资料"]').trigger('click');await flushPromises();}
beforeEach(()=>{localStorage.clear();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));});
afterEach(()=>{wrappers.splice(0).forEach(wrapper=>wrapper.unmount());vi.useRealTimers();vi.restoreAllMocks();localStorage.clear();document.body.innerHTML='';});

it('shows current member summary and read-only full details, linking managers to the existing editor',async()=>{
  const wrapper=render();
  expect(wrapper.get('.member-profile-summary').text()).toContain('合成成员');
  expect(wrapper.get('.member-profile-summary').text()).toContain('女 · 35岁 · A 型 · Rh 阴性');
  expect(wrapper.get('.member-profile-summary').text()).not.toContain('父母');
  expect(wrapper.text()).not.toContain('合成备注');
  await open(wrapper);
  expect(values()).toMatchObject({'姓名':'合成成员','家庭关系':'父母','出生日期':'1990-06-16','年龄':'35岁','性别':'女','ABO 血型':'A 型','Rh 血型':'阴性','过敏及不良反应':'合成过敏物\n反应待确认','重要病史':'合成病史','长期用药':'合成长用药','备注':'合成备注\n第二行'});
  expect(dialog().querySelector('input,textarea,form')).toBeNull();
  expect(wrapper.getComponent(Link).props('to')).toEqual({path:'/me/members',query:{editMember:'synthetic',returnTo:'/overview'}});
  dialog().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await flushPromises();expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(wrapper.get('[aria-label="查看成员资料"]').element);
});

it('masks text instead of using CSS blur, does not open on eye clicks and retains hiding across member switches',async()=>{
  const wrapper=render();await wrapper.get('[aria-label="隐藏成员资料"]').trigger('click');
  expect(dialog()).toBeNull();expect(wrapper.text()).not.toContain('合成成员');expect(wrapper.html()).not.toContain('1990');
  await open(wrapper);expect(dialog().textContent).not.toContain('合成过敏物');expect(dialog().textContent).not.toContain('合成备注');expect(dialog().innerHTML).not.toContain('1990');
  expect(Object.values(values()).every(value=>value==='••••')).toBe(true);
  await wrapper.setProps({member:{...member,id:'second',displayName:'合成另一成员'}});expect(dialog()).toBeNull();expect(wrapper.text()).not.toContain('合成另一成员');
  await open(wrapper);dialog().querySelector<HTMLButtonElement>('[aria-label="显示成员资料"]')!.click();await flushPromises();
  expect(values()['姓名']).toBe('合成另一成员');expect(wrapper.text()).toContain('合成另一成员');
});

it('viewers have no edit link and blank health information is never described as no allergy',async()=>{
  const wrapper=render({...member,permission:'viewer',birthDate:null,sex:null,bloodTypeAbo:null,bloodTypeRh:null,careAllergies:null,careHistory:null,careMedications:null,notes:null});
  expect(wrapper.text()).toContain('性别未填写 · 年龄未填写');await open(wrapper);
  expect(values()).toMatchObject({'过敏及不良反应':'未填写','出生日期':'未填写','备注':'未填写','ABO 血型':'未填写','Rh 血型':'未填写'});
  expect(dialog().querySelector('footer a')).toBeNull();expect(dialog().textContent).toContain('不代表无已知过敏');
});

it('renders free text as text, and removing management permission removes the edit link immediately',async()=>{
  const wrapper=render({...member,notes:'<img src=x onerror=alert(1)>'});await open(wrapper);
  expect(values()['备注']).toBe('<img src=x onerror=alert(1)>');expect(dialog().querySelector('img')).toBeNull();
  await wrapper.setProps({member:{...member,permission:'viewer'}});expect(dialog().querySelector('footer')).toBeNull();
});

it('persists both hidden and visible choices across remounts without storing profile content',async()=>{
  const first=render();await first.get('[aria-label="隐藏成员资料"]').trigger('click');
  const key='health-records:member-profile-hidden';expect(localStorage.getItem(key)).toBe('true');
  first.unmount();const second=render();expect(second.text()).not.toContain(member.displayName);expect(second.get('[aria-label="显示成员资料"]').attributes('aria-pressed')).toBe('true');
  await open(second);expect(Object.values(values()).every(value=>value==='••••')).toBe(true);
  dialog().querySelector<HTMLButtonElement>('[aria-label="显示成员资料"]')!.click();await flushPromises();expect(localStorage.getItem(key)).toBe('false');
  second.unmount();const third=render();expect(third.text()).toContain('A 型 · Rh 阴性');expect(localStorage.length).toBe(1);expect(localStorage.getItem(key)).not.toContain(member.displayName);
});

it.each([
  ['A',null,'A 型 · Rh 未填写'],
  [null,'negative','ABO 未填写 · Rh 阴性'],
  [null,null,'血型未填写'],
] as const)('shows incomplete blood type %s/%s without inferring missing values',async(abo,rh,expected)=>{
  const wrapper=render({...member,bloodTypeAbo:abo,bloodTypeRh:rh});expect(wrapper.get('.member-profile-summary').text()).toContain(expected);
  await wrapper.get('[aria-label="隐藏成员资料"]').trigger('click');expect(wrapper.get('.member-profile-summary').text()).not.toContain(expected);
});

it('remains usable when browser storage is unavailable',async()=>{
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  vi.spyOn(localStorage,'getItem').mockImplementation(()=>{throw new DOMException('Synthetic storage denial','SecurityError');});
  vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw new DOMException('Synthetic storage denial','SecurityError');});
  const wrapper=render();expect(wrapper.text()).toContain(member.displayName);
  await wrapper.get('[aria-label="隐藏成员资料"]').trigger('click');expect(wrapper.text()).not.toContain(member.displayName);
  await wrapper.get('[aria-label="显示成员资料"]').trigger('click');expect(wrapper.text()).toContain(member.displayName);
});
