import {createError,defineEventHandler,getRouterParam,readBody} from 'h3';
import {saveObservationDisplayOrder} from '../../../../../services/observation-display-order.service';
import {getReportDetail} from '../../../../../services/records.service';
import {getRequestUser} from '../../../../../utils/request-user';
import {ok} from '../../../../../utils/api-response';

export default defineEventHandler(async event=>{
  const id=getRouterParam(event,'id');
  if(!id)throw createError({statusCode:400,statusMessage:'报告 ID 无效'});
  const user=getRequestUser(event);
  saveObservationDisplayOrder(user,id,(await readBody(event)||{}) as Record<string,unknown>);
  return ok(getReportDetail(user,id,{includeDuplicateCandidates:false}));
});
