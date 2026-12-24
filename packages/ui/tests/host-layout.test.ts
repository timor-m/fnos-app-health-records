import { expect,it } from 'vitest';
import { hasAndroidFnosTitlebar } from '../src/utils/host-layout';
it.each([
 ['Mozilla/5.0 (Linux; Android 15; Redmi) FNAppType/Android FNAppVer/1.2.3',true],
 ['Mozilla/5.0 (Linux; Android 14; wv) FNAppVer/1.0.0',true],
 ['Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36',false],
 ['Mozilla/5.0 (iPhone) FNAppType/iOS FNAppVer/1.0.0',false],
 ['Mozilla/5.0 (Windows NT 10.0) FNAppVer/1.0.0',false]
])('limits native top inset handling to the Android fnOS host: %s',(ua,expected)=>{
 expect(hasAndroidFnosTitlebar(ua)).toBe(expected);
});
