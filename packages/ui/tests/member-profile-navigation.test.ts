import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {flushPromises,mount} from '@vue/test-utils';
import {reactive} from 'vue';
import Page from '../src/pages/settings/MembersSettingsPage.vue';

const mocks=vi.hoisted(()=>({push:vi.fn()}));
const route=reactive({query:{editMember:'synthetic',returnTo:'/overview'}});
vi.mock('vue-router',()=>({useRoute:()=>route,useRouter:()=>({push:mocks.push})}));
const Editor={props:['editMemberId'],emits:['saved'],template:'<button @click="$emit(\'saved\',editMemberId)">保存成员</button>'};
const Header={props:['backTo','backLabel'],template:'<header>{{backLabel}}</header>'};
let wrapper:ReturnType<typeof mount>;
beforeEach(()=>{vi.clearAllMocks();route.query={editMember:'synthetic',returnTo:'/overview'};});
afterEach(()=>wrapper?.unmount());
it('opens the requested member in the existing editor and returns to overview only after saving that member',async()=>{
  wrapper=mount(Page,{global:{stubs:{MemberManager:Editor,SubPageHeader:Header}}});
  expect(wrapper.getComponent(Editor).props('editMemberId')).toBe('synthetic');
  expect(wrapper.getComponent(Header).props()).toMatchObject({backTo:'/overview',backLabel:'返回概览'});
  wrapper.getComponent(Editor).vm.$emit('saved','another');expect(mocks.push).not.toHaveBeenCalled();
  await wrapper.get('button').trigger('click');await flushPromises();expect(mocks.push).toHaveBeenCalledWith('/overview');
});
