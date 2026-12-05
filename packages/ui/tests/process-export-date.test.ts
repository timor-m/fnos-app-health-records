import {expect,it} from 'vitest';
import {formatProcessPrintDate} from '../src/utils/process-export-date';
it('formats date precision without inventing times and converts zoned instants to Beijing time',()=>{
 expect(formatProcessPrintDate('2026-01-02')).toBe('2026年01月02日');
 expect(formatProcessPrintDate('2026-01-02 08:09:59')).toBe('2026年01月02日 08:09');
 expect(formatProcessPrintDate('2026-01-01T18:01:02Z')).toBe('2026年01月02日 02:01');
 expect(formatProcessPrintDate('时间待确认')).toBe('时间待确认');
});
