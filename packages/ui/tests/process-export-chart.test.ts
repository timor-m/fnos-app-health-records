import {it,expect} from 'vitest';
import {mount} from '@vue/test-utils';
import {buildExportChart} from '../src/utils/process-export-chart';
import Chart from '../src/components/ProcessExportChart.vue';
const point=(id:string,date:string,value:number|null)=>({id,date,value,result:value===null?'<1':String(value)});
it('shows numeric ticks, units, calendar ticks and keeps singleton results as points',()=>{
 const wrapper=mount(Chart,{props:{name:'合成指标',unit:'U/L',points:[point('one','2026-01-01',5)]}});
 try{expect(wrapper.findAll('.value-tick').length).toBeGreaterThan(2);expect(wrapper.get('.axis-unit').text()).toBe('U/L');expect(wrapper.get('.date-tick text').text()).toBe('2026年01月01日');expect(wrapper.findAll('circle')).toHaveLength(1);expect(wrapper.findAll('polyline')).toHaveLength(0);expect(wrapper.find('.chart-scale-note').exists()).toBe(false);}finally{wrapper.unmount();}
});
it('uses elapsed time on the x axis and breaks lines at qualified or missing numeric results',()=>{
 const chart=buildExportChart([point('four','2026-01-10',4),point('one','2026-01-01',1),point('two','2026-01-02',2),point('limit','2026-01-03',null)])!;
 expect(chart.nodes.map(node=>node.id)).toEqual(['one','two','four']);expect(chart.segments).toHaveLength(1);
 expect((chart.nodes[1].x-chart.nodes[0].x)/(chart.nodes[2].x-chart.nodes[0].x)).toBeCloseTo(1/9);
 expect(chart.ticks[0].value).toBeLessThanOrEqual(1);expect(chart.ticks[chart.ticks.length-1].value).toBeGreaterThanOrEqual(4);
});
it('labels same-day histories with times, keeps large and small ticks distinct and rejects invalid data',()=>{
 const same=buildExportChart([point('a','2026-01-01T08:00',37),point('b','2026-01-01T18:00',39)])!;
 expect(same.dateTicks.map(tick=>tick.label)).toEqual(['08:00','13:00','18:00']);expect(same.sameDayCaption).toBe('2026-01-01');
 for(const values of [[-2,-1],[1e-10,2e-10],[1000000000,1000000004],[0,0]]){const chart=buildExportChart(values.map((value,index)=>point(String(index),'2026-01-01',value)))!;expect(new Set(chart.ticks.map(tick=>tick.label)).size).toBe(chart.ticks.length);expect(chart.nodes.every(node=>Number.isFinite(node.x)&&Number.isFinite(node.y))).toBe(true);}
 expect(buildExportChart([point('x','invalid',3),point('n','2026-01-01',NaN)])).toBeNull();
});
it('requires at least one comparable segment across distinct times before treating a series as a trend',()=>{
 expect(buildExportChart([point('a','2026-01-01',1)])!.hasTrend).toBe(false);
 expect(buildExportChart([point('a','2026-01-01',1),point('b','2026-01-01',2)])!.hasTrend).toBe(false);
 expect(buildExportChart([point('a','2026-01-01',1),point('b','2026-01-02',null),point('c','2026-01-03',2)])!.hasTrend).toBe(false);
 expect(buildExportChart([point('a','2026-01-01',1),point('b','2026-01-02',1)])!.hasTrend).toBe(true);
});

it('labels every valid point and staggers nearby equal values without changing the results',()=>{
 const points=[point('a','2026-01-01T08:00',37.5),point('b','2026-01-01T08:01',37.5),point('c','2026-01-01T18:00',38.2)];
 const chart=buildExportChart(points)!;
 expect(chart.nodes[0].labelY).not.toBe(chart.nodes[1].labelY);
 expect(chart.nodes.every(node=>node.labelY>=22&&node.labelY<chart.bottom)).toBe(true);
 const wrapper=mount(Chart,{props:{name:'合成指标',points}});
 try{expect(wrapper.findAll('.data-value').map(label=>label.text())).toEqual(['37.5','37.5','38.2']);}finally{wrapper.unmount();}
});
