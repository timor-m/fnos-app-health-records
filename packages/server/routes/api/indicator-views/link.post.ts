import {defineEventHandler,readBody,createError} from 'h3';
import {linkIndicatorView} from '../../../services/indicator-views.service';
import {getRequestUser} from '../../../utils/request-user';
import {ok} from '../../../utils/api-response';
export default defineEventHandler(async event=>{
 const body=await readBody<Record<string,unknown>>(event);
 if(!body||typeof body!=='object'||Array.isArray(body))throw createError({statusCode:400,statusMessage:'关联内容无效'});
 return ok(linkIndicatorView(getRequestUser(event),String(body.memberId||''),body));
});
