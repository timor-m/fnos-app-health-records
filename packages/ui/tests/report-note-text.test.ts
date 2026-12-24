import { expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ReportNoteText from '../src/components/ReportNoteText.vue';

it('keeps note text and signed URLs intact while separating surrounding punctuation', () => {
  const url = 'https://example.org/view(a)?id=a%2Fb&key=x+y==#page';
  const text = '地址：(' + url + ')。\n备用：www.example.org，另见 http://example.org:8080/资料。';
  const wrapper = mount(ReportNoteText, { props: { text } });
  expect(wrapper.element.textContent).toBe(text);
  const links = wrapper.findAll('a');
  expect(links.map(a => a.attributes('href'))).toEqual([url,'https://www.example.org','http://example.org:8080/资料']);
  for (const link of links) {
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  }
});

it('renders markup, unsupported schemes and malformed URLs as plain text', () => {
  const text = '<img src=x onerror=alert(1)> javascript:alert(1) data:text/html,test ftp://www.example.org a@www.example.org https://?x https://user@example.org';
  const wrapper = mount(ReportNoteText, { props: { text } });
  expect(wrapper.element.textContent).toBe(text);
  expect(wrapper.find('img, a').exists()).toBe(false);
});
