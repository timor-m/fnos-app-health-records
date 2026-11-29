import {createError,defineEventHandler,getRouterParam,readBody} from 'h3';
import {saveObservationReferenceReview} from '../../../../../../services/observation-reference-rules.service';
import {getReportDetail} from '../../../../../../services/records.service';
import {getRequestUser} from '../../../../../../utils/request-user';
import {ok} from '../../../../../../utils/api-response';
export default defineEventHandler(async event=>{
 const reportId=getRouterParam(event,'id'),observationId=getRouterParam(event,'observationId');
 if(!reportId||!observationId)throw createError({statusCode:400,statusMessage:'报告或指标 ID 无效'});
 const user=getRequestUser(event);
 saveObservationReferenceReview(user,reportId,observationId,(await readBody(event)||{}) as Record<string,unknown>);
 return ok(getReportDetail(user,reportId,{includeDuplicateCandidates:false}));
});
