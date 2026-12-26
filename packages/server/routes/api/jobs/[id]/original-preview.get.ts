import {defineEventHandler,getRouterParam,setHeader} from 'h3';
import {previewOriginalPages} from '../../../../services/candidate-review.service';
import {getRequestUser} from '../../../../utils/request-user';
import {ok} from '../../../../utils/api-response';

export default defineEventHandler(event=>{
  setHeader(event,'Cache-Control','private, no-store');
  return ok(previewOriginalPages(getRequestUser(event),getRouterParam(event,'id')||''));
});
