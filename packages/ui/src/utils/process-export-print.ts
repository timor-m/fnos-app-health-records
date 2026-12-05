import {formatProcessPrintDate} from './process-export-date';
import appIcon from '../assets/app-icon.png?inline';
import printStyles from '../styles/process-export-print.css?raw';
export function processExportPrintName(title:string,generatedAt:string,memberName:string='成员未填写'){
 const safePart=(value:string,fallback:string,limit:number)=>Array.from(value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g,'-').replace(/\s+/g,' ').trim().replace(/[. ]+$/g,'')).slice(0,limit).join('')||fallback;
 const safeTitle=safePart(title,'健程资料',50),safeMember=safePart(memberName,'成员未填写',20);
 const date=new Date(generatedAt);
 const day=Number.isFinite(date.getTime())?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date):'日期待确认';
 // Chrome adds .pdf when saving; keep the document title extension-free.
 return '健康档案-'+safeMember+'-'+safeTitle+'-'+day;
}
/** Copy the confirmed, fully rendered snapshot; never inject source text as HTML. */
export function prepareProcessPrintDocument(source:HTMLElement,target:Document,metadata?:{title:string;generatedAt:string;memberName?:string}){
 const heading=source.querySelector('.export-document-header h2')?.textContent?.trim()||'健程资料';
 target.title=processExportPrintName(metadata?.title||heading,metadata?.generatedAt||source.querySelector('time[datetime]')?.getAttribute('datetime')||new Date().toISOString(),metadata?.memberName);
 // Encode every code point so source titles cannot terminate a CSS string.
 const cssString=(value:string)=>'"'+Array.from(value,char=>'\\'+char.codePointAt(0)!.toString(16)+' ').join('')+'"';

 const style=target.createElement('style');style.textContent=printStyles+'\n@page { @top-left { background-image: url('+cssString(appIcon)+'); } @top-right { content: '+cssString(heading)+'; } }';target.head.appendChild(style);
 const article=target.importNode(source,true) as HTMLElement;
 // The running page header already carries the title on every printed page.
 article.querySelector('.export-document-header h2')?.remove();
 for(const sources of Array.from(article.querySelectorAll('.export-chart-sources')))sources.remove();
 for(const time of Array.from(article.querySelectorAll('time[datetime]')))time.textContent=formatProcessPrintDate(time.getAttribute('datetime')||'');
 for(const text of Array.from(article.querySelectorAll('[data-print-text]')))text.textContent=text.getAttribute('data-print-text');
 for(const tick of Array.from(article.querySelectorAll('.date-tick text,.date-caption')))tick.textContent=formatProcessPrintDate(tick.textContent||'');
 for(const detail of Array.from(article.querySelectorAll('.export-detail'))){
  const fields=detail.querySelector('.export-detail-fields'),title=detail.querySelector('h4');
  if(!fields||!title)continue;
  for(const field of Array.from(fields.children)){
   if(field.querySelector('dt')?.textContent?.trim()!=='开始时间')continue;
   const subtitle=target.createElement('small');subtitle.className='export-event-start';
   subtitle.textContent='开始于 '+(field.querySelector('dd')?.textContent||'时间待确认');
   title.appendChild(subtitle);field.remove();
  }
  if(!fields.children.length)fields.remove();
 }

 for(const control of Array.from(article.querySelectorAll('.visit-summary-actions,.visit-background-edit,.visit-summary-status,.export-notice')))control.remove();
 for(const link of Array.from(article.querySelectorAll('a'))){
  const reference=link.getAttribute('data-source');
  if(reference&&/^source-\d+$/.test(reference)){link.setAttribute('href','#'+reference);if(link.closest('thead'))link.textContent='['+reference.slice(7)+']';}
  else link.replaceWith(...Array.from(link.childNodes));
 }
 let marked=false;
 for(const status of Array.from(article.querySelectorAll('td small'))){const text=status.textContent?.trim();if(text!=='待核对'&&text!=='未纳入趋势')continue;const marker=target.createElement('sup');marker.className='export-review-marker';marker.textContent=text==='待核对'?'†':'‡';marker.title=text;status.replaceWith(marker);marked=true;}
 const note=target.createElement('p');note.className='export-print-note';note.textContent=(marked?'† 待核对；‡ 未纳入趋势。 ':'')+'来源编号对应文末目录，原件请在应用内查看。本文件不包含原始附件。';
 const header=article.querySelector('.export-document-header');if(header)header.appendChild(note);else article.prepend(note);
 target.body.replaceChildren(article);
}
