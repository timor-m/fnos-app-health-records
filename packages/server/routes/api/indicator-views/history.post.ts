import {createError,defineEventHandler,readBody} from 'h3';
import {indicatorViewHistory} from '../../../services/indicator-views.service';
import {getRequestUser} from '../../../utils/request-user';
import {ok} from '../../../utils/api-response';
export default defineEventHandler(async event=>{
 const body=await readBody<Record<string,unknown>>(event);
 if(!body||typeof body!=='object'||Array.isArray(body))throw createError({statusCode:400,statusMessage:'查询内容无效'});
 return ok(indicatorViewHistory(getRequestUser(event),String(body.memberId||''),body.observationIds,body.includeHistory!==false));
});
