import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {prepareProcessPrintDocument,processExportPrintName} from '../src/utils/process-export-print';
it('prints only the rendered snapshot with internal source links and no application URLs',()=>{
 const source=document.createElement('article');source.className='export-document';
 const text=document.createElement('p');text.textContent='<script>synthetic</script>';source.append(text);
 const link=document.createElement('a');link.href='/events/detail/report/synthetic';link.dataset.source='source-1';link.textContent='[1] 合成来源';source.append(link);
 const other=document.createElement('a');other.href='/events';other.textContent='其他记录';source.append(other);
 const directory=document.createElement('section');directory.id='source-1';directory.textContent='合成来源';source.append(directory);
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 600 155');source.append(svg);
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(source,output);
 expect(output.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 600 155');
 expect(output.querySelector('.export-document')).not.toBeNull();
 expect(output.querySelector('a')!.getAttribute('href')).toBe('#source-1');
 expect(output.querySelectorAll('a')).toHaveLength(1);expect(output.querySelector('script')).toBeNull();
 expect(output.body.textContent).toContain('<script>synthetic</script>');
 expect(output.body.textContent).toContain('不包含原始附件');
 expect(source.querySelector('a')!.getAttribute('href')).toBe('/events/detail/report/synthetic');
});

it('compacts repeated table labels without losing review status or source references',()=>{
 const source=document.createElement('article');source.className='export-document';
 source.innerHTML='<header class="export-document-header"><h2>Synthetic</h2></header><table><thead><tr><th><a data-source="source-2" href="/report">Synthetic long report title</a></th></tr></thead><tbody><tr><td><p>1<small>待核对</small></p><p>未检出<small>未纳入趋势</small></p></td></tr></tbody></table><section class="export-source-directory"><ol><li id="source-2">Synthetic long report title</li></ol></section>';
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(source,output);
 expect(output.querySelector('thead a')!.textContent).toBe('[2]');expect(output.querySelector('thead a')!.getAttribute('href')).toBe('#source-2');
 expect(output.querySelectorAll('sup')).toHaveLength(2);expect(output.body.textContent).toContain('† 待核对；‡ 未纳入趋势');expect(output.querySelector('td')!.textContent).toContain('未检出');
 expect(output.querySelector('header .export-print-note')).not.toBeNull();expect(output.getElementById('source-2')!.textContent).toBe('Synthetic long report title');
 expect(source.querySelector('small')!.textContent).toBe('待核对');
});

it('reserves page margins and safely includes branding, title and page counters',()=>{
 const source=document.createElement('article');
 const header=document.createElement('header');header.className='export-document-header';
 const title=document.createElement('h2');title.textContent='合成健程 "</style><script>synthetic</script>';
 header.append(title);source.append(header);
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(source,output);
 expect(output.title).toMatch(/^健康档案-/);
 expect(output.title).not.toContain('<');
 expect(output.querySelector('.export-document-header h2')).toBeNull();
 expect(source.querySelector('.export-document-header h2')).toBe(title);
 const css=output.querySelector('style')!.textContent!;
 const pageStyles=readFileSync('packages/ui/src/styles/process-export-print.css','utf8');
 expect(pageStyles).toContain('size: A4 portrait');
 expect(pageStyles).toContain('margin: 16mm 12mm 14mm');
 expect(css).toContain('@top-left');expect(css).toContain('background-image: url(');
 expect(css).toContain('@top-right');expect(pageStyles).toContain('counter(page)');expect(pageStyles).toContain('counter(pages)');
 expect(css).not.toContain('</style>');expect(output.querySelector('script')).toBeNull();
 expect(source.querySelector('style')).toBeNull();
});

it('hides chart sources only in print and moves event start time beside its title',()=>{
 const source=document.createElement('article');
 source.innerHTML='<div class="export-chart-sources"><a data-source="source-1">[1]</a></div><section class="export-detail"><h4>合成症状</h4><dl class="export-detail-fields"><div><dt>开始时间</dt><dd><time datetime="2026-01-02T08:09:30">2026-01-02T08:09:30</time></dd></div><div><dt>部位</dt><dd>合成部位</dd></div></dl><table><tr><td><time datetime="2026-01-02T01:10:59Z">raw</time></td></tr></table></section>';
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(source,output);
 expect(output.querySelector('.export-chart-sources')).toBeNull();
 expect(output.querySelector('h4 .export-event-start')!.textContent).toBe('开始于 2026年01月02日 08:09');
 expect(output.querySelector('.export-detail-fields')!.textContent).toBe('部位合成部位');
 expect(output.querySelector('td')!.textContent).toBe('2026年01月02日 09:10');
 expect(source.querySelector('.export-chart-sources')).not.toBeNull();
 expect(source.querySelector('h4')!.textContent).toBe('合成症状');
});

it('omits advisory notice blocks only from print while retaining result review markers',()=>{
 const source=document.createElement('article');
 source.innerHTML='<aside class="export-notice"><p>时间待确认的结果仍保留在明细中，未用于日期趋势。</p><p>部分结果尚待核对或未纳入趋势，请结合原报告确认。</p></aside><table><tbody><tr><td>合成结果<small>待核对</small></td></tr></tbody></table>';
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(source,output);
 expect(output.querySelector('.export-notice')).toBeNull();
 expect(output.body.textContent).not.toContain('未用于日期趋势');
 expect(output.querySelector('td')!.textContent).toContain('合成结果†');
 expect(output.body.textContent).toContain('† 待核对');
 expect(source.querySelector('.export-notice')).not.toBeNull();
});

it('uses a consistent safe filename and snapshot date without duplicating the PDF extension',()=>{
 expect(processExportPrintName('合成健程','2026-01-01T18:00:00Z','合成成员')).toBe('健康档案-合成成员-合成健程-2026-01-02');
 expect(processExportPrintName('合成/标题:报告?','2026-01-01')).toBe('健康档案-成员未填写-合成-标题-报告--2026-01-01');
 expect(processExportPrintName('合成健程','2026-01-01','成员/别名')).toBe('健康档案-成员-别名-合成健程-2026-01-01');
 expect(processExportPrintName('  ','invalid')).toBe('健康档案-成员未填写-健程资料-日期待确认');
 const source=document.createElement('article');source.innerHTML='<header class="export-document-header"><h2>合成健程 · 家庭趋势</h2></header>';
 const output=document.implementation.createHTMLDocument();
 prepareProcessPrintDocument(source,output,{title:'合成健程',generatedAt:'2026-01-01T18:00:00Z',memberName:'合成成员'});
 expect(output.title).toBe('健康档案-合成成员-合成健程-2026-01-02');
 expect(output.title.endsWith('.pdf')).toBe(false);
});
